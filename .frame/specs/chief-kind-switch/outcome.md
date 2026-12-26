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
