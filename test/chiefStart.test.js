/**
 * Frame's own start actions on a Chief terminal — a server's, or this Mac's
 * while its Chief runs in a terminal (chief-kind-switch; by default this
 * Mac's Chief is a screen, chief-chat-screen): the Start button
 * (agentDispatch.startDefaultAgent), the menu's "Start <tool>" (RUN_COMMAND
 * with `start`) and a prompt dispatched to a Chief. None may type the plain
 * start command there — an idle Chief starts as a Chief, a running one is left
 * alone, other terminals keep their behaviour. The real renderer modules run
 * against a stub terminal manager and a minimal fake DOM.
 *
 * And this Mac's terminal Chief: opened only for the terminal kind, resumed
 * once per launch, taken back to the conversation from its own button, and
 * the Settings default applied when a Chief nobody chose a kind for is opened.
 */

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createSession, started, onForeground, onLink, startAction, LINK } = require('../src/shared/chiefLink');
const { IPC } = require('../src/shared/ipcChannels');

const CHIEF_COMMAND = "claude --mcp-config '/x/lead-c.json' --allowedTools 'mcp__frame-lead__*'";
const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));

test('the decision: start an idle Chief, leave a running one, never touch anything else there', () => {
  const running = onForeground(createSession(), { processName: 'claude', shellName: 'zsh' });
  assert.equal(startAction(createSession()), 'start');
  assert.equal(startAction(started()), 'running', 'still starting');
  assert.equal(startAction(onLink(running, LINK.CONNECTED, 0)), 'running');
  assert.equal(startAction(running), 'running', 'found running, its host not asked yet');
  assert.equal(startAction(onLink(running, LINK.NONE, 0)), 'occupied');
});

// ─── the real modules ─────────────────────────────────────

function fakeElement() {
  const kids = new Map();
  const el = {
    hidden: false, disabled: false, dataset: {}, style: {}, textContent: '', innerHTML: '', className: '',
    classList: { add() {}, remove() {}, toggle() {} },
    on: {}, setAttribute() {}, addEventListener(type, fn) { el.on[type] = fn; }, remove() {}, focus() {}, contains: () => false,
    appendChild: (k) => k,
    querySelectorAll: () => [],
    querySelector: (q) => { if (!kids.has(q)) kids.set(q, fakeElement()); return kids.get(q); }
  };
  return el;
}

const listeners = new Map();
const w = {}; // the world of one test
const ipcRenderer = {
  on: (ch, fn) => { if (!listeners.has(ch)) listeners.set(ch, []); listeners.get(ch).push(fn); },
  send: (ch, p) => w.sent.push([ch, p]),
  invoke: async (ch, p) => {
    w.invoked.push([ch, p]);
    if (ch === IPC.LEAD_START) { await tick(5); return w.startReply; }
    if (ch === IPC.CHIEF_CALL) return w.chief ? w.chief(p) : [];
    if (ch === IPC.GET_USER_SETTING) return (w.settings || {})[p];
    if (ch === IPC.LEAD_LINK) return w.link;
    if (ch === IPC.CHECK_AI_TOOL_AVAILABLE) return { available: true, name: 'Claude Code', resolvedCommand: 'claude' };
    if (ch === IPC.LEAD_SERVER_TARGETS) return [{ serverKey: 'k1', host: 'box', serverProjectPath: '/s', kind: w.serverKind || 'terminal', connected: true }];
    if (ch === IPC.WORKSPACE_MACHINE_NOTE) { if (w.noteError) throw new Error(w.noteError); return w.noteReply; }
    return ch === IPC.LEAD_MODE_GET ? 'user-guided' : [];
  }
};
const emit = (ch, ...args) => (listeners.get(ch) || []).forEach((fn) => fn({}, ...args));

