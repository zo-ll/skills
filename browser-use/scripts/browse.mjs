#!/usr/bin/env node
// browse.mjs - a small, stateful browser driver for an agent.
//
// The browser stays open between commands. Each command connects to it over
// the Chrome DevTools Protocol, acts on one page, prints the result, and
// disconnects. No dependencies: Node 22 or later (global WebSocket) and a
// local Chromium.
//
//   node browse.mjs start [--headless] [--port 9222] [--browser PATH]
//   node browse.mjs stop
//   node browse.mjs status
//   node browse.mjs goto <url>
//   node browse.mjs back | forward | reload
//   node browse.mjs text [--selector SEL] [--limit N] [--full]
//   node browse.mjs html [--selector SEL] [--limit N] [--full]
//   node browse.mjs controls [--limit N]
//   node browse.mjs find <target> [--nth N]
//   node browse.mjs click <target>
//   node browse.mjs type <target> <value> [--append]
//   node browse.mjs press <key>
//   node browse.mjs select <target> <value>
//   node browse.mjs wait <target> [--for MS] | wait --for MS
//   node browse.mjs shot [name] [--selector SEL] [--full]
//   node browse.mjs eval <js>
//   node browse.mjs links [--limit N]
//
// A target is text=..., css=..., label=..., or regex=... .
// A bare word is a text match. Add --exact, --nth N, --last, --in SEL.

import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BASE = path.join(os.tmpdir(), 'browser-use')
const STATE_FILE = path.join(BASE, 'state.json')
const OUT_DIR = path.join(BASE, 'out')
const TIMEOUT = 15000
const IDLE_MS = 400

const HELP = `usage: browse.mjs <command> [args]

  start [--headless] [--port N] [--browser PATH]   open a browser and keep it
  stop                                             close the browser
  status                                           browser, url, and title
  goto <url>                                       go to a page and wait for it
  back | forward | reload                          move through history
  text [--selector SEL] [--limit N] [--full]       visible text of the page
  html [--selector SEL] [--limit N] [--full]       html of the page or an element
  controls [--limit N]                             list visible interactive controls
  find <target> [--nth N]                          list the elements a target matches
  click <target>                                   real mouse click on a target
  type <target> <value> [--append]                 focus a field and type into it
  press <key>                                      press one key, such as Enter
  select <target> <value>                          choose an option in a native select
  wait <target> [--for MS]                         wait for a target, or for a time
  shot [name] [--selector SEL] [--full]            save a screenshot
  eval <js>                                        evaluate js and print the result
  links [--limit N]                                list links and absolute hrefs

A target is text=..., css=..., label=..., or regex=... .
A bare word is a text match. Add --exact, --nth N, --last, --in SEL.
Evidence goes to ${OUT_DIR}.`

const argv = process.argv.slice(2)
const cmd = argv.shift()
if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') { console.log(HELP); process.exit(cmd ? 0 : 2) }

const flags = {}
const pos = []
const BOOL = new Set(['headless', 'exact', 'last', 'full', 'append', 'help'])
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a === '--') { pos.push(...argv.slice(i + 1)); break }
  if (a.startsWith('--')) {
    const k = a.slice(2)
    if (BOOL.has(k)) flags[k] = true
    else { if (i + 1 >= argv.length) die(`--${k} needs a value`); flags[k] = argv[++i] }
  } else pos.push(a)
}

const die = (msg, code = 1) => { console.error(msg); process.exit(code) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const norm = (s) => String(s ?? '').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/\s+/g, ' ').trim()
const clip = (s, limit, full) => {
  const t = String(s ?? '')
  if (full || t.length <= limit) return t
  return t.slice(0, limit) + `\n… ${t.length - limit} more chars. Add --full.`
}

// ---- state and browser ----------------------------------------------------

function readState () {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } catch { return null }
}
function writeState (st) {
  fs.mkdirSync(BASE, { recursive: true })
  fs.writeFileSync(STATE_FILE, JSON.stringify(st, null, 2))
}
function dropState () { try { fs.unlinkSync(STATE_FILE) } catch {} }
async function json (url, init) {
  try { const r = await fetch(url, init); return r.ok ? r.json() : null } catch { return null }
}
const alive = async (port) => !!(await json(`http://127.0.0.1:${port}/json/version`))

