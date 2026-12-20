---
keywords: chief, chief tab, top bar, home, clear context, start screen, context cleared, notes, chief screen
related: chief-chat-screen, agent-chat-sessions, lead-agent, chief-single-point-of-contact, sidebar-redesign-agent-desk
---

# Chief tab and clear context

## Problem
The Chief's own screen (`chief-chat-screen`) has been used for a day, and five things do not sit right:
- **Hard to reach.** The Chief left the terminals and with them the top bar. Only the sidebar row opens it.
- **The start screen is odd.** Before the first message it shows a six-row table of what each mode allows, which reads as a settings page. The mode button already shows the same table.
- **A setting nobody can read.** "Tell it when agents finish or wait" does not say who "it" is or what off means.
- **"New conversation" is the wrong name.** A project has one Chief per machine. The button empties its context, as `/clear` does in a terminal. The name suggests several conversations, and the confirmation does not say that waiting cards are cancelled.
- **Clearing wipes the screen.** Because the messages go too, the user lands on the start screen again, as if the Chief had never been used.

A Chief that is never cleared keeps filling its context, so clearing has to be something the user does without hesitation.

## Goal
1. A permanent **Chief** tab beside Home in the top bar, with the number of things waiting on the user.
2. A start screen that invites a first message: a short introduction, ready-made questions and one live line on the agents, without the mode table.
3. The notes setting reads **"Let the Chief know when an agent finishes or needs you"**, with a line under it on what off means.
4. The menu item is **"Clear context"**, and its confirmation says what is lost and what goes on.
5. After a clear, the earlier messages stay on screen above a **"Context cleared"** line, and the Chief continues below it with an empty context.

## Constraints
- Overturns `chief-chat-screen` B1, "no tab beside Home" (user, 2026-12-20). The sidebar row stays as it is: it is where the machine is chosen.
- The tab and the row are two ways to one screen: same remembered machine, same count over every machine, same decision popover (`chiefPeek.js`). Neither changes the selected workspace.
- The mode still changes only through the explicit button under its table, now only in the mode panel.
- A cleared Chief really starts empty: a new session, with nothing of the earlier messages sent to it. What stays on screen is for the user only.
- Clearing keeps doing what it does today: waiting cards are cancelled with a reason, agents and the queue are untouched, and the user's own unsent messages stay.
- One conversation host for the desktop and Frame Server (`chief-chat-screen` T8), so clearing works alike on both. A server on an older version keeps clearing as it does today.
- Earlier messages come from the session layer's own logs, which it drops after 90 days idle. No second history is written.
- A conversation that exists before this change stays readable and can be cleared like any other.
- Existing dependencies and design tokens only, in both themes.

## Success Criteria
- When a project is open, then the top bar shows Home and Chief side by side in every workspace and on every surface, and the Chief tab has no close button.
- When the user clicks the Chief tab, then the Chief of the remembered machine opens, the tab is highlighted and the selected workspace stays selected.
- When something waits on the user, then the tab and the sidebar row show the same number; clicking it on the tab opens the decision cards under the tab, without leaving the current surface.
- When the Chief has no messages to show on a machine, then the start screen shows the introduction, the ready-made questions and a line such as "1 agent ready, nothing waiting on you", which follows the agents' state; the mode table is not there.
- When the user opens the ⋯ menu, then it offers "Clear context" and "Let the Chief know when an agent finishes or needs you", the latter with "Off: it only looks when you ask".
- When the user chooses "Clear context", then the confirmation says that the Chief forgets this conversation, that its messages stay on screen, that cards waiting are cancelled, and that the agents and the queue keep going.
- When the context was cleared, then the earlier messages are still there, followed by a "Context cleared" line with its time, and the message box is ready.
- When the user writes after a clear, then the Chief answers without knowing anything said above the line.
- When a card was cancelled by a clear, then its line above the divider says the context was cleared.
- When Frame restarts, or the window reconnects to a server, then the earlier messages and their "Context cleared" lines are still there, in order.
- When the context is cleared more than once, then each clear has its own line.
- When the user looks for "New conversation" in the app or its guide, then it is nowhere in the Chief's wording.

## Out of Scope
- A button that stops the Chief, or one that returns to the start screen (considered and declined: Stop, the notes setting and Clear context cover them).
- Showing how full the context is, a Compact command, a line when the CLI compacts by itself.
- Opening or continuing a conversation from before a clear.
- The terminal Chief on servers that run an older version, its wording included.
- The Chief on Codex, or giving Codex terminals instructions.

## Open Questions
- **How far back do cleared messages stay on screen?**
  - Everything the session layer still keeps, within the limit a window loads today (1,500 events).
  - Only the conversation before the last clear; older ones leave the screen.
