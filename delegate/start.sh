#!/bin/bash
# Start another coding agent in a new Rex or tmux window. See SKILL.md.
set -euo pipefail

die() { printf 'delegate: %s\n' "$*" >&2; exit 1; }
usage='usage: start.sh claude|codex|pi NAME [--dir DIR] [--worktree] [--model MODEL] < task
       start.sh --reply RUN_FOLDER < message'

# type_into BLOCK TEXT: enter text in a terminal of the recorded multiplexer.
type_into() {
  if [ "$mux" = rex ]; then
    rex -S "$server" send -s "$session" -b "$1" "$2"
    sleep 0.5
    rex -S "$server" send-key -s "$session" -b "$1" enter
  else
    tmux -S "$server" send-keys -t "$1" -l "$2"
    sleep 0.5
    tmux -S "$server" send-keys -t "$1" Enter
  fi
}

# program BLOCK: print the program that runs in a terminal.
program() {
  if [ "$mux" = rex ]; then
    rex -S "$server" block call -s "$session" -b "$1" process | jq -er .foreground.argv0
  else
    tmux -S "$server" display-message -p -t "$1" '#{pane_current_command}'
  fi
}

# screen BLOCK: print the visible text of a terminal.
screen() {
  if [ "$mux" = rex ]; then
    rex -S "$server" capture -s "$session" -b "$1" --trim
  else
    tmux -S "$server" capture-pane -p -t "$1"
  fi
}

save() { declare -p "$@" >> "$run/state.sh"; }

case "${1:-}" in
--reply)
  [ $# = 2 ] || die "$usage"
  run=$(realpath "$2")
  [ -f "$run/state.sh" ] || die "$run is not a run folder"
  . "$run/state.sh"
  n=$(find "$run" -name 'REPLY-*.md' | wc -l)
  cat > "$run/REPLY-$((n + 1)).md"
  [ -s "$run/REPLY-$((n + 1)).md" ] || die 'the message is empty'
  rm -f "$run/DONE"
  type_into "$block" "Read $run/REPLY-$((n + 1)).md and continue. Then update RESULT.md and create DONE again, as before."
  exit ;;

--window) # runs in the new window
  run=$2
  . "$run/state.sh"
  tell() {
    if [ "$(program "$origin")" = "$origin_program" ]; then
      type_into "$origin" "$1"
    else
      printf 'Not sent, because %s no longer runs in %s: %s\n' "$origin_program" "$origin" "$1" >> "$run/not-sent.txt"
    fi
  }
  here=${REX_BLOCK:-}
  [ "$mux" = rex ] || here=$TMUX_PANE
  # This watcher sends the messages, because the sandbox of an agent can block them.
  # An agent that works changes its screen all the time. If the screen stays the
  # same, the agent waits: for an answer, a sign-in, or a new usage limit.
  (
    last='' same=0 moved=0 told=''
    while sleep 2; do
      if [ -e "$run/DONE" ]; then
        tell "Delegated task $name is finished ($agent). Read $run/RESULT.md and check the work."
        while [ -e "$run/DONE" ]; do sleep 2; done
        same=0 told=''
      fi
      now=$(screen "$here") || continue
      if [ "$now" = "$last" ]; then
        same=$((same + 1)) moved=0
      else
        same=0 moved=$((moved + 1)) last=$now
      fi
      # Only continuous work permits a second message, not one changed line.
      [ $moved -lt 4 ] || told=''
      if [ $same -ge 15 ] && [ -z "$told" ] && [ ! -e "$run/DONE" ]; then
        told=yes
        printf '%s\n' "$now" > "$run/screen.txt"
        tell "Delegated task $name waits and has no result ($agent). Read $run/screen.txt for the reason."
      fi
    done
  ) &
  watcher=$!
  trap 'kill $watcher 2>/dev/null' EXIT
  "${command[@]}" || true
  [ -e "$run/DONE" ] || tell "Delegated task $name stopped without a result ($agent). See its window."
  echo "The agent ended. Run folder: $run"
  exec bash ;;
esac

[ $# -ge 2 ] || die "$usage"
agent=$1 name=$2
shift 2
dir=$PWD model='' worktree=''
while [ $# -gt 0 ]; do
  case $1 in
  --dir) dir=${2:?} && shift 2 ;;
  --model) model=${2:?} && shift 2 ;;
  --worktree) worktree=yes && shift ;;
  *) die "$usage" ;;
  esac