function findBrowser (given) {
  if (given) return given
  if (process.env.CDP_BROWSER) return process.env.CDP_BROWSER
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { return execFileSync('which', [name], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch {}
  }
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright')
  if (fs.existsSync(cache)) {
    const dirs = fs.readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort()
    for (let i = dirs.length - 1; i >= 0; i--) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/chrome.exe']) {
        const c = path.join(cache, dirs[i], sub)
        if (fs.existsSync(c)) return c
      }
    }
  }
  die('no Chrome or Chromium found; pass --browser <path> or set CDP_BROWSER')
}

async function ensurePageTarget (port) {
  const base = `http://127.0.0.1:${port}`
  const list = await json(`${base}/json`)
  const found = (list ?? []).find((t) => t.type === 'page' && !String(t.url).startsWith('devtools://'))
  if (found) return found
  const made = await json(`${base}/json/new?about:blank`, { method: 'PUT' })
  if (!made) die('the browser did not create a page')
  return made
}

// ---- CDP client -----------------------------------------------------------

class Cdp {
  constructor (ws) {
    this.ws = ws
    this.seq = 0
    this.pending = new Map()
    this.listeners = new Set()
    ws.addEventListener('message', ({ data }) => {
      const msg = JSON.parse(data)
      if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); return }
      for (const fn of this.listeners) fn(msg)
    })
  }
  static async open (url) {
    const ws = new WebSocket(url)
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true })
      ws.addEventListener('error', () => rej(new Error('cannot connect to the browser')), { once: true })
    })
    return new Cdp(ws)
  }
  send (method, params = {}) {
    return new Promise((res, rej) => {
      const id = ++this.seq
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error(`${method} timed out`)) }, TIMEOUT)
      this.pending.set(id, (m) => {
        clearTimeout(t)
        m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  once (method, ms) {
    return new Promise((res) => {
      const fn = (m) => { if (m.method === method) { this.listeners.delete(fn); clearTimeout(t); res(true) } }
      const t = setTimeout(() => { this.listeners.delete(fn); res(false) }, ms)
      this.listeners.add(fn)
    })
  }
  async evaluate (expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error('page eval: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
    return r.result.value
  }
  close () { try { this.ws.close() } catch {} }
}

async function connect () {
  const st = readState()
  if (!st) die('no browser is open; run: browse start')
  if (!(await alive(st.port))) { dropState(); die(`the browser on port ${st.port} is gone; run: browse start`) }
  const base = `http://127.0.0.1:${st.port}`
  const list = await json(`${base}/json`)
  let target = (list ?? []).find((t) => t.id === st.targetId) ?? (list ?? []).find((t) => t.type === 'page' && !String(t.url).startsWith('devtools://'))
  if (!target) target = await json(`${base}/json/new?about:blank`, { method: 'PUT' })
  if (!target) die('the browser has no page')
  if (target.id !== st.targetId) { st.targetId = target.id; writeState(st) }
  const cdp = await Cdp.open(target.webSocketDebuggerUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  return { cdp, st, target }
}

// ---- page library ---------------------------------------------------------

const PAGE_LIB = `(() => {
  if (window.__browse) return
  const norm = (s) => String(s ?? '').replace(/[\\u00a0\\u202f\\u2009]/g, ' ').replace(/\\s+/g, ' ').trim()
  const visible = (el) => {
    if (!el?.isConnected) return false
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return false
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e)
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false
    }
    return true
  }
  const INTERACTIVE = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=gridcell],[role=cell],[tabindex]:not([tabindex="-1"])'
  const textOf = (el) => norm(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '')
  const matches = (t, spec) => spec.regex ? new RegExp(spec.regex, spec.flags ?? '').test(t) : spec.exact ? t === norm(spec.text) : t.includes(norm(spec.text))
  const scope = (spec) => spec.in ? [...document.querySelectorAll(spec.in)].filter(visible) : [document]
  const byLabel = (label) => {
    const out = []
    for (const l of document.querySelectorAll('label')) {
      if (norm(l.innerText) !== norm(label)) continue
      const c = l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector('input,select,textarea')
      if (c) out.push(c)
    }
    for (const c of document.querySelectorAll('input,select,textarea')) {
      if ([c.getAttribute('aria-label'), c.placeholder].some((v) => v && norm(v) === norm(label))) out.push(c)
    }
    return out
  }
  const find = (spec) => {
    let found = []
    for (const root of scope(spec)) {
      if (spec.label) found.push(...byLabel(spec.label).filter((e) => root.contains(e)))
      else if (spec.selector) found.push(...[...root.querySelectorAll(spec.selector)].filter((e) => spec.text === undefined && !spec.regex ? true : matches(textOf(e), spec)))
      else {
        const hits = [...root.querySelectorAll(INTERACTIVE)].filter((e) => matches(textOf(e), spec))
        found.push(...(hits.length ? hits : [...root.querySelectorAll('body *')].filter((e) => matches(textOf(e), spec) && ![...e.children].some((c) => matches(textOf(c), spec)))))
      }
    }
    found = [...new Set(found)].filter(visible)
    if (!found.length && spec.selector) {
      const hiddenInputs = [...document.querySelectorAll(spec.selector)].filter((e) => e.matches('input[type=checkbox],input[type=radio]'))
      const proxies = hiddenInputs.map((e) => e.closest('label') || (e.id && document.querySelector('label[for="' + e.id + '"]'))).filter((e) => e && visible(e))
      found = proxies
    }
    return found
  }
  const describe = (el) => {
    if (!el) return null
    const id = el.id ? '#' + el.id : ''
    const name = el.getAttribute('name') ? '[name=' + el.getAttribute('name') + ']' : ''
    const cls = !id && !name && typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).map((c) => '.' + c).join('') : ''
    return el.tagName.toLowerCase() + id + name + cls
  }
  window.__browse = {
    norm, visible, find, describe, textOf,
    pick (spec) {
      const all = find(spec)
      const el = all[spec.nth ?? (spec.last ? all.length - 1 : 0)]
      if (!el) return { error: 'no visible element matches ' + JSON.stringify(spec), count: 0 }
      window.__browseTarget = el
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      const r = el.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      const hit = document.elementFromPoint(x, y)
      const reachable = !!hit && (el.contains(hit) || hit.contains(el) || (el.tagName === 'LABEL' && el.control && (el.control === hit || el.control.contains(hit))))
      return { x, y, count: all.length, target: describe(el), text: textOf(el).slice(0, 80), disabled: !!(el.disabled || el.getAttribute('aria-disabled') === 'true'), covered: reachable ? null : describe(hit) + ' "' + norm(hit?.innerText).slice(0, 60) + '"' }
    },
    list (spec) {
      return find(spec).map((el, n) => ({
        n, target: describe(el), tag: el.tagName.toLowerCase(),
        text: textOf(el).slice(0, 80),
        href: el.getAttribute('href') || undefined,
        disabled: !!(el.disabled || el.getAttribute('aria-disabled') === 'true')
      }))
    },
    text (sel) {
      const els = [...document.querySelectorAll(sel || 'body')].filter(visible)
      return els.map((e) => String(e.innerText || '').trim()).filter(Boolean).join('\\n')
    },
    html (sel) {
      const e = sel ? document.querySelector(sel) : document.documentElement
      return e ? e.outerHTML : null
    },
    controls (limit) {
      const out = [...document.querySelectorAll(INTERACTIVE)].filter(visible).map((e) => {
        const t = textOf(e).slice(0, 70)
        const href = e.getAttribute('href')
        return describe(e) + (e.type && e.tagName === 'INPUT' ? '[type=' + e.type + ']' : '') + (t ? ' "' + t + '"' : '') + (href ? ' -> ' + href : '') + (e.disabled ? ' (disabled)' : '')
      })
      return limit ? out.slice(0, limit) : out
    },
    links (limit) {
      const out = [...document.querySelectorAll('a[href]')].filter(visible).map((e) => {
        let href = e.href
        try { href = new URL(e.getAttribute('href'), location.href).href } catch {}
        return (textOf(e).slice(0, 70) || '(no text)') + ' -> ' + href
      })
      return limit ? out.slice(0, limit) : out
    }
  }
})()`

async function lib (cdp) { await cdp.evaluate(PAGE_LIB) }

async function pick (cdp, spec) {
  await lib(cdp)
  return cdp.evaluate(`window.__browse.pick(${JSON.stringify(spec)})`)
}

async function pickWait (cdp, spec) {
  const end = Date.now() + (Number(flags.for) || TIMEOUT)
  let r
  while (Date.now() < end) {
    r = await pick(cdp, spec)
    if (!r.error && !r.covered && !r.disabled) return r
    await sleep(250)
  }
  return r
}

async function settle (cdp, ms = TIMEOUT) {
  const end = Date.now() + ms
  await sleep(IDLE_MS)
  while (Date.now() < end) {
    const busy = await cdp.evaluate('document.readyState !== "complete"').catch(() => false)
    if (!busy) return
    await sleep(150)
  }
}

// ---- actions --------------------------------------------------------------

async function mouse (cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

const KEYS = {
  Enter: 13, Tab: 9, Escape: 27, Backspace: 8,
  ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39,
  Space: 32, PageDown: 34, PageUp: 33, Home: 36, End: 35, Delete: 46
}
async function press (cdp, k) {
  const name = k.length === 1 ? k : k[0].toUpperCase() + k.slice(1)
  const params = {
    key: name === 'Space' ? ' ' : name,
    code: name,
    windowsVirtualKeyCode: KEYS[name] ?? name.toUpperCase().charCodeAt(0),
    text: name === 'Enter' ? '\r' : name.length === 1 ? name : undefined
  }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...params })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...params })
}

