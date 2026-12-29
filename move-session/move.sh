#!/bin/bash
# Copy an agent's conversation and its Git project to another computer.
# See SKILL.md. Nothing is deleted or changed on this computer.
set -euo pipefail

die() { printf 'move-session: %s\n' "$*" >&2; exit 1; }
usage='usage: move.sh claude|codex|pi HOST [--dir DIR] [--session ID] [--no-code]'

[ $# -ge 2 ] || die "$usage"
agent=$1 host=$2
shift 2
dir=$PWD id='' code=yes
while [ $# -gt 0 ]; do
  case $1 in
  --dir) dir=${2:?} && shift 2 ;;
  --session) id=${2:?} && shift 2 ;;
  --no-code) code='' && shift ;;
  *) die "$usage" ;;
  esac
done
[[ $host != -* ]] || die "$usage"
dir=$(realpath -e "$dir")

# These options stop a command, terminal, or port forward from the SSH settings.
ssh=(ssh -o BatchMode=yes -o RemoteCommand=none -o RequestTTY=no -o ClearAllForwardings=yes)
export GIT_SSH_COMMAND="${ssh[*]}"
wsl='' # set when SSH opens Windows: the work then happens in its default WSL system

# far SCRIPT ARGS...: run a Bash script on the other computer. Standard input
# goes to the script. Base64 protects the script from the Windows command line.
far() {
  local script=$1
  shift
  script=$(printf 'PATH=$HOME/.local/bin:$PATH; set -euo pipefail; set -- %s\n%s\n' "$(printf '%q ' "$@")" "$script" | base64 -w0)
  if [ -n "$wsl" ]; then
    # WSL can print Windows notices in UTF-16 on standard error.
    "${ssh[@]}" "$host" "wsl.exe -e bash -c \". <(base64 -d<<<$script)\"" 2> >(tr -d '\0' | grep -av 'wsl2\.' >&2)
  else
    "${ssh[@]}" "$host" "bash -c '. <(base64 -d<<<$script)'"
  fi
}

