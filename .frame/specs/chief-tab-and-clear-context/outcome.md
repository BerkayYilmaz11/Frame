## T01 — Keep a cleared conversation in the Chief's host

`fresh` in `chiefChatHost.js` now logs a `cleared` event and keeps the session's id in `earlier` (`chief-chats.json`); the next message starts an empty session, and waiting messages, agents and queue are untouched. `open` answers with `earlier` (one entry per session, oldest first, sharing the 1,500 events through `chiefChat.trimChain`) and `earlierCut`. A log the session layer has dropped is passed over and leaves the list at the next clear. The wire method keeps the name `fresh`, which installed servers know.

_Captured: 2026-12-20 · 5 file change(s)_

---

## T02 — Follow a clear in the window

`chiefChats.js` keeps the sessions before each clear per machine (`earlier`) and whether the machine's host sends them (`keeps`, false on an older server, where a clear still empties the screen). A change of session moves the events over at once; the next `open` replaces them with the host's. What did not fit the limit counts as `truncated`.

_Captured: 2026-12-20 · 2 file change(s)_

---

## T03 — Earlier messages and the live line as plain data

Added `clearedRows` and `agentsLine` to `chiefModel.js`. Nothing in an earlier session is live or running, what its process did after the clear is left out, and its row keys carry the session id. A permission or question of the CLI that the clear cut off says "The context was cleared.", one that a Stop ended does not.

_Captured: 2026-12-20 · 2 file change(s)_

---

## T04 — Draw what was said before a clear

`chiefScreen.js` draws `chiefModel.clearedRows` of every earlier session above the current conversation; the "Earlier messages are not shown" line stays at the very top. The divider carries the time of the clear, with the date on another day. After a clear the conversation is not blank, so the start screen does not come back. Not seen in a running window: this host has no display.

_Captured: 2026-12-20 · 2 file change(s)_

---

## T05 — Reword the ⋯ menu

Replaced "New conversation" in `chiefScreen.js` with "Clear context" and its confirmation, and reworded the notes setting with a line on what off means. For a server on an older version (`keeps` false) the confirmation says the messages leave the screen and that updating Frame Server keeps them. Not seen in a running window: this host has no display.

_Captured: 2026-12-20 · 2 file change(s)_

---

## T06 — Rebuild the start screen

The start screen in `chiefScreen.js` is the introduction, the questions and `chiefModel.agentsLine`, redrawn whenever a terminal of the Chief's machine changes. The mode table with its switch stays in the mode panel alone; the start screen's own styles for it are gone. Not seen in a running window: this host has no display.

_Captured: 2026-12-20 · 2 file change(s)_

---

## T07 — Add the Chief tab beside Home

`terminalTabBar.js` draws a Chief tab beside Home from `chiefLane.tabState()` and redraws it by itself when the Chief changes; a click goes to `openSelected`, the same screen and machine as the sidebar row, and leaves the selected workspace alone. `multiTerminalUI.js` tells `chiefLane` the surface on every state change, since the sidebar does so only while its Project tab is mounted. This overturns `chief-chat-screen` B1. Not seen in a running window: this host has no display.

_Captured: 2026-12-20 · 4 file change(s)_

---

## T08 — The number on the Chief tab, with the decisions under it

`chiefLane.tabState()` brings the tab's number, counted as the row's, and `togglePeek(at)` opens the one popover at the number that was clicked, moves it or closes it. `chiefPeek.js` stands under an anchor in the top bar and beside one in the sidebar; the notice's Decide opens at the sidebar, or at the tab when neither row nor strip is on screen. Not seen in a running window: this host has no display.

_Captured: 2026-12-20 · 4 file change(s)_

---

## T09 — Guide, README and comments

Described the Chief tab and Clear context in `guideContent.js`, `guideSketches.js` and `README.md`, and corrected the comments on where the Chief opens from. "New conversation" is nowhere left in the sources or the guide. Also removed `chiefPeek`'s `toggle`, which had no caller since T08. Followup: `test/structureRead.test.js:107` fails most runs on a fast disk, because two writes of the same size get the same timestamp.

_Captured: 2026-12-20 · 6 file change(s)_

---
