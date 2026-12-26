/**
 * chiefScreen — the Chief as a screen in the center (chief-chat-screen).
 *
 *   bar           which machine · what the Chief does now · its mode · ⋯
 *   conversation  with what waits on the user docked above the message box
 *   side list     the project's agents and the queue
 *
 * A Chief can continue in a terminal instead (chief-kind-switch; ⋯ ▸ Continue
 * in a terminal, for Claude's Remote Control). The conversation then stays
 * readable here, the message box is closed, and a line above it opens the
 * terminal or brings the Chief back; a switch that waits for a turn says so
 * in the same line.
 *
 * Hosted by multiTerminalUI as the `chief` panel and opened from the Chief tab
 * in the top bar and the Chief row in the sidebar. It draws what chiefChats holds and
 * chiefModel phrases; everything the Chief may do is decided in the main
 * process. A draft is kept per project and machine while Frame runs.
 */

const { Shield, PanelRight, ChevronDown, ChevronRight, Ellipsis, Eraser, Bell, BellOff, Check, X, CornerDownRight, ListOrdered, CircleAlert, SquareTerminal, MessageSquare } = require('lucide');
const state = require('../state');
const laneStatus = require('../laneStatus');
const { createChatView } = require('../chat/chatView');
const { toTree, toDom } = require('../chat/richText');
const chats = require('./chiefChats');
const M = require('./chiefModel');
const { terminalsOf, openTerminal } = require('./chiefTerminals');
const { createDeck } = require('./decisionCard');
const { createRail } = require('./chiefRail');
const { el, button, icon, iconButton } = require('./chiefDom');
const { REMOTE_HINT } = require('../../shared/chiefKind');

const IDEAS = ["What's everyone doing?", 'Which agents need me, and for what?', 'Work the queue.'];

let panel = null;
let bar = null;
let host = null;       // the conversation's column
let view = null;       // chatView of `shown`
let shown = null;      // { projectPath, key } on screen
let after = null;      // the start state's second half, under the message box
let kindLine = null;   // above the message box: the Chief runs in a terminal, or is on its way to or from one
let moving = false;    // a switch this screen asked for has not answered yet
let menu = null;       // 'mode' | 'more' | 'clear' | null
let running = false;   // a tool line already says what the Chief is doing
const drafts = new Map(); // projectPath#key → text
const unfolded = new Set(); // keys of the tool runs the user opened
let rail = null;       // agents and queue beside the conversation
let railOpen = false;  // only a narrow window folds it
let clock = null;      // keeps "5m ago" true while the screen is open
let deck = null;       // what waits, docked above the message box
let names = '';        // the terminals' names as last drawn, to redraw links when one changes

const idOf = (s) => `${s.projectPath}#${s.key}`;
const current = () => (shown ? chats.machine(shown.projectPath, shown.key) : null);
const terminals = () => (shown ? terminalsOf(shown.projectPath, (current() || {}).serverKey) : []);
const call = (method, args) => chats.call(shown.projectPath, shown.key, method, args);
const openHere = (id) => { const t = terminals().find((x) => x.id === id); if (!t || !openTerminal(t.windowId, t.workspaceId)) view.setNotice('That terminal is closed.'); };
const where = (m) => (m.serverKey ? m.label : 'this Mac');
const inTerminal = (m) => M.kindOf(m) === 'terminal';

/** Ask the Chief on screen to continue as `kind`. A refusal shows its sentence; a wait shows in the line above the message box. */
async function switchTo(kind) {
  if (moving || !shown) return;
  moving = true;
  drawKind();
  let r;
  try {
    r = await chats.switchKind(shown.projectPath, shown.key, kind);
  } catch (err) {
    r = { ok: false, message: `That did not work: ${err.message}` };
  }
  moving = false;
  if (view) view.setNotice(r.ok === false ? r.message || 'That did not work. Try again.' : null);
  drawKind();
  drawBar();
}

const openItsTerminal = () => require('../chiefLane').openChief(shown.projectPath, shown.key);

// ─── the bar ────────────────────────────────────────────────

