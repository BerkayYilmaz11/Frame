/**
 * chiefChats — a server's Chief as this window follows it (chief-chat-screen
 * T12): what happens while the link is down, and which part of the
 * conversation the user has not seen when it is back. And what a clear of the
 * context does to what is on screen (chief-tab-and-clear-context).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('path');
const { IPC } = require('../src/shared/ipcChannels');

const P = '/mac/proj';
const FILE = path.join(__dirname, '../src/renderer/chief/chiefChats.js');
const tick = () => new Promise((r) => setImmediate(r));
const event = (seq, sessionId = 's1') => ({ seq, sessionId, type: 'text', text: `t${seq}` });

/** A window over a server whose log is `log`; `storage` outlives a window, as localStorage does. */
async function open(server, storage = {}) {
  const on = {};
  const ipcRenderer = {
    on: (ch, fn) => { on[ch] = fn; },
    invoke: async (ch, r) => {
      if (ch === IPC.CHIEF_MACHINES) return [{ serverKey: null, label: 'This Mac', kind: 'chat', connected: true }, { serverKey: 'k1', label: 'devbox', kind: server.legacy ? 'terminal' : 'chat', connected: server.up, link: server.up ? 'connected' : 'reconnecting' }];
      if (r.method === 'switch') { (server.asked = server.asked || []).push([r.serverKey, r.kind]); return server.answer || { ok: true, kind: r.kind }; }
      if (!r.serverKey) return { state: { status: 'none', sessionId: null } };
      if (!server.up) return { ok: false, reason: 'offline', message: 'offline' };
      const state = { status: 'idle', sessionId: server.log.length ? server.log.at(-1).sessionId : null };
      return r.method === 'open' ? { state, events: [...server.log], pending: [], ...(server.earlier ? { earlier: [...server.earlier], earlierCut: !!server.cut } : {}) } : { state, pending: [] };
    }
  };
  global.localStorage = { getItem: (k) => storage[k] || null, setItem: (k, v) => { storage[k] = v; } };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return { ipcRenderer };
    if (request === '../state') return { getProjectPath: () => P, onProjectChange() {} };
    return load.call(this, request, ...rest);
  };
  delete require.cache[require.resolve(FILE)];
  const chats = require(FILE);
  Module._load = load;
  chats.init();
  await tick(); await tick();
  const says = (e) => { server.log.push(e); if (server.up) on[IPC.CHIEF_EVENT]({}, { projectPath: P, serverKey: 'k1', event: e }); };
  const link = async (up) => {
    server.up = up;
    on[IPC.SERVER_STATUS_CHANGED]({}, { servers: [{ key: 'k1', status: { state: up ? 'connected' : 'reconnecting' } }] });
    if (up) await chats.refresh(P);
  };
  const now = (state) => on[IPC.CHIEF_STATE]({}, { projectPath: P, serverKey: 'k1', state });
  return { chats, says, now, link, m: () => chats.machine(P, 'k1'), seqs: () => chats.machine(P, 'k1').events.map((e) => e.seq) };
}

test('a link that drops marks the server at once; back again, the rest is what happened meanwhile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = { up: true, log: [event(1), event(2)] };
  const w = await open(server);
  await w.chats.open(P, 'k1');
  assert.deepEqual([w.m().connected, w.seqs(), w.m().gap], [true, [1, 2], null], 'nothing to mark the first time');
  w.says(event(3));

  await w.link(false);
  assert.deepEqual([w.m().connected, w.m().link, w.seqs()], [false, 'reconnecting', [1, 2, 3]], 'what was read stays');
  w.says(event(4)); w.says(event(5));
  await w.link(true);
  assert.deepEqual([w.m().connected, w.seqs(), w.m().gap], [true, [1, 2, 3, 4, 5], 3]);

  await w.link(false);
  await w.link(true);
  assert.equal(w.m().gap, null, 'nothing happened this time');
});

test('a Chief that worked while Frame was closed, and one only followed from the sidebar', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = { up: true, log: [event(1)] };
  const storage = {};
  const first = await open(server, storage);
  await first.chats.open(P, 'k1');
  server.log.push(event(2), event(3)); // Frame is closed

  const second = await open(server, storage);
  assert.equal(second.m().opened, false);
  await second.chats.open(P, 'k1');
  assert.equal(second.m().gap, 1);

  const third = await open(server, storage);
  third.says(event(4)); // heard live, the conversation not open
  await third.chats.open(P, 'k1');
  assert.equal(third.m().gap, null, 'nothing was missed');

  server.log = [event(1, 's2'), event(2, 's2')]; // the context was cleared meanwhile
  const fourth = await open(server, storage);
  await fourth.chats.open(P, 'k1');
  assert.deepEqual([fourth.m().gap, fourth.seqs()], [null, [1, 2]]);
});

const above = (m) => m.earlier.map((e) => [e.sessionId, e.events.map((x) => x.seq)]);

