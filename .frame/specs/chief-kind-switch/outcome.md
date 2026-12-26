## T01 — The pure rules of the kind

Added `src/shared/chiefKind.js` (kinds, `normalize` / `chosen`, `leaveTerminal`, the note for a terminal Chief, the preface for one back in the conversation, the `/exit` text and the Remote Control hint). `chiefChat.js` keeps `kind`, `since` and `moved` per project and has `switch` in `METHODS`; `leadRules.js` has `rekeyApprovals`. A record without a kind is a conversation that nobody chose, so stored files need no migration.

_Captured: 2026-12-26 · 6 file change(s)_

---
## T02 — The Chief moves in place inside leadHost

`startChief` and `registerChat` take `from`, and `move` re-keys the registered Chief in one synchronous step: the same object, its pending cards (`rekeyApprovals`), its queues and its note watcher's unwritten events under the new id; nothing is cancelled. A moved terminal Chief is `coming` until its CLI is at its prompt, and the pump holds everything for it until then — without that, a note queued for the conversation was refused as "agent gone" at the terminal's shell. `tell` and `hasDraft` are exported for the switch.

_Captured: 2026-12-26 · 2 file change(s)_

---
## T03 — The session layer adopts a conversation that began elsewhere

`agentSessionHost.adopt` adds a stopped record for a session id the CLI already has, checked by `agentSessionCore.validateAdopt`; `resume` then continues it under the same id. It starts no process, leaves a known session as it is and refuses one that belongs to another host. `agentSessionsService` passes it through.

_Captured: 2026-12-26 · 4 file change(s)_

---
## T04 — The switch in chiefChatHost

`switchKind` moves a Chief between the conversation and the project's Chief terminal on one Claude session, through a `terminal` adapter each machine supplies; `kind`, `chosen` and `switching` travel in the state. A switch asked for mid-turn waits and can be taken back, held messages keep waiting until the Chief is back, a resume that does not come up moves the Chief back with its cards, and a terminal session under another id is adopted with the earlier one kept readable. Tests use the real `leadHost` and session host with a fake terminal; the real CLI's `/exit` and interactive resume are not covered by them.

_Captured: 2026-12-26 · 2 file change(s)_

---
## T05 — This Mac's wiring

`leadManager` builds the `chiefTerminal` adapter for the switch and serves this Mac's Chief terminal again through `LEAD_START` (with `resume`), `LEAD_RESUME_CHECK`, `LEAD_STOP`, `LEAD_QUEUE_START` and `LEAD_LINK`, as on `upstream/main`; a local start is refused while the project's kind is a conversation. `LEAD_STOP` and `LEAD_RESUME_CHECK` ignore a Chief that `chiefChatHost` is moving, or Frame's own `/exit` would cancel its cards. `test/chiefRestore.test.js` has upstream's cases back for the terminal kind; `test/chiefStart.test.js` follows with T08 because it drives the lane, and `test/chiefLink.test.js` (outside the plan's Files) was updated with the user's approval.

_Captured: 2026-12-26 · 7 file change(s)_

---
## T06 — Frame Server's wiring

`src/server/lead.js` builds the server's Chief terminal adapter: the project's Chief terminal is found or opened by the server itself (`lead.terminalOpened`), its session comes from `sessionRestore` or the CLI's pid file, and `terminals.closeTerminal` (new) closes it after the switch back. `chief.switch` needs no further code, and `lead.stop` ignores a Chief the switch is moving. `restore.js` and `lead.start` are unchanged, so the server does not itself refuse a terminal start for a conversation; `test/serverChief.test.js` proves the switch both ways and the kind read back after a restart, on stubbed terminals.

_Captured: 2026-12-26 · 3 file change(s)_

---
## T07 — What the window knows of the kind

`chiefChats` reads `kind`, `chosen` and `switching` from the Chief's state, keeps `legacy` for a server without `chief.*`, and has `runsIn` and `switchKind`; `chiefModel` has the "Continued in a terminal" divider (with `from` / `to` for the screen to format), `kindOf`, `switchNotice`, the status words and the locked text. A machine's `kind` still means how Frame reaches the Chief there; the Chief's own kind is `state.kind`. A server that has the conversation but not the switch answers with reason `outdated` from `leadManager.callServerChief`.

_Captured: 2026-12-26 · 6 file change(s)_

---
## T08 — The terminal Chief in the window

`chiefLane` has this Mac's Chief terminal back for the terminal kind only: `ensureLocal`, the resume once per launch, and a reopen after its shell exits unless the Chief went back to the conversation. "Back to the conversation" sits beside the mode chip and under Start Chief, shows when the switch waits for a turn, and takes that wait back; the center follows a Chief that changes kind, and the Settings default is applied on open, once per window, to a Chief nobody chose a kind for. Covered on a fake DOM in `test/chiefStart.test.js`; none of it was looked at in the running app.

_Captured: 2026-12-26 · 3 file change(s)_

---
## T09 — The kind switch on the Chief screen

`chiefScreen` offers "Continue in a terminal" in the ⋯ menu (and "Back to the conversation" for a Chief that is there), and draws one line above the message box: the two actions while the Chief runs in a terminal, or the waiting sentence with its undo while a switch waits for a turn. The terminal divider shows from–to times. No test covers this file; it was checked only by the full suite and a bundle build, not on screen.

_Captured: 2026-12-26 · 2 file change(s)_

---
## T10 — The default kind in Frame Settings

Frame Settings ▸ Chief ▸ "Chief runs as" (Conversation / Terminal) writes the user setting `chief-default-kind`, which `chiefLane` applies when a Chief without a choice of its own is opened. No analytics event is sent for it, because the event allowlist is outside the plan. Not seen in the app.

_Captured: 2026-12-26 · 2 file change(s)_

---
## T11 — Docs: the two kinds of a Chief

The guide's Chief entry, `README.md` and `src/server/README.md` describe the conversation and terminal kinds, the switch each way, Remote Control as something the user types, the Settings default and what a restart brings back. They describe the design; the real CLI and a real server were not exercised.

_Captured: 2026-12-26 · 3 file change(s)_

---
