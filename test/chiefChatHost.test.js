/**
 * chiefChatHost — the Chief as a conversation, end to end (chief-chat-screen T03).
 *
 * The real leadHost and the real agent session host, with stub terminals and
 * test/fixtures/fake-claude.js as the CLI. Every test has its own folders
 * under the system temp dir and closes its hosts.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAgentSessionHost } = require('../src/main/agentSessionHost');
const { createLeadHost } = require('../src/main/leadHost');
const { createChiefChatHost } = require('../src/main/chiefChatHost');

const FAKE = path.join(__dirname, 'fixtures/fake-claude.js');
const FAST = { pollMs: 10, notePollMs: 20, noteBatchMs: 40, pasteSettleMs: 1, nextSendMaxMs: 20, draftRecheckMs: 20 };
const SWITCH = { pollMs: 10, leavePollMs: 30, startMs: 400, settleMs: 40, exitMs: 300, keyGapMs: 1 };
const CHIEF_TERMINAL = 'chief-term';

/**
 * `term`: how the project's Chief terminal behaves (chief-kind-switch).
 * `resumes` / `exits`: whether the typed resume command and `/exit` work;
 * `session`: what Frame reads as the conversation running there (null: the
 * one the resume command named).
 */
function setup({ env = {}, terms = {}, queueItems = null, term = {}, withTerminal = true } = {}) {
  Object.assign(term, { resumes: true, exits: true, session: undefined, started: [], stopped: [], closed: [], ...term });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fcc-'));
  const P = path.join(root, 'project');
  const fakeDir = path.join(root, 'fake');
  for (const d of [P, fakeDir]) fs.mkdirSync(d);
  const writes = [];
  const extra = { role: '' };
  const open = [];
  /** Everything written to a terminal; the Chief terminal answers as a shell and a CLI would. */
  const typed = (id, data) => {
    writes.push([id, data]);
    const t = terms[id];
    if (!t || !t.lead) return;
    const resumed = /^claude --resume (\S+) /.exec(data);
    if (resumed && term.resumes) Object.assign(t, { agent: 'claude', status: 'ready', runs: resumed[1], line: '' });
    else if (data === '\r') { if (t.line === '/exit' && term.exits) Object.assign(t, { agent: null, status: 'ready' }); t.line = ''; }
    else if (t.agent) t.line = data;
  };
  const terminal = {
    find: () => (terms[CHIEF_TERMINAL] ? CHIEF_TERMINAL : null),
    open: async () => { if (!terms[CHIEF_TERMINAL]) terms[CHIEF_TERMINAL] = { status: 'ready', agent: null, lead: true }; return CHIEF_TERMINAL; },
    shellReady: async () => {},
    status: (id) => (terms[id] ? { status: terms[id].status, agent: terms[id].agent || null } : { status: 'ended', agent: null }),
    write: typed,
    session: async (id) => (term.session !== undefined ? term.session : (terms[id] && terms[id].runs ? { sessionId: terms[id].runs } : null)),
    started: (id, projectPath, session) => term.started.push([id, projectPath, session]),
    stopped: (id) => term.stopped.push(id),
    close: (id) => { delete terms[id]; term.closed.push(id); }
  };
  const make = () => {
    const sessions = createAgentSessionHost({
      baseDir: path.join(root, 'sessions'), nodePath: process.execPath,
      command: { file: process.execPath, args: [FAKE] },
      env: () => ({ ...process.env, FAKE_CLAUDE_DIR: fakeDir, ...env })
    });
    let chats = null;
    const real = createLeadHost({
      machine: 'desktop', machineLabel: 'this Mac', homeDir: path.join(root, 'home'), timing: FAST,
      adapter: {
        listTerminals: () => Object.entries(terms).map(([id, t]) => ({ id, projectPath: P, workspace: 'main', cwd: P, name: t.name || null, ...(t.lead ? { lead: true } : {}) })),
        status: (id) => (terms[id] ? { status: terms[id].status, agent: terms[id].agent || null } : { status: 'ended', agent: null }),
        pasteMode: () => true, lastUserInputAt: () => null, readScreen: async (id) => (terms[id] && terms[id].screen) || '', transcriptFor: async () => null,
        write: (id, data) => typed(id, data), orchestrationIds: () => [],
        onApprovalSettled: (chief, rec) => chats.approvalSettled(chief, rec),
        ...(queueItems ? { queue: { load: () => ({ items: queueItems, parallel: 2 }), change: () => ({}) } } : {})
      }
    });
    const lead = { ...real, instructions: (p, o) => real.instructions(p, o) + extra.role };
    const states = [];
    const events = [];
    chats = createChiefChatHost({
      machine: 'desktop', sessions, lead, storeFile: path.join(root, 'chief-chats.json'),
      ...(withTerminal ? { terminal, timing: SWITCH } : {}),
      emit: (name, p) => (name === 'event' ? events.push(p.event) : states.push(p.state))
    });
    const close = () => { chats.close(); sessions.close(); real.close(); };
    open.push(close);
    return { sessions, lead, chats, states, events, close };
  };
  const cleanup = () => {
    for (const close of open) try { close(); } catch (_) { /* closed */ }
    fs.rmSync(root, { recursive: true, force: true });
  };
  const history = (id) => JSON.parse(fs.readFileSync(path.join(fakeDir, `${id}.history.json`), 'utf8'));
  const launches = (id) => JSON.parse(fs.readFileSync(path.join(fakeDir, `${id}.argv.json`), 'utf8'));
  const typedTo = (id) => writes.filter(([t, d]) => t === id && d !== '\r').map(([, d]) => d.replace(/\x1b\[20[01]~/g, '').replace(/\r$/, ''));
  return { ...make(), make, root, P, fakeDir, terms, term, writes, typedTo, extra, cleanup, history, launches };
}

async function until(pred, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = pred();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

const ends = (events) => events.filter((e) => e.type === 'turn_end').length;
const said = (events) => events.filter((e) => e.type === 'text').map((e) => e.text);
const decisions = (events) => events.filter((e) => e.type === 'host' && e.name === 'decision').map((e) => e.data);

test('nothing runs until the first message; it starts the Chief with its role, its tools and no file edits', async () => {
  const t = setup({ terms: { a: { status: 'ready', agent: 'claude', name: '1st Terminal' } } });
  try {
    const before = t.chats.open(t.P);
    assert.equal(before.state.status, 'none');
    assert.deepEqual([before.events, before.pending, before.mode, before.notes], [[], [], 'user-guided', true]);
    assert.deepEqual(t.sessions.list('chief'), []);

    assert.deepEqual(await t.chats.send(t.P, '  tool terminals_list {} '), { ok: true });
    await until(() => ends(t.events) === 1, 'the first turn');
    assert.match(said(t.events).at(-1), /"name":\s*"1st Terminal"/, 'it sees the project\'s terminals');
    const { state } = t.chats.open(t.P);
    assert.equal(state.status, 'idle');
    assert.ok(t.states.some((s) => s.status === 'starting') && t.states.some((s) => s.status === 'working'));
    const [argv] = t.launches(state.sessionId);
    assert.match(argv[argv.indexOf('--append-system-prompt') + 1], /^# Role: Chief[\s\S]*Chief screen/);
    const denied = argv.slice(argv.indexOf('--disallowedTools') + 1);
    for (const name of ['Write', 'Edit', 'NotebookEdit']) assert.ok(denied.includes(name), name);
    assert.ok(argv.includes('mcp__frame-session__terminal_send'));
    assert.equal(argv[argv.indexOf('--permission-mode') + 1], 'auto', 'it looks things up without asking, as in a terminal');
    assert.deepEqual(t.lead.chiefsFor(t.P).map((c) => [c.chat, c.link]), [[true, 'connected']]);
  } finally { t.cleanup(); }
});

test('messages written while it works wait, can be taken back, and go out together when the turn ends', async () => {
  const t = setup({ terms: { a: { status: 'working', agent: 'claude' } } });
  try {
    assert.deepEqual(await t.chats.send(t.P, 'tool terminal_wait {"id":"a","seconds":60}'), { ok: true });
    await until(() => t.events.some((e) => e.type === 'tool_call'), 'the wait to begin');
    for (const text of ['one', 'two', 'three']) assert.deepEqual(await t.chats.send(t.P, text), { ok: true, held: true });
    const { held } = t.chats.state(t.P);
    assert.deepEqual(held.map((m) => m.text), ['one', 'two', 'three']);
    assert.deepEqual(t.chats.takeBack(t.P, held[1].id), { ok: true, text: 'two' });
    assert.equal(t.chats.takeBack(t.P, held[1].id).reason, 'sent');
    t.terms.a.status = 'ready';
    await until(() => ends(t.events) === 2, 'the next turn');
    assert.equal(t.history(t.chats.state(t.P).sessionId).at(-1), 'one\n\nthree');
    assert.deepEqual(t.chats.state(t.P).held, []);
  } finally { t.cleanup(); }
});

test('a card: the decision is done, stays in the conversation, and a rejection tells the Chief why', async () => {
  const t = setup({ terms: { a: { status: 'ready', agent: 'claude', name: '1st Terminal' } } });
  try {
    await t.chats.send(t.P, 'tool terminal_send {"id":"a","text":"deploy"}');
    const card = await until(() => t.chats.open(t.P).pending[0], 'the card');
    assert.deepEqual([card.action, card.payload.text, card.payload.name], ['terminal_send', 'deploy', '1st Terminal']);
    t.lead.decide(card.id, { decision: 'rejected', reason: 'after the review' });
    await until(() => ends(t.events) === 1, 'the turn');
    assert.match(said(t.events).at(-1), /They say: after the review/);
    const [d] = decisions(t.chats.open(t.P).events);
    assert.deepEqual([d.verdict, d.reason, d.target, d.payload.text], ['rejected', 'after the review', 'a', 'deploy']);
    assert.ok(d.askedAt > 0);
    assert.deepEqual(t.writes, []);
  } finally { t.cleanup(); }
});

test('Stop ends the turn and pauses: the card stays valid, notes wait, and the next message continues the conversation', async () => {
  const t = setup({ terms: { a: { status: 'working', agent: 'claude' }, b: { status: 'ready', agent: 'claude' } } });
  try {
    await t.chats.send(t.P, 'tool terminal_send {"id":"b","text":"hi there"}');
    const card = await until(() => t.chats.open(t.P).pending[0], 'the card');
    await t.chats.send(t.P, 'and then this');
    assert.deepEqual(await t.chats.stop(t.P), { ok: true });
    assert.equal(t.chats.state(t.P).status, 'stopped');
    t.terms.a.status = 'ready'; // news, but the Chief is paused
    t.lead.decide(card.id, { decision: 'approved' });
    await until(() => t.writes.some(([id, d]) => id === 'b' && /hi there/.test(d)), 'the approved send');
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(t.chats.state(t.P).status, 'stopped', 'a note does not wake it');
    assert.deepEqual(t.chats.state(t.P).held.map((m) => m.text), ['and then this'], 'what waited still waits');

    const id = t.chats.state(t.P).sessionId;
    assert.deepEqual(await t.chats.send(t.P, ''), { ok: true }, 'an empty send lets the waiting one go');
    await until(() => t.history(id).length === 3, 'the note after the turn');
    assert.equal(t.chats.state(t.P).sessionId, id);
    assert.equal(t.history(id)[1], 'and then this', 'the user\'s message goes before Frame\'s note');
    assert.match(t.history(id)[2], /^\[Frame\] Terminal update/);
    const note = t.events.filter((e) => e.type === 'user').at(-1);
    assert.equal(note.origin, 'note');
    assert.equal((await t.chats.send(t.P, '  ')).reason, 'empty');
  } finally { t.cleanup(); }
});

test('after a restart the conversation is there with its decisions and waiting messages, and goes on with a changed role', async () => {
  const t = setup({ terms: { a: { status: 'ready', agent: 'claude' } } });
  try {
    await t.chats.send(t.P, 'tool terminal_send {"id":"a","text":"deploy"}');
    await until(() => t.chats.open(t.P).pending[0], 'the card');
    await t.chats.send(t.P, 'written before the quit');
    const id = t.chats.state(t.P).sessionId;
    t.close();

    t.extra.role = '\nOne more rule.';
    const next = t.make();
    const opened = next.chats.open(t.P);
    assert.deepEqual([opened.state.status, opened.state.sessionId], ['stopped', id]);
    const [d] = decisions(opened.events);
    assert.deepEqual([d.verdict, d.reason], ['cancelled', 'Frame closed.']);
    assert.deepEqual(opened.state.held.map((m) => m.text), ['written before the quit']);
    assert.deepEqual(next.sessions.list('chief').map((s) => s.running), [false], 'opening it runs nothing');

    assert.deepEqual(await next.chats.send(t.P, 'go on'), { ok: true });
    await until(() => ends(next.events) === 1, 'the resumed turn');
    const heard = t.history(id).at(-1);
    assert.match(heard, /role text[\s\S]*One more rule\.[\s\S]*written before the quit\n\ngo on$/);
    assert.equal(next.events.find((e) => e.type === 'user').text, 'written before the quit\n\ngo on', 'the log keeps only the user\'s words');
    await next.chats.send(t.P, 'again');
    await until(() => ends(next.events) === 2, 'the next turn');
    assert.equal(t.history(id).at(-1), 'again', 'the role goes along once');
  } finally { t.cleanup(); }
});

const types = (events) => events.map((e) => (e.type === 'host' ? e.name : e.type));

test('clearing the context: what was said stays readable and ends with the clear, the Chief goes on knowing none of it', async () => {
  const t = setup({ terms: { a: { status: 'ready', agent: 'claude' } } });
  try {
    await t.chats.send(t.P, 'tool terminal_send {"id":"a","text":"deploy"}');
    await until(() => t.chats.open(t.P).pending[0], 'the card');
    await t.chats.send(t.P, 'not sent yet');
    const old = t.chats.state(t.P).sessionId;
    assert.deepEqual(await t.chats.fresh(t.P), { ok: true });
    const opened = t.chats.open(t.P);
    assert.deepEqual([opened.state.status, opened.state.sessionId, opened.events, opened.pending], ['none', null, [], []]);
    assert.deepEqual(opened.state.held.map((m) => m.text), ['not sent yet'], 'the user\'s unsent message stays');
    assert.deepEqual([opened.earlier.map((e) => e.sessionId), opened.earlierCut], [[old], false]);
    const before = opened.earlier[0].events;
    assert.deepEqual(decisions(before).map((d) => [d.verdict, d.reason]), [['cancelled', 'The context was cleared.']]);
    assert.ok(types(before).indexOf('decision') < types(before).indexOf('cleared'));
    assert.deepEqual(types(t.events).filter((x) => ['decision', 'cleared'].includes(x)), ['decision', 'cleared'], 'an open window hears both');
    assert.equal(t.sessions.get(old).running, false);
    assert.deepEqual(t.writes, [], 'the agents were left alone');

    await t.chats.send(t.P, 'history');
    await until(() => ends(t.events) === 1, 'the new one');
    const now = t.chats.state(t.P).sessionId;
    assert.notEqual(now, old);
    assert.deepEqual(t.history(now), ['not sent yet\n\nhistory']);
    assert.ok(!t.launches(now)[0].includes('--resume'));
  } finally { t.cleanup(); }
});

test('each clear is its own, they are there after a restart, and one with nothing said adds none', async () => {
  const t = setup();
  try {
    assert.deepEqual(await t.chats.fresh(t.P), { ok: true });
    assert.deepEqual(t.chats.open(t.P).earlier, []);
    const ids = [];
    for (const [n, text] of ['one', 'two'].entries()) {
      await t.chats.send(t.P, text);
      await until(() => ends(t.events) === n + 1, text);
      ids.push(t.chats.state(t.P).sessionId);
      await t.chats.fresh(t.P);
      await t.chats.fresh(t.P); // nothing to clear
    }
    await t.chats.send(t.P, 'three');
    await until(() => ends(t.events) === 3, 'three');
    t.close();

    const again = t.make();
    const opened = again.chats.open(t.P);
    assert.deepEqual(opened.earlier.map((e) => e.sessionId), ids);
    for (const [n, text] of ['one', 'two'].entries()) {
      assert.equal(opened.earlier[n].events.find((e) => e.type === 'user').text, text);
      assert.equal(types(opened.earlier[n].events).filter((x) => x === 'cleared').length, 1);
    }
    assert.equal(opened.events.find((e) => e.type === 'user').text, 'three');
    await again.chats.send(t.P, 'four');
    await until(() => ends(again.events) === 1, 'four');
    assert.deepEqual(t.history(again.chats.state(t.P).sessionId), ['three', 'four'], 'only from the last clear on');
  } finally { t.cleanup(); }
});

test('a conversation from before this version is cleared like any other; a log that is gone is passed over', async () => {
  const t = setup();
  try {
    await t.chats.send(t.P, 'hello');
    await until(() => ends(t.events) === 1, 'the turn');
    const id = t.chats.state(t.P).sessionId;
    t.close();
    const file = path.join(t.root, 'chief-chats.json');
    const store = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(store.chats[t.P].earlier, undefined, 'the file is as it was');
    store.chats[t.P].earlier = ['00000000-0000-4000-8000-000000000000'];
    fs.writeFileSync(file, JSON.stringify(store));

    const again = t.make();
    assert.deepEqual(again.chats.open(t.P).earlier, []);
    await again.chats.fresh(t.P);
    assert.deepEqual(again.chats.open(t.P).earlier.map((e) => e.sessionId), [id]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).chats[t.P].earlier, [id], 'and leaves the list');
  } finally { t.cleanup(); }
});

test('a start that fails gives the message back with a sentence and leaves no conversation', async () => {
  const t = setup({ env: { FAKE_CLAUDE_AUTH: 'out' } });
  try {
    const r = await t.chats.send(t.P, 'hello');
    assert.deepEqual([r.ok, r.reason], [false, 'signedOut']);
    const s = t.chats.state(t.P);
    assert.deepEqual([s.status, s.held, s.error.reason], ['none', [], 'signedOut']);
    assert.deepEqual(t.lead.chiefsFor(t.P), []);
    assert.equal(fs.existsSync(path.join(t.root, 'chief-chats.json')) && Object.keys(JSON.parse(fs.readFileSync(path.join(t.root, 'chief-chats.json'), 'utf8')).chats).length, 0);
  } finally { t.cleanup(); }
});

test('a CLI that dies says so; what waited waits on, and the next message continues', async () => {
  const t = setup();
  try {
    await t.chats.send(t.P, 'hello');
    await until(() => ends(t.events) === 1, 'the first turn');
    const id = t.chats.state(t.P).sessionId;
    await t.chats.send(t.P, 'exit 3');
    await until(() => t.chats.state(t.P).status === 'stopped', 'the exit');
    assert.equal(t.chats.state(t.P).error.reason, 'exited');
    assert.deepEqual(await t.chats.send(t.P, 'are you there'), { ok: true });
    assert.equal(t.chats.state(t.P).error, null);
    await until(() => ends(t.events) === 2, 'the resumed turn');
    assert.equal(t.chats.state(t.P).sessionId, id);
  } finally { t.cleanup(); }
});

test('the CLI\'s own permission and question wait in the state until answered, or until it stops', async () => {
  const t = setup();
  try {
    await t.chats.send(t.P, 'ask');
    const [q] = await until(() => { const r = t.chats.state(t.P).requests; return r.length && r; }, 'the question');
    assert.deepEqual([q.type, q.questions[0].question], ['question', 'Which color?']);
    assert.equal(t.chats.answer(t.P, 'nope', {}).reason, 'gone');
    assert.deepEqual(t.chats.answer(t.P, q.requestId, { answers: { 'Which color?': 'Blue' } }), { ok: true });
    await until(() => ends(t.events) === 1, 'the answer');
    assert.equal(said(t.events).at(-1), 'you picked Blue');
    assert.deepEqual(t.chats.state(t.P).requests, []);

    await t.chats.send(t.P, 'write x.txt');
    const [p] = await until(() => { const r = t.chats.state(t.P).requests; return r.length && r; }, 'the permission');
    t.chats.answer(t.P, p.requestId, { allow: false, message: 'no files here' });
    await until(() => ends(t.events) === 2, 'the denial');
    assert.equal(fs.existsSync(path.join(t.P, 'x.txt')), false);

    await t.chats.send(t.P, 'ask');
    await until(() => t.chats.state(t.P).requests.length, 'the second question');
    await t.chats.stop(t.P);
    assert.deepEqual(t.chats.state(t.P).requests, []);
  } finally { t.cleanup(); }
});

test('Start queue is the user\'s instruction, marked as such, and starts the Chief; an empty queue says so', async () => {
  const t = setup({ queueItems: [{ id: 'q1', state: 'queued' }] });
  try {
    assert.deepEqual(await t.chats.queueStart(t.P), { ok: true });
    await until(() => ends(t.events) === 1, 'the turn');
    const first = t.events.find((e) => e.type === 'user');
    assert.equal(first.origin, 'queue');
    assert.match(first.text, /^Work the queue now/);
  } finally { t.cleanup(); }
  const none = setup({ queueItems: [] });
  try {
    const r = await none.chats.queueStart(none.P);
    assert.deepEqual([r.ok, r.message], [false, 'Nothing in this machine\'s queue to start.']);
    assert.equal(none.chats.state(none.P).status, 'none');
  } finally { none.cleanup(); }
});

test('Stop pressed while it starts ends it as soon as it runs; settings are the project\'s on this machine', async () => {
  const t = setup();
  try {
    const sending = t.chats.send(t.P, 'hang');
    assert.equal(t.chats.state(t.P).status, 'starting');
    assert.equal((await t.chats.fresh(t.P)).reason, 'starting');
    assert.deepEqual(await t.chats.stop(t.P), { ok: true });
    assert.deepEqual(await sending, { ok: true });
    assert.equal(t.chats.state(t.P).status, 'stopped');
    assert.deepEqual(t.chats.settings(t.P, { mode: 'full-auto', notes: false }), { mode: 'full-auto', notes: false });
    assert.equal(t.lead.getMode(t.P), 'full-auto');
    assert.deepEqual(t.chats.settings(t.P), { mode: 'full-auto', notes: false });
  } finally { t.cleanup(); }
});

// ─── the kind: a conversation, or the same session in a terminal (chief-kind-switch T04) ───

const kinds = (t) => t.lead.chiefsFor(t.P).map((c) => [c.chiefId, !!c.chat]);
const lines = (events) => events.filter((e) => e.type === 'host' && e.name === 'terminal').map((e) => e.data);

test('an idle conversation continues in a terminal on the same session, and comes back to it', async () => {
  const t = setup({ terms: { a: { status: 'ready', agent: 'claude', name: '1st Terminal' } } });
  try {
    assert.deepEqual([t.chats.state(t.P).kind, t.chats.state(t.P).chosen, t.chats.kind(t.P)], ['chat', false, 'chat'], 'nothing chosen: a conversation');
    await t.chats.send(t.P, 'tool terminal_send {"id":"a","text":"deploy","wait":0}');
    await until(() => ends(t.events) === 1, 'the first turn');
    const { sessionId, chiefId } = t.chats.state(t.P);
    const [card] = t.chats.open(t.P).pending;
    t.chats.settings(t.P, { mode: 'user-guided', notes: true });

    assert.deepEqual(await t.chats.switchKind(t.P, 'terminal'), { ok: true, kind: 'terminal' });
    assert.equal(t.sessions.get(sessionId).running, false, 'the conversation\'s process ended before the terminal resumed it');
    const [command] = t.typedTo(CHIEF_TERMINAL);
    assert.match(command, new RegExp(`^claude --resume ${sessionId} --mcp-config '[^']+' --allowedTools 'mcp__frame-lead__\\*'$`));
    assert.deepEqual(kinds(t), [[CHIEF_TERMINAL, false]], 'exactly one Chief, the terminal\'s');
    assert.deepEqual(t.term.started, [[CHIEF_TERMINAL, t.P, { tool: 'claude', sessionId }]], 'kept for a restore');
    const state = t.chats.state(t.P);
    assert.deepEqual([state.kind, state.chosen, state.switching, state.status, state.sessionId], ['terminal', true, null, 'stopped', sessionId]);
    assert.deepEqual(t.chats.open(t.P).pending.map((r) => r.id), [card.id], 'the card that waited is the terminal Chief\'s');
    assert.deepEqual([t.chats.settings(t.P).mode, t.chats.settings(t.P).notes], ['user-guided', true]);
    await until(() => t.typedTo(CHIEF_TERMINAL).some((d) => /^\[Frame\] The user moved this conversation to a terminal/.test(d)), 'the note in the terminal');

    for (const refused of [await t.chats.send(t.P, 'hello'), await t.chats.fresh(t.P), await t.chats.queueStart(t.P)]) {
      assert.deepEqual([refused.ok, refused.reason], [false, 'terminal']);
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.root, 'chief-chats.json'), 'utf8')).chats[t.P].kind, 'terminal');

    assert.deepEqual(await t.chats.switchKind(t.P, 'chat'), { ok: true, kind: 'chat' });
    assert.deepEqual(t.typedTo(CHIEF_TERMINAL).at(-1), '/exit');
    assert.deepEqual([t.term.stopped, t.term.closed], [[CHIEF_TERMINAL], [CHIEF_TERMINAL]], 'its terminal is closed');
    assert.deepEqual(kinds(t), [[chiefId, true]], 'exactly one Chief again');
    assert.deepEqual(t.chats.open(t.P).pending.map((r) => r.id), [card.id], 'and the card is still the same one');
    const back = t.chats.open(t.P);
    assert.deepEqual([back.state.kind, back.state.sessionId, back.state.status], ['chat', sessionId, 'stopped']);
    const [line] = lines(back.events);
    assert.ok(line.from && line.to && line.from <= line.to, 'the gap is one line with its times');

    assert.deepEqual(await t.chats.send(t.P, 'history'), { ok: true });
    await until(() => ends(t.events) === 2, 'the turn after the return');
    const launched = t.launches(sessionId).at(-1);
    assert.equal(launched[launched.indexOf('--resume') + 1], sessionId);
    const got = t.history(sessionId).at(-1);
    assert.match(got, /^\[Frame\] The user moved this conversation from a terminal back/);
    assert.match(got, /# Role: Chief[\s\S]*The user's message follows\.\n\nhistory$/);
    await t.chats.send(t.P, 'again');
    await until(() => ends(t.events) === 3, 'one more turn');
    assert.equal(t.history(sessionId).at(-1), 'again', 'said once');
    t.lead.decide(card.id, { decision: 'approved' });
    await until(() => t.typedTo('a').includes('deploy'), 'the approval asked before both switches is carried out');
  } finally { t.cleanup(); }
});