function targetFrom (s = '') {
  const spec = {}
  if (s.startsWith('css=')) spec.selector = s.slice(4)
  else if (s.startsWith('label=')) spec.label = s.slice(6)
  else if (s.startsWith('regex=')) spec.regex = s.slice(6)
  else if (s.startsWith('text=')) spec.text = s.slice(5)
  else spec.text = s
  if (spec.text !== undefined) { spec.exact = !!flags.exact; spec.text = norm(spec.text) }
  if (flags.in) spec.in = flags.in
  if (flags.nth !== undefined) spec.nth = Number(flags.nth)
  if (flags.last) spec.last = true
  return spec
}

function needTarget (label) {
  const s = pos.shift()
  if (s === undefined) die(`usage: browse ${cmd} <target> ... (${label})`)
  return targetFrom(s)
}

async function currentUrl (cdp) { return cdp.evaluate('location.href') }
async function currentTitle (cdp) { return cdp.evaluate('document.title') }
async function reportPage (cdp) {
  console.log(`url   ${await currentUrl(cdp)}`)
  console.log(`title ${await currentTitle(cdp)}`)
}

// ---- commands -------------------------------------------------------------

async function start () {
  const port = Number(flags.port ?? 9222)
  const st = readState()
  if (st && st.port === port && await alive(port)) { console.log(`browser already runs on port ${port}, pid ${st.pid}`); return }
  if (await alive(port)) die(`port ${port} is used by another browser; choose another port with --port 93xx`)
  const bin = findBrowser(flags.browser)
  fs.mkdirSync(BASE, { recursive: true })
  fs.mkdirSync(OUT_DIR, { recursive: true })
  const profile = fs.mkdtempSync(path.join(BASE, 'profile-'))
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking'
  ]
  if (flags.headless) args.unshift('--headless=new', '--no-sandbox', '--disable-gpu')
  else args.push('--window-size=1280,900', '--window-position=60,60')
  args.push('about:blank')
  const proc = spawn(bin, args, { detached: true, stdio: 'ignore' })
  proc.unref()
  let up = false
  for (let i = 0; i < 75 && !up; i++) { await sleep(200); up = await alive(port) }
  if (!up) { try { process.kill(proc.pid) } catch {} ; die('the browser did not expose its port') }
  const target = await ensurePageTarget(port)
  writeState({ port, pid: proc.pid, profile, targetId: target.id })
  console.log(`browser ${flags.headless ? 'headless' : 'visible'} on port ${port}`)
  console.log(`profile ${profile}`)
}

