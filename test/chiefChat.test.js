/**
 * chiefChat — the pure core of the Chief's conversation (chief-chat-screen T03).
 *
 * Pinned: one stable id per project and machine, messages that wait (held,
 * taken back, joined into the next turn, never across origins), what a window
 * is sent, when a changed role text is brought along, and the store's shape.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/shared/chiefChat');

const msg = (id, over = {}) => ({ id, text: `text ${id}`, at: '2026-12-20T10:00:00.000Z', ...over });

test('a project has one Chief id per machine, the same in every run', () => {
  assert.equal(C.chiefIdFor('/p/demo', 'desktop'), C.chiefIdFor('/p/demo', 'desktop'));
  assert.notEqual(C.chiefIdFor('/p/demo', 'desktop'), C.chiefIdFor('/p/demo', 'box'));
  assert.notEqual(C.chiefIdFor('/p/demo', 'desktop'), C.chiefIdFor('/p/other', 'desktop'));
  assert.match(C.chiefIdFor('/p/demo', 'desktop'), /^chat-[0-9a-f]{12}$/);
});

test('waiting messages: in order, taken back once, joined into the next turn', () => {
  let held = [];
  for (const id of ['a', 'b', 'c']) held = C.hold(held, msg(id));
  const back = C.takeBack(held, 'b');
  assert.equal(back.message.text, 'text b');
  assert.deepEqual(C.takeBack(back.held, 'b'), { held: back.held, message: null }, 'it already went');
  assert.deepEqual(C.drain(back.held), { held: [], text: 'text a\n\ntext c', origin: null });
  assert.equal(C.drain([]), null);
});

test('the Start queue prompt is its own turn, never joined to the user\'s words', () => {
  const held = [msg('a'), msg('q', { origin: 'queue' }), msg('b')];
  const first = C.drain(held);
  assert.deepEqual([first.text, first.origin, first.held.length], ['text a', null, 2]);
  const second = C.drain(first.held);
  assert.deepEqual([second.text, second.origin, second.held.length], ['text q', 'queue', 1]);
});

test('a window gets the beginning of a long tool result and the last events of a long conversation', () => {
  const long = { type: 'tool_result', toolUseId: 't', text: 'x'.repeat(5000) };
  assert.deepEqual([C.trimEvent(long).text.length, C.trimEvent(long).cut], [C.MAX_RESULT, 5000 - C.MAX_RESULT]);
  const text = { type: 'text', text: 'y'.repeat(5000) };
  assert.equal(C.trimEvent(text), text, 'what the Chief says is never cut');
  const many = Array.from({ length: C.MAX_EVENTS + 5 }, (_, i) => ({ type: 'text', seq: i + 1, text: 't' }));
  const out = C.trimEvents(many);
  assert.deepEqual([out.truncated, out.events.length, out.events[0].seq], [true, C.MAX_EVENTS, 6]);
  assert.deepEqual(C.trimEvents(undefined), { events: [], truncated: false });
});

test('what was said before a clear shares the window\'s limit, the newest first, and a log beyond it is not read', () => {
  const log = (n) => Array.from({ length: n }, (_, i) => ({ type: 'text', seq: i + 1, text: 't' }));
  const reads = [];
  const before = (sessionId, n) => ({ sessionId, read: () => { reads.push(sessionId); return log(n); } });
  const shape = (o) => [o.events.length, o.truncated, o.earlier.map((e) => [e.sessionId, e.events.length, e.events[0].seq]), o.earlierCut];
  assert.deepEqual(shape(C.trimChain(log(3), [before('s1', 2), before('s2', 4)], 10)), [3, false, [['s1', 2, 1], ['s2', 4, 1]], false]);
  reads.length = 0;
  assert.deepEqual(shape(C.trimChain(log(3), [before('s0', 1), before('s1', 2), before('s2', 4)], 6)), [3, false, [['s2', 3, 2]], true]);
  assert.deepEqual(reads, ['s2']);
  assert.deepEqual(shape(C.trimChain(log(9), [before('s1', 2)], 6)), [6, true, [], true]);
  assert.deepEqual(shape(C.trimChain([], [before('s1', 0), before('s2', 1)], 6)), [0, false, [['s2', 1, 1]], false], 'an empty log is nothing to show');
  assert.deepEqual(C.trimChain(undefined), { events: [], truncated: false, earlier: [], earlierCut: false });
});

test('a changed role text is brought along once; the same one, or none, is not', () => {
  const key = C.roleKey('# Role: Chief\nold');
  assert.equal(C.prefaceFor(key, '# Role: Chief\nold'), '');
  assert.equal(C.prefaceFor(key, '  '), '');
  const preface = C.prefaceFor(key, '# Role: Chief\nnew');
  assert.match(preface, /replaces the earlier one:\n\n# Role: Chief\nnew\n\n/);
  assert.notEqual(C.prefaceFor(null, '# Role'), '', 'unknown counts as changed');
});

test('the store keeps what it can read and forgets the rest', () => {
  const s = C.normalizeStore({ chats: {
    '/a': { sessionId: 's1', startedAt: 'then', roleKey: 'k', held: [msg('m'), { id: 5 }, msg('q', { origin: 'queue' })], extra: 1 },
    '/b': { roleKey: 'k' },
    '/c': 'nonsense'
  } });
  assert.deepEqual(s, { version: 1, chats: { '/a': { sessionId: 's1', startedAt: 'then', roleKey: 'k', held: [msg('m'), msg('q', { origin: 'queue' })] } } });
  assert.deepEqual(C.normalizeStore('broken'), { version: 1, chats: {} });
  const more = C.withChat(s, '/b', { sessionId: 's2' });
  assert.deepEqual(Object.keys(more.chats), ['/a', '/b']);
  assert.deepEqual(Object.keys(C.withChat(more, '/a', { sessionId: null, held: [] }).chats), ['/b']);
  const cleared = C.withChat(s, '/a', { sessionId: null, earlier: ['s0', 7, 's1', 's1', ''] });
  assert.deepEqual(cleared.chats['/a'], { sessionId: null, startedAt: null, roleKey: null, earlier: ['s0', 's1'] }, 'a cleared one is kept for what was said before');
  assert.deepEqual(C.normalizeStore(JSON.parse(JSON.stringify(cleared))), cleared);
  assert.ok(C.POLICY.deny.includes('Write') && C.POLICY.deny.includes('Edit') && C.POLICY.deny.includes('NotebookEdit'));
  assert.equal(C.POLICY.mode, 'auto', 'looking something up does not ask the user');
});

test('the store keeps a chosen kind, and nothing for a Chief nobody switched (chief-kind-switch)', () => {
  const base = { sessionId: 's1', startedAt: 'then', roleKey: 'k' };
  const kept = (chat) => C.withChat(C.normalizeStore(null), '/a', chat).chats['/a'];
  assert.deepEqual(kept(base), base, 'no kind: a conversation, by default');
  assert.deepEqual(kept({ ...base, kind: 'terminal', since: '2026-12-26T10:00:00.000Z', moved: true }), { ...base, kind: 'terminal', since: '2026-12-26T10:00:00.000Z' }, 'in a terminal nothing is owed to the conversation');
  assert.deepEqual(kept({ ...base, kind: 'chat', since: 'x', moved: true }), { ...base, kind: 'chat', moved: true }, 'back from one: the next message says so');
  assert.deepEqual(kept({ ...base, kind: 'tty', moved: 'yes' }), base, 'an unknown kind is no choice');
  assert.deepEqual(kept({ sessionId: null, kind: 'terminal' }), { sessionId: null, startedAt: null, roleKey: null, kind: 'terminal' }, 'a choice alone is worth keeping');
  const round = C.withChat(C.normalizeStore(null), '/a', { ...base, kind: 'terminal', since: 'then' });
  assert.deepEqual(C.normalizeStore(JSON.parse(JSON.stringify(round))), round);
});

test('a window asks for the other kind like anything else', async () => {
  const calls = [];
  const host = { switchKind: (...args) => { calls.push(args); return { ok: true, kind: 'terminal' }; } };
  assert.deepEqual(await C.callChief(host, { method: 'switch', projectPath: '/p', kind: 'terminal', extra: 1 }), { ok: true, kind: 'terminal' });
  assert.deepEqual(calls, [['/p', 'terminal']]);
});

test('a window\'s request runs a known method with its arguments, and a failure is an answer', async () => {
  const calls = [];
  const host = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); if (name === 'stop') throw new Error('boom'); return { ok: true }; } });
  await C.callChief(host, { method: 'send', projectPath: '/p', text: 'hi', extra: 1 });
  await C.callChief(host, { method: 'answerPrompt', projectPath: '/p', terminalId: 't1', reply: { choice: 2 } });
  await C.callChief(host, { method: 'settings', projectPath: '/p' });
  assert.deepEqual(calls, [['send', '/p', 'hi'], ['answerPrompt', '/p', 't1', { choice: 2 }], ['settings', '/p', {}]]);
  assert.deepEqual(await C.callChief(host, { method: 'stop', projectPath: '/p' }), { ok: false, reason: 'failed', message: 'boom' });
  for (const bad of [null, {}, { method: 'close', projectPath: '/p' }, { method: 'constructor', projectPath: '/p' }, { method: 'open' }]) {
    assert.equal((await C.callChief(host, bad)).reason, 'badRequest', JSON.stringify(bad));
  }
  assert.equal((await C.callChief(null, { method: 'open', projectPath: '/p' })).ok, false, 'no host yet');
});
