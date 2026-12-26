/**
 * chiefChatHost — the Chief as a conversation, one per project on a machine
 * (chief-chat-screen T03).
 *
 * It joins two machine-neutral hosts and adds no rule of its own:
 *
 *   window ─▶ chiefChatHost ─▶ agentSessionHost ─▶ claude -p   (words in and out)
 *                  └─ tool calls ─▶ leadHost                    (what a Chief may do)
 *
 * The desktop (leadManager.js) and Frame Server (server/lead.js) each build
 * one. The first message starts the Chief; nothing runs before it. A message
 * written while it works waits here, where it can be taken back, and goes out
 * when the turn ends — before any note of Frame's. Stopping pauses: cards
 * already waiting stay valid, notes wait until the user writes again.
 *
 * chief-chats.json keeps which session a project's conversation is; its
 * events are in the session layer's own log, with the decisions among them.
 * Clearing the context begins a new session with the next message. The one
 * before it stays in the list (`earlier`), so a window can still show what was
 * said; the Chief gets none of it (chief-tab-and-clear-context).
 *
 * A Chief has a kind (chief-kind-switch): this conversation, or the same
 * Claude session run interactively in the project's Chief terminal, where
 * Claude's Remote Control reaches it. `switchKind` moves it, on the desktop
 * and on a server alike, through the machine's `terminal` adapter:
 *
 *   to a terminal:  wait for the turn's end → stop `claude -p` → open the
 *                   Chief terminal → leadHost moves the Chief (cards, notes
 *                   and mode stay) → type its resume command → check that it
 *                   came up, else move back → tell it where it now runs
 *   back:           at its prompt, no draft → read its session id → `/exit`
 *                   → leadHost moves the Chief back → close the terminal; the
 *                   next message resumes with a note in front
 *
 * Never two processes on one session, and never two Chiefs for a project.
 * While the kind is terminal the conversation takes no message.
 */

const crypto = require('crypto');
const core = require('../shared/chiefChat');
const K = require('../shared/chiefKind');
const { isSessionId } = require('../shared/agentSessionCore');
const fsSafe = require('./fsSafe');

const CLEAR_REASON = 'The context was cleared.';
const CLOSE_REASON = 'Frame closed.';
const IN_TERMINAL = 'The Chief runs in a terminal now. Write to it there, or bring it back to the conversation.';

/**
 * How long a switch waits. `startMs` / `settleMs`: the resumed CLI is in
 * front within the first and still there after the second (the rule
 * server/restore.js uses). `exitMs`: for `/exit` to leave the shell behind.
 */
const TIMING = Object.freeze({ pollMs: 100, leavePollMs: 1000, startMs: 8000, settleMs: 3000, exitMs: 15000, keyGapMs: 150 });

/**
 * @param {object} o
 * @param {string} o.machine      this machine's key, as leadHost's
 * @param {object} o.sessions     the agent session host (or the desktop's service over it)
 * @param {object} o.lead         the Chief's host (leadHost)
 * @param {string} o.storeFile    chief-chats.json
 * @param {Function} o.emit       (name, payload): 'event' { projectPath, event } · 'state' { projectPath, state }
 * @param {object} [o.terminal]   this machine's Chief terminal; without it the kind cannot change:
 *   find(projectPath) → id | null     the project's Chief terminal
 *   open(projectPath) → Promise<id>   find, else create
 *   shellReady(id) → Promise          at its prompt, or waited long enough
 *   status(id) → { status, agent }
 *   write(id, data)
 *   session(id) → Promise<{ sessionId, transcriptPath? } | null>   the conversation running there
 *   started(id, projectPath, session | null) · stopped(id)         kept for a restore
 *   close(id)
 * @param {object} [o.timing]     overrides of TIMING, for tests
 * @param {object} [o.logger]
 */