done
[[ $name =~ ^[a-z0-9][a-z0-9-]*$ ]] || die 'NAME can have only a-z, 0-9, and -'
dir=$(realpath -e "$dir")
bin=$(command -v "$agent") || die "$agent is not installed"

run=$(mktemp -d "${TMPDIR:-/tmp}/delegate-$name.XXXXXX")
cat > "$run/TASK.md"
grep -q '[^[:space:]]' "$run/TASK.md" || { rm -r "$run"; die 'the task is empty: give it on standard input'; }

if [ -n "${REX_BLOCK:-}" ]; then
  mux=rex origin=$REX_BLOCK server=${REX_SERVER:?}
  session=$(rex whoami --json | jq -er .session_id)
elif [ -n "${TMUX_PANE:-}" ]; then
  mux=tmux origin=$TMUX_PANE
  server=$(tmux display-message -p -t "$origin" '#{socket_path}')
  session=$(tmux display-message -p -t "$origin" '#{session_id}')
else
  die 'this terminal is not in Rex or tmux'
fi
origin_program=$(program "$origin")

if [ -n "$worktree" ]; then
  root=$(git -C "$dir" rev-parse --show-toplevel)
  [ -z "$(git -C "$root" status --porcelain)" ] || echo 'note: uncommitted changes are not in the worktree'
  dir=$root-wt/$name
  git -C "$root" worktree add -q -b "delegate/$name" "$dir"
fi

cat >> "$run/TASK.md" <<EOF

---
How to work:
- Work only in $dir. Another agent gave you this task and cannot see your window.
- Do not push, merge, or change other branches.$([ -z "$worktree" ] || printf '\n- Commit your work on the current branch in small commits.')
- When you finish, or if you need an answer, write $run/RESULT.md: what you did or
  found, the checks that you ran with their results, and what is open.
- Then, as the last step, create the empty file $run/DONE. Stay in this session.
EOF

prompt="Read $run/TASK.md and do the task."
# The user wants delegated agents to run with full permissions: no sandbox and no
# permission prompts. Pi has no permission system; --approve trusts project files.
case $agent in
claude)
  # Outside Claude Code the variable is often not set. Use the personal account.
  config=${CLAUDE_CONFIG_DIR:-}
  [ -n "$config" ] || [ ! -d "$HOME/.claude-personal" ] || config=$HOME/.claude-personal
  command=(env ${config:+"CLAUDE_CONFIG_DIR=$config"} "$bin" --dangerously-skip-permissions --name "$name" ${model:+--model "$model"} -- "$prompt") ;;
codex)
  # The bypass flag does not answer the folder trust question. Trust the main
  # repository for this run only: Codex uses it also for a worktree.
  trust=$(git -C "$dir" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p') || true
  command=("$bin" --dangerously-bypass-approvals-and-sandbox -c "projects={\"${trust:-$dir}\"={trust_level=\"trusted\"}}" ${model:+--model "$model"} "$prompt") ;;
pi) command=("$bin" --approve --name "$name" --model "${model:-opencode-go/deepseek-v4.1-flash}" "$prompt") ;;
*) die "unknown agent $agent: use claude, codex, or pi" ;;
esac
save mux server session origin origin_program name agent dir command

self=$(realpath "$0")
if [ "$mux" = rex ]; then
  rex run -s "$session" --focus=false -c "$dir" --label "$name" --env DOTFILES_NO_AUTO_TMUX=1 --json -- \
    bash "$self" --window "$run" > "$run/window.json"
  window=$(jq -er .window_id "$run/window.json")
  block=$(jq -er '.block_ids[0]' "$run/window.json")
  rex window rename -s "$session" "$window" "$name" > /dev/null
else
  read -r window block <<< "$(tmux -S "$server" new-window -d -P -F '#{window_id} #{pane_id}' \
    -t "$session:" -n "$name" -c "$dir" "$(printf '%q ' bash "$self" --window "$run")")"
fi
save window block
printf '%s\n' "agent:  $agent ${model}" "window: $name ($window)" "folder: $dir" "run:    $run"