async function stop () {
  const st = readState()
  if (!st) { console.log('no browser from this skill is open'); return }
  const base = `http://127.0.0.1:${st.port}`
  const version = await json(`${base}/json/version`)
  if (version?.webSocketDebuggerUrl) {
    try {
      const cdp = await Cdp.open(version.webSocketDebuggerUrl)
      await cdp.send('Browser.close').catch(() => {})
      cdp.close()
    } catch {}
  }
  for (let i = 0; i < 25 && await alive(st.port); i++) await sleep(200)
  if (await alive(st.port)) { try { process.kill(st.pid, 'SIGTERM') } catch {} }
  dropState()
  console.log(`browser stopped (port ${st.port})`)
}

async function status () {
  const { cdp, st } = await connect()
  const version = await json(`http://127.0.0.1:${st.port}/json/version`)
  console.log(`browser ${version?.Browser ?? 'unknown'} on port ${st.port}, pid ${st.pid}`)
  await reportPage(cdp)
  cdp.close()
}

const commands = {
  async start () { await start() },
  async stop () { await stop() },
  async status () { await status() },

  async goto () {
    const raw = pos[0] ?? die('usage: browse goto <url>')
    const url = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`
    const { cdp } = await connect()
    const loaded = cdp.once('Page.loadEventFired', TIMEOUT)
    const nav = await cdp.send('Page.navigate', { url })
    if (nav.errorText) die(`cannot open ${url}: ${nav.errorText}`)
    await loaded
    await settle(cdp)
    await reportPage(cdp)
    cdp.close()
  },

  async back () { await history('back') },
  async forward () { await history('forward') },
  async reload () {
    const { cdp } = await connect()
    const loaded = cdp.once('Page.loadEventFired', TIMEOUT)
    await cdp.send('Page.reload', { ignoreCache: true })
    await loaded
    await settle(cdp)
    await reportPage(cdp)
    cdp.close()
  },

  async text () {
    const { cdp } = await connect()
    await lib(cdp)
    const sel = flags.selector ? JSON.stringify(flags.selector) : 'null'
    const text = await cdp.evaluate(`window.__browse.text(${sel})`)
    if (!text) { console.log('(no visible text)'); }
    else console.log(clip(text, Number(flags.limit ?? 8000), flags.full))
    cdp.close()
  },

  async html () {
    const { cdp } = await connect()
    await lib(cdp)
    const sel = flags.selector ? JSON.stringify(flags.selector) : 'null'
    const html = await cdp.evaluate(`window.__browse.html(${sel})`)
    if (html === null) die(`no element for selector ${flags.selector}`)
    console.log(clip(html, Number(flags.limit ?? 20000), flags.full))
    cdp.close()
  },

  async controls () {
    const { cdp } = await connect()
    await lib(cdp)
    const limit = flags.limit ? Number(flags.limit) : 0
    const list = await cdp.evaluate(`window.__browse.controls(${limit})`)
    console.log(list.length ? list.join('\n') : '(no visible controls)')
    cdp.close()
  },

  async find () {
    const spec = needTarget('the target to list')
    const { cdp } = await connect()
    await lib(cdp)
    const rows = await cdp.evaluate(`window.__browse.list(${JSON.stringify(spec)})`)
    if (!rows.length) { console.log(`no visible element matches ${JSON.stringify(spec)}`); process.exitCode = 1 }
    else for (const r of rows) console.log(`${r.n}  ${r.target}${r.disabled ? ' (disabled)' : ''}${r.text ? ` "${r.text}"` : ''}${r.href ? ` -> ${r.href}` : ''}`)
    cdp.close()
  },

  async click () {
    const spec = needTarget('the element to click')
    const { cdp } = await connect()
    const r = await pickWait(cdp, spec)
    if (r.error) die(r.error)
    if (r.disabled) die(`${r.target} is disabled`)
    if (r.covered) die(`${r.target} is covered by ${r.covered}`)
    await mouse(cdp, r.x, r.y)
    await settle(cdp)
    console.log(`clicked ${r.target}${r.text ? ` "${r.text}"` : ''}${r.count > 1 ? ` (1 of ${r.count})` : ''}`)
    await reportPage(cdp)
    cdp.close()
  },

  async type () {
    const spec = needTarget('the field to type into')
    const value = pos[0] ?? die('usage: browse type <target> <value>')
    const { cdp } = await connect()
    const r = await pickWait(cdp, spec)
    if (r.error) die(r.error)
    if (r.covered) die(`${r.target} is covered by ${r.covered}`)
    await mouse(cdp, r.x, r.y)
    await cdp.evaluate(flags.append
      ? '(() => { const e = window.__browseTarget; e.focus(); const n = e.value.length; e.setSelectionRange?.(n, n) })()'
      : '(() => { const e = window.__browseTarget; e.focus(); e.select?.() })()')
    if (!flags.append) await press(cdp, 'Backspace')
    await cdp.send('Input.insertText', { text: String(value) })
    await cdp.evaluate('window.__browseTarget.blur()')
    const got = await cdp.evaluate('window.__browseTarget.value')
    console.log(`typed ${r.target} = "${got}"`)
    cdp.close()
  },

  async press () {
    const key = pos[0] ?? die('usage: browse press <key>')
    const { cdp } = await connect()
    await press(cdp, key)
    await settle(cdp)
    console.log(`pressed ${key}`)
    await reportPage(cdp)
    cdp.close()
  },

  async select () {
    const spec = needTarget('the select element')
    const value = pos[0] ?? die('usage: browse select <target> <value>')
    const { cdp } = await connect()
    const r = await pickWait(cdp, spec)
    if (r.error) die(r.error)
    const got = await cdp.evaluate(`(() => {
      const e = window.__browseTarget
      if (e.tagName !== 'SELECT') return { error: 'not a select element: ' + e.tagName.toLowerCase() }
      const want = ${JSON.stringify(String(value))}
      const o = [...e.options].find((o) => o.value === want || window.__browse.norm(o.text) === window.__browse.norm(want))
      if (!o) return { error: 'no option ' + JSON.stringify(want) + '; options: ' + [...e.options].map((x) => x.value).join(', ') }
      e.value = o.value
      e.dispatchEvent(new Event('input', { bubbles: true }))
      e.dispatchEvent(new Event('change', { bubbles: true }))
      return { value: o.value, text: window.__browse.norm(o.text) }
    })()`)
    if (got.error) die(got.error)
    console.log(`selected ${r.target} = "${got.value}" (${got.text})`)
    cdp.close()
  },

  async wait () {
    const { cdp } = await connect()
    const ms = Number(flags.for ?? 0)
    if (pos.length) {
      const spec = targetFrom(pos[0])
      const end = Date.now() + (ms || TIMEOUT)
      while (Date.now() < end) {
        const r = await pick(cdp, spec)
        if (!r.error) { console.log(`found ${r.target}${r.text ? ` "${r.text}"` : ''}`); cdp.close(); return }
        await sleep(250)
      }
      die(`timed out after ${ms || TIMEOUT} ms: ${JSON.stringify(spec)}`)
    }
    if (!ms) die('usage: browse wait <target> [--for MS]  or  browse wait --for MS')
    await sleep(ms)
    console.log(`waited ${ms} ms`)
    cdp.close()
  },

  async shot () {
    const { cdp } = await connect()
    const name = pos[0] ?? `shot-${new Date().toISOString().replace(/[:.]/g, '-')}`
    let clipRect
    if (flags.selector) {
      clipRect = await cdp.evaluate(`(() => {
        const e = document.querySelector(${JSON.stringify(flags.selector)})
        if (!e) return null
        const r = e.getBoundingClientRect()
        return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height, scale: 1 }
      })()`)
      if (!clipRect) die(`no element for selector ${flags.selector}`)
    } else if (flags.full) {
      const m = await cdp.evaluate('({ w: document.documentElement.scrollWidth, h: Math.min(document.documentElement.scrollHeight, 10000) })')
      clipRect = { x: 0, y: 0, width: m.w, height: m.h, scale: 1 }
    }
    const res = await cdp.send('Page.captureScreenshot', clipRect ? { format: 'png', captureBeyondViewport: true, clip: clipRect } : { format: 'png' })
    fs.mkdirSync(OUT_DIR, { recursive: true })
    const safe = String(name).replace(/[^a-z0-9._-]+/gi, '-').slice(0, 80)
    const file = path.join(OUT_DIR, safe + '.png')
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'))
    console.log(file)
    cdp.close()
  },

  async eval () {
    const js = pos.join(' ')
    if (!js) die('usage: browse eval <js>')
    const { cdp } = await connect()
    const v = await cdp.evaluate(js)
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2))
    cdp.close()
  },

  async links () {
    const { cdp } = await connect()
    await lib(cdp)
    const limit = flags.limit ? Number(flags.limit) : 0
    const list = await cdp.evaluate(`window.__browse.links(${limit})`)
    console.log(list.length ? list.join('\n') : '(no visible links)')
    cdp.close()
  }
}

async function history (dir) {
  const { cdp } = await connect()
  const loaded = cdp.once('Page.loadEventFired', 5000)
  await cdp.evaluate(`history.${dir}()`)
  await loaded
  await settle(cdp, 5000)
  await reportPage(cdp)
  cdp.close()
}

const run = commands[cmd]
if (!run) die(`unknown command: ${cmd}\n\n${HELP}`, 2)
await run()
