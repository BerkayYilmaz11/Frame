## T01 — Keep a cleared conversation in the Chief's host

`fresh` in `chiefChatHost.js` now logs a `cleared` event and keeps the session's id in `earlier` (`chief-chats.json`); the next message starts an empty session, and waiting messages, agents and queue are untouched. `open` answers with `earlier` (one entry per session, oldest first, sharing the 1,500 events through `chiefChat.trimChain`) and `earlierCut`. A log the session layer has dropped is passed over and leaves the list at the next clear. The wire method keeps the name `fresh`, which installed servers know.

_Captured: 2026-12-20 · 5 file change(s)_

---

## T02 — Follow a clear in the window

`chiefChats.js` keeps the sessions before each clear per machine (`earlier`) and whether the machine's host sends them (`keeps`, false on an older server, where a clear still empties the screen). A change of session moves the events over at once; the next `open` replaces them with the host's. What did not fit the limit counts as `truncated`.

_Captured: 2026-12-20 · 2 file change(s)_

---