const manager = {
  maxTerminals: 9,
  getTerminal: (id) => w.terminals.get(id) || null,
  getTerminalsInScope: () => [...w.terminals].map(([id, t]) => ({ id, ...t.state })),
  setActiveTerminal: (id) => { manager.activeTerminalId = id; },
  sendCommand: (cmd, id) => w.typed.push([id || manager.activeTerminalId, cmd]),
  closeTerminal: (id) => w.closed.push(id),
  adoptServerTerminals: async () => {},
  setAssignment() {}, setLeadPending() {}, createTerminal: async () => null
};
const ui = {
  manager,
  getManager: () => manager,
  isViewingFrame: () => w.viewing,
  enterLane: (id) => { w.viewing = true; manager.activeTerminalId = id; },
  showPanel: (key) => w.panels.push(key),
  sendCommand: (cmd, id) => manager.sendCommand(cmd, id),
  createTerminalForCurrentProject: async () => { w.terminals.set('new', terminal()); return 'new'; }
};
const STUBS = {
  electron: { ipcRenderer },
  './laneStatus': { KNOWN_AGENTS: new Set(['claude']), onChange: () => () => {}, getStatus: (id) => ({ status: 'idle', agentName: null, foreground: null, ...(w.lanes[id] || {}) }) },
  './state': { getProjectPath: () => '/p', onProjectChange() {}, getWorkspace: () => null, MAIN_WORKSPACE_ID: 'main' },
  './notify': { info: (t) => w.notes.push(t), error: (t) => w.notes.push(t) },
  './queueView': { current: () => null, onChange() {} },
  './aiToolSelector': { getStartCommand: () => 'claude', getCurrentTool: () => ({ id: 'claude', command: 'claude' }) },
  './multiTerminalUI': { MultiTerminalUI: class { constructor() { return ui; } } },
  './implementModeModal': {}, './flowModeModal': {}, './specNextAction': {}, './reportSection': {}
};
const loadOriginal = Module._load;
Module._load = function (request, parent, ...rest) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  return loadOriginal.call(this, request, parent, ...rest);
};
const realSetInterval = global.setInterval;
global.setInterval = () => 0; // the link poll would keep the test alive
global.window = {};
global.document = { hidden: false, createElement: fakeElement, getElementById: () => null, addEventListener() {}, body: fakeElement() };
global.localStorage = { getItem: () => null, setItem() {} };

function terminal(extra = {}) {
  return { element: fakeElement(), terminal: { focus() {} }, state: { projectPath: '/p', workspaceId: 'main', name: 'T', ...extra } };
}
Object.assign(w, { terminals: new Map(), lanes: {}, sent: [], invoked: [], typed: [], closed: [], notes: [], viewing: true });

const chiefLane = require('../src/renderer/chiefLane');
const agentDispatch = require('../src/renderer/agentDispatch');
require('../src/renderer/terminal').initTerminal('x');
agentDispatch.init(ui);
chiefLane.init(ui);

const CHIEF = 'srv-k1.ab12cd-1';
const ADOPTED = 'srv-k2.ab12cd-1'; // known to the manager, not drawn as a Chief yet

beforeEach(async () => {
  chiefLane._chiefs.clear();
  Object.assign(w, {
    terminals: new Map([[CHIEF, terminal({ lead: true })], [ADOPTED, terminal({ lead: true })], ['term-2', terminal()]]),
    lanes: {}, sent: [], invoked: [], typed: [], closed: [], notes: [], viewing: true, panels: [], chief: null, settings: {},
    link: 'connected', startReply: { ok: true, command: CHIEF_COMMAND, mode: 'user-guided' }
  });
  await chiefLane.ensureServers('/p');
});
after(() => { Module._load = loadOriginal; global.setInterval = realSetInterval; });

const menuStart = () => emit(IPC.RUN_COMMAND, 'claude', { start: true });
const ACTIONS = [['the Start button', () => agentDispatch.startDefaultAgent()], ['the menu item', menuStart]];