# --- Find the conversation ---
config=${CLAUDE_CONFIG_DIR:-$HOME/.claude}
case $agent in
claude) store=$config/projects ;;
codex) store=${CODEX_HOME:-$HOME/.codex}/sessions ;;
pi) store=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/sessions ;;
*) die "$usage" ;;
esac
[[ $store == "$HOME"/* ]] || die "$store is not in your home folder"
about() { # print the ID and the folder of a conversation file
  case $agent in
  claude) printf '%s\t%s\n' "$(basename "$1" .jsonl)" "$(jq -rn 'first(inputs | .cwd // empty)' "$1")" ;;
  codex) head -n 1 "$1" | jq -r '[.payload.id, .payload.cwd] | @tsv' ;;
  pi) head -n 1 "$1" | jq -r '[.id, .cwd] | @tsv' ;;
  esac
}
file='' depth=9
[ "$agent" != claude ] || depth=2 # deeper files belong to subagents
while IFS= read -r f; do
  IFS=$'\t' read -r found cwd < <(about "$f" 2>/dev/null) || continue
  if [ "${id:-$cwd}" = "$([ -n "$id" ] && echo "$found" || echo "$dir")" ]; then
    file=$f id=$found dir=$cwd
    break
  fi
done < <(find "$store" -maxdepth $depth -name "*${id}*.jsonl" -printf '%T@ %p\n' | sort -rn | cut -d' ' -f2-)
[ -n "$file" ] || die "no $agent conversation found for ${id:-$dir}"
echo "conversation: $id"
echo "project:      $dir"

# --- Check the other computer ---
os=$("${ssh[@]}" "$host" 'echo %OS%' < /dev/null) || die "cannot connect to $host"
[[ $os != Windows_NT* ]] || wsl=yes
# shellcheck disable=SC2016
info=$(far 'printf "%s\n" "$HOME"; command -v "$1" >/dev/null || bash -lic "command -v $1" >/dev/null 2>&1 || { echo "$1 is not installed" >&2; exit 1; }
  command -v git tar sha256sum >/dev/null || { echo "git, tar, or sha256sum is missing" >&2; exit 1; }' "$agent") ||
  die "cannot use $host"
far_home=$(tail -n 1 <<< "$info")
there() { case $1 in "$HOME" | "$HOME"/*) printf '%s' "$far_home${1#"$HOME"}" ;; *) printf '%s' "$1" ;; esac; }
far_dir=$(there "$dir") far_store=$(there "$store") far_config=$(there "$config")
if [ "$agent" = claude ]; then
  # The other computer can have only the standard Claude folder.
  # shellcheck disable=SC2016
  far_config=$(far '[ -d "$1" ] && echo "$1" || echo "$HOME/.claude"' "$far_config")
  far_store=$far_config/projects
fi

# --- Prepare the conversation ---
tmp=$(mktemp -d)
ref=refs/move-session/$id
trap 'rm -rf "$tmp"; [ -z "$code" ] || git -C "$dir" for-each-ref --format="%(refname)" "$ref" | xargs -rn1 git -C "$dir" update-ref -d' EXIT
cp "$file" "$tmp/session"
name=${file#"$store"/}
if [ "$far_dir" != "$dir" ]; then
  case $agent in
  claude) name=$(sed 's/[^A-Za-z0-9]/-/g' <<< "$far_dir")/$id.jsonl ;;
  pi)
    { head -n 1 "$file" | jq -c --arg d "$far_dir" '.cwd = $d'; tail -n +2 "$file"; } > "$tmp/session"
    name=--$(sed 's|^/||; s|[/\\:]|-|g' <<< "$far_dir")--/$(basename "$file") ;;
  esac
fi
# A copy from an earlier move can be replaced only if it has no new messages.
# shellcheck disable=SC2016
old=$(far 'if [ -e "$1" ]; then wc -c < "$1"; sha256sum < "$1"; fi' "$far_store/$name")
if [ -n "$old" ]; then
  size=$(head -n 1 <<< "$old")
  [ "$(head -c "$size" "$tmp/session" | sha256sum)" = "$(tail -n 1 <<< "$old")" ] ||
    die "$host has a version of this conversation with other messages; nothing was changed"
fi

# --- Send the project ---
if [ -n "$code" ]; then
  root=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || { code=''; die "$dir is not in a Git repository; use --no-code and copy the files yourself"; }
  head=$(git -C "$root" rev-parse --verify -q HEAD) || die 'the repository has no commits'
  branch=$(git -C "$root" symbolic-ref -q --short HEAD || true)
  far_root=$(there "$root")
  # Record uncommitted and untracked files without a change to the real index.
  cp "$(git -C "$root" rev-parse --path-format=absolute --git-path index)" "$tmp/index"
  GIT_INDEX_FILE=$tmp/index git -C "$root" add -A
  tree=$(GIT_INDEX_FILE=$tmp/index git -C "$root" write-tree)
  work=$(git -C "$root" -c user.name=move-session -c user.email=move-session@localhost commit-tree "$tree" -p "$head" -m 'Uncommitted work')
  git -C "$root" update-ref "$ref/head" "$head"
  git -C "$root" update-ref "$ref/work" "$work"

  # shellcheck disable=SC2016
  far 'if [ -e "$1" ] && [ -n "$(ls -A "$1")" ]; then
      top=$(git -C "$1" rev-parse --show-toplevel) && [ "$top" = "$(realpath "$1")" ] || { echo "$1 exists and is not the same repository" >&2; exit 1; }
      [ -z "$(git -C "$1" status --porcelain)" ] || { echo "$1 has uncommitted changes" >&2; exit 1; }
    else
      git init -q "$1"
      [ -z "$2" ] || git -C "$1" remote add origin "$2"
    fi' "$far_root" "$(git -C "$root" config remote.origin.url || true)" || die 'nothing was changed there'
  git -C "$root" push -q --no-verify --force ${wsl:+--receive-pack='wsl.exe -- git-receive-pack'} "$host:$far_root" "$ref/head:$ref/head" "$ref/work:$ref/work"
  # shellcheck disable=SC2016
  far 'cd "$1"
    trap "git update-ref -d $2/head; git update-ref -d $2/work" EXIT
    if [ -n "$3" ]; then
      if git show-ref -q --verify "refs/heads/$3" && ! git merge-base --is-ancestor "refs/heads/$3" "$2/head"; then
        echo "branch $3 has other commits there" >&2; exit 1
      fi
      git checkout -q -B "$3" "$2/head"
    else
      git checkout -q --detach "$2/head"
    fi
    git read-tree -u --reset "$2/work"
    git reset -q "$2/head"' "$far_root" "$ref" "$branch" || die 'the project was not updated there'
  echo "code:         ${branch:-detached HEAD} at ${head:0:10}, $(git -C "$root" status --porcelain | wc -l) uncommitted files"
  ignored=$(git -C "$root" status --porcelain --ignored | sed -n 's/^!! //p' | head -n 8 | paste -sd' ')
  [ -z "$ignored" ] || echo "NOT copied, because Git ignores them: $ignored"
fi

# --- Send the conversation ---
# shellcheck disable=SC2016
far 'mkdir -p "$2" "$(dirname "$1")"; umask 077; cat > "$1.part"; mv "$1.part" "$1"' "$far_store/$name" "$far_dir" < "$tmp/session"
if [ "$agent" = claude ] && [ -d "${file%.jsonl}" ]; then
  # Subagent conversations and long tool results.
  # shellcheck disable=SC2016
  tar -C "${file%.jsonl}" -cf - . | far 'umask 077; mkdir -p "$1"; tar -C "$1" -xf -' "$far_store/${name%.jsonl}"
fi

case $agent in
claude) start=$(printf 'CLAUDE_CONFIG_DIR=%q claude --resume %q' "$far_config" "$id") ;;
codex) start=$(printf 'codex resume %q' "$id") ;;
pi) start=$(printf 'pi --session %q' "$far_store/$name") ;;
esac
case $agent in
# shellcheck disable=SC2016
claude) far 'CLAUDE_CONFIG_DIR=$1 claude auth status >/dev/null 2>&1' "$far_config" || echo "WARNING: Claude is not signed in there in $far_config" ;;
codex) far 'bash -lic "codex login status" >/dev/null 2>&1' || echo 'WARNING: Codex is not signed in there' ;;
esac
line=$(printf 'cd %q && %s' "$far_dir" "$start")
printf '\nClose the session here first. Then open a terminal on %s and run:\n  %s\n' "$host${wsl:+ (WSL)}" "$line"
