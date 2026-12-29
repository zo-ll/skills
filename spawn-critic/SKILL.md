---
name: spawn-critic
description: >-
  Start an independent critic (DeepSeek in Pi by default) that reviews one exact
  commit in its own Rex or tmux window and reports APPROVE or REQUEST_CHANGES. Use
  for "spawn critic", "spawn-critic", "get a critic", or a separate review with a
  notice at the end. Do not wait or poll.
compatibility: Requires the delegate skill, Pi, Bash, Git, jq, and either Rex or tmux. GitHub issue checks require gh.
---

# Spawn critic

This skill has the review rules. The `delegate` skill opens the window, sends the
notices, and sends later rounds. Read `~/.agents/skills/delegate/SKILL.md` first.

## Prepare

1. Read the project instructions, and confirm the acceptance criteria.
2. Make sure that the worktree is clean. For uncommitted work, get the user's approval
   for a snapshot commit. Do not include unrelated changes of the user.
3. Resolve the range to full hashes:

```bash
head=$(git -C "$repo" rev-parse 'HEAD^{commit}')
base=$(git -C "$repo" merge-base origin/master "$head")   # use the actual base
```

Use one critic window for each issue. The user can select another model. If a model has
no credentials, report it. Do not select another one silently.

## Start

Fill in each `<...>`. Give criteria and artifacts. Do not give the maker's reasons, and
do not suggest a verdict.

```bash
~/.agents/skills/delegate/start.sh pi critic-<issue> --dir "$repo" \
  --model opencode-go/deepseek-v4.1-flash:high <<'EOF'
Review commits <full base>..<full head> of this repository as an independent critic.
Use the code-review skill if you have it.

Goal: <goal, issue number, and PR number>
Acceptance criteria: <criteria>
Owner decisions and constraints: <decisions>

Rules:
- Review only this range. Read the complete diff, the related code, and the tests.
- Do not edit source, commit, push, merge, or change branches.
- Do not operate a device without explicit permission.
- <Limits for tests, for example "use only a separate tmux server: tmux -L test">

RESULT.md is the report. It must contain:
- First line: APPROVE or REQUEST_CHANGES, the full reviewed hash, and your model.
- Each finding: severity, file and line, evidence, how a user gets there in real use,
  and the smallest correction.
- The files that you reviewed and skipped, the commands that you ran with their
  results, and what you could not check.
Use APPROVE only if no critical, high, or medium finding in the scope remains.

Report only defects that a user can meet in real use, with the real system and its
real dependencies, and that have a visible effect:
- Lost, wrong, or duplicated input, output, or data.
- A frozen or wrong display, a crash, or a hang.
- A terminal, file, or service left in a bad state.
- A leak that grows during normal use.
- A security problem.
- A test that is wrong in a way that hides one of these defects.
Real-use actions here: <for example input, resize, detach, a dependency that restarts,
a laptop that sleeps>

Do not report:
- A failure that needs a dependency to behave unlike the real one, such as withheld
  answers or other fault injection.
- A race within microseconds, unless you show that it occurs in real use.
- Style, names, comments, missing tests for working code, test hygiene, or cosmetic
  details that do not mislead the user.
If you are not sure that a case is real, put it on one line under a last heading,
"Not reported". That list does not count against approval.
EOF
```

Without this scope, a strict critic finds a new edge case in each round, and the review
does not end.

Tell the user the window and the model, then return control. Do not change the reviewed
source until the notice arrives. If work must continue, use a separate worktree.

## When the notice arrives

The notice is not an approval. A delegated task without a verdict is not one either.

1. Read `RESULT.md`. Compare its hash with the range that you sent and with the current head.
2. Verify each finding in the code. Classify it as act on, consider, noted, or dismissed,
   and give the reason for each dismissal.
3. Correct real defects within the authorized scope.
4. After corrections, ask the same critic for a new round. Keep the old report first:

```bash
mv <run>/RESULT.md <run>/RESULT-<round>.md
~/.agents/skills/delegate/start.sh --reply <run> <<'EOF'
Review the new head <full hash>. The corrections are <old head>..<new head>. Your earlier
report is <run>/RESULT-<round>.md. Use the same rules, scope, and report format. Write a
complete new RESULT.md for the new head.
EOF
```

An approval is valid only for the hash that it names. Never use it for a newer head.

A request for a critic does not authorize a merge. If the user authorizes one, first check
the approval for the current head, all required checks, the base, and unresolved
comments. Use an expected-head condition if the host supports it, then confirm the result.

## Clean up

Keep the window while its issue is open, also after approval or a merge. Do not close an
issue only to clean up. When the issue is closed (`gh issue view <n> --json state`), or
when the user asks, follow "Clean up" in the `delegate` skill. If the user needs the report,
copy it first: the run folder is temporary.
