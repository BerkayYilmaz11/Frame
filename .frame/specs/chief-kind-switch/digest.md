---
keywords: chief, chief kind, conversation, terminal chief, continue in a terminal, back to the conversation, remote control, default kind, session adopt, resume
related: chief-chat-screen, lead-agent, agent-chat-sessions, chief-tab-and-clear-context, restore-server-sessions-on-relaunch, restore-ai-sessions-on-relaunch
---
A Chief has a kind, per project and machine: a conversation on Frame's screen
(default) or Claude in its Chief terminal, for Claude's Remote Control. The
switch moves the same Claude session: `chiefChatHost.switchKind` stops the one
side and resumes the other, at the end of a turn (it waits, and can be taken
back). `leadHost.move` re-keys the registered Chief, so cards and mode move
along; `agentSessionHost.adopt` takes a terminal's session into the
conversation. Partly overturns chief-chat-screen: this Mac has a Chief
terminal again, but only while the kind is terminal (`chiefLane.ensureLocal`).
Frame types `/exit` and the resume command only; it never starts Remote
Control or answers its prompts. The terminal stretch is one divider in the
conversation, not a transcript. Default kind: user setting `chief-default-kind`,
applied in the window on open. An older server keeps its kind (`outdated`).
Not verified: the real CLI's `/exit` and `--resume`, a real server, any screen.

Chain: spec.md → plan.md → tasks.md → outcome.md
