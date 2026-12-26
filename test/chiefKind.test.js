/**
 * chiefKind — the pure rules of a Chief's kind (chief-kind-switch).
 *
 * Pinned: nothing chosen is a conversation; when a terminal Chief may be left
 * (at its prompt, Frame's own, no draft), when the switch waits and when it is
 * refused; what the Chief is told on each side.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const K = require('../src/shared/chiefKind');

test('a kind nobody chose is a conversation, and is not a choice', () => {
  for (const v of [undefined, null, '', 'conversation', 7, {}]) {
    assert.equal(K.normalize(v), 'chat', String(v));
    assert.equal(K.chosen(v), null, String(v));
  }
  assert.equal(K.normalize('terminal'), 'terminal');
  assert.equal(K.chosen('terminal'), 'terminal');
  assert.equal(K.chosen('chat'), 'chat');
  assert.equal(K.other('chat'), 'terminal');
  assert.equal(K.other('terminal'), 'chat');
  assert.equal(K.other(undefined), 'terminal');
});

test('a terminal Chief is left at its prompt, never mid-turn', () => {
  assert.deepEqual(K.leaveTerminal({ status: 'ready', agent: 'claude', linked: true }), { act: 'go', running: true });
  for (const status of ['working', 'approval', 'unknown', 'busy']) {
    assert.deepEqual(K.leaveTerminal({ status, agent: 'claude', linked: true }), { act: 'wait' }, status);
  }
});

test('nothing runs there: there is nothing to end', () => {
  assert.deepEqual(K.leaveTerminal({ status: 'ready', agent: null }), { act: 'go', running: false });
  assert.deepEqual(K.leaveTerminal({ status: 'ended', agent: 'claude', linked: true }), { act: 'go', running: false });
  assert.deepEqual(K.leaveTerminal(), { act: 'go', running: false });
});

test('a session Frame did not start, or a draft, is not touched', () => {
  const plain = K.leaveTerminal({ status: 'ready', agent: 'claude', linked: false });
  assert.deepEqual([plain.act, plain.reason], ['refuse', 'unlinked']);
  assert.equal(K.leaveTerminal({ status: 'working', agent: 'claude', linked: false }).act, 'refuse', 'not waited for either');
  const draft = K.leaveTerminal({ status: 'ready', agent: 'claude', linked: true, draft: true });
  assert.deepEqual([draft.act, draft.reason], ['refuse', 'draft']);
  assert.equal(K.leaveTerminal({ status: 'working', agent: 'claude', linked: true, draft: true }).act, 'wait', 'a draft matters only once it is at its prompt');
});

test('what the Chief is told: Frame\'s own words, with no task in them', () => {
  const note = K.terminalNote();
  assert.match(note, /^\[Frame\] /);
  assert.match(note, /frame-lead/);
  assert.match(note, /No reply is needed\.$/);
  const back = K.chatPreface('# Role: Chief\n\nYou are the Chief.');
  assert.match(back, /^\[Frame\] /);
  assert.match(back, /# Role: Chief/);
  assert.match(back, /The user's message follows\.$/);
  assert.doesNotMatch(K.chatPreface(''), /role text/, 'no role, no claim of one');
  assert.match(K.REMOTE_HINT, /\/remote-control/);
  assert.equal(K.EXIT_COMMAND, '/exit');
});
