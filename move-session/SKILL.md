---
name: move-session
description: >-
  Move a Claude Code, Codex, or Pi conversation and its Git project to another
  computer over SSH, then resume it there. Use for "move this session to",
  "continue this on the server", "send this session to my laptop", or before a
  computer is turned off. If the computer stays on, connect to it instead.
compatibility: Requires Bash, jq, Git, and SSH key access. The other computer needs the same agent, Git, tar, and its own sign-in.
---

# Move a session

If this computer stays on, suggest a connection to it with trex or SSH. That
needs no move.

```bash
~/.agents/skills/move-session/move.sh claude|codex|pi HOST [--dir DIR] [--session ID] [--no-code]
```

- Without `--session`, it takes the newest conversation of that agent in `DIR`,
  or in the current folder. For your own conversation, give its ID.
- `--no-code` copies only the conversation. Use it for a folder that is not a Git
  repository.
- The project goes to the same path below the home folder there.

- `HOST` is an SSH name. If SSH opens Windows there, the script works in the default
  WSL system. It ignores a `RemoteCommand` from the SSH settings.

The script copies: it deletes and changes nothing here. It prints the command
that resumes the conversation. Give that command to the user, with each
`NOT copied` and `WARNING` line.

## Before the move

- Ask before you send work code or work conversations to a personal computer, or
  the reverse. A conversation contains the files and output that the agent read.
- Commands and servers that run now do not move. Tell the user which ones stop.
- Files that Git ignores, such as `.env` and `node_modules`, are not copied.
  Untracked files are. The difference between staged and unstaged changes is lost.

## After the move

Continue in one place only. If both copies get new messages, they cannot be joined.
To move back, run the script on the other computer.

The script stops if the other computer has newer messages, uncommitted changes, or
other commits on the branch. Do not delete that work to make the move pass: show it
to the user.
