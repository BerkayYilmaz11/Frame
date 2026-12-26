/**
 * The Chief across a relaunch: the real sessionRestore, leadManager and
 * leadHost on a temporary home, with the terminals stubbed. A relaunch is a
 * freeze (teardown) and a fresh `init` from the file on disk.
 *
 * Pinned: a resumed Chief refuses terminal ids from before the relaunch; a
 * session id must be a UUID; the Chief terminal is registered as the Chief.
 * This Mac's Chief is a conversation (chief-chat-screen), so no terminal Chief
 * is resumed here; a server's is pinned in test/serverRestore*.test.js.
 */

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('node:module');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'chief-restore-'));
const savedHome = process.env.HOME;
process.env.HOME = HOME;

const A = '/work/a';
const S1 = 'a89de792-a745-4fbb-a9a5-df6df97cb566';

const w = {};
const tracked = [];
const ptyStub = {
  onTerminalExit() {}, serverTerminalInfo: () => null,
  listTerminals: (p) => [...w.leads].filter(([, q]) => q === p).map(([id]) => ({ id, projectPath: p, lead: true })).concat({ id: 'term-7', projectPath: p, workspace: 'main', cwd: p }),
  agentStatus: (id) => w.status[id] || { status: 'ready', agent: null },
  pasteMode: () => true, getLastUserInputAt: () => null,
  writeToTerminal: (id, data) => w.writes.push([id, data]),
  isLeadTerminal: (id) => w.leads.has(id),
  leadTerminalOf: (p) => ([...w.leads].find(([, q]) => q === p) || [null])[0]
};
const loadOriginal = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => HOME, on() {} }, ipcMain: {}, BrowserWindow: { getAllWindows: () => [] } };
  if (request === './analytics') return { track: (name) => tracked.push(name) };
  if (request === './ptyManager') return ptyStub;
  if (request === './serverConnection') return { of: () => null, on() {}, all: () => [] };
  return loadOriginal.call(this, request, ...rest);
};
const sessionRestore = require('../src/main/sessionRestore');
const leadManager = require('../src/main/leadManager');
const handlers = {};
const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; }, on: (ch, fn) => { handlers[ch] = fn; } };
leadManager.setupIPC(ipcMain);
sessionRestore.setupIPC(ipcMain);

const storeFile = path.join(HOME, '.frame', 'session-restore.json');

/** Frame starts: main's modules read what the last run left; `projects` is the store file. */
function launch(projects) {
  sessionRestore.freeze();
  if (projects) {
    fs.mkdirSync(path.dirname(storeFile), { recursive: true });
    fs.writeFileSync(storeFile, JSON.stringify({ version: 1, lastActiveProject: A, projects }));
  }
  leadManager.shutdown();
  leadManager.init(null);
  // The watcher would keep the test process alive.
  const fsSafe = require('../src/main/fsSafe');
  const { safeWatch } = fsSafe;
  fsSafe.safeWatch = () => null;
  try { sessionRestore.init(); } finally { fsSafe.safeWatch = safeWatch; }
}

let n = 0;
const nextId = () => `term-${100 + ++n}`;

beforeEach(() => {
  Object.assign(w, { leads: new Map(), status: {}, writes: [] });
  tracked.length = 0;
});
after(() => {
  leadManager.shutdown();
  Module._load = loadOriginal;
  process.env.HOME = savedHome;
  fs.rmSync(HOME, { recursive: true, force: true });
});

test('a resumed Chief must list the terminals before it uses an id; a fresh one need not', async () => {
  launch({});
  const id = nextId();
  const host = leadManager.getHost();
  await host.startChief({ chiefId: id, projectPath: A, resumeSessionId: S1 });
  const chiefNow = () => {
    const file = path.join(HOME, '.frame', 'run', `lead-${id}.json`);
    return host._chiefForToken(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers['frame-lead'].env.FRAME_LEAD_TOKEN);
  };
  const tool = async (chief, name, args = {}) => (await host._handle(chief, { id: 1, type: 'call', tool: name, args })).result;
  const chief = chiefNow();
  assert.equal((await tool(chief, 'terminal_send', { id: 'term-7', text: 'go on', wait: 0 })).code, 'stale-ids');
  assert.deepEqual((await tool(chief, 'terminals_list')).terminals.map((t) => t.id), ['term-7']);
  assert.equal((await tool(chief, 'terminal_read', { id: 'term-7', mode: 'activity' })).id, 'term-7');

  await host.startChief({ chiefId: id, projectPath: A });
  assert.equal((await tool(chiefNow(), 'terminal_read', { id: 'term-7', mode: 'activity' })).id, 'term-7');
});

test('startChief refuses a session id that is not a UUID', async () => {
  launch({});
  await assert.rejects(leadManager.getHost().startChief({ chiefId: 'term-1', projectPath: A, resumeSessionId: `${S1}; ls` }), /session id/);
});

test('ptyManager: the Chief terminal reports its session and is registered as the Chief', () => {
  const spawned = [];
  const seen = [];
  const outer = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'node-pty') return { spawn: (sh, args, o) => { spawned.push(o.env); return { pid: 1, process: 'zsh', onData() {}, onExit() {}, write() {}, kill() {} }; } };
    if (request === './sessionRestore') return { ...sessionRestore, envFor: (id) => ({ FRAME_TERMINAL_ID: id }), registerTerminal: (id, o) => seen.push([id, o]), freeze() {} };
    return outer.call(this, request, ...rest);
  };
  try {
    const pty = require('../src/main/ptyManager');
    const id = pty.createTerminal(HOME, A, null, null, 'main', { lead: true });
    assert.equal(spawned[0].FRAME_TERMINAL_ID, id);
    assert.deepEqual([seen[0][0], seen[0][1].lead, seen[0][1].projectPath], [id, true, A]);
    assert.throws(() => pty.createTerminal(HOME, A, null, null, 'main', { lead: true }), (e) => e.code === 'LEAD_EXISTS');
    pty.createTerminal(HOME, A);
    assert.equal(seen[1][1].lead, false);
    pty.destroyAll();
  } finally {
    Module._load = outer;
  }
});
