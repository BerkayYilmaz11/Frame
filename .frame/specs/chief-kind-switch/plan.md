# Plan — Chief kind switch

## Architecture

### Resolved plan-time decisions

Business

- **B1 · How far a choice reaches.** One default in Frame Settings, and each switch is remembered per project and machine. Rejected: only the global setting. Why: the phone is needed for one project's server Chief, not for every Chief the user has. (auto-decided — full auto)
- **B2 · Where a server's choice lives.** On the server, in its `chief-chats.json`, beside the session id. Rejected: on the desktop, sent with each start. Why: the server restores by itself after a restart and a second desktop must find the same kind. (auto-decided — full auto)
- **B3 · What the conversation shows for turns made in a terminal.** One line, "Continued in a terminal, <from> – <to>". Rejected: reading those turns from the CLI's transcript. Why: the transcript is the CLI's own format, and the line is enough to explain a gap. (auto-decided — full auto)
- **B4 · Remote Control.** Frame starts the terminal Chief plainly and tells the user to type `/remote-control`. Rejected: a per-machine "start with Remote Control" switch. Why: Frame never answers Claude's "Enable Remote Control?" (CLI embedding policy), so a launch flag would leave a prompt nobody answers on an unattended server. (auto-decided — full auto)
- **B5 · When the Settings default takes effect.** When the user opens a Chief that has no kind of its own, as an ordinary switch. A host without a recorded kind runs a conversation. Rejected: the host reads the default itself. Why: a server has no Settings, and an existing conversation then carries over through the same code as any switch. (auto-decided — full auto)
- **B6 · Messages that wait when the Chief moves to a terminal.** They stay waiting and go out with the first message after the Chief is back. Rejected: typing them into the terminal. Why: the switch must not start a turn the user did not ask for there. (auto-decided — full auto)
- **B7 · A switch that waits can be taken back.** Asking for the kind the Chief has now cancels a waiting switch. Rejected: no way out. Why: a turn can run for a long time. (auto-decided — full auto)
- **B8 · The Chief terminal after "Back to the conversation".** It is closed. Rejected: leaving it at the shell. Why: a pinned terminal with a Start overlay beside a running conversation invites a second Chief. (auto-decided — full auto)
- **B9 · How a terminal Chief learns where it now runs.** Frame's own first message (`[Frame] …`), delivered once the CLI is at its prompt, through the path event notes use. Rejected: a prompt argument on the launch command. Why: the note path already waits for the prompt and never joins a draft; a command-line prompt would also be replayed by a restore. (auto-decided — full auto)
- **B10 · Start Chief in a terminal whose Chief has exited.** A new conversation, as on `upstream/main`. After the next switch back, the earlier one stays readable above a divider, as after Clear context. Decided silently: it is the restored behaviour.

Technical

- **T1 · How approvals survive a switch.** `leadHost` moves the registered Chief to its new id in place: the same object gets the new id, and approval records, queued notes and the note watcher are re-keyed. Rejected: stop the old Chief and register a new one. Why: `stopChief` cancels every card and every closure that holds the old Chief (leadHost.js:1647), which breaks "approvals that wait stay waiting". (auto-decided — full auto)
- **T2 · Where the switch runs.** In `chiefChatHost`, with a `terminal` adapter per machine. Rejected: the renderer drives it on the desktop. Why: a server must finish a waiting switch with no desktop connected, and one code path serves both machines. (auto-decided — full auto)
- **T3 · How a terminal Chief is ended.** Frame types `/exit` when the Chief is at its prompt with no draft, and waits up to 15 s for the shell. If it does not exit, the switch fails with what to type and the kind stays. Rejected: SIGTERM to the CLI. Why: `/exit` is what the user would type, and a signal can cut a transcript write. (auto-decided — full auto)
- **T4 · Which session a terminal Chief has.** `sessionRestore.sessionOf(terminalId)`, else the CLI's own `sessions/<pid>.json`, read before `/exit`. The session layer gets `adopt` for an id Frame did not start (a Chief begun in a terminal, or after `/clear`). Unknown id: the switch is refused. Rejected: `--session-id` on every terminal start. Why: `/clear` changes the id anyway, so the record must be read either way. (auto-decided — full auto)
- **T5 · The wire.** `switch` is one more entry in `chiefChat.METHODS`, so it is `chief.switch` on a server without further code. The kind travels in `state`. A server that answers "Unknown method" to `chief.switch` gets a sentence naming the update. Rejected: a version probe. Why: the existing `chief.*` detection works the same way. (auto-decided — full auto)
- **T6 · A resume that does not come up.** Checked by the rule `src/server/restore.js` uses (in front within 8 s, still there 3 s later). On failure the Chief is moved back to the conversation, cards intact, with an error line. Rejected: leaving a Start overlay. Why: the user asked to continue a conversation, not to lose it. (auto-decided — full auto)
- **T7 · Test posture: everything testable.** The record shows `src/main/`, `src/shared/`, `src/server/` and pure renderer models under test, hosts with fakes. DOM code stays untested. (auto-decided — full auto)
- **T8 · Drift: `frame-cloud-early-access` shows as in flight on `frameSettingsModal.js`.** It is done in git; the working tree's `status.json` was flipped by the installed app. No collision. Decided silently.
- **T9 · Drift: "its tests return".** `test/chiefRestore.test.js` and `test/chiefStart.test.js` get their `upstream/main` cases back, with a terminal kind set first, since a local `LEAD_START` is now refused for a conversation.

