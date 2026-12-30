---
name: delegate
description: >-
  Give a task to another coding agent (Codex, Claude Code, or a Pi model such as
  DeepSeek, GLM, or Kimi) in a new Rex or tmux window. The agent reports back to
  this terminal when it finishes. Use for "delegate this", "give this to codex",
  "ask glm to", "use another agent", or "use my other subscription". For an
  independent review, use spawn-critic instead.
compatibility: Requires Bash, jq, Git, and Rex or tmux. The agent must be installed and signed in on this computer.
---

# Delegate

Start another agent in its own window. The user can watch it or take over there.
Do not wait or poll: a message arrives in this terminal when it finishes.

## Choose

- **Agent:** use the one that the user names. Otherwise choose and say why.

  | The user says | Agent and model |
  | --- | --- |
  | codex, chatgpt | `codex` |
  | claude | `claude` |
  | deepseek, or no preference for simple work | `pi` |
  | glm, kimi, qwen, or another OpenCode Go model | `pi --model opencode-go/<id>`; find the ID with `pi --list-models` |

- **Place:** use `--worktree` for each task that changes files in a Git repository.
  Omit it for research and questions.
- **Size:** give one clear task to each agent. Two agents must not edit the same checkout.

## Start

The agent does not see this conversation. Write what it needs: the goal, the
relevant files, the decisions of the user, the limits, and how to check the result.
Do not include secrets.

```bash
~/.agents/skills/delegate/start.sh codex fix-login --dir ~/projects/app --worktree <<'EOF'
Goal: ...
Files: ...
Done when: `make test` passes.
EOF
```

The script prints the window, the run folder, and the worktree. It starts from
the last commit: uncommitted changes are not in a new worktree. If the task needs
them, tell the user first.

Each agent runs with full permissions, by the user's decision: no sandbox and no
permission prompts. It can change files outside its folder and use the network, so
write clear limits in the task. `--worktree` separates the changes but is not a sandbox.
Claude Code can still ask one time to trust a repository that is new to it.

Look at the new window one time, after about five seconds: `rex capture -b <block> --trim`,
or `tmux capture-pane -p -t <pane>`. `state.sh` in the run folder has the ID. If the
agent asks to trust the folder or to sign in, tell the user to answer there. Do not
answer for the user.

Tell the user the agent, the window name, and the task. Then continue other
work, or return control.

If this terminal closes before the end, the notice goes to `not-sent.txt` in the run folder.
If the agent cannot start or has no usage left, report it. Do not change to
another subscription without the user's approval, unless the user already allowed it.

## When the message arrives

The message is only a notice. It does not prove that the work is correct.

1. Read `RESULT.md` in the run folder.
2. If the agent has a question, answer it if you can. Otherwise ask the user.
3. For changes, read the complete diff and run the checks yourself.
4. Tell the user what changed, what you checked, and what is open.

Do not merge or push without a request. To send more work to the same agent,
use its window. Keep its context:

```bash
~/.agents/skills/delegate/start.sh --reply <run-folder> <<'EOF'
The test for empty input fails. Correct it.
EOF
```

### "Waits and has no result"

This message arrives when the agent's screen did not change for 30 seconds. Read
`screen.txt` in the run folder. It shows the reason, such as a usage limit, a trust
prompt, a permission question, or an error. Tell the user. The rules above still
apply: do not answer trust or sign-in prompts, and do not change the subscription.

## Clean up

Clean up after the user accepts or rejects the work. Close only that window, then
remove the worktree and the run folder. `git worktree remove` stops if there is
uncommitted work: do not force it without the user's approval.
