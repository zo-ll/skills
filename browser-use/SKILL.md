---
name: browser-use
description: >-
  Drive a real Chromium browser with one command per action: open a page, read
  its text, list its controls, click, type, select, wait, take a screenshot, and
  run JavaScript. Use for "use the browser", "open this page", "click on X",
  "fill in the form", "log in to", "extract this page", or "check what the site
  says".
license: MIT
disable-model-invocation: true
---

# Browser use

Use a real browser to do a task on a website. The browser stays open between
commands, so you keep the session, the cookies, and the page state.

The driver is `scripts/browse.mjs`. It needs Node 22 or later and a local
Chromium. It has no dependencies.

This skill is for general work in a browser. Use another skill for a different
job:

- `drive-the-website`: run a written plan of acceptance checks and keep evidence.
- `cdp`: trace the requests, the console, and the Core Web Vitals of one page.

## Safety

Get permission from the user before an action that is hard to undo:

1. Pay, order, buy, or start a subscription.
2. Post, publish, comment, send a message, or submit a public form.
3. Delete, archive, or change an account, a setting, or a record.
4. Accept a legal agreement.

Do not type a password, a token, or a card number unless the user gives it for
this task. Read the page before you act. Use `find` or `controls` when you are
not sure of the target. Do not click a control that the page covers with an
overlay.

## Start

Set a short name for the driver. Run all commands from this skill folder, or use
the absolute path.

```sh
B="node $HOME/personal/skills/browser-use/scripts/browse.mjs"
$B start                 # a visible window
$B start --headless      # no window: CI or a machine with no display
$B start --port 9333     # another port, when 9222 is in use
```

The browser keeps its profile in the system temporary folder. `browse stop`
closes the browser and removes the state file.

## Work in a loop

Use this loop for each step:

1. Observe the page: `text`, `controls`, `find`, or `shot`.
2. Do one action: `click`, `type`, `select`, or `press`.
3. Observe the result. Read the new text or the new URL.
4. Repeat until the task is done.

Do not chain several actions without an observation between them. A click can
change the page, open a dialog, or start a request. The next target may no
longer exist.

Do not claim a result without an observation after the action. The message on
the page is the evidence, not the click.

## Commands

| Command | Result |
| --- | --- |
| `start [--headless] [--port N]` | Open the browser and keep it. |
| `stop` | Close the browser. |
| `status` | Show the browser, the URL, and the title. |
| `goto <url>` | Go to the page and wait for the load. |
| `back`, `forward`, `reload` | Move through the history. |
| `text [--selector SEL] [--limit N] [--full]` | Print the visible text. |
| `html [--selector SEL] [--limit N] [--full]` | Print the HTML. |
| `controls [--limit N]` | List the visible interactive controls. |
| `find <target> [--nth N]` | List the elements that a target matches. |
| `click <target>` | Click the center of the target with a real mouse event. |
| `type <target> <value> [--append]` | Focus the field, clear it, and type the value. |
| `press <key>` | Press one key: `Enter`, `Tab`, `Escape`, `ArrowDown`, and others. |
| `select <target> <value>` | Choose an option in a native `select`. |
| `wait <target> [--for MS]` | Wait for a target. |
| `wait --for MS` | Wait for a time. |
| `shot [name] [--selector SEL] [--full]` | Save a PNG and print the path. |
| `eval <js>` | Run JavaScript and print the result. |
| `links [--limit N]` | List the visible links and their absolute URLs. |

## Targets

A target names one element on the page. Use one of these forms:

- `text=Sign in`: the visible control with this text. A substring match.
- `css=#email`: a CSS selector.
- `label=Email`: the field with this label, `aria-label`, or placeholder.
- `regex=Sign\s+in`: a regular expression on the text.
- `Sign in`: a bare string is `text=Sign in`.

Add these flags to any target command:

- `--exact`: match the full text, not a substring.
- `--nth N`: use the N-th match. The first match is 0.
- `--last`: use the last match.
- `--in SEL`: search only inside this container.

When several elements match, the driver clicks the first. Run `find` first when
the count is not clear.

## Examples

Read a page:

```sh
$B goto https://example.com/pricing
$B text
$B links
```

Fill a form:

```sh
$B goto https://example.com/signup
$B controls
$B type "label=Email" "user@example.com"
$B type "label=Password" "correct horse battery staple"
$B click "text=Create account"
$B text
```

Log in and keep the session:

```sh
$B goto https://example.com/login
$B type "label=Email" "$EMAIL"
$B type "label=Password" "$PASSWORD"
$B click "text=Sign in"
$B wait "text=Dashboard"
$B goto https://example.com/settings
```

Wait for a slow value, then read it:

```sh
$B goto https://example.com/report
$B wait "css=.total" --for 15000
$B eval 'document.querySelector(".total").textContent'
```

Take a screenshot of one element:

```sh
$B shot total --selector ".total"
```

## Evidence

Screenshots go to the system temporary folder. The command prints the path:

```text
$TMPDIR/browser-use/out/<name>.png
```

Copy a screenshot to a place the user keeps when the user needs it after a
reboot. Do not publish a screenshot that shows personal data, tokens, or a real
account.

## Limits

- The driver works on one page. It does not switch tabs. Use `--port` and a
  second start only when the task needs two browsers.
- The driver cannot click inside a cross-origin `iframe`. Use `eval` to read a
  same-origin frame. Name the limit in the report when the task is blocked.
- `text` returns rendered text. It does not return text in a closed dialog, a
  hidden tab, or a shadow root.
- `eval` runs in the page. It cannot read the clipboard, the file system, or
  another origin.
- A native file picker does not open. Use `eval` to set the files on the input
  only when the site accepts it.
- `type` sets the text and blurs the field. It does not press each key. Use
  `press` for a key that the page listens for, such as `Enter`.

## Troubleshooting

| Symptom | Cause and correction |
| --- | --- |
| `no browser is open` | Run `browse start`. |
| `the browser on port N is gone` | Run `browse start` again. |
| `port N is used by another browser` | Run `browse start --port 93xx`. |
| `no visible element matches` | Run `controls` or `find`, then use a `css=` target. |
| `X is covered by Y` | Close or move the overlay first. Inspect it with `text`. |
| `X is disabled` | Wait for the page to enable it, or find the earlier step that failed. |
| A number is stale | Wait for the target with `wait`, then read the value again. |

Exit codes: 0 means success. 1 means the command failed. 2 means a usage error.