function drawBar() {
  const m = current();
  if (!bar || !m) return;
  const all = chats.machines(shown.projectPath);
  const focus = bar.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  const nodes = [el('h1', 'chief-bar-title', 'Chief')];
  if (all.length > 1) {
    const seg = el('div', 'chief-machines');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Which Chief');
    for (const x of all) {
      const b = button('chief-machine', null, () => pick(x));
      b.dataset.id = `machine-${x.key}`;
      b.setAttribute('aria-pressed', String(x.key === m.key));
      const s = M.machineLine(x, chats.waiting(x));
      b.append(dot(x.kind === 'chat' ? s.tone : 'off', false), el('span', null, x.label));
      if (x.kind === 'terminal') {
        b.append(el('small', null, 'terminal'));
        b.title = `Opens in a terminal. Update Frame Server on ${x.label} to talk to it here (Servers ▸ Update).`;
      } else if (!x.connected && x.key !== m.key) { // the one on screen says it beside the machines
        b.append(el('small', null, s.text.toLowerCase()));
      }
      if (chats.waiting(x)) b.append(el('span', 'chief-count', chats.waiting(x)));
      seg.append(b);
    }
    nodes.push(seg);
  }
  const s = M.machineLine(m, chats.waiting(m));
  const status = el('span', 'chief-status');
  status.setAttribute('role', 'status');
  status.append(dot(s.tone, s.pulse), el('span', null, s.text));
  nodes.push(status, el('span', 'chief-gap'));

  const auto = m.mode === M.MODES.AUTO;
  const modeWrap = el('div', 'chief-menu-wrap');
  const mode = button(`chief-mode-btn${auto ? ' auto' : ''}`, null, () => setMenu(menu === 'mode' ? null : 'mode'));
  mode.dataset.id = 'mode';
  mode.title = 'What the Chief may do by itself';
  mode.setAttribute('aria-haspopup', 'dialog');
  mode.setAttribute('aria-expanded', String(menu === 'mode'));
  mode.append(icon(Shield), el('span', null, M.modeName(m.mode)), icon(ChevronDown, 12));
  modeWrap.append(mode);
  if (menu === 'mode') modeWrap.append(modePanel(m));

  const moreWrap = el('div', 'chief-menu-wrap');
  const more = iconButton(Ellipsis, 'More', () => setMenu(menu === 'more' || menu === 'clear' ? null : 'more'));
  more.dataset.id = 'more';
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', String(menu === 'more' || menu === 'clear'));
  moreWrap.append(more);
  if (menu === 'more' || menu === 'clear') moreWrap.append(morePanel(m));
  const side = button('chief-rail-btn', null, () => { railOpen = !railOpen; drawBar(); });
  side.dataset.id = 'rail';
  side.setAttribute('aria-expanded', String(railOpen));
  const stuck = rail.agentsWaiting();
  side.append(icon(PanelRight, 15), el('span', null, 'Agents'));
  if (stuck) side.append(el('span', 'chief-count', stuck));
  panel.classList.toggle('rail-open', railOpen);
  nodes.push(modeWrap, moreWrap, side);
  bar.replaceChildren(...nodes);
  if (focus) { const back = bar.querySelector(`[data-id="${CSS.escape(focus)}"]`); if (back) back.focus(); }
}

const dot = (tone, pulse) => el('span', `chief-dot tone-${tone}${pulse ? ' pulse' : ''}`);

function matrixTable(mode) {
  const table = el('table', 'chief-matrix');
  const head = el('tr');
  head.append(el('th', null, 'When the Chief wants to'), el('th', mode !== M.MODES.AUTO ? 'on' : '', 'User-guided'), el('th', mode === M.MODES.AUTO ? 'on' : '', 'Full auto'));
  table.append(el('thead'), el('tbody'));
  table.tHead.append(head);
  for (const row of M.matrix()) {
    const tr = el('tr');
    const cell = (c, on) => el('td', `${on ? 'on' : ''}${c.asks ? ' asks' : ''}`.trim(), c.text);
    const what = el('th', null, row.what);
    what.scope = 'row';
    tr.append(what, cell(row.guided, mode !== M.MODES.AUTO), cell(row.auto, mode === M.MODES.AUTO));
    table.tBodies[0].append(tr);
  }
  return table;
}

/** The one place the mode changes: an explicit button under what each mode does. */
function switchRow(m) {
  const auto = m.mode === M.MODES.AUTO;
  const n = chats.waiting(m);
  const row = el('div', 'chief-switch');
  const here = m.serverKey ? `Only for ${m.label}.` : 'Only for this Mac.';
  const rest = auto ? ' Every step waits for your yes again.' : n ? ` The ${n} waiting now ${n === 1 ? 'stays' : 'stay'} with you.` : ' You can switch back at any time.';
  const b = button('chief-btn primary', auto ? 'Switch to user-guided' : 'Switch to full auto', async () => {
    b.disabled = true;
    const r = await chats.settings(shown.projectPath, shown.key, { mode: auto ? M.MODES.GUIDED : M.MODES.AUTO });
    if (r.ok === false) { view.setNotice(r.message); b.disabled = false; return; }
    setMenu(null);
  });
  row.append(el('p', null, here + rest), b);
  return row;
}

