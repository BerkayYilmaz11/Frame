/**
 * leadManager — the desktop side of the Chief (lead-agent spec, T09).
 *
 * Wires the machine-agnostic leadHost to this machine: the local PTYs
 * (ptyManager), the renderer's xterm buffers for screen text (plan D5), the
 * conductor's lanes (read-only while the conductor still exists, D18), and
 * transcripts (sessionRestore first, then Claude's own pid file, D16).
 *
 * Only local terminals: a server's terminals belong to that server's Chief
 * (spec C4). For a server Chief this module is only a bridge.
 *
 * The Chief is a conversation on Frame's screen (chief-chat-screen), behind
 * CHIEF_CALL: this Mac's is chiefChatHost over this leadHost and the agent
 * sessions; a server runs the same host itself, so a request goes there as
 * `chief.<method>` and its `chief.*` events come back with this Mac's project
 * path. Terminals inside keep the server's own ids; the window knows both.
 *
 * A server too old for that has a terminal Chief (lead-agent T12): Start, mode
 * and decisions are forwarded, and its `lead.approvals` come back as
 * LEAD_APPROVALS with desktop ids.
 *
 * A Chief can also run in its terminal by choice (chief-kind-switch): the
 * same Claude session, moved there by chiefChatHost through `chiefTerminal`
 * below. For this Mac's, LEAD_START / LEAD_STOP / LEAD_QUEUE_START /
 * LEAD_LINK / LEAD_RESUME_CHECK serve the project's Chief terminal, and
 * only while the project's kind is terminal.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { IPC } = require('../shared/ipcChannels');
const { createLeadHost } = require('./leadHost');
const { createChiefChatHost } = require('./chiefChatHost');
const agentSessions = require('./agentSessionsService');
const { METHODS, callChief } = require('../shared/chiefChat');
const transcript = require('../shared/leadTranscript');
const { LINK, linkFrom } = require('../shared/chiefLink');
const { STATUS } = require('../shared/leadRules');
const { KINDS } = require('../shared/chiefKind');
const ptyManager = require('./ptyManager');
const sessionRestore = require('./sessionRestore');
const claudeSessionsManager = require('./claudeSessionsManager');
const logger = require('./logger');
const analytics = require('./analytics');
const { isServerTerminalId, splitDesktopTerminalId, desktopTerminalId } = require('../shared/serverRouting');

const SCREEN_TIMEOUT_MS = 3000;
const OPEN_TERMINAL_TIMEOUT_MS = 15000;
const SHELL_READY_MAX_MS = 6000; // a new Chief terminal's shell, before the resume is typed (as in leadHost)
const SHELL_POLL_MS = 100;
const MACHINE = 'desktop';
const CHIEF_CALL_TIMEOUT_MS = 90000; // a first message starts a session there

let mainWindow = null;
let host = null;
let chats = null; // this Mac's Chief conversations (chiefChatHost)
const screenWaiters = new Map(); // requestId → resolve
const openWaiters = new Map();   // requestId → resolve

/**
 * A terminal the Chief opens for a queue item (work-queue D11): the renderer
 * creates it, so it is a lane the user sees (main-created PTYs are invisible
 * to the renderer), filed under its project, with the item as its assignment.
 * `lead`: the project's Chief terminal instead (chief-kind-switch).
 */
function openTerminal({ projectPath, workspaceId = 'main', cwd, name = null, assignment = null, lead = false } = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.reject(new Error('No Frame window to open a terminal in.'));
  const requestId = crypto.randomBytes(6).toString('hex');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { openWaiters.delete(requestId); reject(new Error('Frame did not open the terminal in time.')); }, OPEN_TERMINAL_TIMEOUT_MS);
    openWaiters.set(requestId, (reply) => {
      clearTimeout(timer);
      if (reply && reply.terminalId) resolve(reply.terminalId);
      else reject(new Error((reply && reply.error) || 'The terminal could not be opened.'));
    });
    send(IPC.LEAD_OPEN_TERMINAL_REQUEST, { requestId, projectPath, workspaceId: typeof workspaceId === 'string' && workspaceId ? workspaceId : 'main', cwd, name, assignment, ...(lead ? { lead: true } : {}) });
  });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

