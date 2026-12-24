// Offline harness for the error auto-paste watcher inside lib/client.js.
// Uses a tiny fake DOM + tiny hooks runtime; no dependencies.
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const assert = require('assert')

const ROOT = path.resolve(__dirname, '..')
const src = fs.readFileSync(path.join(ROOT, 'lib', 'client.js'), 'utf8')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let passed = 0
function ok(name) { passed++; console.log('  ok ' + passed + ' - ' + name) }
function section(name) { console.log('\n# ' + name) }

// ---------------------------------------------------------------- fake DOM --
const observers = []
const winListeners = { error: [], unhandledrejection: [] }
const storage = new Map()

class El {
  constructor(tag, attrs, children) {
    this.nodeType = 1
    this.tag = tag
    this.attrs = attrs || {}
    this.children = []
    this.parentNode = null
    this.visible = true
    for (const c of children || []) this.append(c)
  }
  append(child) {
    const node = typeof child === 'string' ? { nodeType: 3, textContent: child, parentNode: null } : child
    node.parentNode = this
    this.children.push(node)
    return node
  }
  getAttribute(name) { return name in this.attrs ? String(this.attrs[name]) : null }
  get tagName() { return String(this.tag).toUpperCase() }
  get textContent() { let out = ''; for (const c of this.children) out += c.textContent; return out }
  get isConnected() { let p = this; while (p) { if (p === document.body) return true; p = p.parentNode } return false }
  getClientRects() {
    if (!this.isConnected) return []
    let p = this
    while (p && p.nodeType === 1) { if (p.visible === false) return []; p = p.parentNode }
    return [{}]
  }
  _matchesOne(sel) {
    let m
    if ((m = /^\[class\*="([^"]+)"\]$/.exec(sel))) return (this.getAttribute('class') || '').includes(m[1])
    if ((m = /^\[role="([^"]+)"\]$/.exec(sel))) return this.getAttribute('role') === m[1]
    if (sel === '[class]') return this.getAttribute('class') !== null
    throw new Error('unsupported selector: ' + sel)
  }
  matches(sel) { return sel.split(',').some((s) => this._matchesOne(s.trim())) }
  closest(sel) { let p = this; while (p && p.nodeType === 1) { if (p.matches(sel)) return p; p = p.parentNode } return null }
  querySelectorAll(sel) {
    const out = []
    const walk = (n) => { for (const c of n.children || []) { if (c.nodeType === 1) { if (c.matches(sel)) out.push(c); walk(c) } } }
    walk(this)
    return out
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
}

const document = {
  documentElement: { lang: 'zh-CN' },
  body: new El('body', {}, []),
  querySelectorAll(sel) {
    const out = []
    if (this.body.matches(sel)) out.push(this.body)
    return out.concat(this.body.querySelectorAll(sel))
  },
}

class FakeMutationObserver {
  constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this) }
  observe(target, opts) { this.target = target; this.opts = opts; this.disconnected = false }
  disconnect() { this.disconnected = true }
}
function emitAdded(nodes) {
  for (const ob of observers.slice()) if (!ob.disconnected) ob.cb([{ addedNodes: nodes }])
}

// --------------------------------------------------------------- fake React --
function makeReact() {
  const slots = []
  const effects = []
  let i = 0
  let pending = false
  let props = null
  let vnode = null
  let unmounted = false
  let Component = null
  const react = {
    Fragment: 'Fragment',
    createElement(type, p, ...children) { return { type, props: Object.assign({}, p || {}, { children }) } },
    useState(init) {
      const k = i++
      if (!(k in slots)) slots[k] = { value: typeof init === 'function' ? init() : init }
      const set = (v) => {
        const cur = slots[k].value
        const next = typeof v === 'function' ? v(cur) : v
        if (!Object.is(next, cur)) { slots[k].value = next; pending = true }
      }
      return [slots[k].value, set]
    },
    useRef(init) { const k = i++; if (!(k in slots)) slots[k] = { current: init }; return slots[k] },
    useEffect(fn, deps) { effects.push({ k: i++, fn, deps }) },
    useCallback(fn) { return fn },
  }
  function render(nextProps) {
    if (unmounted) return vnode
    if (nextProps) props = nextProps
    pending = false
    i = 0
    effects.length = 0
    vnode = Component(props)
    for (const e of effects) {
      const prev = slots[e.k]
      const changed = !prev || !e.deps || !prev.deps || e.deps.length !== prev.deps.length || e.deps.some((d, idx) => !Object.is(d, prev.deps[idx]))
      if (!changed) continue
      if (prev && typeof prev.cleanup === 'function') prev.cleanup()
      const cleanup = e.fn()
      slots[e.k] = { deps: e.deps, cleanup }
    }
    return vnode
  }
  return {
    react,
    mount(C, p) { Component = C; props = p; render(); return vnode },
    rerender(p) { if (p) props = p; render() },
    click(button) { assert(button && button.props && typeof button.props.onClick === 'function', 'button has onClick'); button.props.onClick() },
    unmount() { unmounted = true; for (const s of slots) if (s && typeof s.cleanup === 'function') s.cleanup() },
    get pending() { return pending },
    get vnode() { return vnode },
  }
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) { for (const n of node) walk(n, visit); return }
  if (node.props) {
    visit(node)
    walk(node.props.children, visit)
  }
}
function find(vnode, pred) { const hits = []; walk(vnode, (n) => { if (pred(n)) hits.push(n) }); return hits }