function modePanel(m) {
  const pop = el('div', 'chief-pop chief-pop-mode');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'What the Chief may do');
  pop.append(matrixTable(m.mode), switchRow(m));
  return pop;
}

function morePanel(m) {
  const pop = el('div', 'chief-pop chief-pop-more');
  pop.setAttribute('role', 'menu');
  if (menu === 'clear') {
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Clear context');
    const says = m.keeps
      ? 'The Chief forgets this conversation. Its messages stay on screen.'
      : `The Chief forgets this conversation, and its messages leave the screen. Update Frame Server on ${m.label} to keep them.`;
    pop.append(el('p', null, says), el('p', null, 'Cards waiting on you are cancelled. The agents and the queue keep going.'));
    const row = el('div', 'chief-pop-actions');
    const yes = button('chief-btn primary', 'Clear context', async () => {
      yes.disabled = true;
      const r = await call('fresh');
      setMenu(null);
      if (!r.ok) view.setNotice(r.message || 'That did not work. Try again.');
      else view.focus();
    });
    row.append(yes, button('chief-btn', 'Cancel', () => setMenu(null)));
    pop.append(row);
    return pop;
  }
  const clear = button('chief-pop-item', null, () => setMenu('clear'));
  clear.setAttribute('role', 'menuitem');
  clear.disabled = !m.state.sessionId || (!m.legacy && inTerminal(m)); // in a terminal: /clear there
  clear.append(icon(Eraser), el('span', null, 'Clear context'));
  const notes = button('chief-pop-item', null, () => chats.settings(shown.projectPath, shown.key, { notes: !m.notes }));
  notes.setAttribute('role', 'menuitemcheckbox');
  notes.setAttribute('aria-checked', String(m.notes));
  const what = el('span', 'chief-pop-what', 'Let the Chief know when an agent finishes or needs you');
  what.append(el('span', 'chief-pop-hint', 'Off: it only looks when you ask'));
  notes.append(icon(m.notes ? Bell : BellOff), what, el('small', null, m.notes ? 'On' : 'Off'));
  pop.append(clear, notes, kindItem(m));
  return pop;
}

/** Where this Chief runs: move it to a terminal, or bring it back. */
function kindItem(m) {
  const there = inTerminal(m);
  const item = button('chief-pop-item chief-pop-kind', null, () => { setMenu(null); switchTo(there ? 'chat' : 'terminal'); });
  item.setAttribute('role', 'menuitem');
  item.disabled = !m.connected || moving || !!m.state.switching;
  const what = el('span', 'chief-pop-what', there ? 'Back to the conversation' : 'Continue in a terminal');
  what.append(el('span', 'chief-pop-hint', there
    ? 'The same conversation, on this screen again. Its terminal closes.'
    : `The same conversation, as Claude in a terminal${m.serverKey ? ` on ${m.label}` : ''}. ${REMOTE_HINT}`));
  item.append(icon(there ? MessageSquare : SquareTerminal), what);
  return item;
}

function setMenu(next) {
  menu = next;
  drawBar();
  if (next === 'clear') { const b = bar.querySelector('.chief-pop .primary'); if (b) b.focus(); }
}

/** Another machine's Chief: the screen changes to it; one in a terminal opens there. */
function pick(m) {
  if (m.kind === 'terminal') {
    require('../chiefLane').openChief(shown.projectPath, m.key);
    return;
  }
  chats.select(shown.projectPath, m.key);
}

// ─── the conversation ───────────────────────────────────────