test('a switch waits for the turn to end, can be taken back, and what the user wrote keeps waiting', async () => {
  const t = setup({ terms: { a: { status: 'working', agent: 'claude' } } });
  try {
    await t.chats.send(t.P, 'tool terminal_wait {"id":"a","seconds":60}');
    await until(() => t.events.some((e) => e.type === 'tool_call'), 'the wait to begin');
    assert.deepEqual(await t.chats.switchKind(t.P, 'terminal'), { ok: true, waiting: true });
    assert.deepEqual([t.chats.state(t.P).kind, t.chats.state(t.P).switching], ['chat', 'terminal']);
    assert.deepEqual(await t.chats.switchKind(t.P, 'terminal'), { ok: true, waiting: true }, 'asked twice: still one switch');
    assert.deepEqual(await t.chats.send(t.P, 'one'), { ok: true, held: true });
    assert.deepEqual(await t.chats.switchKind(t.P, 'chat'), { ok: true, cancelled: true });
    assert.equal(t.chats.state(t.P).switching, null);
    assert.deepEqual(await t.chats.switchKind(t.P, 'terminal'), { ok: true, waiting: true });
    assert.equal(t.terms[CHIEF_TERMINAL], undefined, 'nothing is opened while it works');

    t.terms.a.status = 'ready';
    await until(() => t.chats.state(t.P).kind === 'terminal' && !t.chats.state(t.P).switching, 'the switch');
    const { sessionId } = t.chats.state(t.P);
    assert.equal(ends(t.events), 1, 'the turn was not interrupted, and no other began');
    assert.deepEqual(t.chats.state(t.P).held.map((m) => m.text), ['one']);
    assert.ok(!t.history(sessionId).includes('one'));

    assert.equal((await t.chats.switchKind(t.P, 'chat')).kind, 'chat');
    assert.deepEqual(await t.chats.send(t.P, 'two'), { ok: true });
    await until(() => ends(t.events) === 2, 'the turn after the return');
    assert.match(t.history(sessionId).at(-1), /The user's message follows\.\n\none\n\ntwo$/, 'it goes out with the first message after the Chief is back');
  } finally { t.cleanup(); }
});

test('a resume that does not come up in the terminal leaves the conversation where it was, cards and all', async () => {
  const t = setup({ terms: { a: { status: 'ready', agent: 'claude' } }, term: { resumes: false } });
  try {
    await t.chats.send(t.P, 'tool terminal_send {"id":"a","text":"deploy","wait":0}');
    await until(() => ends(t.events) === 1, 'the first turn');
    const { sessionId, chiefId } = t.chats.state(t.P);
    const [card] = t.chats.open(t.P).pending;
    const r = await t.chats.switchKind(t.P, 'terminal');
    assert.deepEqual([r.ok, r.reason], [false, 'resume']);
    assert.match(r.message, /continues here/);
    const state = t.chats.state(t.P);
    assert.deepEqual([state.kind, state.switching, state.sessionId, state.error.reason], ['chat', null, sessionId, 'resume']);
    assert.deepEqual(kinds(t), [[chiefId, true]]);
    assert.deepEqual(t.chats.open(t.P).pending.map((p) => p.id), [card.id]);
    assert.deepEqual([t.term.stopped, t.term.closed], [[CHIEF_TERMINAL], [CHIEF_TERMINAL]]);
    assert.deepEqual(await t.chats.send(t.P, 'history'), { ok: true });
    await until(() => ends(t.events) === 2, 'the next turn');
    assert.equal(t.chats.state(t.P).error, null);
  } finally { t.cleanup(); }
});

test('back to the conversation waits for the terminal Chief\'s turn, and leaves a draft or a stranger alone', async () => {
  const t = setup({ terms: { a: { status: 'ready', agent: 'claude' } } });
  try {
    await t.chats.send(t.P, 'hello');
    await until(() => ends(t.events) === 1, 'the first turn');
    assert.equal((await t.chats.switchKind(t.P, 'terminal')).kind, 'terminal');
    const chief = t.terms[CHIEF_TERMINAL];

    chief.status = 'working';
    assert.deepEqual(await t.chats.switchKind(t.P, 'chat'), { ok: true, waiting: true });
    assert.deepEqual([t.chats.state(t.P).kind, t.chats.state(t.P).switching], ['terminal', 'chat']);
    assert.deepEqual(await t.chats.switchKind(t.P, 'terminal'), { ok: true, cancelled: true }, 'asking for what it is takes the switch back');
    chief.status = 'ready';
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(t.chats.state(t.P).kind, 'terminal', 'a switch taken back does not happen');

    const RULE = '─'.repeat(60);
    chief.screen = [RULE, '❯\u00a0half a sentence', RULE].join('\n');
    const draft = await t.chats.switchKind(t.P, 'chat');
    assert.deepEqual([draft.ok, draft.reason], [false, 'draft']);
    chief.screen = '';

    t.term.session = null;
    assert.equal((await t.chats.switchKind(t.P, 'chat')).reason, 'session', 'an unknown conversation is not ended');
    t.term.session = undefined;

    t.term.exits = false;
    const stuck = await t.chats.switchKind(t.P, 'chat');
    assert.deepEqual([stuck.ok, stuck.reason], [false, 'exit']);
    assert.match(stuck.message, /Type \/exit/);
    assert.deepEqual([t.chats.state(t.P).kind, kinds(t)], ['terminal', [[CHIEF_TERMINAL, false]]], 'the kind stays');
    t.term.exits = true;

    chief.status = 'working';
    assert.deepEqual(await t.chats.switchKind(t.P, 'chat'), { ok: true, waiting: true });
    chief.status = 'ready';
    await until(() => t.chats.state(t.P).kind === 'chat', 'the switch once its turn ended');
    assert.equal(kinds(t)[0][1], true);

    // A session Frame did not start there is never ended.
    t.terms[CHIEF_TERMINAL] = { status: 'ready', agent: 'claude', lead: true };
    assert.equal((await t.chats.switchKind(t.P, 'terminal')).reason, 'busy');
    assert.equal(t.chats.state(t.P).kind, 'chat');
  } finally { t.cleanup(); }
});

test('a conversation that began in the terminal is the one that continues; the earlier one stays readable', async () => {
  const t = setup({ terms: { a: { status: 'ready', agent: 'claude' } } });
  try {
    await t.chats.send(t.P, 'before');
    await until(() => ends(t.events) === 1, 'the first turn');
    const first = t.chats.state(t.P).sessionId;
    await t.chats.switchKind(t.P, 'terminal');
    const other = 'c89de792-a745-4fbb-a9a5-df6df97cb566'; // /clear, or Start Chief after an exit
    fs.writeFileSync(path.join(t.fakeDir, `${other}.history.json`), JSON.stringify(['said in the terminal']));
    t.term.session = { sessionId: other };
    assert.equal((await t.chats.switchKind(t.P, 'chat')).kind, 'chat');
    const view = t.chats.open(t.P);
    assert.equal(view.state.sessionId, other);
    assert.deepEqual(view.earlier.map((e) => e.sessionId), [first]);
    assert.equal(view.earlier[0].events.at(-1).name, 'cleared');
    assert.equal(lines(view.events).length, 1);
    await t.chats.send(t.P, 'and now here');
    await until(() => ends(t.events) === 2, 'the turn');
    const launched = t.launches(other).at(-1);
    assert.equal(launched[launched.indexOf('--resume') + 1], other);
    assert.equal(t.history(other)[0], 'said in the terminal', 'the same conversation goes on');
    assert.match(t.history(other)[1], /^\[Frame\] [\s\S]*# Role: Chief[\s\S]*and now here$/, 'with this screen\'s role, which it never had');
  } finally { t.cleanup(); }
});

test('a Chief nobody wrote to opens its terminal with nothing typed; the choice is kept across a restart', async () => {
  const t = setup();
  try {
    assert.deepEqual(await t.chats.switchKind(t.P, 'chat'), { ok: true, kind: 'chat' });
    assert.equal(t.chats.state(t.P).chosen, true, 'asked for what it is: now a choice');
    assert.equal((await t.chats.switchKind(t.P, 'tty')).reason, 'badRequest');
    assert.deepEqual(await t.chats.switchKind(t.P, 'terminal'), { ok: true, kind: 'terminal' });
    assert.ok(t.terms[CHIEF_TERMINAL]);
    assert.deepEqual([t.writes, t.term.started, kinds(t)], [[], [], []], 'its terminal offers the start');
    t.close();
    const again = t.make();
    assert.deepEqual([again.chats.state(t.P).kind, again.chats.state(t.P).chosen], ['terminal', true]);
    assert.equal((await again.chats.send(t.P, 'hello')).reason, 'terminal');
    delete t.terms[CHIEF_TERMINAL]; // the terminal is gone
    assert.deepEqual(await again.chats.switchKind(t.P, 'chat'), { ok: true, kind: 'chat' });
    assert.deepEqual(await again.chats.send(t.P, 'hello'), { ok: true });
  } finally { t.cleanup(); }
});

test('a machine without a Chief terminal keeps the conversation', async () => {
  const t = setup({ withTerminal: false });
  try {
    const r = await t.chats.switchKind(t.P, 'terminal');
    assert.deepEqual([r.ok, r.reason], [false, 'unavailable']);
    assert.equal(t.chats.state(t.P).kind, 'chat');
  } finally { t.cleanup(); }
});