// ------------------------------------------------------------ load the bundle --
let registered = null
let activeReact = null
const reactDelegating = {
  Fragment: 'Fragment',
  createElement(...a) { return activeReact.createElement(...a) },
  useState(...a) { return activeReact.useState(...a) },
  useRef(...a) { return activeReact.useRef(...a) },
  useEffect(...a) { return activeReact.useEffect(...a) },
  useCallback(fn) { return fn },
}
const windowObj = {
  __ModuleLoader__: { load(def) { registered = def } },
  localStorage: {
    getItem(k) { return storage.has(k) ? storage.get(k) : null },
    setItem(k, v) { storage.set(k, String(v)) },
  },
  addEventListener(type, fn) { (winListeners[type] || (winListeners[type] = [])).push(fn) },
  removeEventListener(type, fn) { const a = winListeners[type] || []; const idx = a.indexOf(fn); if (idx !== -1) a.splice(idx, 1) },
}
const sandbox = {
  window: windowObj,
  document,
  MutationObserver: FakeMutationObserver,
  setTimeout, clearTimeout, setInterval, clearInterval,
  console, WeakSet, Promise,
}
vm.runInNewContext(src, sandbox, { filename: 'lib/client.js' })
assert(registered && registered.id === 'dsh-sidebar-scratchpad', 'client module registered')

let dictionaries = null
let headerComponent = null
const fakeCtx = {
  effect(fn) { try { return fn() } catch (e) { return undefined } },
  locale: {
    register(ns, dicts) { dictionaries = dicts; return () => {} },
    bind(ns) { return (key, params) => { let text = dictionaries.zh[key]; if (text === undefined) text = key; if (params) text = text.replace(/\{(\w+)\}/g, (m, k) => params[k] !== undefined ? String(params[k]) : m); return text } },
  },
  sidebarRightTabs: { register() { return () => {} } },
  slots: {
    inject(name, fn) { return fn() },
    register(opts, component) {
      if (opts.name === 'conversation.session.header.utilities') headerComponent = component
      return () => {}
    },
  },
}
const exportsObj = registered.factory((name) => reactDelegating)
exportsObj.apply(fakeCtx)
assert(typeof headerComponent === 'function', 'header utilities component registered')

