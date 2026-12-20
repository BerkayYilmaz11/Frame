# Plan — Chief tab and clear context

## Architecture

### Resolved plan-time decisions

Business

- **B1 · How far back do cleared messages stay on screen? → Everything the session layer still keeps, within the 1,500 events a window loads today.** The budget goes to the newest messages first; what does not fit is announced by the existing "Earlier messages are not shown" line. Rejected: only the conversation before the last clear, which would make a second clear remove messages, against "each clear has its own line". (auto-decided — full auto)
- **B2 · What does the confirmation say on a server that still clears the old way? → What happens there: the messages leave the screen.** The spec keeps such a server's behavior, so the sentence "its messages stay on screen" would be false. Rejected: one wording everywhere. (auto-decided — full auto)
- **B3 · Which agents does the start screen's line count? → Those on the Chief's own machine**, the same ones its side list shows, since that Chief sees no others. Plain shells are not agents and are not counted. Rejected: every machine's. (auto-decided — full auto)
- **B4 · When does the start screen show? → Only when there is nothing to read**, earlier messages included. After a clear the conversation stays, so the start screen does not come back. (silent, follows from the spec)
- **B5 · What of the CLI's own permission or question cards at a clear? → Their line says the context was cleared too.** To the user they are cards like the others. (silent)

Technical

- **T1 · How does a conversation outlive its session? → A chain: `chief-chats.json` keeps the ids of the sessions before each clear.** Their messages are read from the session layer's own logs. Rejected: copying messages into a file of the Chief's, the second history the spec forbids. (auto-decided — full auto)
- **T2 · Where is the time of a clear kept? → As a `host` event `cleared` in the session's own log**, as decisions are (`chief-chat-screen` T7). Rejected: a timestamp in the store, a second place to keep in step. (auto-decided — full auto)
- **T3 · How do earlier messages reach a window? → A new field `earlier` in `open`'s answer, one entry per session.** Event numbers start again in every session, so one merged list would lose messages: the views count an event once by its number. An older window ignores the field; a server without it answers without it, which is how the window tells. No protocol bump. Rejected: one merged, renumbered list. (auto-decided — full auto)
- **T4 · The method stays `fresh` on the wire.** It is served by servers already installed; only what the user reads changes. (silent)
- **T5 · At a clear the old session is left at once, and its process ends in the background, as today.** Waiting for the exit first (up to 3 s) would leave a message written meanwhile without a place to go. The window therefore does not hear the old session's `stopped`; it treats every earlier session as ended when it draws it. (silent)
- **T6 · Who draws the Chief tab? → `terminalTabBar`, from `chiefLane.tabState()`.** The count stays `chiefLane`'s, so the tab and the row cannot differ. Rejected: `chiefLane` writing into the bar, which redraws itself on every state change. (auto-decided — full auto)
- **T7 · One popover with an origin.** `chiefPeek` stays single; `chiefLane` remembers which number opened it, and a number in the top bar gets the popover under it instead of beside it. Rejected: a second popover, with its own edits. (silent)
- **T8 · `multiTerminalUI` tells `chiefLane` what is on screen.** Today only `projectListUI.refreshProjectNav` does, which returns early while the Project tab of the sidebar is not mounted; the Chief tab would then stay lit or dark wrongly. (silent)
- **T9 · Tests → everything testable**, the project's convention: the shared core, the Node hosts against `fake-claude.js`, and the pure renderer modules. DOM modules have no harness here. (auto-decided — full auto)

### Data

Store `chief-chats.json`, one field more; a file without it reads as before:

```
chats[projectPath] = { sessionId, startedAt, roleKey, held?, earlier?: [sessionId, …] }   // oldest first
```

A chat with only `earlier` is kept (the context was cleared, nothing written since). Sessions the layer has pruned are passed over when read, and leave the list at the next clear.

`open` answers as today, plus:

```
earlier:    [{ sessionId, events }]   oldest first; each session's log, trimmed as the current one's
earlierCut: boolean                   something older did not fit, or was left out
```

`chiefChat.trimChain(current, earlier, max)` shares out the budget: the current session first, then earlier ones from the newest back. `earlier` is `[{ sessionId, read() }]`, so logs past the budget are never read.

### Clearing (`chiefChatHost.fresh`)

1. `unregister(room, 'The context was cleared.')`: cards are cancelled, each annotated while the session is still the room's.
2. `sessions.annotate(sessionId, 'cleared', {})`: the window gets the event with its time.
3. The id joins `earlier`, the room is emptied, the store saved. Held messages, mode, notes, agents and queue are not touched.
4. The old process is stopped, the state is sent. The next message runs `begin`: a new session, a new role key, nothing of the earlier messages.

### Window