function drawRow(row) {
  switch (row.kind) {
    case 'activity': return activityNode(row);
    case 'action': {
      const node = lineNode('chief-line', row.state === 'done' ? Check : row.state === 'failed' ? CircleAlert : null, row);
      if (row.state === 'running' || row.state === 'asked') node.prepend(dot(row.state === 'asked' ? 'approval' : 'working', row.state === 'running'));
      if (row.state === 'asked') node.lastChild.append(', waiting on you');
      if (row.state === 'failed') node.classList.add('failed');
      return node;
    }
    case 'decision': {
      const node = lineNode(`chief-line chief-decision ${row.failed ? 'failed' : row.verdict}`, row.failed ? CircleAlert : row.verdict === 'yes' ? Check : X, row);
      if (row.at) node.lastChild.append(' ', time(row.at));
      return node;
    }
    case 'note': {
      const node = el('div', 'chief-note');
      for (const text of row.lines) { const line = el('div', 'chief-line'); line.append(dot('ready', false), el('span', null, text)); node.append(line); }
      return node;
    }
    case 'queue': return lineNode('chief-line', ListOrdered, row);
    case 'question': {
      const node = el('div', 'chief-line chief-decision yes');
      const body = el('div');
      for (const l of row.lines) { const p = el('div'); p.append(`${l.question} `, el('q', null, l.answer)); body.append(p); }
      node.append(icon(Check), body);
      return node;
    }
    case 'gap': {
      const node = el('div', 'chief-divider');
      const text = el('span', null, row.text);
      if (row.at) text.append(' ', time(row.at, { day: true }));
      // The stretch the Chief spent in a terminal: nothing said there shows here.
      if (row.to) {
        text.title = 'What was said in the terminal is not shown here. The Chief remembers it.';
        if (row.from) text.append(' ', time(row.from, { day: true }), ' –');
        text.append(' ', time(row.to, { day: true }));
      }
      node.append(text);
      return node;
    }
    default: return null; // the user's and the Chief's words, notices and errors: the chat view's own
  }
}

function lineNode(className, mark, { text, quote, detail }) {
  const node = el('div', className);
  if (mark) node.append(icon(mark));
  const body = el('span', null, text);
  if (quote) body.append(' ', el('q', null, quote));
  if (detail) body.append(el('span', 'chief-line-detail', detail));
  node.append(body);
  return node;
}

/** The time of day; `day`: with the date when that was another day. */
function time(at, { day = false } = {}) {
  const when = new Date(at);
  const date = day && when.toDateString() !== new Date().toDateString() ? { month: 'short', day: 'numeric' } : {};
  const node = el('time', null, when.toLocaleString([], { ...date, hour: '2-digit', minute: '2-digit' }));
  node.dateTime = at;
  node.title = when.toLocaleString();
  return node;
}

/** A run of reading: one line, its steps on a click. Open runs stay open while the line grows. */
function activityNode(row) {
  const node = el('div', `chief-activity${row.running ? ' running' : ''}${row.failed ? ' failed' : ''}`);
  const many = row.lines.length > 1 || row.lines.some((l) => l.error);
  const list = el('ul', 'chief-activity-lines');
  const head = many ? button('chief-activity-head', null, () => {
    if (!unfolded.delete(row.key)) unfolded.add(row.key);
    fold();
  }) : el('div', 'chief-activity-head');
  const fold = () => {
    list.hidden = !unfolded.has(row.key);
    head.setAttribute('aria-expanded', String(!list.hidden));
  };
  head.append(dot(row.running ? 'working' : 'off', row.running), el('span', null, row.label));
  node.append(head);
  if (many) {
    head.append(icon(ChevronRight, 12));
    for (const l of row.lines) { const li = el('li', l.state === 'error' ? 'failed' : '', l.text); if (l.error) li.append(el('span', 'chief-line-detail', l.error)); list.append(li); }
    node.append(list);
    fold();
  }
  return node;
}

/** What the screen shows of a conversation: what was said before each clear of the context, then what the Chief knows. */
function rowsOf(items) {
  const list = terminals();
  const m = current();
  const rows = M.timeline(items, { terminals: list, gaps: m && m.gap !== null ? [{ after: m.gap, text: 'While you were away' }] : [] });
  if (m) rows.unshift(...m.earlier.flatMap((session) => M.clearedRows(session, { terminals: list })));
  if (m && m.truncated) rows.unshift({ key: 'cut', kind: 'gap', text: 'Earlier messages are not shown' });
  running = rows.some((r) => (r.kind === 'activity' && r.running) || (r.kind === 'action' && r.state === 'running'));
  // An agent's text is redrawn when the terminals it names change.
  return rows.map((r) => (r.kind === 'agent' ? { ...r, refs: M.linkTerminals(r.text, list).filter((p) => p.ref).map((p) => p.ref) } : r));
}