for (const [name, press] of ACTIONS) {
  test(`${name} on an idle Chief starts it as a Chief`, async () => {
    manager.activeTerminalId = CHIEF;
    await press();
    await tick();
    assert.deepEqual(w.typed, [[CHIEF, CHIEF_COMMAND]]);
    assert.deepEqual(w.invoked.filter(([ch]) => ch === IPC.LEAD_START), [[IPC.LEAD_START, { projectPath: '/p', terminalId: CHIEF }]]);
  });

  test(`${name} on a running Chief types nothing and kills nothing`, async () => {
    manager.activeTerminalId = CHIEF;
    w.lanes[CHIEF] = { agentName: 'claude', foreground: 'claude', status: 'agent-input' };
    emit(IPC.TERMINAL_PROCESS_DATA, { terminalId: CHIEF, processName: 'claude', shellName: 'zsh' });
    await tick(10);
    await press();
    await tick();
    assert.deepEqual([w.typed, w.closed], [[], []]);
    assert.match(w.notes.join(), /already running on box/);
  });

  test(`${name} on a Chief terminal with an unconnected claude types nothing and says what to do`, async () => {
    manager.activeTerminalId = CHIEF;
    w.link = 'none';
    w.lanes[CHIEF] = { agentName: 'claude', foreground: 'claude', status: 'agent-input' };
    emit(IPC.TERMINAL_PROCESS_DATA, { terminalId: CHIEF, processName: 'claude', shellName: 'zsh' });
    await tick(10);
    await press();
    await tick();
    assert.deepEqual([w.typed, w.closed], [[], []]);
    assert.match(w.notes.join(), /Exit it, then press Start Chief/);
  });

  test(`${name} pressed twice starts the Chief once`, async () => {
    manager.activeTerminalId = CHIEF;
    press();
    press();
    await tick();
    assert.equal(w.typed.length, 1);
  });

  test(`${name} on any other terminal types the plain command, as before`, async () => {
    manager.activeTerminalId = 'term-2';
    await press();
    await tick();
    assert.deepEqual(w.typed, [['term-2', 'claude']]);
  });
}

test('the menu item from Home shows the Chief it starts', async () => {
  w.viewing = false;
  manager.activeTerminalId = CHIEF;
  menuStart();
  await tick();
  assert.equal(w.viewing, true);
  assert.deepEqual(w.typed, [[CHIEF, CHIEF_COMMAND]]);
});

test('a start the host refuses types nothing and can be tried again', async () => {
  manager.activeTerminalId = CHIEF;
  w.startReply = { ok: false, error: 'That server is not connected.' };
  menuStart();
  await tick();
  assert.deepEqual(w.typed, []);
  assert.match(w.notes.join(), /not connected/);
  w.startReply = { ok: true, command: CHIEF_COMMAND };
  menuStart();
  await tick();
  assert.deepEqual(w.typed, [[CHIEF, CHIEF_COMMAND]]);
});

test('a Chief just adopted from a server is never sent the plain command', async () => {
  manager.activeTerminalId = ADOPTED;
  menuStart();
  await tick();
  assert.deepEqual(w.typed, []);
  assert.match(w.notes.join(), /not ready yet/);
});

test('other menu commands still go to the Chief as they are', () => {
  manager.activeTerminalId = CHIEF;
  emit(IPC.RUN_COMMAND, '/compact', {});
  emit(IPC.RUN_COMMAND, '/help');
  assert.deepEqual(w.typed, [[CHIEF, '/compact'], [CHIEF, '/help']]);
});

test('a prompt dispatched to a Chief whose agent has exited does not start the plain CLI', async () => {
  const res = await agentDispatch.dispatch({ terminalId: CHIEF, prompt: 'hello' });
  assert.equal(res.success, false);
  assert.match(res.error, /press Start Chief/);
  assert.deepEqual(w.typed, []);
});

test('no terminal is opened for this Mac\'s Chief', async () => {
  const opened = [];
  const { createTerminal } = manager;
  manager.createTerminal = async (o) => { opened.push(o); return null; };
  w.terminals.delete(CHIEF);
  w.terminals.delete(ADOPTED);
  await chiefLane.ensureServers('/p');
  manager.createTerminal = createTerminal;
  assert.deepEqual(opened.map((o) => [o.location, o.serverKey]), [['server-lead', 'k1']]);
});

// ─── This Mac's Chief in a terminal (chief-kind-switch) ───

const RESUME_COMMAND = CHIEF_COMMAND.replace('claude ', 'claude --resume a89de792-a745-4fbb-a9a5-df6df97cb566 ');
let project = 0;
const click = (el) => el.on.click({ stopPropagation() {} });
/** What the Chief's host says of itself, as main sends it to the window. */
const says = (projectPath, state) => emit(IPC.CHIEF_STATE, { projectPath, serverKey: null, state: { status: 'stopped', sessionId: 's1', ...state } });

