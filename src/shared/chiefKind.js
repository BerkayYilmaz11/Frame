/**
 * chiefKind — how a Chief runs: a conversation on Frame's screen, or an
 * interactive session in a terminal (chief-kind-switch).
 *
 * Pure: no I/O and no clocks. The conversation host (src/main/chiefChatHost.js)
 * makes the switch on the desktop and on a Frame Server with the decisions
 * from here — which kind a record means, when a terminal Chief may be left,
 * and what the Chief is told about where it now runs.
 *
 * The CLI keeps the role text a session began with, so a switch never changes
 * it: in a terminal the Chief gets Frame's own first message (`terminalNote`),
 * back in the conversation the next message carries a preface (`chatPreface`).
 */

const KINDS = Object.freeze({ CHAT: 'chat', TERMINAL: 'terminal' });
/** The key of the default kind in Frame's user settings. */
const DEFAULT_KEY = 'chief-default-kind';
/** What Frame types to end a terminal Chief at its prompt. */
const EXIT_COMMAND = '/exit';
/** Frame never starts Remote Control or answers its question; it says what to type. */
const REMOTE_HINT = 'To steer it from your phone, type /remote-control in the terminal.';

const str = (v) => (typeof v === 'string' ? v : '');

/** A stored or requested kind; anything else is a conversation. */
function normalize(kind) {
  return kind === KINDS.TERMINAL ? KINDS.TERMINAL : KINDS.CHAT;
}

/** A kind somebody chose, or null: a record without one was never switched. */
function chosen(kind) {
  return kind === KINDS.TERMINAL || kind === KINDS.CHAT ? kind : null;
}

const other = (kind) => (normalize(kind) === KINDS.CHAT ? KINDS.TERMINAL : KINDS.CHAT);

/**
 * May the Chief in its terminal be left for the conversation now?
 * `status` and `agent` are leadRules' (ptyManager.agentStatus); `linked`: the
 * session there is the Chief Frame started; `draft`: its input box holds text.
 * → `{ act: 'go', running }` · `{ act: 'wait' }` · `{ act: 'refuse', reason, message }`
 */
function leaveTerminal({ status = null, agent = null, linked = false, draft = false } = {}) {
  if (!agent || status === 'ended') return { act: 'go', running: false }; // at the shell, or closed: nothing to end
  if (!linked) return { act: 'refuse', reason: 'unlinked', message: 'Something else is running in the Chief terminal. Exit it, then try again.' };
  if (status !== 'ready') return { act: 'wait' }; // mid-turn, or asking something in its terminal
  if (draft) return { act: 'refuse', reason: 'draft', message: 'There is an unsent message in the Chief\'s terminal. Send or clear it, then try again.' };
  return { act: 'go', running: true };
}

/** Frame's first message to a Chief that now runs in a terminal. It has no task in it. */
function terminalNote() {
  return [
    '[Frame] The user moved this conversation to a terminal. From now on:',
    '- They read you in the terminal: plain text, and a terminal\'s name is no longer a link.',
    '- Your Frame tools are the same ones, now listed under `frame-lead`. Call terminals_list before you use a terminal id again.',
    '- File edits are no longer switched off here. You still delegate work to the agents, as before.',
    '- What waits on the user shows as cards on this terminal.',
    'No reply is needed.'
  ].join('\n');
}

/**
 * In front of the first message after a Chief came back to the conversation.
 * `role`: the conversation's role text, which a session begun in a terminal
 * never had.
 */
function chatPreface(role) {
  const text = str(role).trim();
  return [
    '[Frame] The user moved this conversation from a terminal back to Frame\'s Chief screen. Your Frame tools are the same ones, listed under another name now; call terminals_list before you use a terminal id again.',
    ...(text ? ['Your role text for this screen replaces the earlier one:', '', text, ''] : []),
    '[Frame] End of the note. The user\'s message follows.'
  ].join('\n');
}

module.exports = { KINDS, DEFAULT_KEY, EXIT_COMMAND, REMOTE_HINT, normalize, chosen, other, leaveTerminal, terminalNote, chatPreface };
