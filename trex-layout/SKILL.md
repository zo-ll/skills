---
name: trex-layout
description: >-
  Facts about trex, the terminal client that shows Rex sessions on this
  machine: how to open a pane in its master and stack layout, read and change
  its key bindings, and test trex safely. Use for "trex", "open a pane",
  "pane layout", "which key does", a change to the Rex init.lua, or work on
  the trex source. Load the `rex` skill too: it has the general commands.
compatibility: Requires rex and trex on Linux. The examples use jq.
---

# trex layout

The Rex server runs the terminals. trex is the client that shows them, like `tmux attach`.
You do not control a terminal through trex. Use the `rex` CLI, and trex shows the result.
Load the `rex` skill for sessions, windows, panes, input, and output.
This skill has only what is special for trex.

Rex calls a pane a block, and a tab a window.
If `REX_BLOCK` is not set, you do not run in a Rex terminal.

## Open a pane

Use a window for background work. It does not change the layout that the user looks at:

```bash
rex run --focus=false --label tests --keep-open --json -- npm test
```

Put a pane beside the user's work only when the user asks for one.
trex has a layout for that: a master pane on the left, and a stack on the right.
Only trex knows this layout. `rex split` divides one pane and breaks the stack.
Ask trex to make the pane:

```bash
client=$(rex client ls -s "$REX_BLOCK" --json |
  jq -er '[.clients[] | select(.info.name == "trex")] | if length == 1 then .[0].client_id else error("not one trex") end')
before=$(rex block ls --json)
rex -C "$client" do pane.split
```

- trex acts on the window that it shows, and the new pane takes the focus. Check first that the user looks at your window.
- The action returns no ID. Compare `rex block ls --json` before and after it. The new pane can take a moment to appear.
- The pane runs a shell. Type a command with `rex send` and `rex send-key enter`.
- `pane.split layout=horizontal` and `layout=vertical` split the focused pane instead.
- If more than one trex is attached, ask the user which one.

When the master closes, trex moves the top of the stack into its place.

## Actions and keys

- `rex -C CLIENT actions` lists what trex can do.
- The keys are in `~/.config/rex/init.lua`, which is a link into the Dotfiles repository. trex has no keys of its own.
- `rex keymap` shows each key and its action. Read it before you tell the user a key.
- After a change, run `rex config check`, then `rex config reload`.
- trex ignores an action that it does not have. Check the list of actions before you bind one.

The actions `session.destroy`, `window.close` and the rename actions open a question in trex, which the user must answer.
For your own work, use `rex kill`, `rex window close` and `rex window rename`.
Do not run `client.detach`: it closes the user's trex.

## Sessions

- `trex LABEL` attaches to a session, and creates it if there is none.
- `trex` needs a terminal. Do not start it inside a Rex terminal that shows the same session.
- When a session ends, trex moves to another one.

## Test trex

Never test on the user's server. Start one, and use an isolated tmux as the terminal:

```bash
unset REX_SERVER REX_BLOCK
dir=$(mktemp -d)
REX_CONFIG="$dir/init.lua" rex server run --listen "$dir/s.sock" \
  --state-dir "$dir/state" --restore=false > "$dir/log" 2>&1 &
server=$!
until [ -S "$dir/s.sock" ]; do sleep 0.1; done
tmux -L trex-test -f /dev/null new-session -d -s t -x 100 -y 30 "trex -S $dir/s.sock test"
tmux -L trex-test send-keys -t t 'echo hello' Enter
tmux -L trex-test capture-pane -p -t t
tmux -L trex-test kill-server
kill -INT "$server"
```

Write the key bindings for the test into `$dir/init.lua` before the server starts.
Stop only the processes that you started. Never use `pkill rex` or `pkill trex`.
In the trex repository, `make check` runs all tests, and `make bench` compares trex with tmux.
