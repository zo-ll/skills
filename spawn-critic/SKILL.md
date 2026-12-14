---
name: spawn-critic
description: >-
  Start a DeepSeek critic in a full interactive Pi session in another Rex or
  tmux window. The critic sends its completion prompt directly to the
  coordinator's terminal. Use for "spawn critic", "spawn-critic", "get a critic", or a
  separate Pi review with asynchronous notification. Do not wait or poll.
compatibility: Requires Pi, Bash, Git, and either Rex or tmux on the same host. GitHub issue checks require gh.
disable-model-invocation: true
---

# Spawn critic

Start a full Pi session in another window.
If `REX_BLOCK` is set, use Rex: follow "Use Rex in place of tmux" for each tmux command below.
If `TMUX_PANE` is set, use tmux. If neither is set, stop and tell the user.
Use DeepSeek by default. The user can select another model.
Notify the coordinator through a direct prompt in its terminal.
Do not use print mode, RPC, a subagent tool, or a shell-only critic.
Do not start a background watcher for the result.
With tmux, no helper program is necessary.
After confirmed issue closure, delete the associated critic window and the run folder.
The run folder is in the system temporary folder.

## Prepare the review

1. Confirm the artifact and acceptance criteria.
2. Read the applicable project instructions.
3. Resolve the base and head to full commit hashes.
4. Make sure the worktree is clean.
5. Make sure the current head matches the review head.
6. Prepare a private brief outside the repository.

Supply criteria and artifacts, not the maker's reasons or a suggested verdict.
Include the goal, owner decisions, constraints, issue number, and PR number when applicable.
Keep one issue per critic window.
Record the issue repository and number for window cleanup.
For a Git review, require the `code-review` skill and complete file coverage.
For other artifacts, identify each required outcome and its evidence.

If the review includes uncommitted work, obtain an approved snapshot first.
Do not commit unrelated user changes to obtain a snapshot.

## Capture the coordinator and scope

Use the actual repository and base in this example.
Keep the resulting paths and hashes for the prompt and launch commands.

```bash
repo=/absolute/path/to/repo
base_ref=origin/master
model=opencode-go/deepseek-v4.1-flash
issue_repo=owner/repository
issue_number=123

origin_pane=${TMUX_PANE:?This task requires tmux}
socket=$(tmux display-message -p -t "$origin_pane" '#{socket_path}')
session=$(tmux -S "$socket" display-message -p -t "$origin_pane" '#{session_id}')
head=$(git -C "$repo" rev-parse 'HEAD^{commit}')
base=$(git -C "$repo" merge-base "$base_ref" "$head")
test -z "$(git -C "$repo" status --porcelain)" || exit 1
pi auth check --model "$model" || exit 1

# The run folder holds the private brief, the report, the completion marker, and
# the Pi session history. Keep it in the system temporary folder, so it does not
# collect in the home directory. The system removes it on reboot.
run=$(mktemp -d "${TMPDIR:-/tmp}/spawn-critic-review.XXXXXXXX")
run_id=${run##*/}
window="critic-$run_id"
printf '%s\n' "repo=$repo" "base=$base" "head=$head" "model=$model" \
  "pane=$origin_pane" "socket=$socket" "session=$session" \
  "issue_repo=$issue_repo" "issue_number=$issue_number" > "$run/target.txt"
```

The default model is `opencode-go/deepseek-v4.1-flash` with high reasoning.
Honor an explicit user model choice.
If the model lacks credentials, report the failure.
Do not silently select another family.

## Prepare the critic prompt

Use the write tool to create `<run>/prompt.md`.
Insert the captured values as literal values, not unresolved shell variables.
Include these requirements:

- Review only the frozen artifact and range.
- Read the actual diff, related code, tests, and acceptance criteria.
- Do not edit source, commit, push, merge, or change branches.
- Do not operate a device without explicit permission.
- Write the report only to `<run>/REPORT.md`.
- State `APPROVE` or `REQUEST_CHANGES` explicitly.
- Include the full reviewed hash and model ID.
- Include findings with severity, source locations, evidence, and the smallest correction.
- Include selected, reviewed, and skipped file counts.
- Include commands actually executed, results, and evidence gaps.
- Report only findings in the report scope below.
- Approve only when no unresolved critical, high, or medium finding in that scope remains.
- Run the completion command exactly as given. It is always permitted.
- Stay in the Pi session after notification.

The completion command uses the coordinator's tmux server.
A prompt can also limit tmux use, for example to an isolated test server.
Then the critic must not skip the notification because of that limit.
Write each tmux limit with an explicit exception for the completion command.
For example: "Use only `tmux -L test` for manual checks. The completion command is the only exception."

### Report scope

Copy this scope into the critic prompt.
Adapt the list of real-use actions to the artifact.
Without a scope, a strict critic finds a new edge case in every round, and the review loop does not end.

Report only defects that a user can meet in real use, with the real
system and its real dependencies, and that have a visible effect:

- Lost, wrong, or duplicated input, output, or data.
- A frozen or wrong display, a crash, or a hang.
- A terminal, file, or service left in a bad state.
- A leak that grows during normal use.
- A security problem.
- A test that is wrong in a way that hides one of these defects.

Name the real-use actions for the artifact, for example: normal input,
resize, detach and attach, other clients changing shared state, a
dependency that stops, crashes, or restarts, and a laptop that sleeps.

Do not report:

- A failure that needs a peer or dependency that behaves unlike the real
  one: withheld or never-sent answers, a frozen proxy, answers to only
  some requests, or similar fault injection. The critic can use these
  tools to explore, but each finding must also be possible with the real
  dependency.
- A race that needs events to line up within microseconds, unless the
  critic shows that it occurs in real use.
- Code style, naming, comments, missing tests for working code, and test
  hygiene that does not hide a defect, such as leaked test goroutines or
  missing timeouts in tests.
- A cosmetic detail that does not mislead the user.

For each finding, the critic states how a user gets there in real use.
If the critic is not sure that a case is real, it leaves the case out,
or it lists the case on one line under a final "Not reported" heading.
That list does not count against approval.
If nothing in scope remains, the critic approves.

These instructions define the role. They do not provide a security sandbox.
Build success alone does not prove behavior or artifact metadata.

Include an exact completion command in the critic prompt.
Substitute the captured socket, pane, run ID, report path, and full hash.
Use shell-safe quotes for each substituted argument.

```bash
# The critic runs this only after it completes REPORT.md.
printf '%s\n' 'REQUEST_CHANGES or APPROVE; full reviewed SHA; model ID' > /private/run/DONE
if [ "$(tmux -S /captured/socket display-message -p -t %CAPTURED_PANE '#{pane_current_command}')" != pi ]; then
  printf '%s\n' 'Coordinator pane no longer runs Pi. Notification stopped.' >&2
  exit 1
fi
tmux -S /captured/socket send-keys -t %CAPTURED_PANE -l \
  'Critic completed RUN_ID at FULL_SHA. Read /private/run/REPORT.md and /private/run/DONE. Verify the verdict before further action.'
tmux -S /captured/socket send-keys -t %CAPTURED_PANE Enter
```

State in the prompt that this command is permitted, also when other rules limit tmux use.
For a later review round, give the same command with the new hash and round.
State the same permission again in the request for that round.
The completion message must name the actual run and full hash.
Do not send the report body as terminal input.
If the target no longer runs Pi, report the failure in the critic session.
Do not redirect the notification to another pane without confirmation.

## Launch and return

The prompt file must exist before launch.
The command below starts an interactive Pi session with its own history.
Bash `%q` protects paths and arguments in the tmux shell command.