/** Plain screen text from the renderer's xterm (D5); null when it cannot answer. `full`: the whole screen, not just up to the cursor. */
function readScreen(terminalId, lines, { full = false, dropDim = false } = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve(null);
  const requestId = crypto.randomBytes(6).toString('hex');
  return new Promise((resolve) => {
    const timer = setTimeout(() => { screenWaiters.delete(requestId); resolve(null); }, SCREEN_TIMEOUT_MS);
    screenWaiters.set(requestId, (text) => { clearTimeout(timer); resolve(typeof text === 'string' ? text : null); });
    send(IPC.LEAD_SCREEN_REQUEST, { requestId, terminalId, lines, full: !!full, dropDim: !!dropDim });
  });
}

function claudeConfigDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

/** Where the CLI keeps a session's transcript, whether or not the file is there. */
function transcriptPathOf(sessionFile) {
  return transcript.transcriptPathFromSession(sessionFile, {
    projectsDir: claudeSessionsManager.projectsDir(),
    encodeProjectPath: claudeSessionsManager.encodeProjectPath,
    join: path.join
  });
}

/** What the CLI's own ~/.claude/sessions/<pid>.json says runs in a terminal: `{ sessionId, transcriptPath }` or null. */
async function pidSession(terminalId) {
  const pid = await ptyManager.getForegroundPid(terminalId);
  if (!pid) return null;
  try {
    const sessionFile = JSON.parse(fs.readFileSync(path.join(claudeConfigDir(), 'sessions', `${pid}.json`), 'utf8'));
    const transcriptPath = transcriptPathOf(sessionFile);
    return transcriptPath ? { sessionId: sessionFile.sessionId, transcriptPath } : null;
  } catch (_) {
    return null;
  }
}

/** A terminal's transcript: the SessionStart report, else ~/.claude/sessions/<pid>.json (D16). */
async function transcriptFor(terminalId) {
  const reported = sessionRestore.transcriptFor(terminalId);
  if (reported && reported.transcriptPath && fs.existsSync(reported.transcriptPath)) return reported.transcriptPath;
  const found = await pidSession(terminalId);
  return found && fs.existsSync(found.transcriptPath) ? found.transcriptPath : null;
}

/** Conductor and worker lanes of a running orchestration session (read-only to the Chief). */
function orchestrationIds(projectPath) {
  try {
    const state = require('./orchestrationManager').getState(projectPath);
    if (!state || !state.active) return [];
    return [state.conductorTerminalId, ...(state.workers || []).map((w) => w.terminalId)].filter(Boolean);
  } catch (_) {
    return [];
  }
}

/**
 * A workspace for a Chief start (chief-delegation-without-the-queue T06):
 * created like New workspace, behind the per-project serialize. Its base is
 * the one the queue picks (gitBranchesManager.queueBase: origin's default,
 * found through ls-remote when origin/HEAD is unset — never the branch the
 * main checkout is on), unless one is given. Only these fields reach create —
 * never a branch or a location — so the Chief can only ever make a new local
 * workspace here.
 */
async function createWorkspace(projectPath, { nameHint = null, base = null, task = null } = {}) {
  const from = base || (await require('./gitBranchesManager').queueBase(projectPath)).base;
  if (!from) return { error: 'Could not tell which branch to start from — the project has no main, master or default branch.' };
  return require('./workspaceManager').createQueued(projectPath, { from: 'new', nameHint, base: from, task, origin: 'chief' });
}

/**
 * The run preparation the queue uses (agentRunPrep), for a Chief start. A
 * workspace the start just created is the Chief's own: the spec is copied in,
 * tracked tooling is hidden and the permissions file moves to
 * `.frame/runtime/agents/<key>-permissions.json`. A workspace the user made is
 * provisioned the way workspaces always are.
 */
function prepareRun(projectPath, { kind, ref, flowMode = null, cwd, key = null, created = false } = {}) {
  const prep = require('./agentRunPrep');
  return prep.prepareIn(projectPath, {
    kind, ref, flowMode, cwd, key,
    hideTooling: !!created,
    copySpec: !!created,
    settingsDir: created ? prep.runtimeDir(projectPath, prep.AGENTS_DIR) : null
  });
}

/**
 * The workspace a spec already lives in, for a Chief start (B4): `{ id, name,
 * branch, path }`, `{ queue: true }` when a running queue item's worktree
 * holds it, or null when it lives in main.
 */
function specWorkspace(projectPath, slug) {
  const loc = require('./specManager').specLocation(projectPath, slug);
  const ws = loc && loc.workspace;
  if (!ws) return null;
  if (ws.queue) return { queue: true };
  return { id: ws.id, name: ws.name, branch: ws.branch || null, path: loc.root };
}