function build() {
  const m = current();
  if (view) { drafts.set(view.id, view.draft()); view.destroy(); }
  view = createChatView(host, {
    opening: true,
    placeholder: '',
    rows: rowsOf,
    draw: drawRow,
    fillText: (node, text) => toDom(toTree(text, { links: (t) => M.linkTerminals(t, terminals()) }), node, { onRef: openHere }),
    send: (text) => call('send', { text }),
    stop: () => call('stop'),
    takeBack: (heldId) => call('takeBack', { heldId }),
    status: ({ status, working }) => (status === 'starting' ? { text: 'Starting the Chief', working: true } : working && !running ? { text: 'Thinking', working: true } : null),
    onState: ({ blank }) => host.classList.toggle('is-blank', blank),
  });
  view.id = idOf(shown);
  view.setDraft(drafts.get(view.id) || '');
  deck = createDeck(view.dock, {
    list: () => M.waitingOn(current(), terminals()),
    decide: (d, reply) => chats.decide(shown.projectPath, shown.key, d, reply),
    openTerminal: (d, id) => openHere(id),
    problem: (text) => view.setNotice(text),
    blocked: () => (current().connected ? '' : `You can decide once ${current().label} is connected again.`),
  });
  after = el('div', 'chief-start-after');
  host.append(after);
  kindLine = el('div', 'chief-kind-line');
  kindLine.setAttribute('role', 'status');
  host.insertBefore(kindLine, view.dock);
  host.querySelector('.chat-view-input').setAttribute('aria-label', `Message the Chief on ${where(m)}`);
  load(m);
  drawState();
}

/** The whole conversation as it is now. */
function load(m) {
  view.sessionId = m.state.sessionId;
  view.setEvents(m.events);
}

function drawState() {
  const m = current();
  if (!view || !m) return;
  const busy = m.state.status === 'working' || m.state.status === 'starting';
  view.setPhase(m.state.status === 'none' ? 'idle' : m.state.status);
  view.setHeld(m.state.held.map((h) => ({ id: h.id, text: h.text, ...(h.origin === 'queue' ? { label: 'Work the queue' } : {}) })),
    busy ? 'Sends when the Chief finishes this step' : 'Goes out with your next message. Send an empty one to let it go now.');
  view.setPlaceholder(busy ? 'Sends when this step is done' : `Message the Chief on ${where(m)}`);
  view.setLocked(M.lockedText(m));
  drawKind();
  drawDock();
  drawStart(m);
}

/**
 * The line above the message box while the Chief is not simply a
 * conversation: it runs in a terminal (open it, or bring it back), or a
 * switch waits for its turn to end (and can be taken back).
 */
function drawKind() {
  const m = current();
  if (!kindLine || !m) return;
  const wait = M.switchNotice(m);
  const there = !wait && m.connected && !m.legacy && inTerminal(m);
  kindLine.hidden = !wait && !there;
  if (kindLine.hidden) { kindLine.replaceChildren(); return; }
  const focus = kindLine.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  const text = el('span', 'chief-kind-text', wait ? wait.text : 'What is said in the terminal does not show on this screen. The Chief keeps it in mind.');
  const acts = el('span', 'chief-kind-actions');
  const add = (id, className, label, fn) => { const b = button(className, label, fn); b.dataset.id = id; b.disabled = moving; acts.append(b); };
  if (wait) add('undo', 'chief-btn', wait.undo, () => switchTo(wait.to));
  else {
    add('open', 'chief-btn primary', 'Open the terminal', openItsTerminal);
    add('back', 'chief-btn', 'Back to the conversation', () => switchTo('chat'));
  }
  kindLine.replaceChildren(icon(wait && wait.to === 'chat' ? MessageSquare : SquareTerminal), text, acts);
  if (focus) { const b = kindLine.querySelector(`[data-id="${CSS.escape(focus)}"]`); if (b) b.focus(); }
}

// ─── what waits, docked above the message box ───────────────

const drawDock = () => { if (deck && shown) deck.draw(idOf(shown)); };

/** Nothing said yet: what the Chief is for, something to ask, and what the agents do now. */
function drawStart(m) {
  if (!host.classList.contains('is-blank')) return;
  if (!m.connected) { // not read yet: whether there is a conversation is not known
    view.intro.replaceChildren(el('h2', null, `The Chief on ${m.label}`), el('p', null, 'Its conversation shows here once the server is connected.'));
    after.replaceChildren();
    view.redraw();
    return;
  }
  const title = el('h2', null, 'What should the Chief take care of?');
  const text = el('p', null, m.serverKey
    ? `This one runs on ${m.label}, in the project's clone there. It sees only the terminals on ${m.label} and keeps working while this Mac is away. Your first message starts it.`
    : 'It sees every terminal of this project on this Mac, tells you what each agent is doing and passes your instructions to the right one. Your first message starts it.');
  view.intro.replaceChildren(title, text);
  const ideas = el('div', 'chief-ideas');
  for (const idea of IDEAS) {
    const b = button('chief-idea', null, async () => { const r = await call('send', { text: idea }); if (!r.ok) view.setNotice(r.message); });
    b.append(icon(CornerDownRight, 13), el('span', null, idea));
    ideas.append(b);
  }
  after.replaceChildren(ideas, el('p', 'chief-start-live'));
  drawLive();
  view.redraw();
}