// Fresh runtime factory for a mounted watcher with a live draft store.
function mountWatcher(opts) {
  const store = { draft: opts.draft || '', calls: [] }
  const rt = makeReact()
  activeReact = rt.react
  const t = (key, params) => { let text = dictionaries.zh[key]; if (text === undefined) text = key; if (params) text = text.replace(/\{(\w+)\}/g, (m, k) => params[k] !== undefined ? String(params[k]) : m); return text }
  const baseProps = {
    t,
    sessionId: opts.sessionId || 's1',
    inputActions: { setDraft(next) { store.calls.push(next); store.draft = next } },
    useInput(sel) { return sel({ draft: store.draft }) },
  }
  rt.mount(headerComponent, baseProps)
  const settle = () => { rt.rerender(Object.assign({}, baseProps, { useInput: (sel) => sel({ draft: store.draft }) })) }
  return { rt, store, settle, baseProps }
}
function button(rt) { return find(rt.vnode, (n) => n.type === 'button')[0] }
function row({ title, message, code, hidden, maxTokens } = {}) {
  const kids = []
  if (title !== undefined) kids.push(new El('span', { class: 'LOmM4q_turnErrorTitle' }, [title]))
  if (message !== undefined) kids.push(new El('span', { class: 'LOmM4q_turnErrorMessage' }, [message]))
  if (code !== undefined) kids.push(new El('code', { class: 'LOmM4q_turnErrorCode' }, [code]))
  if (maxTokens !== undefined) kids.push(new El('span', { class: 'LOmM4q_maxTokensTitle' }, [maxTokens]))
  const r = new El('div', { class: 'LOmM4q_turnErrorRow', role: 'status' }, kids)
  if (hidden) r.visible = false
  return r
}
function toast(text, { success = false, hidden = false, role = 'alert' } = {}) {
  const kids = []
  if (success) kids.push(new El('span', { class: 'IeL-4W_icon IeL-4W_success' }))
  kids.push(new El('span', { class: 'IeL-4W_text' }, [text]))
  const t = new El('div', Object.assign({ class: 'IeL-4W_toast' }, role ? { role } : {}), kids)
  if (hidden) t.visible = false
  return t
}
function attach(node) { document.body.append(node); return node }