test('a clear moves what was said above the line; the next session begins below it, each clear on its own', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = { up: true, log: [event(1), event(2)], earlier: [{ sessionId: 's0', events: [event(1, 's0')] }], cut: true };
  const w = await open(server);
  await w.chats.open(P, 'k1');
  assert.deepEqual([above(w.m()), w.seqs(), w.m().truncated], [[['s0', [1]]], [1, 2], true], 'what did not fit counts as cut');
  w.says(event(3));
  w.now({ status: 'none', sessionId: null });
  assert.deepEqual([above(w.m()), w.seqs()], [[['s0', [1]], ['s1', [1, 2, 3]]], []]);
  w.now({ status: 'none', sessionId: null });
  assert.equal(w.m().earlier.length, 2, 'said twice, moved once');

  w.says(event(1, 's2'));
  assert.deepEqual([above(w.m()).length, w.seqs()], [2, [1]]);
  w.says(event(1, 's3')); // the state in between was not heard
  assert.deepEqual([above(w.m()).at(-1), w.seqs()], [['s2', [1]], [1]]);

  server.log = [event(1, 's3'), event(2, 's3')];
  server.earlier = [{ sessionId: 's2', events: [event(1, 's2')] }];
  await w.link(false);
  await w.link(true);
  assert.deepEqual([above(w.m()), w.seqs()], [[['s2', [1]]], [1, 2]], 'read again, the host\'s word counts');
});

test('a server on an older version clears as it always did', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = await open({ up: true, log: [event(1), event(2)] });
  await w.chats.open(P, 'k1');
  assert.equal(w.m().keeps, false);
  w.now({ status: 'none', sessionId: null });
  assert.deepEqual([w.m().earlier, w.m().events], [[], []]);
});

// ─── the kind (chief-kind-switch T07) ──────────────────────

test('a Chief is a conversation until its host says otherwise; the kind, the choice and a waiting switch come with its state', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = await open({ up: true, log: [event(1)] });
  const m = w.m();
  assert.deepEqual([m.legacy, m.state.kind, m.state.chosen, m.state.switching, w.chats.runsIn(m)], [false, 'chat', false, null, 'chat'], 'a host from before the kind says nothing of it');
  w.now({ status: 'working', sessionId: 's1', kind: 'chat', chosen: false, switching: 'terminal' });
  assert.deepEqual([w.m().state.switching, w.chats.runsIn(w.m())], ['terminal', 'chat'], 'not there yet');
  w.now({ status: 'stopped', sessionId: 's1', kind: 'terminal', chosen: true, switching: null });
  assert.deepEqual([w.m().state.kind, w.m().state.chosen, w.chats.runsIn(w.m()), w.m().kind], ['terminal', true, 'terminal', 'chat'], 'Frame still reaches it as a conversation\'s host');
  w.now({ status: 'stopped', sessionId: 's1', kind: 'tty' });
  assert.equal(w.m().state.kind, 'chat', 'an unknown kind is a conversation');
  assert.equal(w.chats.runsIn(null), 'chat');
});

test('switchKind asks the Chief\'s own machine and knows the answer before its state arrives', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = { up: true, log: [event(1)] };
  const w = await open(server);
  const seen = [];
  w.chats.onChange((c) => seen.push([c.key, c.what]));
  assert.deepEqual(await w.chats.switchKind(P, 'k1', 'terminal'), { ok: true, kind: 'terminal' });
  assert.deepEqual(server.asked, [['k1', 'terminal']]);
  assert.deepEqual([w.m().state.kind, w.m().state.chosen, seen.at(-1)], ['terminal', true, ['k1', 'state']]);

  server.answer = { ok: true, waiting: true };
  assert.deepEqual(await w.chats.switchKind(P, 'k1', 'chat'), { ok: true, waiting: true });
  assert.equal(w.m().state.kind, 'terminal', 'a switch that waits has not happened');
  server.answer = { ok: false, reason: 'draft', message: 'There is an unsent message.' };
  assert.equal((await w.chats.switchKind(P, 'k1', 'chat')).message, 'There is an unsent message.');
  assert.equal(w.m().state.kind, 'terminal');

  await w.chats.switchKind(P, w.chats.LOCAL, 'terminal');
  assert.deepEqual(server.asked.at(-1), [null, 'terminal'], 'this Mac\'s');
  assert.equal((await w.chats.switchKind(P, 'gone', 'chat')).ok, false);
});

test('a server too old for the conversation runs its Chief in a terminal and has nothing to switch', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = { up: true, legacy: true, log: [] };
  const w = await open(server);
  assert.deepEqual([w.m().kind, w.m().legacy, w.chats.runsIn(w.m())], ['terminal', true, 'terminal']);
  const r = await w.chats.switchKind(P, 'k1', 'chat');
  assert.deepEqual([r.ok, r.reason], [false, 'outdated']);
  assert.match(r.message, /devbox[\s\S]*too old[\s\S]*Servers ▸ Update/);
  assert.equal(server.asked, undefined, 'it is not even asked');
});