const adapter = {
  // Each with the name this window shows for it (ptyManager.setTerminalLabel).
  listTerminals: (projectPath) => ptyManager.listTerminals(projectPath),
  workspaceName: (projectPath, id) => require('./workspaceManager').nameOf(projectPath, id),
  status: (id) => ptyManager.agentStatus(id),
  pasteMode: (id) => ptyManager.pasteMode(id),
  lastUserInputAt: (id) => ptyManager.getLastUserInputAt(id),
  readScreen,
  transcriptFor,
  write: (id, data) => ptyManager.writeToTerminal(id, data),
  orchestrationIds,
  // The work queue (work-queue T10): terminals the user sees, this Mac's queue, task state.
  createTerminal: (opts) => openTerminal(opts),
  queue: {
    load: (projectPath) => require('./queueManager').macQueue(projectPath),
    change: (projectPath, fn) => require('./queueManager').macChange(projectPath, fn)
  },
  setTaskStatus: (projectPath, taskId, status) => require('./tasksManager').updateTask(projectPath, taskId, { status }),
  // Delegation (chief-single-point-of-contact T11): a task in this Mac's tasks.json; the tasks watcher tells the window.
  createTask: (projectPath, task) => require('./tasksManager').addTask(projectPath, task),
  // A Chief start's own place and run (chief-delegation-without-the-queue T06):
  // a local workspace named after the work, and the queue's run preparation.
  createWorkspace: (projectPath, opts) => createWorkspace(projectPath, opts),
  prepareRun: (projectPath, opts) => prepareRun(projectPath, opts),
  specWorkspace: (projectPath, slug) => specWorkspace(projectPath, slug),
  onApprovalsChanged: (chief, pending) => send(IPC.LEAD_APPROVALS, { ...chief, pending }),
  // A full-auto answer to an agent's prompt: the user gets a notice (chief-single-point-of-contact T09).
  onAnswered: (chief, info) => send(IPC.LEAD_ANSWERED, { ...chief, ...info }),
  // The conversation keeps a line of every decision (chief-chat-screen T7).
  onApprovalSettled: (chief, record) => { if (chats) chats.approvalSettled(chief, record); },
  onWorkStarted: (how) => analytics.track('chief_work_started', { how })
};

/**
 * A new terminal's shell is at its prompt (it turns bracketed paste on), or
 * the time is up. Typed earlier, the programs a shell profile runs would read
 * as the Chief starting and exiting.
 */
async function shellReady(terminalId) {
  const until = Date.now() + SHELL_READY_MAX_MS;
  while (!ptyManager.pasteMode(terminalId) && Date.now() < until) await new Promise((r) => setTimeout(r, SHELL_POLL_MS));
}

/**
 * This Mac's Chief terminal, for chiefChatHost's switch (chief-kind-switch).
 * The window creates it, as it creates every terminal the user sees; which
 * conversation runs there is sessionRestore's record (its SessionStart
 * report), else the CLI's own pid file.
 */
const chiefTerminal = {
  find: (projectPath) => ptyManager.leadTerminalOf(projectPath),
  open: async (projectPath) => ptyManager.leadTerminalOf(projectPath) || openTerminal({ projectPath, cwd: projectPath, name: 'Chief', lead: true }),
  shellReady,
  status: (id) => ptyManager.agentStatus(id),
  write: (id, data) => ptyManager.writeToTerminal(id, data),
  session: async (id) => sessionRestore.sessionOf(id) || pidSession(id),
  // With the transcript's place, so a relaunch can resume it before its CLI has reported.
  started: (id, projectPath, session) => sessionRestore.chiefStarted(id, projectPath, session && { ...session, transcriptPath: session.transcriptPath || transcriptPathOf({ sessionId: session.sessionId, cwd: projectPath }) }),
  stopped: (id) => sessionRestore.chiefStopped(id),
  close: (id) => ptyManager.destroyTerminal(id)
};

/** Frame itself is moving this terminal's Chief right now: its exit is no reason to end it. */
function movingChief(terminalId) {
  const chief = host && host.chiefsFor(null).find((c) => c.chiefId === terminalId);
  return !!(chief && chats && chats.moving(chief.projectPath));
}

// ─── server Chiefs (T12) ───────────────────────────────────

function server() {
  return require('./serverConnection');
}