async function main() {
  section('bundle + registration')
  ok('client module loads and registers a header utilities component')

  section('initial state')
  {
    storage.clear()
    const { rt, store, settle } = mountWatcher({ draft: '' })
    const btn = button(rt)
    assert.strictEqual(btn.props['aria-pressed'], true, 'default on')
    assert(btn.props.className.includes('is-on'), 'is-on class')
    assert(btn.props.title.includes('已开启'), 'zh label on: ' + btn.props.title)
    assert.strictEqual(store.draft, '', 'draft untouched')
    rt.unmount()
    ok('defaults to on, labelled, draft untouched')
  }

  section('seeded rows are ignored')
  {
    const pre = attach(row({ title: '本轮运行失败', message: '旧错误' }))
    const preFailure = attach(new El('div', { class: 'bZwPEG_failure', role: 'status' }, ['页面加载失败；请刷新重试或在系统浏览器中打开。']))
    storage.clear()
    const { rt, store, settle } = mountWatcher({ draft: '' })
    await sleep(60)
    emitAdded([pre])
    assert.deepStrictEqual(store.calls, [], 'pre-existing row never pasted')
    rt.unmount()
    pre.parentNode.children = []
    preFailure.parentNode.children = []
    ok('already-present error rows / browser failures are not quoted')
  }

  section('turn error row')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store, settle } = mountWatcher({ draft: '' })
    await sleep(1300)
    const r = attach(row({ title: '本轮运行失败', message: '模型请求失败，请稍后重试', code: 'E_RATE_LIMIT' }))
    emitAdded([r])
    await settle()
    assert.strictEqual(store.calls.length, 1, 'one setDraft')
    assert.strictEqual(store.draft, '【页面报错】本轮运行失败：模型请求失败，请稍后重试（错误码：E_RATE_LIMIT）\n', 'block: ' + JSON.stringify(store.draft))
    const btn = button(rt)
    assert(btn.props.className.includes('is-flash'), 'button flashes on paste')
    assert.strictEqual(find(rt.vnode, (n) => n.type === 'span' && n.props.className === 'dsh-sp-sr')[0].props.children.join(''), '报错已贴入输入框', 'aria-live notice')
    // the same row seen again (re-render / second mutation record): ignored
    emitAdded([r])
    await settle()
    assert.strictEqual(store.calls.length, 1, 'no duplicate for same row')
    rt.unmount()
    ok('quotes title + message + code, flashes, announces; same row not repeated')
  }

  section('existing draft is preserved + dedupe')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store, settle } = mountWatcher({ draft: '我的问题：为什么报错' })
    await sleep(1300)
    const r1 = attach(row({ title: '本轮运行失败', message: '连接超时' }))
    emitAdded([r1])
    await settle()
    assert.strictEqual(store.draft, '我的问题：为什么报错\n\n【页面报错】本轮运行失败：连接超时\n', 'appended after blank line: ' + JSON.stringify(store.draft))
    // a second, different row with identical text inside dedupe window: ignored
    const r2 = attach(row({ title: '本轮运行失败', message: '连接超时' }))
    emitAdded([r2])
    await settle()
    assert.strictEqual(store.calls.length, 1, 'deduped within 4s')
    // a different error is appended after the first block
    const r3 = attach(row({ title: '任务已停止', message: 'DSH 进程在本轮完成前退出。' }))
    emitAdded([r3])
    await settle()
    assert.strictEqual(store.draft, '我的问题：为什么报错\n\n【页面报错】本轮运行失败：连接超时\n\n【页面报错】任务已停止：DSH 进程在本轮完成前退出。\n', 'second distinct error appended')
    rt.unmount()
    ok('appends without overwriting; dedupe + multiple distinct errors')
  }

  section('ignored rows: max-tokens / hidden / no title')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store } = mountWatcher({ draft: '' })
    await sleep(1300)
    const a = attach(row({ maxTokens: '已达到最大 token 数', message: '输出被截断' }))
    const b = attach(row({ title: '本轮运行失败', message: '被隐藏的' })); b.visible = false
    const c = attach(new El('div', { class: 'LOmM4q_turnErrorRow', role: 'status' }, [new El('span', { class: 'LOmM4q_turnErrorTitle' }, [''])]))
    const d = attach(new El('div', { class: 'LOmM4q_turnErrorRow', role: 'status' }, [new El('span', { class: 'other' }, ['普通状态'])]))
    emitAdded([a, b, c, d])
    await sleep(60)
    assert.deepStrictEqual(store.calls, [], 'none of max-token / hidden / empty-title / plain rows are quoted')
    rt.unmount()
    ok('max-token warning, hidden row, empty title and plain status rows are ignored')
  }

  section('role=alert notices')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store, settle } = mountWatcher({ draft: '' })
    await sleep(1300)
    const good = attach(toast('模型连接失败，请检查网络', { success: true }))
    const neutral = attach(toast('已删除 3 个会话'))
    const neutralHidden = attach(toast('连接失败', { hidden: true }))
    emitAdded([good, neutral, neutralHidden])
    await sleep(60)
    assert.deepStrictEqual(store.calls, [], 'success banner / neutral toast / hidden alert ignored')
    const bad = attach(toast('请求失败：模型服务暂时不可用'))
    emitAdded([bad])
    await settle()
    assert.strictEqual(store.draft, '【页面报错】请求失败：模型服务暂时不可用\n', 'toast quoted: ' + JSON.stringify(store.draft))
    // inline alert without a toast class, English text
    const inline = attach(new El('p', { role: 'alert' }, ['Request failed: upstream timeout, please try again']))
    emitAdded([inline])
    await settle()
    assert.strictEqual(store.draft, '【页面报错】请求失败：模型服务暂时不可用\n\n【页面报错】Request failed: upstream timeout, please try again\n', 'inline alert appended')
    // text added into an alert container that appeared earlier (not seen before)
    rt.unmount()
    ok('error toasts & inline alerts quoted; success/neutral/hidden ignored')
  }

  section('text filled into an existing alert container')
  await sleep(1300)
  {
    const { rt, store, settle } = mountWatcher({ draft: '' })
    await sleep(1300)
    const box = new El('div', { role: 'alert' }, [])
    attach(box)
    emitAdded([box]) // empty at insertion → nothing yet, marked seen? (no role alert? it is seen now)
    await sleep(30)
    const child = new El('p', {}, ['写入配置失败：权限不足'])
    box.append(child)
    emitAdded([child])
    await settle()
    assert.strictEqual(store.draft, '【页面报错】写入配置失败：权限不足\n', 'late-filled alert captured: ' + JSON.stringify(store.draft))
    rt.unmount()
    ok('text filled into an alert container after insertion is captured')
  }

  section('built-in browser load failures (.failure[role=status])')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store, settle } = mountWatcher({ draft: '' })
    await sleep(1300)
    // DSH's browser renders a failed page load as div.bZwPEG_failure[role="status"].
    const refused = attach(new El('div', { class: 'bZwPEG_failure', role: 'status' }, ['页面加载失败 (-102): ERR_CONNECTION_REFUSED']))
    emitAdded([refused])
    await settle()
    assert.strictEqual(store.draft, '【页面报错】页面加载失败 (-102): ERR_CONNECTION_REFUSED\n', 'load failure quoted: ' + JSON.stringify(store.draft))
    const generic = attach(new El('div', { class: 'bZwPEG_failure', role: 'status' }, ['页面加载失败；请刷新重试或在系统浏览器中打开。']))
    emitAdded([generic])
    await settle()
    assert(store.draft.includes('【页面报错】页面加载失败；请刷新重试或在系统浏览器中打开。'), 'generic failure quoted')
    assert.strictEqual(store.calls.length, 2, 'two failures quoted')
    emitAdded([generic])
    await settle()
    assert.strictEqual(store.calls.length, 2, 'same failure element not quoted twice')
    // A sandbox warning also uses role=status, but it is information, not an error.
    const sandbox = attach(new El('div', { class: 'bZwPEG_sandboxWarning', role: 'status' }, ['沙箱限制已关闭；页面可以导航顶层应用，并使用下载、模态对话框与输入锁定。']))
    emitAdded([sandbox])
    await settle()
    assert.strictEqual(store.calls.length, 2, 'sandbox warning ignored')
    // Address validation errors are .failure[role="alert"]; quoted once, not twice.
    const badAddress = attach(new El('div', { class: 'bZwPEG_failure', role: 'alert' }, ['这个地址无效或过长。']))
    emitAdded([badAddress])
    await settle()
    assert(store.draft.includes('【页面报错】这个地址无效或过长。'), 'invalid address quoted')
    assert.strictEqual(store.calls.length, 3, 'invalid address quoted once')
    rt.unmount()
    ok('browser load failures (role=status .failure) quoted once; sandbox warning ignored; role=alert address errors still work')
  }

  section('computer-use overlay noise is skipped')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store, settle } = mountWatcher({ draft: '' })
    await sleep(1300)
    // DSH's computer-use preview overlay ("应用投屏") reports its own failures as alerts.
    const castZh = attach(toast('无法显示预览画面 Native channel closed.'))
    const castEn = attach(new El('p', { role: 'alert' }, ['The preview picture could not be shown. Native channel closed.']))
    emitAdded([castZh, castEn])
    await sleep(60)
    assert.deepStrictEqual(store.calls, [], 'app-cast overlay errors are not quoted')
    const real = attach(toast('请求失败：模型服务暂时不可用'))
    emitAdded([real])
    await settle()
    assert.strictEqual(store.draft, '【页面报错】请求失败：模型服务暂时不可用\n', 'real error still quoted: ' + JSON.stringify(store.draft))
    rt.unmount()
    ok('DSH app-cast overlay failures skipped; real error notices still quoted')
  }

  section('built-in browser console errors (webview)')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store } = mountWatcher({ draft: '' })
    await sleep(1300)
    const webview = new El('webview', { class: 'bZwPEG_webview' }, [])
    attach(webview)
    const fire = (ev) => { for (const fn of (winListeners['console-message'] || []).slice()) fn(ev) }
    // Non-error levels (string warning / old numeric 2) are ignored.
    fire({ target: webview, level: 'warning', message: 'deprecated API', sourceId: 'http://localhost:8001/app.js', lineNumber: 3 })
    fire({ target: webview, level: 2, message: 'legacy warning', sourceId: 'http://localhost:8001/app.js', line: 4 })
    // Console events from anything other than a webview are ignored here.
    fire({ target: document.body, level: 'error', message: 'app error outside a webview' })
    await sleep(40)
    assert.deepStrictEqual(store.calls, [], 'non-error / non-webview console messages ignored')
    // An uncaught page script error reaches us as an error-level console message (string level).
    fire({ target: webview, level: 'error', message: "Uncaught TypeError: Cannot read properties of undefined (reading 'levels')", sourceId: 'http://localhost:8001/electrolyte/app.js', lineNumber: 42 })
    await sleep(40)
    assert.strictEqual(store.draft, "【网页报错】Uncaught TypeError: Cannot read properties of undefined (reading 'levels') (/electrolyte/app.js:42)\n", 'console error quoted: ' + JSON.stringify(store.draft))
    // Older Electron reports numeric level 3; failed subresources arrive the same way.
    fire({ target: webview, level: 3, message: 'Failed to load resource: net::ERR_CONNECTION_REFUSED', sourceId: 'http://localhost:8001/electrolyte/', line: 0 })
    await sleep(40)
    assert(store.draft.includes('【网页报错】Failed to load resource: net::ERR_CONNECTION_REFUSED (/electrolyte/)'), 'numeric error level quoted')
    assert.strictEqual(store.calls.length, 2, 'two web errors quoted')
    // Repeating the same console message within the dedupe window does not paste it twice.
    fire({ target: webview, level: 'error', message: "Uncaught TypeError: Cannot read properties of undefined (reading 'levels')", sourceId: 'http://localhost:8001/electrolyte/app.js', lineNumber: 42 })
    await sleep(40)
    assert.strictEqual(store.calls.length, 2, 'duplicate console error not repeated')
    rt.unmount()
    assert.strictEqual((winListeners['console-message'] || []).length, 0, 'console-message listener removed on unmount')
    ok('webview error-level console messages quoted (string + numeric level), noise/dupes ignored, listener cleaned up')
  }

  section('script errors and unhandled rejections')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store } = mountWatcher({ draft: '' })
    await sleep(1300)
    for (const fn of winListeners.error.slice()) fn({ message: 'Uncaught TypeError: boom', filename: 'http://127.0.0.1:2705/assets/app.js', lineno: 42 })
    for (const fn of winListeners.unhandledrejection.slice()) fn({ reason: new Error('加载会话失败') })
    for (const fn of winListeners.error.slice()) fn({ message: 'Script error.' })
    await sleep(60)
    assert.strictEqual(store.draft, '【脚本错误】Uncaught TypeError: boom (/assets/app.js:42)\n\n【脚本错误】Unhandled rejection: 加载会话失败\n', 'script blocks: ' + JSON.stringify(store.draft))
    rt.unmount()
    ok('window error + unhandled rejection quoted; cross-origin "Script error." skipped')
  }

  section('toggle off / on')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store, settle, baseProps } = mountWatcher({ draft: '' })
    await sleep(1300)
    rt.click(button(rt))
    await settle()
    assert.strictEqual(storage.get('dsh-scratchpad.v1.error-auto-paste'), '0', 'flag persisted off')
    assert.strictEqual(button(rt).props['aria-pressed'], false, 'aria-pressed false')
    assert(!button(rt).props.className.includes('is-on'), 'no is-on class')
    assert(button(rt).props.title.includes('已关闭'), 'off label: ' + button(rt).props.title)
    const r = attach(row({ title: '本轮运行失败', message: '关闭时的错误' }))
    emitAdded([r])
    await sleep(60)
    assert.deepStrictEqual(store.calls, [], 'watcher disconnected while off')
    rt.click(button(rt))
    await settle()
    assert.strictEqual(storage.get('dsh-scratchpad.v1.error-auto-paste'), '1', 'flag persisted on')
    // a fresh error after re-enable (past the quiet window) is captured again
    await sleep(1300)
    const r2 = attach(row({ title: '本轮运行失败', message: '重新开启后的错误' }))
    emitAdded([r2])
    await settle()
    assert.strictEqual(store.draft, '【页面报错】本轮运行失败：重新开启后的错误\n', 'captured after re-enable')
    rt.unmount()
    ok('toggle disconnects the watcher, persists flag, re-enables cleanly')
  }

  section('session switch quiet window')
  await sleep(1300)
  {
    storage.clear()
    const { rt, store, settle, baseProps } = mountWatcher({ draft: '', sessionId: 's1' })
    await sleep(1300)
    const s2 = Object.assign({}, baseProps, { sessionId: 's2', useInput: (sel) => sel({ draft: store.draft }) })
    rt.rerender(s2)
    // old error rows materialise immediately after switching sessions
    const old = attach(row({ title: '本轮运行失败', message: '旧会话里的错误' }))
    emitAdded([old])
    await sleep(60)
    assert.deepStrictEqual(store.calls, [], 'old rows appearing during switch are ignored')
    await sleep(1300)
    const fresh = attach(row({ title: '本轮运行失败', message: '新会话里的错误' }))
    emitAdded([fresh])
    await settle()
    assert.strictEqual(store.draft, '【页面报错】本轮运行失败：新会话里的错误\n', 'fresh error after quiet window captured')
    rt.unmount()
    ok('session switch does not quote old rows; fresh errors still captured')
  }

  section('long draft / truncation')
  await sleep(1300)
  {
    storage.clear()
    const long = 'x'.repeat(8100)
    const { rt, store } = mountWatcher({ draft: long })
    await sleep(1300)
    const r = attach(row({ title: '本轮运行失败', message: '太长的草稿' }))
    emitAdded([r])
    await sleep(60)
    assert.deepStrictEqual(store.calls, [], 'draft over 8000 chars is left alone')
    rt.unmount()

    storage.clear()
    const m = mountWatcher({ draft: '' })
    await sleep(1300)
    const huge = attach(row({ title: '本轮运行失败', message: '长'.repeat(2000) }))
    emitAdded([huge])
    await sleep(60)
    const block = m.store.draft.trim()
    assert(block.length <= 1200 && block.endsWith('…'), 'block clipped to <=1200 chars: ' + block.length)
    assert.strictEqual(block[0], '【'); assert(block.includes('本轮运行失败：'))
    m.rt.unmount()
    ok('draft over limit is untouched; very long errors are clipped')
  }

  section('throw inside setDraft is contained')
  await sleep(1300)
  {
    storage.clear()
    const rt = makeReact(); activeReact = rt.react
    let calls = 0
    const baseProps = {
      t: (k, p) => dictionaries.zh[k] || k,
      sessionId: 'sx',
      inputActions: { setDraft() { calls++; throw new Error('store refused') } },
      useInput(sel) { return sel({ draft: '' }) },
    }
    rt.mount(headerComponent, baseProps)
    await sleep(1300)
    const r = attach(row({ title: '本轮运行失败', message: '触发异常' }))
    emitAdded([r])
    await sleep(60)
    assert.strictEqual(calls, 1, 'setDraft attempted once')
    rt.unmount()
    ok('setDraft throwing does not break the watcher or page')
  }

  console.log('\nALL ' + passed + ' CHECKS PASSED')
}

main().catch((e) => { console.error('\nFAILED:', e && e.stack || e); process.exitCode = 1 })