- `chiefChats`: a machine gains `earlier` and `keeps` (its host sends earlier messages). When a session is followed by another, its events move to `earlier` if `keeps`, else they go as today. `open` replaces both with the host's.
- `chiefModel.clearedRows({ sessionId, events }, { terminals })`: an earlier session as rows, ended by `{ kind: 'gap', text: 'Context cleared', at }`. It folds the events with a closing `stopped`, so nothing in it is live or running; rows after the `cleared` event are left out; keys carry the session id. A CLI request still open at the clear reads "The context was cleared."
- `chiefModel.agentsLine(rows, waiting)`: "1 agent ready, nothing waiting on you"; "2 agents working, 1 ready, 1 waiting on you"; "No agent is running here, nothing waiting on you".
- `chiefScreen`: `rowsOf` puts the earlier rows before the current ones; the divider shows its time, with the date when it was another day. The ⋯ menu has "Clear context" with its confirmation, and the notes setting with its line. The start screen has introduction, questions and the live line, redrawn on `laneStatus` changes; the mode table is only in the mode panel.
- `terminalTabBar`: after Home a wrapper with the tab button (crown, "Chief") and, beside it, the number as its own button (`data-chief-peek`), no ×. Present while a project is open. It follows `chiefLane.onChange` by replacing only this wrapper.
- `chiefLane.tabState()` → `{ on, waiting, expanded, title }`; `openSelected()` and `togglePeek('tab')` are the tab's two actions.

## Files

- `src/shared/chiefChat.js` — **Modified.** `earlier` in the store shape; `trimChain`.
- `src/main/chiefChatHost.js` — **Modified.** Clearing keeps the session in the chain; `open` sends it.
- `src/renderer/chief/chiefChats.js` — **Modified.** `earlier` and `keeps` per machine.
- `src/renderer/chief/chiefModel.js` — **Modified.** `clearedRows`, `agentsLine`.
- `src/renderer/chief/chiefScreen.js` — **Modified.** Earlier rows, menu wording, start screen.
- `src/renderer/chief/chiefPeek.js` — **Modified.** Placement under a number in the top bar.
- `src/renderer/chiefLane.js` — **Modified.** `tabState`, the tab's actions, the popover's origin.
- `src/renderer/terminalTabBar.js` — **Modified.** The Chief tab.
- `src/renderer/multiTerminalUI.js` — **Modified.** Tab callbacks; tells `chiefLane` the surface.
- `src/renderer/guide/guideContent.js` — **Modified.** The tab and Clear context.
- `src/renderer/guide/guideSketches.js` — **Modified.** The Chief chip in the drawn top bar.
- `src/renderer/styles/components/chief-screen.css` — **Modified.** Start screen, menu, divider time.
- `src/renderer/styles/components/home-board.css` — **Modified.** The tab, sharing Home's box.
- `index.html` — **Modified.** The comment on where the Chief opens from.
- `README.md` — **Modified.** The Chief's paragraph.
- `test/chiefChat.test.js` — **Modified.** Store shape, `trimChain`.
- `test/chiefChatHost.test.js` — **Modified.** Clearing once, twice, over a restart, with cards and held messages.
- `test/chiefChats.test.js` — **Modified.** A clear as the window follows it; an older server.
- `test/chiefModel.test.js` — **Modified.** `clearedRows`, `agentsLine`.
- `test/serverChief.test.js` — **Modified.** Clearing on a server, read again after its restart.

## Footprint

- src/shared/chiefChat.js
- src/main/chiefChatHost.js
- src/renderer/chief/chiefChats.js
- src/renderer/chief/chiefModel.js
- src/renderer/chief/chiefScreen.js
- src/renderer/chief/chiefPeek.js
- src/renderer/chiefLane.js
- src/renderer/terminalTabBar.js
- src/renderer/multiTerminalUI.js
- src/renderer/guide/guideContent.js
- src/renderer/guide/guideSketches.js
- src/renderer/styles/components/chief-screen.css
- src/renderer/styles/components/home-board.css
- index.html
- README.md
- test/chiefChat.test.js
- test/chiefChatHost.test.js
- test/chiefChats.test.js
- test/chiefModel.test.js
- test/serverChief.test.js

## Dependencies

None.

## Sequencing

1. **Clearing keeps the conversation in the host.** `earlier` in the store shape and `trimChain` in `chiefChat.js`; `fresh` annotates `cleared` and chains the session, `open` sends `earlier`. Tests in `chiefChat`, `chiefChatHost` and `serverChief`.
2. **The window keeps earlier sessions.** `earlier` and `keeps` in `chiefChats.js`, moved over at a clear and replaced by `open`; an older server's Chief is wiped as today. Tests in `chiefChats`.
3. **Earlier messages and the live line as plain data.** `clearedRows` and `agentsLine` in `chiefModel.js`, with tests.
4. **The conversation shows what was cleared.** `chiefScreen.js` draws earlier rows and the "Context cleared" divider with its time, with the style.
5. **The ⋯ menu's wording.** "Clear context" with its confirmation, for a server that clears the old way too, and the notes setting with its line.
6. **The start screen.** Introduction, questions, live line; the mode table and its button only in the mode panel; unused styles go.
7. **The Chief tab.** `tabState` and `openSelected` in `chiefLane.js`, the tab in `terminalTabBar.js`, the surface told by `multiTerminalUI.js`, styles.
8. **The number on the tab.** The popover's origin in `chiefLane.js` and its place under the tab in `chiefPeek.js`.
9. **Guide, README and the comment in `index.html`.** The tab, Clear context; no "New conversation" left in the Chief's wording.