/**
 * A project this window has not seen, whose Chief runs in a terminal on this
 * Mac: the window hears so and opens its Chief terminal. `up`: what
 * LEAD_RESUME_CHECK answers, asked 8 s after a resume was typed.
 */
async function openProject(startReply, { up = true } = {}) {
  const path = `/restore-${++project}`;
  const id = `term-r${project}`;
  const { createTerminal, getTerminalsInScope } = manager;
  const { invoke } = ipcRenderer;
  const realSetTimeout = global.setTimeout;
  const checks = [];
  const opened = [];
  manager.createTerminal = async (o) => { opened.push(o); w.terminals.set(id, terminal({ lead: true, projectPath: o.projectPath })); return id; };
  manager.getTerminalsInScope = (p) => [...w.terminals].map(([tid, t]) => ({ id: tid, ...t.state })).filter((t) => t.projectPath === p);
  ipcRenderer.invoke = async (ch, p) => (ch === IPC.LEAD_RESUME_CHECK ? up : invoke(ch, p));
  global.setTimeout = (fn, ms, ...rest) => (ms === 8000 ? (checks.push(fn), 0) : realSetTimeout(fn, ms, ...rest));
  w.startReply = startReply;
  manager.activeTerminalId = 'term-2';
  try {
    says(path, { kind: 'terminal', chosen: true });
    await tick(30);
    for (const fn of checks) await fn();
  } finally {
    manager.createTerminal = createTerminal;
    ipcRenderer.invoke = invoke;
    global.setTimeout = realSetTimeout;
  }
  const restore = () => { manager.getTerminalsInScope = getTerminalsInScope; };
  return { path, id, opened, restore, chief: chiefLane._chiefs.get(id) };
}

test('a Chief that runs in a terminal on this Mac gets its Chief terminal, and its saved conversation once, without taking focus', async () => {
  const { path, id, opened, restore, chief } = await openProject({ ok: true, command: RESUME_COMMAND, mode: 'full-auto' });
  try {
    assert.deepEqual(opened.map((o) => [o.projectPath, o.lead, o.name, o.location]), [[path, true, 'Chief', undefined]]);
    assert.deepEqual(w.typed, [[id, RESUME_COMMAND]]);
    assert.deepEqual(w.invoked.filter(([ch]) => ch === IPC.LEAD_START), [[IPC.LEAD_START, { projectPath: path, terminalId: id, resume: true }]]);
    assert.equal(manager.activeTerminalId, 'term-2');
    assert.equal(chief.els.overlay.hidden, true);
    assert.equal(chief.mode, 'full-auto');
    assert.equal(w.invoked.some(([ch]) => ch === IPC.LEAD_QUEUE_START), false);
    says(path, { kind: 'terminal', chosen: true });
    await chiefLane.ensureLocal(path);
    await tick(30);
    assert.equal(w.typed.length, 1, 'the terminal that is there is the one');
  } finally { restore(); }
});

test('nothing to resume: the Start overlay, no message, and Start Chief works', async () => {
  const { id, restore, chief } = await openProject({ ok: false, nothingToResume: true });
  try {
    assert.deepEqual([w.typed, w.notes], [[], []]);
    assert.equal(chief.els.overlay.hidden, false);
    w.startReply = { ok: true, command: CHIEF_COMMAND };
    chiefLane.handleStart(id);
    await tick();
    assert.deepEqual(w.typed, [[id, CHIEF_COMMAND]]);
  } finally { restore(); }
});

test('a resume that does not come up brings the Start overlay back, and Start Chief works', async () => {
  const { id, restore, chief } = await openProject({ ok: true, command: RESUME_COMMAND }, { up: false });
  try {
    assert.equal(chief.els.overlay.hidden, false);
    assert.match(w.notes.join(), /could not be resumed/);
    w.startReply = { ok: true, command: CHIEF_COMMAND };
    chiefLane.handleStart(id);
    await tick();
    assert.deepEqual(w.typed.pop(), [id, CHIEF_COMMAND]);
  } finally { restore(); }
});