function createChiefChatHost({ machine, sessions, lead, storeFile, emit, terminal = null, timing = {}, logger = null, now = () => Date.now() } = {}) {
  const T = { ...TIMING, ...timing };
  const sleep = (ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); if (t.unref) t.unref(); });
  const log = (lvl, msg) => { try { logger && logger[lvl] && logger[lvl]('chief', msg); } catch (_) { /* best effort */ } };
  const tell = (name, payload) => { try { emit(name, payload); } catch (e) { log('warn', `chief ${name} not delivered: ${e.message}`); } };
  const iso = () => new Date(now()).toISOString();
  const fail = (reason, message) => ({ ok: false, reason, message });

  let store = core.normalizeStore(null);
  const rooms = new Map(); // projectPath → room
  let closed = false;

  /** One project's conversation in this run. The session itself lives in the session layer. */
  function roomOf(projectPath) {
    let room = rooms.get(projectPath);
    if (!room) {
      const chat = store.chats[projectPath] || {};
      room = {
        projectPath,
        chiefId: core.chiefIdFor(projectPath, machine),
        sessionId: chat.sessionId || null,
        startedAt: chat.startedAt || null,
        roleKey: chat.roleKey || null,
        held: chat.held || [],
        earlier: chat.earlier || [], // sessions before each clear, oldest first
        kind: K.normalize(chat.kind),
        chosen: !!K.chosen(chat.kind), // somebody picked a kind; else the default applies
        since: chat.since || null,    // in a terminal since then
        moved: chat.moved === true,   // back from a terminal: the next message says so
        switching: null,              // the kind a switch is on its way to
        moving: false,                // the switch itself runs: nothing else may begin
        starting: false,
        stopWanted: false,  // Stop was pressed while it was starting
        paused: true,       // until the user writes in this run
        registered: false,
        error: null,        // { reason, message } of the last failure, until the next message
        requests: new Map() // requestId → the CLI's own permission or question, still open
      };
      rooms.set(projectPath, room);
    }
    return room;
  }

  function save(room) {
    store = core.withChat(store, room.projectPath, {
      sessionId: room.sessionId, startedAt: room.startedAt, roleKey: room.roleKey, held: room.held, earlier: room.earlier,
      ...(room.chosen ? { kind: room.kind, since: room.since, moved: room.moved } : {})
    });
    try {
      fsSafe.writeFileAtomic(storeFile, `${JSON.stringify(store, null, 2)}\n`);
    } catch (e) {
      log('warn', `could not write ${storeFile}: ${e.message}`);
    }
  }

  /** The session behind a room, or null: none yet, or one the session layer has pruned. */
  function sessionOf(room) {
    return room.sessionId ? sessions.get(room.sessionId) : null;
  }

  function statusOf(room) {
    if (room.starting) return 'starting';
    const s = sessionOf(room);
    if (!s) return 'none';
    if (!s.running) return 'stopped';
    return s.status === 'working' ? 'working' : 'idle';
  }

  function stateOf(room) {
    return {
      status: statusOf(room),
      sessionId: room.sessionId,
      chiefId: room.chiefId,
      held: room.held,
      requests: [...room.requests.values()],
      error: room.error,
      kind: room.kind,
      chosen: room.chosen,
      switching: room.switching
    };
  }

  function changed(room) {
    tell('state', { projectPath: room.projectPath, state: stateOf(room) });
  }

  function setHeld(room, held) {
    room.held = held;
    save(room);
    changed(room);
  }

  // ─── the Chief's place in leadHost ─────────────────────────

  /** `from`: the id of this project's terminal Chief, which becomes the conversation's (leadHost moves it). */
  function register(room, from = null) {
    if (room.registered) return;
    lead.registerChat({
      chiefId: room.chiefId,
      projectPath: room.projectPath,
      from,
      inbox: {
        ready: () => !closed && !room.paused && !room.held.length && statusOf(room) === 'idle',
        deliver: (text) => {
          const r = sessions.send(room.sessionId, text, { origin: 'note' });
          return r.ok;
        }
      }
    });
    room.registered = true;
  }

  /** Its cards are cancelled with `reason`, which the conversation keeps. */
  function unregister(room, reason) {
    if (!room.registered) return;
    lead.stopChief(room.chiefId, { reason });
    room.registered = false;
  }

  /** An approval of one of these Chiefs ended: the conversation keeps a line of it (T7). */
  function approvalSettled(chief, record) {
    const room = chief && [...rooms.values()].find((r) => r.chiefId === chief.chiefId);
    if (!room || !room.sessionId) return;
    const { id, action, target, summary, payload, status, text, reason, at } = record;
    sessions.annotate(room.sessionId, 'decision', { id, action, target, summary, payload, verdict: status, askedAt: at, ...(text ? { text } : {}), ...(reason ? { reason } : {}) });
  }

  // ─── the session's events ──────────────────────────────────

  /** The room an event belongs to. A session that is just starting is known by its folder: its first message comes before `start` returns. */
  function roomOfEvent({ sessionId, type }) {
    for (const room of rooms.values()) if (room.sessionId === sessionId) return room;
    if (type !== 'user') return null;
    const s = sessions.get(sessionId);
    const room = s && rooms.get(s.folder);
    if (!room || !room.starting || room.sessionId) return null;
    adopt(room, sessionId);
    return room;
  }

  function adopt(room, sessionId) {
    room.sessionId = sessionId;
    room.startedAt = iso();
    room.roleKey = core.roleKey(roleText(room));
    save(room);
  }

  function roleText(room) {
    return lead.instructions(room.projectPath, { chat: true });
  }

  const unsubscribe = sessions.subscribe(core.HOST, (event) => {
    const room = roomOfEvent(event);
    if (!room) return; // one from before the context was cleared
    switch (event.type) {
      case 'user':
        room.error = null;
        break;
      case 'permission':
      case 'question':
        room.requests.set(event.requestId, event);
        break;
      case 'answer':
        room.requests.delete(event.requestId);
        break;
      case 'error':
        room.error = { reason: event.reason, message: event.message };
        break;
      case 'stopped':
        room.requests.clear();
        // A switch that waited for the turn: it ended this way.
        if (room.switching === K.KINDS.TERMINAL && !room.moving) setImmediate(() => switchWaited(room));
        break;
      case 'tool_call':
        runTool(room, event);
        break;
      case 'turn_end':
        // A switch that waited goes first; what the user wrote keeps waiting
        // and goes out with the first message after the Chief is back.
        if (room.switching === K.KINDS.TERMINAL) setImmediate(() => switchWaited(room));
        // The next turn begins after everyone has seen this one end.
        else if (room.held.length) setImmediate(() => sendHeld(room));
        break;
      default:
        break;
    }
    tell('event', { projectPath: room.projectPath, event: core.trimEvent(event) });
    if (['user', 'started', 'resumed', 'turn_end', 'stopped', 'error', 'permission', 'question', 'answer'].includes(event.type)) changed(room);
  });

  function runTool(room, { sessionId, requestId, name, input }) {
    const open = () => {
      const s = sessions.get(sessionId);
      return !!(s && s.pending.some((p) => p.requestId === requestId));
    };
    lead.callTool(room.chiefId, name, input, { gone: () => !open() })
      .then((r) => sessions.answerToolCall(sessionId, requestId, r.ok ? { result: r.result } : { error: r.message }))
      .catch((e) => {
        log('warn', `chief tool ${name}: ${e.message}`);
        sessions.answerToolCall(sessionId, requestId, { error: e.message });
      });
  }

  /** The turn ended with messages waiting: they are the next one. Left waiting when the session cannot take them (stopped, signed out). */
  function sendHeld(room) {
    if (closed || room.paused || room.error || room.switching || room.kind !== K.KINDS.CHAT || statusOf(room) !== 'idle') return;
    const next = core.drain(room.held);
    if (!next) return;
    const r = sessions.send(room.sessionId, next.text, { origin: next.origin });
    if (r.ok) setHeld(room, next.held);
  }

  // ─── the API ───────────────────────────────────────────────

  function settings(projectPath, patch = {}) {
    if (patch.mode !== undefined) lead.setMode(projectPath, patch.mode);
    if (patch.notes !== undefined) lead.setNotes(projectPath, !!patch.notes);
    return { mode: lead.getMode(projectPath), notes: lead.getNotes(projectPath) };
  }

  /** The Chief at a glance: what the sidebar needs. */
  function summary(projectPath) {
    const room = roomOf(projectPath);
    return { state: stateOf(room), ...settings(projectPath), pending: lead.pending(leadIdOf(room)) };
  }

  /** Everything a window needs to draw the conversation. */
  function open(projectPath) {
    const room = roomOf(projectPath);
    const earlier = room.earlier.filter((id) => sessions.get(id)).map((sessionId) => ({ sessionId, read: () => sessions.events(sessionId) }));
    return { ...summary(projectPath), ...core.trimChain(sessionOf(room) ? sessions.events(room.sessionId) : [], earlier) };
  }

  function state(projectPath) {
    return stateOf(roomOf(projectPath));
  }

  /**
   * One message. The first one starts the Chief, one after a stop or a
   * restart of Frame continues the conversation, one written while it works
   * waits (`held`). With messages still waiting in a stopped conversation
   * they go out first, together with this one; `text` may then be empty.
   */
  async function send(projectPath, text, { origin = null } = {}) {
    const message = typeof text === 'string' ? text.trim() : '';
    const room = roomOf(projectPath);
    if (room.kind === K.KINDS.TERMINAL || room.moving) return fail('terminal', room.moving ? SWITCHING : IN_TERMINAL);
    if (!message && !room.held.length) return fail('empty', 'Write a message first.');
    if (message.length > core.MAX_MESSAGE) return fail('tooLong', 'This message is too long to send at once.');
    const status = statusOf(room);
    const item = message ? { id: crypto.randomBytes(6).toString('hex'), text: message, at: iso(), ...(origin ? { origin } : {}) } : null;
    if (status === 'working' || status === 'starting') {
      if (item) setHeld(room, core.hold(room.held, item));
      return { ok: true, held: true };
    }
    const before = room.held;
    const next = core.drain(item ? core.hold(before, item) : before);
    room.held = next.held;
    const r = await deliver(room, next.text, next.origin, status);
    if (!r.ok) {
      // Nothing went out: what waited waits on, the new message returns to the box it came from.
      setHeld(room, [...before, ...room.held.filter((m) => !before.includes(m) && m !== item)]);
      return r;
    }
    save(room);
    changed(room);
    if (room.stopWanted) await stop(projectPath);
    return { ok: true };
  }

  async function deliver(room, text, origin, status) {
    room.error = null;
    room.paused = false;
    room.stopWanted = false;
    if (status === 'idle') return sessions.send(room.sessionId, text, { origin });
    room.starting = true;
    changed(room);
    let r;
    try {
      register(room);
      r = status === 'none' ? await begin(room, text, origin) : await resume(room, text, origin);
    } catch (e) {
      log('error', `the Chief did not start for ${room.projectPath}: ${e.message}`);
      r = fail('failed', 'The Chief could not start.');
    }
    room.starting = false;
    if (!r.ok) {
      room.error = { reason: r.reason, message: r.message };
      room.paused = true;
      if (status === 'none') unregister(room, 'The Chief did not start.');
    }
    return r;
  }

  async function begin(room, text, origin) {
    room.sessionId = null;
    const r = await sessions.start({
      host: core.HOST, folder: room.projectPath, prompt: text, origin,
      tools: lead.toolDefinitions(), policy: core.POLICY, instructions: roleText(room)
    });
    if (r.ok && !room.sessionId) adopt(room, r.sessionId);
    return r;
  }

  async function resume(room, text, origin) {
    const r = await sessions.resume(room.sessionId, { tools: lead.toolDefinitions(), policy: core.POLICY });
    if (!r.ok) return r;
    const role = roleText(room);
    // Back from a terminal: where it runs again, with this screen's role text, which the terminal's session never had.
    const sent = sessions.send(room.sessionId, text, { origin, preface: room.moved ? K.chatPreface(role) : core.prefaceFor(room.roleKey, role) });
    if (sent.ok) Object.assign(room, { roleKey: core.roleKey(role), moved: false });
    return sent;
  }

  /** Take a waiting message back, to change it or not to send it: `{ ok, text }`. */
  function takeBack(projectPath, heldId) {
    const room = roomOf(projectPath);
    const { held, message } = core.takeBack(room.held, heldId);
    if (!message) return fail('sent', 'That message has already gone out.');
    setHeld(room, held);
    return { ok: true, text: message.origin ? '' : message.text };
  }

  /** End the turn. The process goes; the conversation, its cards and what waits stay. */
  async function stop(projectPath) {
    const room = roomOf(projectPath);
    if (room.kind === K.KINDS.TERMINAL) return { ok: true }; // its turns are stopped in its terminal
    room.paused = true;
    room.stopWanted = room.starting;
    if (room.starting) return { ok: true }; // it ends as soon as it runs
    const r = room.sessionId ? await sessions.stop(room.sessionId) : { ok: true };
    changed(room);
    return r;
  }

  /**
   * Clear the context: the next message starts a new session, which knows
   * nothing of this one. Its log ends with `cleared` and stays readable until
   * the session layer drops it; cards that waited are cancelled first, so
   * their lines come before it. What the user wrote and has not gone out stays.
   * (Called `fresh` since servers already installed know it by that name.)
   */
  async function fresh(projectPath) {
    const room = roomOf(projectPath);
    if (room.kind === K.KINDS.TERMINAL || room.moving) return fail('terminal', room.moving ? SWITCHING : IN_TERMINAL);
    if (room.starting) return fail('starting', 'The Chief is just starting. Try again in a moment.');
    room.paused = true;
    unregister(room, CLEAR_REASON);
    const { sessionId } = room;
    if (sessionOf(room)) {
      sessions.annotate(sessionId, 'cleared', {});
      room.earlier = [...room.earlier.filter((id) => sessions.get(id)), sessionId];
    }
    Object.assign(room, { sessionId: null, startedAt: null, roleKey: null, error: null });
    room.requests.clear();
    save(room);
    if (sessionId) await sessions.stop(sessionId);
    changed(room);
    return { ok: true };
  }

  /** The Start queue button: the user's instruction to work the queue, started if need be. */
  function queueStart(projectPath) {
    const room = roomOf(projectPath);
    if (room.kind === K.KINDS.TERMINAL || room.moving) return Promise.resolve(fail('terminal', room.moving ? SWITCHING : IN_TERMINAL));
    const prompt = lead.queuePrompt(projectPath);
    if (!prompt.ok) return Promise.resolve(fail('queue', prompt.reason));
    return send(projectPath, prompt.text, { origin: 'queue' });
  }

  /** The CLI's own question or permission request: `{ allow, message? }` or `{ answers }` (null: no answer). */
  function answer(projectPath, requestId, reply = {}) {
    const room = roomOf(projectPath);
    const request = room.requests.get(requestId);
    if (!request) return fail('gone', 'This was already answered, or the Chief stopped.');
    return request.type === 'question'
      ? sessions.answerQuestion(room.sessionId, requestId, reply.answers || null)
      : sessions.answerPermission(room.sessionId, requestId, { allow: !!reply.allow, message: reply.message });
  }

  // ─── the kind (chief-kind-switch) ──────────────────────────

  /** The id the Chief has in leadHost right now: its terminal's, or the conversation's. */
  function leadIdOf(room) {
    const id = room.kind === K.KINDS.TERMINAL && terminal ? terminal.find(room.projectPath) : null;
    return id || room.chiefId;
  }

  /** The terminal Chief leadHost has registered under `id`, if any. */
  function linked(room, id) {
    return lead.chiefsFor(room.projectPath).some((c) => c.chiefId === id && !c.chat);
  }

  function setKind(room, kind, patch = {}) {
    Object.assign(room, { kind, chosen: true, since: kind === K.KINDS.TERMINAL ? (room.since || iso()) : null, ...patch });
    save(room);
  }

  const waitUntil = async (pred, maxMs) => {
    const end = Date.now() + maxMs;
    while (!closed && Date.now() < end) {
      if (pred()) return true;
      await sleep(T.pollMs);
    }
    return !closed && pred();
  };

  const agentAt = (id) => {
    const s = terminal.status(id) || {};
    return s.status !== 'ended' && !!s.agent;
  };

  /** One switch at a time; whatever happens, the room is free again and windows hear how it ended. */
  async function moving(room, to, job) {
    room.moving = true;
    room.switching = to;
    changed(room);
    let r;
    try {
      r = await job();
    } catch (e) {
      log('error', `the Chief's switch failed for ${room.projectPath}: ${e.message}`);
      r = fail('failed', 'The switch did not work. The Chief is where it was.');
    }
    room.moving = false;
    room.switching = null;
    if (!r.ok) room.error = { reason: r.reason, message: r.message };
    changed(room);
    return r;
  }

  /** The conversation's process is gone; the same session goes on in the project's Chief terminal. */
  async function toTerminal(room) {
    room.paused = true;
    room.error = null;
    if (room.sessionId) await sessions.stop(room.sessionId); // never two processes on one session
    const id = await terminal.open(room.projectPath);
    if (!id) return fail('noTerminal', 'The Chief terminal could not be opened.');
    if (!sessionOf(room)) {
      // Nothing was said yet: the terminal offers its own start.
      setKind(room, K.KINDS.TERMINAL);
      return { ok: true, kind: room.kind };
    }
    await terminal.shellReady(id);
    if (agentAt(id)) return fail('busy', 'Something is already running in the Chief terminal. Exit it, then try again.');
    const { command } = await lead.startChief({ chiefId: id, projectPath: room.projectPath, resumeSessionId: room.sessionId, from: room.registered ? room.chiefId : null });
    room.registered = false; // the Chief is the terminal's now
    terminal.write(id, `${command}\r`);
    terminal.started(id, room.projectPath, { tool: 'claude', sessionId: room.sessionId });
    setKind(room, K.KINDS.TERMINAL, { since: iso() });
    changed(room);

    const up = await waitUntil(() => agentAt(id), T.startMs) && (await sleep(T.settleMs), agentAt(id));
    if (!up) {
      // The user asked to continue a conversation, not to lose it: it goes on here, cards and all.
      if (linked(room, id)) register(room, id);
      terminal.stopped(id);
      terminal.close(id);
      setKind(room, K.KINDS.CHAT);
      return fail('resume', 'The conversation did not come up in the terminal, so it continues here.');
    }
    lead.tell(id, K.terminalNote());
    return { ok: true, kind: room.kind };
  }

  /** `/exit` at the terminal Chief's prompt; the same session goes on in the conversation with the next message. */
  async function toChat(room, id, running) {
    let session = null;
    if (id) {
      try { session = await terminal.session(id); } catch (_) { session = null; }
      if (session && !isSessionId(session.sessionId)) session = null;
    }
    if (running) {
      if (!session) return fail('session', 'Frame cannot tell which conversation runs in the Chief terminal, so it stays there.');
      terminal.write(id, K.EXIT_COMMAND);
      await sleep(T.keyGapMs);
      terminal.write(id, '\r');
      if (!await waitUntil(() => !agentAt(id), T.exitMs)) return fail('exit', 'The Chief did not exit. Type /exit in its terminal, then try again.');
    }
    if (session && session.sessionId !== room.sessionId) {
      // It began in the terminal, or was cleared there: the conversation continues that one.
      const taken = sessions.adopt({ host: core.HOST, folder: room.projectPath, sessionId: session.sessionId, tools: lead.toolDefinitions(), policy: core.POLICY, instructions: roleText(room) });
      if (!taken.ok) return fail(taken.reason, taken.message);
      if (sessionOf(room)) {
        sessions.annotate(room.sessionId, 'cleared', {});
        room.earlier = [...room.earlier.filter((e) => sessions.get(e)), room.sessionId];
      }
      Object.assign(room, { sessionId: session.sessionId, startedAt: iso(), roleKey: null });
    }
    const from = room.since;
    room.paused = true; // notes wait until the user writes here
    if (id && linked(room, id)) {
      if (room.sessionId) register(room, id);
      else lead.stopChief(id, { reason: 'The Chief went back to the conversation.' });
    }
    if (id) {
      terminal.stopped(id);
      terminal.close(id);
    }
    if (sessionOf(room)) sessions.annotate(room.sessionId, 'terminal', { from, to: iso() });
    setKind(room, K.KINDS.CHAT, { moved: !!room.sessionId, error: null });
    return { ok: true, kind: room.kind };
  }

  /** What stands between a terminal Chief and the conversation right now. */
  async function leaving(room) {
    const id = terminal.find(room.projectPath);
    if (!id) return { id: null, act: 'go', running: false };
    const s = terminal.status(id) || {};
    const at = K.leaveTerminal({ status: s.status, agent: s.agent, linked: linked(room, id), draft: false });
    if (at.act !== 'go' || !at.running) return { id, ...at };
    return { id, ...K.leaveTerminal({ status: s.status, agent: s.agent, linked: true, draft: await lead.hasDraft(id) }) };
  }

  /** The switch back waits for the terminal Chief's turn to end, looking once a second. */
  async function leaveWhenReady(room) {
    while (!closed && room.switching === K.KINDS.CHAT && !room.moving) {
      await sleep(T.leavePollMs);
      if (closed || room.switching !== K.KINDS.CHAT || room.moving) return;
      const at = await leaving(room);
      if (room.switching !== K.KINDS.CHAT || room.moving) return; // taken back meanwhile
      if (at.act === 'wait') continue;
      if (at.act === 'refuse') {
        room.switching = null;
        room.error = { reason: at.reason, message: at.message };
        changed(room);
        return;
      }
      await moving(room, K.KINDS.CHAT, () => toChat(room, at.id, at.running));
      return;
    }
  }

  /** The turn a switch to the terminal waited for has ended. */
  function switchWaited(room) {
    if (closed || room.moving || room.switching !== K.KINDS.TERMINAL) return;
    if (['working', 'starting'].includes(statusOf(room))) return; // another turn began; its end comes
    moving(room, K.KINDS.TERMINAL, () => toTerminal(room));
  }

  const SWITCHING = 'The Chief is switching right now. Try again in a moment.';

  function kind(projectPath) {
    return roomOf(projectPath).kind;
  }

  /** The switch itself runs right now: whoever sees its terminal's CLI come or go leaves the Chief alone. */
  function isMoving(projectPath) {
    const room = rooms.get(projectPath);
    return !!(room && room.moving);
  }

  /**
   * Run the Chief as the other kind, on the same Claude session.
   * → `{ ok, kind }` done · `{ ok, waiting }` it happens when the turn ends ·
   * `{ ok, cancelled }` a waiting switch was taken back (asking for the kind
   * the Chief has now) · `{ ok: false, reason, message }`, the kind unchanged.
   */
  async function switchKind(projectPath, to) {
    const want = K.chosen(to);
    if (!want) return fail('badRequest', 'A Chief is a conversation or runs in a terminal.');
    const room = roomOf(projectPath);
    if (room.moving) return fail('switching', SWITCHING);
    if (room.switching) {
      if (want === room.switching) return { ok: true, waiting: true };
      room.switching = null; // asked for what it is: the waiting switch is off
      changed(room);
      return { ok: true, cancelled: true };
    }
    if (want === room.kind) {
      if (!room.chosen) setKind(room, room.kind); // a choice now: the default no longer moves it
      changed(room);
      return { ok: true, kind: room.kind };
    }
    if (!terminal) return fail('unavailable', 'This machine cannot run the Chief in a terminal.');
    if (want === K.KINDS.TERMINAL) {
      if (['working', 'starting'].includes(statusOf(room))) {
        room.switching = want;
        changed(room);
        return { ok: true, waiting: true };
      }
      return moving(room, want, () => toTerminal(room));
    }
    const at = await leaving(room);
    if (room.moving || room.switching) return fail('switching', SWITCHING);
    if (at.act === 'refuse') return fail(at.reason, at.message);
    if (at.act === 'wait') {
      room.switching = want;
      changed(room);
      leaveWhenReady(room).catch((e) => log('warn', `the switch back did not run: ${e.message}`));
      return { ok: true, waiting: true };
    }
    return moving(room, want, () => toChat(room, at.id, at.running));
  }

  /** The project left Frame on this machine: its Chief ends. The conversation stays and continues if the project returns. */
  async function leave(projectPath) {
    const room = rooms.get(projectPath);
    if (!room) return;
    room.switching = null;
    await stop(projectPath);
    unregister(room, 'The project was removed from Frame.');
  }

  /** Quit, before the session layer and leadHost close: cards end with a reason the conversation keeps. */
  function close() {
    if (closed) return;
    closed = true;
    for (const room of rooms.values()) unregister(room, CLOSE_REASON);
    unsubscribe();
  }

  {
    const { data, error } = fsSafe.readJsonWithRecovery(storeFile);
    if (error) log('warn', `could not read ${storeFile}`);
    store = core.normalizeStore(data);
  }

  return {
    summary, open, state, send, takeBack, stop, fresh, queueStart, answer, settings, leave, close, approvalSettled, kind, switchKind, moving: isMoving,
    readPrompt: (projectPath, terminalId) => lead.readPromptFor(projectPath, terminalId),
    answerPrompt: (projectPath, terminalId, reply) => lead.answerFor(projectPath, terminalId, reply)
  };
}

module.exports = { createChiefChatHost };