/** `{ link, serverTerminalId, info }` for a server Chief's desktop id, or null. */
function serverRoute(terminalId) {
  if (!isServerTerminalId(terminalId)) return null;
  const split = splitDesktopTerminalId(terminalId);
  const link = split && server().of(split.serverKey);
  if (!link || !link.isConnected()) return null;
  return { link, serverTerminalId: split.serverTerminalId, info: ptyManager.serverTerminalInfo(terminalId) || {} };
}

/** Server-local ids in an approval record → desktop ids, so the renderer can name the target. */
function toDesktopRecord(rec, key) {
  return { ...rec, chiefId: desktopTerminalId(key, rec.chiefId) || rec.chiefId, target: rec.target ? (desktopTerminalId(key, rec.target) || rec.target) : null, serverKey: key };
}

function forwardServerApprovals(payload, key) {
  if (!payload || !payload.chiefId) return;
  if (payload.chat) {
    toProjects(IPC.LEAD_APPROVALS, payload, key);
    return;
  }
  const chiefId = desktopTerminalId(key, payload.chiefId);
  if (!chiefId) return;
  send(IPC.LEAD_APPROVALS, {
    chiefId,
    machine: 'server',
    serverKey: key,
    pending: (payload.pending || []).map((r) => toDesktopRecord(r, key))
  });
}

// serverKey → 'chat' | 'terminal': how the Chief runs there, as of its last connect.
const chiefKinds = new Map();

/** A server's own answer: one without the conversation does not know `chief.*`. */
async function chiefKind(link, serverProjectPath) {
  if (chiefKinds.has(link.key) || !link.isConnected()) return chiefKinds.get(link.key) || 'chat';
  try {
    await link.call('chief.summary', { projectPath: serverProjectPath });
    chiefKinds.set(link.key, 'chat');
  } catch (e) {
    if (!/Unknown method/i.test(e.message)) return 'chat'; // the link dropped meanwhile: asked again later
    chiefKinds.set(link.key, 'terminal');
  }
  return chiefKinds.get(link.key);
}

/**
 * Servers that hold workspaces of this project, each with its clone path:
 * where a server Chief belongs. One that is away keeps its place (its
 * workspaces are listed as last seen), with the state of its link.
 */
async function serverChiefs(projectPath) {
  if (!projectPath) return [];
  let rows = [];
  try {
    const listed = await require('./workspaceManager').list(projectPath);
    rows = ((listed && listed.workspaces) || []).filter((w) => w.location === 'server' && w.serverProjectPath);
  } catch (_) {
    return [];
  }
  const found = new Map();
  for (const w of rows) {
    const link = server().of(w.serverKey);
    if (link && !found.has(w.serverKey)) found.set(w.serverKey, { link, host: w.host || link.host, serverProjectPath: w.serverProjectPath });
  }
  return Promise.all([...found].map(async ([serverKey, { link, host: label, serverProjectPath }]) => ({
    serverKey, host: label, serverProjectPath,
    kind: await chiefKind(link, serverProjectPath),
    connected: link.isConnected(),
    link: link.getStatus().state
  })));
}

const serverChiefTargets = async (projectPath) => (await serverChiefs(projectPath)).filter((t) => t.connected);

/** Where a project has a Chief: this Mac first, then its servers. */
async function machines(projectPath) {
  return [
    { serverKey: null, label: 'This Mac', kind: 'chat', connected: true },
    ...(await serverChiefs(projectPath)).map((t) => ({ serverKey: t.serverKey, label: t.host, kind: t.kind, connected: t.connected, link: t.link }))
  ];
}

/** What a server says of one of its clones → the window, for each project here that has it. */
function toProjects(channel, payload, key) {
  const projects = new Set(require('./workspaceManager').serverRoots()
    .filter((r) => r.serverKey === key && r.serverProjectPath === payload.projectPath)
    .map((r) => r.projectPath));
  for (const projectPath of projects) send(channel, { ...payload, projectPath, serverKey: key });
}