test('a conversation has no Chief terminal on this Mac', async () => {
  const opened = [];
  const { createTerminal } = manager;
  manager.createTerminal = async (o) => { opened.push(o); return null; };
  try {
    says('/chat-only', { kind: 'chat', chosen: true });
    await chiefLane.ensureLocal('/chat-only');
    await chiefLane.ensureLocal('/never-heard-of');
    await tick(30);
    assert.deepEqual(opened, []);
  } finally { manager.createTerminal = createTerminal; }
});

test('Back to the conversation asks the Chief\'s host; a switch that waits shows on the button, which then takes it back', async () => {
  const { path, id, restore, chief } = await openProject({ ok: true, command: RESUME_COMMAND });
  try {
    const asked = [];
    w.chief = (r) => { if (r.method !== 'switch') return []; asked.push([r.projectPath, r.serverKey, r.kind]); return w.answer; };
    emit(IPC.TERMINAL_PROCESS_DATA, { terminalId: id, processName: 'claude', shellName: 'zsh' });
    await tick(10);
    assert.deepEqual([chief.els.back.hidden, chief.els.back.textContent], [false, 'Back to the conversation']);

    w.answer = { ok: true, waiting: true };
    click(chief.els.back);
    await tick(10);
    assert.deepEqual(asked, [[path, null, 'chat']]);
    assert.match(w.notes.join(), /when its turn ends/);
    says(path, { kind: 'terminal', chosen: true, switching: 'chat' });
    await tick(10);
    assert.match(chief.els.back.textContent, /Coming back when the turn ends/);

    w.answer = { ok: true, cancelled: true };
    click(chief.els.back);
    await tick(10);
    assert.deepEqual(asked.at(-1), [path, null, 'terminal'], 'asking for what it is takes the switch back');
    says(path, { kind: 'terminal', chosen: true, switching: null });
    await tick(10);
    assert.equal(chief.els.back.textContent, 'Back to the conversation');

    w.notes.length = 0;
    w.answer = { ok: false, reason: 'draft', message: 'There is an unsent message in the Chief\'s terminal.' };
    click(chief.els.back);
    await tick(10);
    assert.match(w.notes.join(), /unsent message/);
  } finally { restore(); }
});

test('once the Chief is back in the conversation its closed terminal is not opened again; a shell that just exited is', async () => {
  const { path, id, restore } = await openProject({ ok: false, nothingToResume: true });
  const opened = [];
  const { createTerminal } = manager;
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms === 300 ? 1 : ms, ...rest);
  manager.createTerminal = async (o) => { opened.push(o.projectPath); w.terminals.set(`${id}-again`, terminal({ lead: true, projectPath: o.projectPath })); return `${id}-again`; };
  try {
    w.terminals.delete(id);
    emit(IPC.TERMINAL_DESTROYED, { terminalId: id }); // `exit` typed in its shell
    await tick(40);
    assert.deepEqual(opened, [path], 'the Chief is never simply gone while it runs in a terminal');
    assert.ok(w.sent.some(([ch, p]) => ch === IPC.LEAD_STOP && p.terminalId === id));

    manager.activeTerminalId = `${id}-again`;
    chiefLane.setSurface('terminals');
    says(path, { kind: 'chat', chosen: true, moved: true }); // the switch back; main closes the terminal
    w.terminals.delete(`${id}-again`);
    emit(IPC.TERMINAL_DESTROYED, { terminalId: `${id}-again` });
    await tick(40);
    assert.deepEqual(opened, [path], 'nothing new is opened for a conversation');
  } finally {
    manager.createTerminal = createTerminal;
    global.setTimeout = realSetTimeout;
    chiefLane.setSurface(null);
    restore();
  }
});