/** The start screen's line on the agents follows them while it is on screen. */
function drawLive() {
  const line = after && after.querySelector('.chief-start-live');
  if (line) line.textContent = M.agentsLine(terminals(), chats.waiting(current()));
}

// ─── the panel ──────────────────────────────────────────────

function draw() {
  const projectPath = state.getProjectPath();
  if (!panel || !panel.classList.contains('visible') || !projectPath) return;
  const key = chats.selected(projectPath);
  const m = chats.machine(projectPath, key);
  const next = { projectPath, key: m && m.kind === 'chat' ? key : chats.LOCAL };
  if (!shown || idOf(shown) !== idOf(next) || !view) {
    shown = next;
    menu = null;
    unfolded.clear();
    build();
  }
  if (!current().opened) chats.open(shown.projectPath, shown.key); // also once its server is back
  rail.draw(shown);
  drawBar();
}

function onChats({ projectPath, key, what, event }) {
  if (!panel || !panel.classList.contains('visible') || projectPath !== state.getProjectPath()) return;
  if (what === 'selected' || what === 'machines') { draw(); if (what === 'machines') drawState(); return; }
  if (shown && key === shown.key && view) {
    const m = current();
    if (what === 'event' && view.sessionId === event.sessionId) view.addEvent(event);
    else if (what === 'event') { load(m); view.sessionId = event.sessionId; } // a new session began
    else if (what === 'opened' || (what === 'state' && m.state.sessionId && view.sessionId !== m.state.sessionId) || (what === 'state' && !m.state.sessionId && m.state.status === 'none')) load(m);
    if (what !== 'event') drawState();
  }
  if (what !== 'event') { rail.draw(); drawBar(); }
}

/** A terminal changed: the side list follows, and the names in the conversation when one opened, closed or was renamed. */
function onTerminals() {
  if (!panel || !panel.classList.contains('visible') || !view) return;
  rail.draw();
  drawLive();
  const stuck = bar.querySelector('.chief-rail-btn .chief-count');
  if (Number(stuck ? stuck.textContent : 0) !== rail.agentsWaiting()) drawBar();
  const now = terminals().map((t) => `${t.id}:${t.workspaceName}:${t.name}`).join('|');
  if (now === names) return;
  names = now;
  view.redraw();
  drawDock();
}

function init() {
  panel = document.getElementById('chief-panel');
  if (!panel) {
    console.error('chiefScreen: #chief-panel not found — the Chief will not open');
    return;
  }
  bar = el('header', 'chief-bar');
  host = el('section', 'chief-chat');
  host.setAttribute('aria-label', 'Conversation with the Chief');
  const body = el('div', 'chief-body');
  rail = createRail();
  body.append(host, rail.node);
  panel.replaceChildren(bar, body);
  chats.onChange(onChats);
  laneStatus.onChange(onTerminals);
  require('../queueView').onChange(() => { if (isShown()) rail.draw(); });
  state.onProjectChange(() => draw());
  document.addEventListener('mousedown', (e) => {
    if (menu && !e.target.closest('.chief-menu-wrap')) setMenu(null);
  }, true);
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu) { e.stopPropagation(); const id = menu === 'mode' ? 'mode' : 'more'; setMenu(null); bar.querySelector(`[data-id="${id}"]`).focus(); }
    else if (e.key === 'Escape' && railOpen) { e.stopPropagation(); railOpen = false; drawBar(); bar.querySelector('.chief-rail-btn').focus(); }
  });
}

/** multiTerminalUI's contract for a panel: the element carries `.visible` while it is on screen. */
function show() {
  if (!panel) return;
  panel.classList.add('visible');
  draw();
  drawState();
  if (view) view.focus();
  clearInterval(clock);
  clock = setInterval(() => rail.draw(), 30000);
}

function hide() {
  if (!panel) return;
  if (view) drafts.set(view.id, view.draft());
  menu = null;
  railOpen = false;
  clearInterval(clock);
  panel.classList.remove('visible');
}

const isShown = () => !!panel && panel.classList.contains('visible');

module.exports = { init, show, hide, isShown };