/** One request to the Chief on a server, as callChief is for this Mac's. */
async function callServerChief({ serverKey, projectPath, method, ...args }) {
  const link = server().of(serverKey);
  if (!link || !link.isConnected()) return { ok: false, reason: 'offline', message: 'That server is not connected.' };
  if (!Object.prototype.hasOwnProperty.call(METHODS, method)) return callChief(null, null);
  const clone = require('./workspaceManager').serverRoots().find((r) => r.serverKey === serverKey && r.projectPath === projectPath);
  if (!clone) return { ok: false, reason: 'unknownProject', message: `${link.host} has no workspace of this project any more.` };
  try {
    const r = await link.call(`chief.${method}`, { ...args, projectPath: clone.serverProjectPath }, CHIEF_CALL_TIMEOUT_MS);
    // "Run `claude` in a terminal" means one over there.
    return r && r.ok === false && (r.reason === 'signedOut' || r.reason === 'notInstalled') ? { ...r, message: `On ${link.host}: ${r.message}` } : r;
  } catch (e) {
    if (/Unknown method/i.test(e.message)) {
      // It has the conversation but not the switch (chief-kind-switch): say so instead of failing.
      if (method === 'switch' && chiefKinds.get(serverKey) === 'chat') return { ok: false, reason: 'outdated', message: `Frame Server on ${link.host} is too old to move its Chief to a terminal. Update it under Servers ▸ Update, then try again.` };
      return { ok: false, reason: 'terminal', message: `The Chief on ${link.host} runs in a terminal. Update Frame Server there to talk to it here (Servers ▸ Update).` };
    }
    return { ok: false, reason: 'failed', message: e.message };
  }
}

function init(window) {
  mainWindow = window;
  if (host) return;
  try {
    server().on('lead.approvals', (payload, key) => forwardServerApprovals(payload, key));
    server().on('chief.event', (payload, key) => toProjects(IPC.CHIEF_EVENT, payload, key));
    server().on('chief.state', (payload, key) => toProjects(IPC.CHIEF_STATE, payload, key));
    server().on('connected', (status, key) => chiefKinds.delete(key)); // it may have been updated meanwhile
    // A server Chief answered a prompt in full auto (chief-single-point-of-contact T10): desktop ids, then the notice.
    server().on('lead.answered', (payload, key) => {
      if (!payload || !payload.chiefId) return;
      send(IPC.LEAD_ANSWERED, { ...payload, chiefId: desktopTerminalId(key, payload.chiefId) || payload.chiefId, target: payload.target ? (desktopTerminalId(key, payload.target) || payload.target) : null, machine: 'server', serverKey: key });
    });
    // A server Chief opened a queue item's terminal (work-queue T11): the
    // window adopts it like the server's other terminals of the project.
    server().on('lead.terminalOpened', (payload, key) => send(IPC.LEAD_TERMINAL_OPENED, { serverKey: key }));
  } catch (e) { logger.warn('lead', `server events not wired: ${e.message}`); }
  host = createLeadHost({ machine: MACHINE, machineLabel: 'this Mac', adapter, logger });
  chats = createChiefChatHost({
    machine: MACHINE,
    sessions: agentSessions,
    lead: host,
    storeFile: path.join(require('electron').app.getPath('userData'), 'chief-chats.json'),
    emit: (name, payload) => send(name === 'event' ? IPC.CHIEF_EVENT : IPC.CHIEF_STATE, { ...payload, serverKey: null }),
    terminal: chiefTerminal,
    logger
  });
  ptyManager.onTerminalExit((terminalId) => {
    try { host.terminalGone(terminalId); } catch (e) { logger.warn('lead', `terminalGone failed: ${e.message}`); }
  });
}

/** The desktop host (T12's server bridge and tests). */
function getHost() {
  return host;
}