test('the default kind from Frame Settings moves a Chief nobody chose a kind for when it is opened, once; a chosen one stays', async () => {
  const asked = [];
  w.chief = (r) => { if (r.method !== 'switch') return []; asked.push([r.projectPath, r.kind]); return { ok: false, reason: 'busy', message: 'Something is already running in the Chief terminal.' }; };
  says('/default-a', { kind: 'chat', chosen: false, status: 'idle' });
  says('/default-b', { kind: 'chat', chosen: true, status: 'idle' });

  await chiefLane.openChief('/default-a', 'local');
  assert.deepEqual(asked, [], 'the default is a conversation');
  w.settings = { 'chief-default-kind': 'terminal' };
  await chiefLane.openChief('/default-b', 'local');
  assert.deepEqual(asked, [], 'a Chief with its own choice keeps it');
  await chiefLane.openChief('/default-a', 'local');
  assert.deepEqual(asked, [['/default-a', 'terminal']]);
  assert.match(w.notes.join(), /stays a conversation for now/);
  assert.equal(w.panels.at(-1), 'chief', 'and its screen opens as before');
  await chiefLane.openChief('/default-a', 'local');
  assert.equal(asked.length, 1, 'not asked again in this window');
});

// ─── The machine note on a prompt to a server workspace (server-memory-and-test-load) ───

const NOTE = 'Machine note from Frame Server: this machine has 4 CPU cores and 7.6 GB of memory.';
const SERVER_LANE = 'srv-k1.ab12cd-7';

/** Dispatch `prompt` to a lane where an agent already runs; returns what was typed there. */
async function dispatched(id, state, prompt = 'Work on this task: fix it.') {
  w.terminals.set(id, terminal(state));
  w.lanes[id] = { agentName: 'claude' };
  const typed = [];
  const bridge = window.terminalSendPromptThenEnter;
  window.terminalSendPromptThenEnter = (text, target) => typed.push([target, text]);
  try {
    const res = await agentDispatch.dispatch({ terminalId: id, prompt });
    assert.equal(res.success, true, res.error);
  } finally {
    window.terminalSendPromptThenEnter = bridge;
  }
  return typed;
}
const asked = () => w.invoked.filter(([ch]) => ch === IPC.WORKSPACE_MACHINE_NOTE).map(([, p]) => p);

test('a prompt dispatched to a lane of a server workspace carries that server\'s machine note', async () => {
  w.noteReply = { note: NOTE };
  const typed = await dispatched(SERVER_LANE, { workspaceId: 'ws-sage' });
  assert.deepEqual(typed, [[SERVER_LANE, `Work on this task: fix it. ${NOTE}`]]);
  assert.deepEqual(asked(), [{ id: 'ws-sage' }], 'asked for that lane\'s workspace');
});

test('a prompt dispatched on the Mac is unchanged, and no server is asked', async () => {
  w.noteReply = { note: NOTE };
  assert.deepEqual(await dispatched('term-7', { workspaceId: 'main' }), [['term-7', 'Work on this task: fix it.']]);
  assert.deepEqual(await dispatched('term-8', { workspaceId: 'ws-local' }), [['term-8', 'Work on this task: fix it.']], 'a local workspace too');
  assert.deepEqual(asked(), []);
});

test('a server lane outside a workspace gets no note', async () => {
  w.noteReply = { note: NOTE };
  assert.deepEqual(await dispatched('srv-k1.ab12cd-8', { workspaceId: 'main' }), [['srv-k1.ab12cd-8', 'Work on this task: fix it.']]);
  assert.deepEqual(await dispatched('srv-k1.ab12cd-9', { workspaceId: null, home: true }), [['srv-k1.ab12cd-9', 'Work on this task: fix it.']]);
  assert.deepEqual(asked(), []);
});

test('no note to give — an older server, one that is down, a failed call — never costs the prompt', async () => {
  w.noteReply = { note: null };
  assert.deepEqual(await dispatched(SERVER_LANE, { workspaceId: 'ws-sage' }), [[SERVER_LANE, 'Work on this task: fix it.']]);
  w.noteReply = { error: 'boom' };
  assert.deepEqual(await dispatched(SERVER_LANE, { workspaceId: 'ws-sage' }), [[SERVER_LANE, 'Work on this task: fix it.']]);
  w.noteError = 'ipc is gone';
  try {
    assert.deepEqual(await dispatched(SERVER_LANE, { workspaceId: 'ws-sage' }), [[SERVER_LANE, 'Work on this task: fix it.']]);
  } finally {
    w.noteError = null;
  }
});
