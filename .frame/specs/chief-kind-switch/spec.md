---
keywords: chief, chief kind, conversation, terminal chief, switch, remote control, phone, default, settings
related: chief-chat-screen, chief-tab-and-clear-context, lead-agent, agent-chat-sessions, restore-server-sessions-on-restart, restore-ai-sessions-on-relaunch, settings-by-scope
---

# Chief kind switch

## Problem

`chief-chat-screen` moved the Chief from a terminal to a conversation on Frame's own screen. That is the right surface, but it costs one thing: a terminal Chief is an interactive Claude Code session, so the user could put it under Claude's Remote Control and steer a Frame Server's Chief from a phone. A conversation runs `claude -p`, which Remote Control does not reach (measured 2026-12-26 on 2.1.358: `--remote-control` is accepted with `-p` and does nothing; `claude remote-control --session-id` refuses a local session id).

Today the kind is not a choice. This Mac is always a conversation; a server is a conversation when it knows `chief.*`, else a terminal. A user who needs the phone has no way back to the terminal.

## Goal

A Chief has a **kind**: conversation or terminal. The user can change it, per project and machine, on this Mac and on a Frame Server, and the conversation carries over.

- **Switching** stops the running kind and starts the other on the same Claude session (`--resume` with the id Frame assigned), so the Chief keeps what it knows. Measured 2026-12-26: a session begun with `claude -p` resumes interactively under the same id, and Remote Control starts on it.
- **Where:** in the conversation's ⋯ menu ("Continue in a terminal"), and on the terminal Chief beside its mode chip ("Back to the conversation").
- **Default:** conversation. Frame's app Settings hold the default kind for a Chief that has no choice of its own yet.
- **This Mac gets its terminal Chief back** as the other kind: the pinned Chief terminal, its Start overlay, and the resume after a relaunch, as on `upstream/main`.
- Mode (user-guided / full auto), Notes and waiting approvals are the machine's, not the kind's: they are unchanged by a switch.

## Constraints

- One Chief per project and machine, also during a switch: the old kind is unregistered in `leadHost` before the new one registers. No note is delivered twice and no approval card is opened under two Chiefs.
- A switch waits for the running turn to end; it never interrupts one. Approvals that wait stay waiting and belong to the Chief after the switch.
- Never two processes on one Claude session: the `claude -p` process is stopped before the terminal resumes it, and the reverse.
- A terminal Chief starts through `leadHost.startChief`, never a plain `claude --resume` (restore-server-sessions-on-restart). A conversation starts through `chiefChatHost` / `agentSessionsService` (agent-chat-sessions).
- The role text is fixed when a session starts (chief-chat-screen): after a switch, what changed for the Chief (where it now runs, what it may edit) goes in front of its next message, not into the system prompt.
- A server that does not know `chief.*` keeps its terminal Chief and offers no switch (chief-chat-screen). A server that knows `chief.*` but not the switch says so instead of failing.
- Frame Server restoring after a restart brings back the kind that was running, with no desktop connected (restore-server-sessions-on-restart). On this Mac a terminal Chief is resumed after a relaunch as on `upstream/main` (restore-ai-sessions-on-relaunch); a conversation needs no resume.
- Frame never answers Claude's "Enable Remote Control?" and never touches sign-in (CLI embedding policy). It may tell the user what to type.
- Overturns the merge decision of 2026-12-26 on `frame-ui-ux` ("this Mac's Chief stays a conversation; upstream's local terminal resume is not taken"): that code and its tests return, for the terminal kind only.
- Overturns chief-chat-screen where it removes this Mac's terminal Chief; everything else in it stands.

## Success Criteria

- When the user picks "Continue in a terminal" on an idle conversation, then the Chief terminal opens for that project and machine, running the same session, and the conversation's screen says it continues in a terminal.
- When the user picks "Back to the conversation" on a terminal Chief at its prompt, then the terminal's Chief ends and the next message on the Chief screen continues the same session.
- When a switch is asked for while the Chief works, then it happens when the turn ends, and the user sees that it is waiting.
- When a switch completes, then `leadHost` lists exactly one Chief for the project on that machine, and mode, Notes and waiting approvals are as before.
- When the default kind in Settings is "terminal", then a project whose Chief was never switched opens its Chief as a terminal; a project with its own choice keeps it.
- When nothing was ever chosen, then every Chief is a conversation.
- When Frame Server restarts while a project's Chief ran as a terminal, then it comes back as a terminal with its conversation; one that ran as a conversation comes back as a conversation.
- When Frame relaunches with a terminal Chief that was running on this Mac, then it is resumed in its terminal without a click.
- When the server is older than the conversation, then no switch is offered and its terminal Chief works as before.
- When a Chief that began as a conversation continues in a terminal, then its `frame-lead` tools work there and its first turn carries the note on where it now runs.

## Out of Scope

- Frame's own phone or web client for the Chief (a `chief.*` channel through FrameCloud).
- Remote Control for a conversation (`claude -p`).
- Changing the kind of ordinary agent terminals or of agent chat sessions other than the Chief.
- Codex or another CLI as the Chief.
- Moving mode or Notes controls.

## Open Questions

- **How far a choice reaches.** (a) One default in app Settings, and each switch is remembered per project and machine. (b) Only the global setting; a switch changes it for every Chief.
- **Where a server's choice lives.** (a) On the server, beside its Chief record, so its restart restore and a second desktop agree. (b) On the desktop, per server, sent with each start.
- **What the conversation shows for turns made in the terminal.** (a) One line, "Continued in a terminal, <from> – <to>", and nothing of what was said. (b) Those turns read from the CLI's transcript and drawn as messages.
- **Remote Control on the terminal kind.** (a) Frame starts the terminal Chief plainly; the user types `/remote-control`. (b) A per-machine switch "start with Remote Control", which adds `--remote-control` to the launch.
