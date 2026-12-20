---
keywords: chief, chief tab, top bar, home, clear context, start screen, context cleared, notes, chief screen
related: chief-chat-screen, agent-chat-sessions, lead-agent, chief-single-point-of-contact, sidebar-redesign-agent-desk
---
The Chief got a permanent tab beside Home, a start screen without the mode table, and "Clear context"
in place of "New conversation". Overturns `chief-chat-screen` B1 ("no tab beside Home").

- **Clearing** still begins a new session, so the Chief starts empty. The old one stays in `earlier` (ids only,
  `chief-chats.json`), its log ends with a `cleared` host event, and `open` sends `earlier` beside `events`.
- **Why a separate field:** event numbers start again per session and the views count each number once. Rejected:
  one merged list, a message copy of the Chief's own, a timestamp in the store.
- **Older servers** send no `earlier` (`keeps` false): they clear as before and the confirmation says so. The wire
  method is still `fresh`.
- **Tab and row** share `chiefLane`: same machine, same count, one popover that stands at the number clicked.
- **Rules:** an earlier session is drawn as ended (`chiefModel.clearedRows`); `multiTerminalUI` reports the surface to
  `chiefLane`, because the sidebar does so only while its Project tab is mounted.
- **Not checked:** the look in a running window (the host had no display).

Chain: spec.md → plan.md → tasks.md → outcome.md