### Data

`chief-chats.json`, per project (`src/shared/chiefChat.js`):

```
{ sessionId, startedAt, roleKey, held?, earlier?,
  kind?: 'chat' | 'terminal',   // absent: never chosen → a conversation
  since?: ISO,                  // when it moved to the terminal
  moved?: true }                // back from a terminal: the next message carries the note
```

`state` (to windows, `chief.state`): adds `kind`, `chosen` (a kind is recorded), `switching` (`null | 'terminal' | 'chat'`: a switch waits for the turn to end).

`switch` request: `{ method: 'switch', projectPath, kind }` → `{ ok: true, kind }`, `{ ok: true, waiting: true }`, `{ ok: true, cancelled: true }` or `{ ok: false, reason, message }`.

Setting: `chief-default-kind` in `user-settings.json` (`'chat'` when absent).

### Components

- **`src/shared/chiefKind.js` (new, pure).** The two kinds, `normalize`, the note for a terminal Chief, the preface for a Chief back in the conversation, the `/exit` text, the Remote Control hint, and `leaveTerminal({ status, agent, linked, draft })` → `go | wait | refuse(reason)`.
- **`leadHost`.** `startChief({ …, from })` and `registerChat({ …, from })`: when `from` names a registered Chief of the same project, that Chief becomes the new one in one synchronous step (old token and config gone, then the new registration). `rules.rekeyApprovals` moves the records. The old id's windows get an empty list, the new id's the full one. Also `tell(chiefId, text)` (Frame's own message, as `queueStart` sends) and `hasDraft(id)`.
- **Session layer.** `agentSessionHost.adopt({ id, host, folder, tools, policy })`: a stopped record for a session the CLI already has, so `resume` works on it.
- **`chiefChatHost`.** `kind(projectPath)`, `switchKind(projectPath, kind)`. `send`, `queueStart` and `fresh` are refused while the kind is terminal. Options gain `terminal`:

```
terminal = {
  find(projectPath) → id | null        the project's Chief terminal on this machine
  open(projectPath) → Promise<id>      find, else create
  shellReady(id) → Promise             at its prompt, or waited long enough
  status(id) → { status, agent }
  write(id, data)
  session(id) → Promise<{ sessionId, transcriptPath } | null>
  started(id, projectPath, session | null) · stopped(id)     sessionRestore
  close(id)
}
```

**To a terminal:** not idle → `switching = 'terminal'`, done on `turn_end` before held messages. Then: `sessions.stop` → `terminal.open` → `shellReady` → `lead.startChief({ chiefId: terminalId, resumeSessionId, from: chat id if registered })` → type the command → `terminal.started` → store `kind`, `since` → came-up check (T6) → `lead.tell` with the note. No session yet: the terminal opens with its Start overlay and nothing is typed.

**To the conversation:** `chiefKind.leaveTerminal` on the terminal's status; `wait` polls once a second with `switching = 'chat'`. Then: read the session id → `/exit` → wait for the shell → `lead.registerChat({ from: terminalId })` → `terminal.stopped`, `terminal.close` → a different id is adopted and the old one goes to `earlier` → log `host` event `terminal { from, to }` → store `kind: 'chat'`, `moved`. The next message resumes with `claude -p --resume` and the preface.

- **Desktop (`leadManager`).** Builds the adapter over `ptyManager`, `sessionRestore` and the window (`LEAD_OPEN_TERMINAL_REQUEST` with `lead`). `LEAD_START`, `LEAD_STOP`, `LEAD_QUEUE_START`, `LEAD_LINK` and `LEAD_RESUME_CHECK` serve a local terminal again, as on `upstream/main`; a local `LEAD_START` is refused unless the project's kind is terminal.
- **Server (`src/server/lead.js`).** The adapter over `terminals` (`restoreTerminal` with `lead`, new `closeTerminal`) and `sessionRestore`; a terminal it opens is announced with `lead.terminalOpened`. `restore.js` is unchanged: it already resumes a saved terminal Chief, and the kind is in `chief-chats.json`.
- **Window.** `chiefChats` takes `kind`, `chosen`, `switching` from `state` and keeps `legacy` for a server without `chief.*`. `chiefLane` opens the local Chief terminal when the kind is terminal (create, decorate, resume once per launch), adds "Back to the conversation" beside the mode chip, and applies the Settings default on open. `chiefScreen` adds "Continue in a terminal" to ⋯, a line while a switch waits, and a locked state with "Open the terminal" and "Back to the conversation" for a Chief that runs in a terminal. `chiefModel` phrases the `terminal` line and the locked text.

## Files

- `src/shared/chiefKind.js` — **New.** Pure rules and texts of the kind and the switch.
- `src/shared/chiefChat.js` — **Modified.** `kind`, `since`, `moved` in the store; `switch` in `METHODS`.
- `src/shared/leadRules.js` — **Modified.** `rekeyApprovals(state, from, to)`.
- `src/shared/agentSessionCore.js` — **Modified.** `validateAdopt`.
- `src/shared/ipcChannels.js` — **Modified.** `LEAD_RESUME_CHECK` back; `lead` on the open-terminal request; comments.
- `src/main/leadHost.js` — **Modified.** `from` in `startChief` / `registerChat`, `tell`, `hasDraft`.
- `src/main/agentSessionHost.js` — **Modified.** `adopt`.
- `src/main/agentSessionsService.js` — **Modified.** `adopt` passed through.
- `src/main/chiefChatHost.js` — **Modified.** Kind in state, `switchKind`, refusals in terminal kind, the preface after a return.
- `src/main/leadManager.js` — **Modified.** Terminal adapter; the local terminal Chief's IPC back.
- `src/server/lead.js` — **Modified.** Terminal adapter for the server's host.
- `src/server/terminals.js` — **Modified.** `closeTerminal(terminalId)` for the server's own use.
- `src/renderer/terminalManager.js` — **Modified.** The open-terminal request can ask for the Chief terminal.
- `src/renderer/chief/chiefChats.js` — **Modified.** `kind`, `chosen`, `switching`, `legacy`; `switchKind`.
- `src/renderer/chief/chiefModel.js` — **Modified.** The `terminal` line; locked text and status line for a terminal kind.
- `src/renderer/chief/chiefScreen.js` — **Modified.** ⋯ item, waiting line, terminal state.
- `src/renderer/chiefLane.js` — **Modified.** Local terminal Chief, Back button, default on open.
- `src/renderer/frameSettingsModal.js` — **Modified.** The default kind select.
- `index.html` — **Modified.** The select's row in Frame Settings.
- `src/renderer/styles/components/chief.css` — **Modified.** The Back button in the terminal's top row.
- `src/renderer/styles/components/chief-screen.css` — **Modified.** The terminal state and the waiting line.
- `src/renderer/guide/guideContent.js` — **Modified.** The two kinds and how to switch.
- `README.md` — **Modified.** The same, briefly, with the Remote Control note.
- `src/server/README.md` — **Modified.** What comes back after a restart, per kind.
- `test/chiefKind.test.js` — **New.** The pure rules.
- `test/chiefChat.test.js` — **Modified.** Store fields and `switch`.
- `test/leadRules.test.js` — **Modified.** `rekeyApprovals`.
- `test/leadHost.test.js` — **Modified.** The move: one Chief, cards and notes kept, old token dead.
- `test/agentSessionHost.test.js` — **Modified.** `adopt`, then `resume`.
- `test/chiefChatHost.test.js` — **Modified.** Both directions, waiting, cancel, a failed resume, refusals.
- `test/chiefRestore.test.js` — **Modified.** The `upstream/main` cases back, for the terminal kind.
- `test/chiefStart.test.js` — **Modified.** The same.
- `test/serverChief.test.js` — **Modified.** `chief.switch` on a server, and the kind after a restart of the host.
- `test/chiefModel.test.js` — **Modified.** The `terminal` line and the locked text.
- `test/chiefChats.test.js` — **Modified.** Kind taken from `state`.

## Footprint

- src/shared/chiefKind.js
- src/shared/chiefChat.js
- src/shared/leadRules.js
- src/shared/agentSessionCore.js
- src/shared/ipcChannels.js
- src/main/leadHost.js
- src/main/agentSessionHost.js
- src/main/agentSessionsService.js
- src/main/chiefChatHost.js
- src/main/leadManager.js
- src/server/lead.js
- src/server/terminals.js
- src/renderer/terminalManager.js
- src/renderer/chief/chiefChats.js
- src/renderer/chief/chiefModel.js
- src/renderer/chief/chiefScreen.js
- src/renderer/chiefLane.js
- src/renderer/frameSettingsModal.js
- index.html
- src/renderer/styles/components/chief.css
- src/renderer/styles/components/chief-screen.css
- src/renderer/guide/guideContent.js
- README.md
- src/server/README.md
- test/chiefKind.test.js
- test/chiefChat.test.js
- test/leadRules.test.js
- test/leadHost.test.js
- test/agentSessionHost.test.js
- test/chiefChatHost.test.js
- test/chiefRestore.test.js
- test/chiefStart.test.js
- test/serverChief.test.js
- test/chiefModel.test.js
- test/chiefChats.test.js

## Dependencies

None

## Sequencing

1. **Pure rules.** Add `src/shared/chiefKind.js`; add `kind`, `since`, `moved` and `switch` to `src/shared/chiefChat.js`; add `rekeyApprovals` to `src/shared/leadRules.js`. Tests: `test/chiefKind.test.js` (new), `test/chiefChat.test.js`, `test/leadRules.test.js`.
2. **Move a Chief inside `leadHost`.** `from` in `startChief` and `registerChat`, plus `tell` and `hasDraft`. `test/leadHost.test.js`: after a move exactly one Chief is listed, pending cards keep their ids and can still be decided, a queued note arrives once, the old token is refused, and the command of a resumed terminal Chief carries the `frame-lead` config.
3. **Adopt a session.** `validateAdopt` in `src/shared/agentSessionCore.js`, `adopt` in `src/main/agentSessionHost.js` and `agentSessionsService.js`. `test/agentSessionHost.test.js`: an adopted id resumes with `--resume`; a known id is left alone; a bad id is refused.
4. **The switch in `chiefChatHost`.** Kind in state, `switchKind` both ways with the `terminal` adapter, waiting and cancel, the failed resume, refusals of `send` / `queueStart` / `fresh` in terminal kind, the note and the preface. `test/chiefChatHost.test.js` with a fake adapter.
5. **Desktop wiring.** The adapter and the restored local IPC in `src/main/leadManager.js`; `LEAD_RESUME_CHECK` in `src/shared/ipcChannels.js`; `lead` in the open-terminal request (`src/renderer/terminalManager.js`). `test/chiefRestore.test.js` and `test/chiefStart.test.js` get the `upstream/main` cases back for the terminal kind, and a refusal for a conversation.
6. **Server wiring.** The adapter in `src/server/lead.js`, `closeTerminal` in `src/server/terminals.js`. `test/serverChief.test.js`: `chief.switch` both ways on a server, and the kind read back by a new host on the same home.
7. **What the window knows.** `kind`, `chosen`, `switching`, `legacy` and `switchKind` in `src/renderer/chief/chiefChats.js`; the `terminal` line, the locked text and the status line in `src/renderer/chief/chiefModel.js`. Tests: `test/chiefChats.test.js`, `test/chiefModel.test.js`.
8. **The terminal Chief in the window.** `src/renderer/chiefLane.js`: this Mac's Chief terminal for the terminal kind (create, decorate, resume once per launch), "Back to the conversation" beside the mode chip with its waiting state, the Settings default applied on open; `src/renderer/styles/components/chief.css`.
9. **The Chief screen.** `src/renderer/chief/chiefScreen.js`: "Continue in a terminal" in ⋯ with the Remote Control hint, the waiting line, the terminal state; `src/renderer/styles/components/chief-screen.css`.
10. **The default in Frame Settings.** The row in `index.html` and its select in `src/renderer/frameSettingsModal.js`.
11. **Words.** `src/renderer/guide/guideContent.js`, `README.md`, `src/server/README.md`.
