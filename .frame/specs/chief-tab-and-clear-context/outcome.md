## T01 — Keep a cleared conversation in the Chief's host

`fresh` in `chiefChatHost.js` now logs a `cleared` event and keeps the session's id in `earlier` (`chief-chats.json`); the next message starts an empty session, and waiting messages, agents and queue are untouched. `open` answers with `earlier` (one entry per session, oldest first, sharing the 1,500 events through `chiefChat.trimChain`) and `earlierCut`. A log the session layer has dropped is passed over and leaves the list at the next clear. The wire method keeps the name `fresh`, which installed servers know.

_Captured: 2026-12-20 · 5 file change(s)_

---