function setupIPC(ipcMain) {
  // The Chief's conversation (chief-chat-screen), here or on a server.
  ipcMain.handle(IPC.CHIEF_CALL, (event, request = {}) => (request.serverKey ? callServerChief(request) : callChief(chats, request)));
  ipcMain.handle(IPC.CHIEF_MACHINES, (event, { projectPath } = {}) => machines(projectPath));
  // A project that leaves Frame takes its Chief's session with it; the conversation is kept.
  ipcMain.on(IPC.REMOVE_PROJECT_FROM_REGISTRY, (event, projectPath) => { if (chats) chats.leave(projectPath).catch(() => {}); });

  // A Chief in its terminal: a server's (lead-agent T12), or this Mac's while
  // the project's kind is terminal (chief-kind-switch). A conversation starts
  // with its first message instead.
  ipcMain.handle(IPC.LEAD_START, async (event, { projectPath, terminalId, resume = false } = {}) => {
    if (isServerTerminalId(terminalId)) {
      const route = serverRoute(terminalId);
      if (!route) return { ok: false, error: 'That server is not connected.' };
      try {
        const res = await route.link.call('lead.start', { terminalId: route.serverTerminalId });
        analytics.track('chief_started', { machine: 'server', mode: res.mode });
        return { ok: true, command: res.command, mode: res.mode };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    }
    if (!host || !chats) return { ok: false, error: 'Chief host not ready' };
    if (!terminalId || !ptyManager.isLeadTerminal(terminalId) || ptyManager.leadTerminalOf(projectPath) !== terminalId) {
      return { ok: false, error: 'Not this project\'s Chief terminal' };
    }
    // One Chief per project: while it is a conversation, nothing starts in a terminal.
    if (chats.kind(projectPath) !== KINDS.TERMINAL || chats.moving(projectPath)) {
      return resume ? { ok: false, nothingToResume: true } : { ok: false, error: 'This project\'s Chief is a conversation. Use "Continue in a terminal" on the Chief screen.' };
    }
    // `resume`: Frame bringing back the Chief that ran at the last quit. No
    // saved one is the ordinary case, not an error.
    const saved = resume ? sessionRestore.savedChief(projectPath) : null;
    if (resume && !saved) return { ok: false, nothingToResume: true };
    try {
      if (saved) await shellReady(terminalId);
      const res = await host.startChief({ chiefId: terminalId, projectPath, resumeSessionId: saved ? saved.sessionId : null });
      sessionRestore.chiefStarted(terminalId, projectPath, saved);
      // Counts the user's starts; a relaunch is not one.
      if (!saved) analytics.track('chief_started', { machine: 'local', mode: res.mode });
      return { ok: true, command: res.command, mode: res.mode };
    } catch (e) {
      logger.error('lead', `startChief failed: ${e.message}`);
      return { ok: false, error: e.message };
    }
  });

  // Did the resumed Chief come up? One that exits at once is gone before the
  // foreground poll sees it, so look now. Back at the shell: it is not running.
  ipcMain.handle(IPC.LEAD_RESUME_CHECK, (event, { terminalId } = {}) => {
    const s = ptyManager.agentStatus(terminalId);
    if (s.status !== STATUS.READY || s.agent) return true;
    if (movingChief(terminalId)) return true; // the switch checks its own resume
    if (host) host.stopChief(terminalId, { reason: 'The Chief could not be resumed.' });
    sessionRestore.chiefStopped(terminalId);
    return false;
  });

  ipcMain.on(IPC.LEAD_STOP, (event, { terminalId } = {}) => {
    if (isServerTerminalId(terminalId)) {
      const route = serverRoute(terminalId);
      if (route) route.link.call('lead.stop', { terminalId: route.serverTerminalId }).catch(() => {});
      return;
    }
    // Frame's own `/exit` on the way back to the conversation: the Chief goes on there, cards and all.
    if (host && terminalId && !movingChief(terminalId)) host.stopChief(terminalId, { reason: 'The Chief session ended.' });
  });

  // Modes are per (project, machine): a server Chief's mode lives on its server.
  ipcMain.handle(IPC.LEAD_MODE_GET, async (event, { projectPath, terminalId = null } = {}) => {
    const route = terminalId ? serverRoute(terminalId) : null;
    if (route) return route.link.call('lead.mode', { projectPath: route.info.serverProjectPath }).catch(() => 'user-guided');
    return host ? host.getMode(projectPath) : 'user-guided';
  });
  ipcMain.handle(IPC.LEAD_MODE_SET, async (event, { projectPath, mode, terminalId = null } = {}) => {
    const route = terminalId ? serverRoute(terminalId) : null;
    if (route) return route.link.call('lead.mode', { projectPath: route.info.serverProjectPath, mode }).catch(() => 'user-guided');
    return host ? host.setMode(projectPath, mode) : 'user-guided';
  });

  // Event notes on/off (chief-single-point-of-contact T07), per (project, machine) like the mode.
  ipcMain.handle(IPC.LEAD_NOTES_GET, async (event, { projectPath, terminalId = null } = {}) => {
    const route = terminalId ? serverRoute(terminalId) : null;
    if (route) return route.link.call('lead.notes', { projectPath: route.info.serverProjectPath }).catch(() => true);
    return host ? host.getNotes(projectPath) : true;
  });
  ipcMain.handle(IPC.LEAD_NOTES_SET, async (event, { projectPath, on, terminalId = null } = {}) => {
    const route = terminalId ? serverRoute(terminalId) : null;
    if (route) return route.link.call('lead.notes', { projectPath: route.info.serverProjectPath, on: !!on }).catch(() => true);
    return host ? host.setNotes(projectPath, !!on) : true;
  });

  // Start queue (work-queue T12): the Chief of that terminal works its machine's queue.
  ipcMain.handle(IPC.LEAD_QUEUE_START, async (event, { terminalId } = {}) => {
    if (isServerTerminalId(terminalId)) {
      const route = serverRoute(terminalId);
      if (!route) return { ok: false, reason: 'That server is not connected.' };
      try { return await route.link.call('lead.queueStart', { terminalId: route.serverTerminalId }); } catch (e) { return { ok: false, reason: e.message }; }
    }
    return host ? host.queueStart(terminalId) : { ok: false, reason: 'Chief host not ready' };
  });

  ipcMain.handle(IPC.LEAD_SERVER_TARGETS, (event, { projectPath } = {}) => serverChiefTargets(projectPath));

  // This project's Chiefs with what they wait on — local, plus the terminal
  // ones of every connected server (a reconnect shows the approvals asked
  // while the Mac was away). A conversation brings its own (CHIEF_CALL).
  ipcMain.handle(IPC.LEAD_PENDING, async (event, { projectPath } = {}) => {
    const out = host ? host.chiefsFor(projectPath).map((c) => ({ ...c, pending: host.pending(c.chiefId) })) : [];
    for (const t of await serverChiefTargets(projectPath)) {
      try {
        const list = await server().of(t.serverKey).call('lead.pending', { projectPath: t.serverProjectPath });
        for (const c of (list || []).filter((x) => !x.chat)) {
          out.push({ chiefId: desktopTerminalId(t.serverKey, c.chiefId), machine: 'server', serverKey: t.serverKey, pending: (c.pending || []).map((r) => toDesktopRecord(r, t.serverKey)) });
        }
      } catch (_) { /* that server cannot answer now */ }
    }
    return out;
  });

  // Is the session in this Chief terminal connected to its host, or was it
  // typed there (a plain `claude`)? A server that is away or cannot answer is
  // `unknown`, never "not connected".
  ipcMain.handle(IPC.LEAD_LINK, async (event, { terminalId } = {}) => {
    if (!isServerTerminalId(terminalId)) return host ? linkFrom(host.chiefsFor(null), terminalId) : LINK.UNKNOWN;
    const route = serverRoute(terminalId);
    if (!route) return LINK.UNKNOWN;
    try {
      return linkFrom(await route.link.call('lead.pending', {}), route.serverTerminalId);
    } catch (_) {
      return LINK.UNKNOWN;
    }
  });

  ipcMain.handle(IPC.LEAD_DECIDE, async (event, { approvalId, decision, text = null, reason = null, serverKey = null } = {}) => {
    const res = serverKey
      ? await module.exports.decideOnServer(serverKey, { approvalId, decision, text, reason })
      : host ? host.decide(approvalId, { decision, text, reason }) : { ok: false };
    // `ok` only for the decision that counted: a second desktop's comes back false.
    if (res && res.ok) analytics.track('chief_approval_decided', { decision });
    return res;
  });

  ipcMain.on(IPC.LEAD_OPEN_TERMINAL_REPLY, (event, reply = {}) => {
    const fn = openWaiters.get(reply.requestId);
    if (!fn) return;
    openWaiters.delete(reply.requestId);
    fn(reply);
  });

  ipcMain.on(IPC.LEAD_SCREEN_REPLY, (event, { requestId, text } = {}) => {
    const fn = screenWaiters.get(requestId);
    if (!fn) return;
    screenWaiters.delete(requestId);
    fn(text);
  });
}

/** A server Chief's approval, decided here; the server applies the first decision only. */
async function decideOnServer(serverKey, { approvalId, decision, text = null, reason = null } = {}) {
  const link = server().of(serverKey);
  if (!link || !link.isConnected()) return { ok: false, error: 'That server is not connected.' };
  try {
    return await link.call('lead.decide', { approvalId, decision, text, reason });
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** Before the agent sessions close: cards that end now still leave their line in the conversation. */
function shutdown() {
  if (chats) chats.close();
  chats = null;
  if (host) host.close();
  host = null;
}

module.exports = { init, setupIPC, getHost, shutdown, decideOnServer, _adapter: adapter, _chiefTerminal: chiefTerminal };
