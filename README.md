# skills

Personal agent skills. This repo is the **single source of truth**: every
skill is symlinked into every agent-harness skill directory on this machine,
so editing/committing here makes the change live in all harnesses.

## Layout

One directory per skill, each with a `SKILL.md` (Agent Skills standard):

- `build/` — implement a task with the existing skills: inspect source, make small changes, and verify actual behavior. No Filo or automatic review.
- `learn-by-building/` — learn a subject by building a real project.
- `validator/` — adversarially validate an idea before implementation by
  researching existing solutions, trying to disprove the premise, and proposing
  cheaper alternatives.
- `code-review/` — coverage-accountable, precision-first review of Git changes
  with deterministic scope, rule resolution, and evidence-backed findings.
- `work-report/` — full grounded report of session/branch work.
- `writing-ts/` — ten TypeScript rules for type safety, module boundaries, resource cleanup, and tests.
- `how/` — explain implementation, runtime flow, ownership, and boundaries
  from code evidence.
- `why/` — reconstruct design rationale from historical evidence, with
  citations, confidence tiers, and explicit search limits.
- `cdp/` — drive a real Chrome over the Chrome DevTools Protocol to trace a
  page's requests, console, and Core Web Vitals, and grade the response
  headers the browser enforces.
- `ste/` — write or rewrite text in ASD-STE100 Simplified Technical English
  (default "80% STE": the writing rules without the full dictionary).
- `diagram/` — explain with a grounded diagram instead of prose; picks the
  form from the content's shape, renders inline Mermaid or an HTML/SVG file.
- `explainer/` — build a throwaway, interactive single-file HTML page that
  explains one thing (a PR, a system, a decision), opened and discarded.
- `prove-it/` — check the real artifact before declaring work done; reject
  proxies such as a build that compiles or a self-report.
- `cross-check/` — get an independent verdict from a second agent on a
  different model family, without the maker's reasons.
- `trex-layout/` — open panes in the trex layout, read and change its key bindings,
  and test trex on a server of its own. It adds to the trex guide that
  `trex -skill install` installs, and to the `rex` skill that `rex skill setup`
  installs.
- `spawn-critic/` — get an independent review of one exact commit, from DeepSeek by
  default. It has the review rules and uses `delegate` for the window and the notices.
- `delegate/` — give a task to Codex, Claude Code, or a Pi model in a new Rex or
  tmux window, with its own worktree if it changes files. A message arrives in
  the first terminal when it finishes.
- `move-session/` — copy a Claude Code, Codex, or Pi conversation and its Git
  project, with uncommitted work, to another computer and resume it there.
- `verify-app/` — make an app verifiable with one runnable command and one
  short document, plus a feature map.
- `check-the-check/` — keep the verification command and its feature map honest
  as the app changes.
- `small-units/` — break work into units that each end in a checkable state,
  and do not advance until the current unit is green.
- `drive-the-app/` — drive an app's actual UI against its contracts, with
  isolated fixtures, direct evidence, safe pause/resume, and explicit limits.
- `drive-the-website/` — browser-only companion of `drive-the-app`: drive a
  served website over CDP, compare each page and flow with its acceptance
  criteria, and keep evidence for each result.
- `browser-use/` — drive a real Chromium with one command per action: `goto`,
  `text`, `find`, `click`, `type`, `select`, `shot`, and `eval`. A stateful
  browser for general work, not a written acceptance plan.
- `socratic-tutor/` — teach a topic to mastery by questions: a diagnostic, a
  skill map with levels 0–5, spaced review, and a final assessment. A copy of
  Jane Street's skill from https://github.com/janestreet/agent_skills (MIT);
  see `socratic-tutor/SOURCE.md`.

This repository contains only active skills.

## Build workflow

Invoke `build` through your harness's skill interface. For example, ask:

```text
Use build to implement issue #4 in zo-ll/pleat.
```

The current agent uses `how`, `small-units`, and `prove-it`. It selects other skills only when the task requires them.

The workflow uses the project's existing verification command. It does not start review agents or publish changes without authorization.

Read `build/SKILL.md` for the harness-agnostic workflow.

An optional Pi test adapter lives in `build/tests/smoke_pi.py`. Run it with `python3 build/tests/smoke_pi.py --model provider/id`. It uses model tokens; Pi is not a dependency of the skill.

## Installing / re-linking

After cloning or adding a new skill:

```sh
./scripts/link.sh            # link all skills into all harnesses found
./scripts/link.sh foo        # link only skill "foo"
```

The script only touches what it owns: existing symlinks to this repo are left
alone, identical copies are replaced, and divergent copies are skipped with a
warning. It is safe to run repeatedly.

## Bootstrapping a new machine

One command makes every resource in this repo live on a fresh machine:

```sh
git clone https://github.com/zo-ll/skills.git
cd skills
./bin/bootstrap.sh      # active skills into all discovered harnesses
```

Bootstrap links active skills into every discovered harness skill directory.
After it runs, restart the harness if it does not detect the changes.

Keep the clone in place: the symlinks point at it. If you move it, re-run
bootstrap. Installing a new harness later? Re-run bootstrap so it gets the
active skills too.

## Contributing

Issues are welcome. Pull requests are not accepted.
See [CONTRIBUTING.md](.github/CONTRIBUTING.md).