```bash
printf -v launch '%q ' pi --model "$model" --thinking high \
  --name "$window" --session-dir "$run/sessions" "@$run/prompt.md"
critic=$(tmux -S "$socket" new-window -d -P -F '#{window_id} #{pane_id}' \
  -t "$session:" -n "$window" -c "$repo" "$launch")
read -r critic_window critic_pane <<< "$critic"
tmux -S "$socket" set-option -w -t "$critic_window" @spawn_critic_run "$run_id"
printf '%s\n' "critic_window=$critic_window" "critic_pane=$critic_pane" >> "$run/target.txt"
```

1. Inspect the new pane once to confirm that Pi received the prompt.
2. Report the window name and model to the user.
3. Return control to the user.

Do not sleep for completion, poll the report, or block on `tmux wait-for`.
The critic prompts the coordinator directly when it completes the review.
The coordinator can do other work during the review.
Keep the coordinator editor empty for the completion prompt.

Keep the reviewed source unchanged until the critic completes the review.
If source work must continue, use a separate worktree.
Keep the critic window while its issue remains open.
Approval or PR merge alone does not trigger cleanup.
After confirmed issue closure, follow the cleanup procedure below.

## Use Rex in place of tmux

The preparation, the report scope, the prompt, and the processing of the result are the same.
Only these commands differ. Run them in one shell, or give the saved values again.

Capture the coordinator. Use the actual session ID, because it does not change:

```bash
origin_block=${REX_BLOCK:?This task requires a Rex terminal}
server=${REX_SERVER:?}
session=$(rex whoami --json | jq -er .session_id)
agent=$(rex block call -b "$origin_block" process | jq -er .foreground.argv0)
printf '%s\n' "block=$origin_block" "server=$server" "session=$session" "agent=$agent" >> "$run/target.txt"
```

`agent` is the program that gets the message, such as `claude` or `pi`.

Write the completion command as a script, so that the critic has no quotes to get wrong:

```bash
cat > "$run/notify.sh" <<EOF
#!/bin/bash
set -eu
case "\${1:-}" in APPROVE|REQUEST_CHANGES) ;; *) echo "usage: notify.sh APPROVE|REQUEST_CHANGES" >&2; exit 2 ;; esac
test -s '$run/REPORT.md' || { echo 'REPORT.md is missing.' >&2; exit 1; }
printf '%s\n' "\${1}; $head; $model" > '$run/DONE'
now=\$(rex -S '$server' block call -s '$session' -b '$origin_block' process | jq -er .foreground.argv0)
test "\$now" = '$agent' || { echo 'The coordinator no longer runs. Notification stopped.' >&2; exit 1; }
rex -S '$server' send -s '$session' -b '$origin_block' 'Critic completed $run_id at $head. Read $run/REPORT.md and $run/DONE. Verify the verdict before further action.'
sleep 0.5
rex -S '$server' send-key -s '$session' -b '$origin_block' enter
EOF
chmod +x "$run/notify.sh"
```

In the critic prompt, give `<run>/notify.sh APPROVE` or `<run>/notify.sh REQUEST_CHANGES` as the completion command, and permit it explicitly.
The critic inherits `REX_SERVER` and `REX_BLOCK` of the user's live server.
If the review runs `rex` or a Rex client, require `unset REX_SERVER REX_BLOCK` and a separate server in the prompt, with the completion command as the only exception.

Launch the critic. Keep the focus on the coordinator:

```bash
rex run -s "$session" --focus=false -c "$repo" --label "$window" --interactive --json -- \
  pi --model "$model" --thinking high --name "$window" \
  --session-dir "$run/sessions" "@$run/prompt.md" > "$run/window.json"
critic_window=$(jq -er .window_id "$run/window.json")
critic_block=$(jq -er '.block_ids[0]' "$run/window.json")
rex window rename -s "$session" "$critic_window" "$window"
rex capture -s "$session" -b "$critic_block" --trim | tail -n 20
```

Close the window under the conditions of the cleanup procedure below.
Make sure that the window still has only the critic's block:

```bash
blocks=$(rex block ls -s "$session" --json | jq -r --arg w "$critic_window" '.blocks[] | select(.window_id == $w) | .block_id')
test "$blocks" = "$critic_block" && test "$critic_block" != "$origin_block" || exit 1
rex window close -s "$session" "$critic_window"
```

## Process the notification

Treat the completion prompt as a notice, not as approval evidence.

1. Read the actual report and completion marker.
2. Match the run, model, base, and full reviewed hash.
3. Compare the reviewed hash with the current PR head.
4. Classify each finding as act on, consider, noted, or dismissed.
5. Give the reason for each dismissal.

If a blocker remains, do not merge.
Correct real defects within the authorized scope.
Request another review from the same critic session after corrections.
Supply the new full hash, correction diff, prior report, and new report path.
Require a new report and notification for that hash.
Never apply approval from an older hash to a new head.

A request for a critic alone does not authorize merge.
If the user authorizes merge after approval, require approval for the current head and all required checks.
Before merge, check the base, unresolved comments, worktree state, and exact CI head.
Use an expected-head condition with the merge command when the host supports it.
Confirm the remote merge result before you report success.

## Delete the window and the run folder after issue closure

The coordinator owns cleanup. The critic does not delete its own window.
Issue closure triggers cleanup; review completion alone does not.
Do not close an issue merely to delete its critic window.
If no issue is associated, keep the window until the user requests cleanup.

1. Confirm that the critic completed its review.
2. Make sure the report and completion marker exist outside tmux.
3. Confirm the associated issue's closed state on its host.
4. Recover the recorded socket, window ID, pane ID, and run ID.
5. Verify that the window still belongs to that run.
6. Delete only that window.
7. Confirm that the window no longer exists.

Use stable IDs, not a reusable window index or name.
If the window has extra panes or a different run marker, stop cleanup.
Never delete the coordinator window or another issue's critic window.
If the issue remains open for device acceptance, keep the critic window.
If issue lookup fails, keep the window and report the failure.
Check closure after the normal issue workflow or an explicit closure notice.
Do not add a wait loop or poll the issue.

For GitHub, use the captured values in this example.
Recover values as data; do not execute `target.txt` as a shell script.

```bash
test -s "$run/REPORT.md" && test -s "$run/DONE" || exit 1
state=$(gh issue view "$issue_number" --repo "$issue_repo" --json state --jq .state) || exit 1
if [ "$state" = CLOSED ]; then
  coordinator_window=$(tmux -S "$socket" display-message -p -t "$origin_pane" '#{window_id}') || exit 1
  test "$critic_window" != "$coordinator_window" || exit 1
  marker=$(tmux -S "$socket" show-options -w -v -t "$critic_window" @spawn_critic_run) || exit 1
  test "$marker" = "$run_id" || exit 1
  panes=$(tmux -S "$socket" list-panes -t "$critic_window" -F '#{pane_id}') || exit 1
  test "$panes" = "$critic_pane" || exit 1
  tmux -S "$socket" kill-window -t "$critic_window" || exit 1
  # A successful lookup means the window still exists. A server error is not proof of deletion.
  remaining=$(tmux -S "$socket" list-windows -a -F '#{window_id}') || exit 1
  if printf '%s\n' "$remaining" | grep -Fxq -- "$critic_window"; then
    printf '%s\n' 'Critic window cleanup failed.' >&2
    exit 1
  fi
fi
```

Copy the report and the session history to a place the user keeps, if the user needs them after the reboot.
Then remove the run folder. It is temporary and must not collect on the system.
Check the path before you delete it. It must be a run folder in the system temporary folder.

```bash
case "$run" in
  "${TMPDIR:-/tmp}"/spawn-critic-review.*) test -d "$run" && rm -rf -- "$run" ;;
  *) printf '%s\n' 'Refusing to delete a path outside the temporary folder.' >&2; exit 1 ;;
esac
```
