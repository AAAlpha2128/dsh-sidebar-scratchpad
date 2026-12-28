// Offline harness for lib/client.js (error auto-paste watcher, scratchpad note
// with to-dos, header task capsule + work slip). Uses a tiny fake DOM + hooks
// runtime; no dependencies. Run with `node scripts/test-errorwatch.cjs`.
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
  setAttribute(name, value) { this.attrs[name] = String(value) }
  get tagName() { return String(this.tag).toUpperCase() }
  get textContent() { let out = ''; for (const c of this.children) out += c.textContent; return out }
  get isConnected() { let p = this; while (p) { if (p === document.body) return true; p = p.parentNode } return false }
  getClientRects() {
    if (!this.isConnected) return []
    let p = this
    while (p && p.nodeType === 1) { if (p.visible === false) return []; p = p.parentNode }
    return [{}]
  }
  getBoundingClientRect() {
    if (this.rect) return this.rect
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
  }
  focus() { document.activeElement = this }
  select() {}
  setSelectionRange() {}
  _matchesOne(sel) {
    let m
    if ((m = /^\[class\*="([^"]+)"\]$/.exec(sel))) return (this.getAttribute('class') || '').includes(m[1])
    if ((m = /^\[role="([^"]+)"\]$/.exec(sel))) return this.getAttribute('role') === m[1]
    if (sel === '[class]') return this.getAttribute('class') !== null
    if ((m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(sel))) {
      const value = this.getAttribute(m[1])
      return m[2] === undefined ? value !== null : value === m[2]
    }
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
  documentElement: { lang: 'zh-CN', clientWidth: 1280, clientHeight: 720 },
  body: new El('body', {}, []),
  baseURI: 'http://127.0.0.1:2705/',
  activeElement: null,
  createElement(tag) { return new El(tag, {}, []) },
  querySelectorAll(sel) {
    const out = []
    if (this.body.matches(sel)) out.push(this.body)
    return out.concat(this.body.querySelectorAll(sel))
  },
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null },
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
    createElement(type, p, ...children) {
      const vnode = { type, props: Object.assign({}, p || {}, { children }) }
      // The header capsule and its popover read their DOM rect through refs.
      // Hand those two refs a tiny fake element so tests can supply a rect.
      if (p && p.ref && typeof p.ref === 'object' && p.ref.current == null &&
          (p['data-dsh-scratchpad-task-dock'] || p['data-dsh-scratchpad-task-dock-pop'])) {
        p.ref.current = new El('ref', { class: p.className || '' }, [])
      }
      return vnode
    },
    createPortal(node, container) { return { type: 'portal', props: { container, children: node } } },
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
    useEffect(fn, deps) {
      // Run effects eagerly (in hook order) so nested function components
      // re-executed by walk() get the same lifecycle semantics as a render.
      const k = i++
      const prev = slots[k]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))
      if (!changed) return
      if (prev && typeof prev.cleanup === 'function') { try { prev.cleanup() } catch (error) {} }
      let cleanup
      try { cleanup = fn() } catch (error) { cleanup = undefined }
      slots[k] = { deps, cleanup }
    },
    useCallback(fn) { return fn },
  }
  function render(nextProps) {
    if (unmounted) return vnode
    if (nextProps) props = nextProps
    pending = false
    i = 0
    effects.length = 0
    vnode = Component(props)
    return vnode
  }
  return {
    react,
    resetHooks() { i = 0 },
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
  if (typeof node.type === 'function') {
    // expand nested function components (body wrapper, icons) so tests can
    // inspect the rendered tree; their hooks go through the active runtime.
    if (typeof activeReset === 'function') activeReset()
    walk(node.type(node.props), visit)
    return
  }
  if (node.props) {
    visit(node)
    walk(node.props.children, visit)
  }
}
function find(vnode, pred) { const hits = []; walk(vnode, (n) => { if (pred(n)) hits.push(n) }); return hits }

// ------------------------------------------------------------ load the bundle --
let registered = null
let activeReact = null
let activeReset = null
const reactDelegating = {
  Fragment: 'Fragment',
  createElement(...a) { return activeReact.createElement(...a) },
  createPortal(...a) { return activeReact.createPortal(...a) },
  useState(...a) { return activeReact.useState(...a) },
  useRef(...a) { return activeReact.useRef(...a) },
  useEffect(...a) { return activeReact.useEffect(...a) },
  useCallback(fn) { return fn },
}
const hostSync = []
const clipboardWrites = []
const windowObj = {
  __ModuleLoader__: { load(def) { registered = def } },
  innerWidth: 1280,
  innerHeight: 720,
  location: { href: 'http://127.0.0.1:2705/' },
  localStorage: {
    getItem(k) { return storage.has(k) ? storage.get(k) : null },
    setItem(k, v) { storage.set(k, String(v)) },
    removeItem(k) { storage.delete(k) },
  },
  addEventListener(type, fn) { (winListeners[type] || (winListeners[type] = [])).push(fn) },
  removeEventListener(type, fn) { const a = winListeners[type] || []; const idx = a.indexOf(fn); if (idx !== -1) a.splice(idx, 1) },
}
const sandbox = {
  window: windowObj,
  document,
  navigator: {
    clipboard: {
      writeText(text) { clipboardWrites.push(String(text)); return Promise.resolve() },
    },
  },
  MutationObserver: FakeMutationObserver,
  setTimeout, clearTimeout, setInterval, clearInterval,
  console, WeakSet, Promise,
  URL,
  fetch(path, options) {
    let body = null
    try { body = JSON.parse(options && options.body ? options.body : 'null') } catch (error) { body = options && options.body }
    hostSync.push({ path, method: options && options.method, body })
    return Promise.resolve({ ok: true, status: 200 })
  },
}
vm.runInNewContext(src, sandbox, { filename: 'lib/client.js' })
assert(registered && registered.id === 'dsh-sidebar-scratchpad', 'client module registered')

let dictionaries = null
let headerComponent = null
const headerComponents = {}
let tabBodyComponent = null
let tabTypeOptions = null
const fakeCtx = {
  effect(fn) { try { return fn() } catch (e) { return undefined } },
  locale: {
    register(ns, dicts) { dictionaries = dicts; return () => {} },
    bind(ns) { return (key, params) => { let text = dictionaries.zh[key]; if (text === undefined) text = key; if (params) text = text.replace(/\{(\w+)\}/g, (m, k) => params[k] !== undefined ? String(params[k]) : m); return text } },
  },
  sidebarRightTabs: { register(options) { tabTypeOptions = options; return () => {} } },
  slots: {
    inject(name, fn) { return fn() },
    register(opts, component) {
      if (opts.name === 'conversation.session.header.utilities') {
        headerComponents[opts.id] = component
        if (opts.id === 'dsh-scratchpad-error-watch') headerComponent = component
      }
      if (opts.name === 'sidebar.right.pane.tab') tabBodyComponent = component
      return () => {}
    },
  },
}
const exportsObj = registered.factory((name) => reactDelegating)
exportsObj.apply(fakeCtx)
assert(typeof headerComponent === 'function', 'error watcher component registered')
assert(typeof headerComponents['dsh-scratchpad-task-card'] === 'function', 'task card component registered')
assert(typeof tabBodyComponent === 'function', 'scratchpad tab body component registered')
assert(tabTypeOptions && tabTypeOptions.id === 'dsh-scratchpad' && tabTypeOptions.keepMounted === true, 'sidebar tab type registered (keepMounted)')

// Fresh runtime factory for a mounted watcher with a live draft store.
function mountWatcher(opts) {
  const store = { draft: opts.draft || '', calls: [] }
  const rt = makeReact()
  activeReact = rt.react
  activeReset = rt.resetHooks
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
function detach(node) {
  if (!node || !node.parentNode) return
  const i = node.parentNode.children.indexOf(node)
  if (i !== -1) node.parentNode.children.splice(i, 1)
}

// ------------------------------------------------ client UI test utilities --
function tZh(key, params) {
  let text = dictionaries.zh[key]
  if (text === undefined) text = key
  if (params) text = text.replace(/\{(\w+)\}/g, (m, k) => params[k] !== undefined ? String(params[k]) : m)
  return text
}
function byClass(vnode, cls) {
  return find(vnode, (n) => typeof n.props.className === 'string' && n.props.className.split(/\s+/).includes(cls))
}
function vtext(node) {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(vtext).join('')
  if (node.props) return vtext(node.props.children)
  return ''
}
function buttonByText(rt, text) {
  return find(rt.vnode, (n) => n.type === 'button' && vtext(n).includes(text))[0]
}
function keyEvent(key) {
  return { key, preventDefault() {}, nativeEvent: { isComposing: false, keyCode: key === 'Enter' ? 13 : 27 } }
}

// Mount the real scratchpad tab body (Note) against the fake hooks runtime.
function mountNote(opts) {
  opts = opts || {}
  const store = { draft: opts.draft || '', calls: [] }
  const rt = makeReact(); activeReact = rt.react; activeReset = rt.resetHooks
  const baseProps = {
    t: tZh,
    sessionId: opts.sessionId || 's1',
    inputActions: { setDraft(next) { store.calls.push(next); store.draft = next } },
    useInput(sel) { return sel({ draft: store.draft }) },
    useTabInfo() { return { tab: { visible: opts.visible !== false } } },
  }
  rt.mount(tabBodyComponent, baseProps)
  // Body is a thin wrapper around Note; settle re-renders and re-executes the
  // nested function components (hooks + effects) like a committed React pass.
  const settle = () => { rt.rerender(baseProps); walk(rt.vnode, () => {}) }
  settle()
  return { rt, store, baseProps, settle }
}

// Mount the header capsule + popover against a controllable session/chat state.
function mountTaskCard(opts) {
  opts = opts || {}
  const state = { running: opts.running !== false, snapshot: opts.snapshot || null }
  const rt = makeReact(); activeReact = rt.react; activeReset = rt.resetHooks
  const baseProps = {
    t: tZh,
    sessionId: opts.sessionId || 's1',
    useSession(sel) { return sel({ running: state.running }) },
    useChat(sel) { return sel(state.snapshot) },
  }
  rt.mount(headerComponents['dsh-scratchpad-task-card'], baseProps)
  const settle = () => { rt.rerender(baseProps); walk(rt.vnode, () => {}) }
  return { rt, state, baseProps, settle }
}
function dockCapsule(rt) { return find(rt.vnode, (n) => n.props && n.props['data-dsh-scratchpad-task-dock'])[0] }
function dockPop(rt) { return byClass(rt.vnode, 'dsh-sp-pop')[0] }
function fireWin(type, event) { for (const fn of (winListeners[type] || []).slice()) fn(event || {}) }
function argsOf(obj) {
  return { has: (key) => key in obj, text: (key) => (typeof obj[key] === 'string' ? obj[key] : undefined) }
}
function pad2(n) { return String(n).padStart(2, '0') }
function dayText(timestamp) {
  const d = new Date(timestamp)
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

async function main() {
  section('bundle + registration')
  ok('client module loads and registers a header utilities component')
  {
    const missing = Object.keys(dictionaries.zh).filter((k) => typeof dictionaries.en[k] !== 'string')
    assert.deepStrictEqual(missing, [], 'en dictionary covers every zh key')
    ok('zh / en dictionaries carry the same keys (to-dos + task card included)')
  }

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

  section('scratchpad to-dos: add / toggle / edit / delete / persistence')
  {
    storage.clear(); hostSync.length = 0
    const { rt, settle } = mountNote({ sessionId: 's1' })
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todos-empty').length, 1, 'empty to-do state shown')
    assert(vtext(byClass(rt.vnode, 'dsh-sp-todos-empty')[0]).includes('还没有待办'), 'empty hint text')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '0/0', 'counter starts at 0/0')

    // typing shows the add button; Enter while an IME is composing must not add
    let input = byClass(rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onChange({ target: { value: ' 买牛奶 ' } })
    settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo-addbtn').length, 1, 'add button appears once text is typed')
    input = byClass(rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onKeyDown({ key: 'Enter', preventDefault() {}, nativeEvent: { isComposing: true, keyCode: 229 } })
    settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo').length, 0, 'IME-composing Enter is ignored')

    // normal Enter adds, trimming the text and clearing the draft
    input = byClass(rt.vnode, 'dsh-sp-todo-input')[0]
    input.props.onKeyDown(keyEvent('Enter'))
    settle()
    let items = byClass(rt.vnode, 'dsh-sp-todo')
    assert.strictEqual(items.length, 1, 'one to-do added')
    assert(vtext(items[0]).includes('买牛奶'), 'to-do text added (trimmed)')
    assert(items[0].props['data-todo-id'], 'to-do has an id')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo-input')[0].props.value, '', 'draft cleared after add')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '0/1', 'counter 0/1')
    let stored = JSON.parse(storage.get('dsh-scratchpad.v1.s1'))
    assert.strictEqual(stored.todos.length, 1, 'to-do stored in localStorage')
    assert.strictEqual(stored.todos[0].text, '买牛奶')
    assert.strictEqual(stored.todos[0].done, false)
    let last = hostSync[hostSync.length - 1]
    assert(last && last.path === '/dsh-scratchpad/state', 'host mirror POSTed to the state route')
    assert.strictEqual(last.body.sessionId, 's1')
    assert.strictEqual(last.body.todos.length, 1)
    assert.strictEqual(last.body.todos[0].text, '买牛奶')
    assert.strictEqual(last.body.todos[0].done, false)

    // a second to-do via the add button
    byClass(rt.vnode, 'dsh-sp-todo-input')[0].props.onChange({ target: { value: '写周报' } })
    settle()
    rt.click(byClass(rt.vnode, 'dsh-sp-todo-addbtn')[0])
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert.strictEqual(items.length, 2, 'second to-do added with the button')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '0/2')

    // check box toggles done
    const checkBtn = find(items[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-check'))[0]
    assert(checkBtn && checkBtn.props.role === 'checkbox', 'to-do has a checkbox role')
    rt.click(checkBtn)
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert(items[0].props.className.includes('is-done'), 'first to-do marked done')
    const checkAfter = find(items[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-check'))[0]
    assert.strictEqual(checkAfter.props['aria-checked'], true, 'aria-checked true')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '1/2', 'counter 1/2')
    stored = JSON.parse(storage.get('dsh-scratchpad.v1.s1'))
    assert.strictEqual(stored.todos[0].done, true, 'toggle persisted')
    assert.strictEqual(hostSync[hostSync.length - 1].body.todos[0].done, true, 'toggle mirrored to host')

    // clicking the text toggles too; all done shows the completion badge
    const textBtn = find(items[1], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-text'))[0]
    rt.click(textBtn)
    settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todos-count').length, 0, 'counter is replaced by the all-done badge')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-all')[0]), '全部完成', 'all-done badge')
    rt.click(find(byClass(rt.vnode, 'dsh-sp-todo')[1], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-text'))[0])
    settle()
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '1/2', 'toggling back restores 1/2')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todos-all').length, 0, 'all-done badge disappears')

    // delete the done item
    rt.click(find(byClass(rt.vnode, 'dsh-sp-todo')[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-del'))[0])
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert.strictEqual(items.length, 1, 'to-do deleted')
    assert(vtext(items[0]).includes('写周报'), 'remaining to-do is the second one')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-count')[0]), '0/1')
    stored = JSON.parse(storage.get('dsh-scratchpad.v1.s1'))
    assert.strictEqual(stored.todos.length, 1, 'deletion persisted')

    // edit: Enter commits, Escape cancels
    rt.click(find(items[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-editbtn'))[0])
    settle()
    let editInput = byClass(rt.vnode, 'dsh-sp-todo-edit')[0]
    assert(editInput && editInput.props.value === '写周报', 'edit input prefilled')
    editInput.props.onChange({ target: { value: '写周报（终稿）' } })
    settle()
    byClass(rt.vnode, 'dsh-sp-todo-edit')[0].props.onKeyDown(keyEvent('Enter'))
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert(vtext(items[0]).includes('写周报（终稿）'), 'Enter commits the edit')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo-edit').length, 0, 'edit input closes')
    stored = JSON.parse(storage.get('dsh-scratchpad.v1.s1'))
    assert.strictEqual(stored.todos[0].text, '写周报（终稿）', 'edit persisted')
    assert.strictEqual(hostSync[hostSync.length - 1].body.todos[0].text, '写周报（终稿）', 'edit mirrored to host')

    rt.click(find(items[0], (n) => n.type === 'button' && typeof n.props.className === 'string' && n.props.className.includes('dsh-sp-todo-editbtn'))[0])
    settle()
    byClass(rt.vnode, 'dsh-sp-todo-edit')[0].props.onChange({ target: { value: '不应保存' } })
    settle()
    byClass(rt.vnode, 'dsh-sp-todo-edit')[0].props.onKeyDown(keyEvent('Escape'))
    settle()
    items = byClass(rt.vnode, 'dsh-sp-todo')
    assert(vtext(items[0]).includes('写周报（终稿）'), 'Escape cancels the edit')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo-edit').length, 0, 'edit input closes on Escape')
    stored = JSON.parse(storage.get('dsh-scratchpad.v1.s1'))
    assert.strictEqual(stored.todos[0].text, '写周报（终稿）', 'cancelled edit not persisted')

    // clearing the note keeps the to-do list
    byClass(rt.vnode, 'dsh-sp-textarea')[0].props.onChange({ target: { value: '记得买牛奶' } })
    settle()
    await sleep(800)
    rt.click(buttonByText(rt, '清空'))
    settle()
    assert(buttonByText(rt, '确认清空'), 'clear asks for confirmation first')
    rt.click(buttonByText(rt, '确认清空'))
    settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, '', 'note cleared after confirming')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-todo').length, 1, 'to-dos survive clearing the note')
    stored = JSON.parse(storage.get('dsh-scratchpad.v1.s1'))
    assert.strictEqual(stored.text, '', 'note cleared in storage')
    assert.strictEqual(stored.todos.length, 1, 'to-dos kept in storage')
    rt.unmount()
    ok('to-dos: add (Enter/button), IME-safe, toggle, all-done, delete, edit/cancel, clear keeps to-dos, mirrored to host')
  }

  section('scratchpad to-dos: seeded data normalized, all-done on load')
  {
    storage.clear(); hostSync.length = 0
    storage.set('dsh-scratchpad.v1.s9', JSON.stringify({
      text: '今日重点',
      updatedAt: 1700000000000,
      todos: [
        { id: 'a', text: ' 完成  发布 ', done: true },
        { id: 'b', text: '   ', done: false },
        { id: 'c', text: '复测', done: true },
      ],
    }))
    const { rt } = mountNote({ sessionId: 's9' })
    await sleep(40)
    const items = byClass(rt.vnode, 'dsh-sp-todo')
    assert.strictEqual(items.length, 2, 'blank to-do dropped')
    assert(items[0].props.className.includes('is-done') && items[1].props.className.includes('is-done'), 'done state restored')
    assert.strictEqual(vtext(byClass(rt.vnode, 'dsh-sp-todos-all')[0]), '全部完成', 'all-done badge on load')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, '今日重点', 'note restored')
    const sync = hostSync.filter((c) => c.body && c.body.sessionId === 's9').pop()
    assert(sync && sync.body.todos.length === 2 && sync.body.todos[0].text === '完成 发布', 'normalized to-dos mirrored to host on mount')
    rt.unmount()
    ok('stored to-dos are normalized (blank dropped, whitespace folded), all-done shown, state mirrored on mount')
  }

  section('task dock: header capsule, popover, drag/snap/reset, Esc/outside, done hold')
  {
    storage.clear(); hostSync.length = 0
    const idle = mountTaskCard({ running: false, snapshot: null })
    assert.strictEqual(idle.rt.vnode, null, 'nothing rendered while idle')
    idle.rt.unmount()

    const { rt, state, settle } = mountTaskCard({ running: true, snapshot: null })
    settle()
    let cap = dockCapsule(rt)
    assert(cap && cap.type === 'button', 'capsule button rendered while running')
    assert(cap.props.className.includes('is-running'), 'running capsule class')
    assert(cap.props['aria-expanded'] === 'false', 'collapsed by default')
    const capText = vtext(cap)
    assert(capText.includes('正在干活') && capText.includes('00:00'), 'capsule shows busy label + elapsed: ' + capText)
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-tc').length, 0, 'no old floating task card')
    cap.props.ref.current.rect = { left: 700, top: 20, right: 820, bottom: 48, width: 118, height: 28 }

    rt.click(cap); settle()
    let pop = dockPop(rt)
    assert(pop, 'popover rendered on click')
    assert.strictEqual(pop.props.role, 'dialog', 'dialog role')
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '500px', top: '56px', width: '320px' }, 'anchored under the capsule, right-aligned: ' + JSON.stringify(pop.props.style))
    assert.strictEqual(pop.props['data-dock-x'], '500')
    cap = dockCapsule(rt)
    assert.strictEqual(cap.props['aria-expanded'], 'true', 'expanded state exposed')
    let tiles = byClass(pop, 'dsh-sp-pop-stat')
    assert.strictEqual(tiles.length, 4, 'four live stats')
    assert.deepEqual(tiles.map((n) => n.props['data-stat']), ['elapsed', 'steps', 'calls', 'chars'], 'stat keys')
    assert.deepEqual(tiles.map((n) => vtext(byClass(n, 'dsh-sp-pop-stat-v')[0])), ['00:00', '0', '0', '0'], 'initial stats')
    assert(vtext(byClass(pop, 'dsh-sp-pop-hint')[0]).includes('详细过程在对话里'), 'hint explains the split from built-in status')
    assert.strictEqual(byClass(pop, 'dsh-sp-pop-foot').length, 0, 'no drag hint while docked')

    // live stats: running calls + streaming partial reply
    state.snapshot = { legacy: { nodes: [], runningCalls: [{ name: 'web_search', step: 2 }, { name: 'read', step: 2 }], partial: { step: 2, blocks: [{ kind: 'text', text: '好的，我来处理。' }, { kind: 'tool', name: 'web_search' }] } } }
    settle()
    pop = dockPop(rt)
    tiles = byClass(pop, 'dsh-sp-pop-stat')
    assert.deepEqual(tiles.map((n) => vtext(byClass(n, 'dsh-sp-pop-stat-v')[0])), ['00:00', '1', '2', '8'], 'live steps / calls / chars: ' + tiles.map((n) => vtext(n)).join('|'))
    state.snapshot = null
    settle()

    // Escape closes and returns focus to the capsule
    fireWin('keydown', { key: 'Escape', preventDefault() {} })
    settle()
    assert.strictEqual(dockPop(rt), undefined, 'Esc closes')
    assert.strictEqual(dockCapsule(rt).props['aria-expanded'], 'false', 'collapsed after Esc')
    assert.strictEqual(dockCapsule(rt).props.ref.current, document.activeElement, 'focus handed back to capsule')

    // click again, then mousedown outside closes
    rt.click(dockCapsule(rt)); settle()
    assert(dockPop(rt), 'reopened')
    fireWin('mousedown', { target: new El('div', {}, []) }); settle()
    assert.strictEqual(dockPop(rt), undefined, 'outside mousedown closes')
    rt.click(dockCapsule(rt)); settle()

    // drag to the middle -> snaps to the top edge midpoint
    pop = dockPop(rt)
    let head = byClass(pop, 'dsh-sp-pop-head')[0]
    head.props.onMouseDown({ button: 0, clientX: 600, clientY: 100, target: head, preventDefault() {} })
    settle()
    assert(dockPop(rt).props.className.includes('is-dragging'), 'dragging class')
    fireWin('mousemove', { clientX: 660, clientY: 140 })
    settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '560px', top: '96px', width: '320px' }, 'follows the pointer: ' + JSON.stringify(pop.props.style))
    fireWin('mouseup', {})
    settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '480px', top: '12px', width: '320px' }, 'snapped to the nearest edge: ' + JSON.stringify(pop.props.style))
    assert.strictEqual(storage.get('dsh-scratchpad.v1.task-dock-pos'), '{"x":480,"y":12}', 'snapped position persisted')
    assert.strictEqual(byClass(pop, 'dsh-sp-pop-foot').length, 1, 'drag hint shown when free-floating')
    assert.strictEqual(byClass(pop, 'dsh-sp-pop-ico').length, 2, 'reset button appears when free-floating')

    // drag far past the bottom-right -> clamped, snaps to that corner
    head = byClass(pop, 'dsh-sp-pop-head')[0]
    head.props.onMouseDown({ button: 0, clientX: 700, clientY: 100, target: head, preventDefault() {} })
    settle()
    fireWin('mousemove', { clientX: 1500, clientY: 800 })
    settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '948px', top: '490px', width: '320px' }, 'clamped to viewport: ' + JSON.stringify(pop.props.style))
    fireWin('mouseup', {})
    settle()
    pop = dockPop(rt)
    assert.strictEqual(pop.props['data-dock-x'], '948')
    assert.strictEqual(pop.props['data-dock-y'], '490')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.task-dock-pos'), '{"x":948,"y":490}', 'corner snap persisted')

    // reset button docks it back under the capsule
    rt.click(byClass(pop, 'dsh-sp-pop-ico')[0]); settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '500px', top: '56px', width: '320px' }, 'reset returns under the capsule')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.task-dock-pos'), undefined, 'reset clears the saved position')
    assert.strictEqual(byClass(pop, 'dsh-sp-pop-ico').length, 1, 'reset button hidden when docked again')

    // drag again then double-click the header to reset
    head = byClass(pop, 'dsh-sp-pop-head')[0]
    head.props.onMouseDown({ button: 0, clientX: 600, clientY: 100, target: head, preventDefault() {} })
    settle(); fireWin('mousemove', { clientX: 700, clientY: 200 }); settle(); fireWin('mouseup', {}); settle()
    pop = dockPop(rt)
    assert(pop.props['data-dock-x'] !== '500', 'moved away before double-click')
    byClass(pop, 'dsh-sp-pop-head')[0].props.onDoubleClick()
    settle()
    pop = dockPop(rt)
    assert.deepEqual(JSON.parse(JSON.stringify(pop.props.style)), { left: '500px', top: '56px', width: '320px' }, 'double-click resets to the capsule')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.task-dock-pos'), undefined, 'double-click clears the saved position')

    // close button
    rt.click(byClass(pop, 'dsh-sp-pop-ico')[0]); settle()
    assert.strictEqual(dockPop(rt), undefined, 'close button closes')

    // run ends -> capsule turns into a brief done check, then fades out
    state.snapshot = { legacy: { nodes: [{ seq: 1, kind: 'assistant', step: 1, blocks: [{ kind: 'text', text: '搞定。' }] }], runningCalls: [], partial: null } }
    state.running = false
    settle(); settle()
    cap = dockCapsule(rt)
    assert(cap && cap.props['data-dsh-scratchpad-task-dock'] === 'done', 'done capsule shown briefly')
    assert(cap.props.className.includes('is-done') && vtext(cap).includes('已收工'), 'done label: ' + vtext(cap))
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-pop').length, 0, 'popover is gone after the run')
    assert(storage.get('dsh-scratchpad.v1.receipt.s1'), 'work slip stored when the run ended')
    await sleep(4700)
    settle()
    assert.strictEqual(rt.vnode, null, 'done capsule fades out after the hold time')
    rt.unmount()
    for (const type of ['resize', 'keydown', 'mousedown', 'mousemove', 'mouseup']) assert.strictEqual((winListeners[type] || []).length, 0, type + ' listener removed on unmount')
    ok('capsule in header (no overlay); popover anchored/drag/snap/persist/reset/double-click; Esc/outside/close; done check auto-fades; listeners cleaned')
  }

  section('work slip data: current run only, tool classification, empty run ignored')
  {
    storage.clear(); hostSync.length = 0
    const before = { seq: 5, kind: 'assistant', step: 1, blocks: [{ kind: 'text', text: '上一轮的旧回答，不该计入小票' }] }
    const { rt, state, settle } = mountTaskCard({ running: true, snapshot: { legacy: { nodes: [before], runningCalls: [], partial: null } } })
    settle()
    const patch = '*** Begin Patch\n*** Update File: docs/a.md\n@@\n-old\n+new\n*** Add File: docs/b.md\n+hello\n*** End Patch'
    const nodes = [before,
      { seq: 6, kind: 'assistant', step: 2, blocks: [{ kind: 'text', text: '先读一下文件，然后改掉它。' }] },
      { seq: 7, kind: 'tool-result', name: 'read', args: argsOf({ file_path: 'C:\\repo\\src\\app.js' }) },
      { seq: 8, kind: 'tool-result', name: 'read', args: argsOf({ file_path: 'README.md' }) },
      { seq: 9, kind: 'tool-result', name: 'edit', args: argsOf({ file_path: 'src/app.js', old_string: 'a', new_string: 'b' }) },
      { seq: 10, kind: 'tool-result', name: 'apply_patch', call: { name: 'apply_patch', argsRaw: JSON.stringify({ input: patch }) } },
      { seq: 11, kind: 'tool-result', name: 'pwsh', args: argsOf({ command: 'npm test\nsecond line ignored' }) },
      { seq: 12, kind: 'tool-result', name: 'pwsh', call: { name: 'pwsh', argsRaw: JSON.stringify({ command: 'npm run build' }) } },
      { seq: 13, kind: 'tool-result', name: 'grep', args: argsOf({ pattern: 'foo' }) },
      { seq: 14, kind: 'tool-result', name: 'web_search', args: argsOf({ query: 'x' }) },
      { seq: 15, kind: 'tool-result', name: 'todo_write', call: { name: 'todo_write', argsRaw: '{}' } },
      { seq: 16, kind: 'tool-result', name: 'pwsh', args: argsOf({ command: 'false' }), isError: true },
      { seq: 17, kind: 'turn-error', message: 'boom' },
      { seq: 18, kind: 'assistant', step: 3, blocks: [{ kind: 'text', text: '搞定。' }, { kind: 'tool', name: 'x' }] },
    ]
    state.snapshot = { legacy: { nodes, runningCalls: [], partial: null } }
    settle()
    state.running = false
    settle(); settle()
    const slip = JSON.parse(storage.get('dsh-scratchpad.v1.receipt.s1'))
    assert(slip, 'slip stored')
    assert.strictEqual(slip.steps, 2, 'steps: ' + slip.steps)
    assert.strictEqual(slip.calls, 10, 'calls: ' + slip.calls)
    assert.strictEqual(slip.chars, 16, 'chars: ' + slip.chars)
    assert.strictEqual(slip.errors, 2, 'errors: ' + slip.errors)
    assert.deepEqual(slip.readFiles, ['app.js', 'README.md'], 'read files: ' + JSON.stringify(slip.readFiles))
    assert.deepEqual(slip.changedFiles, ['app.js', 'a.md', 'b.md'], 'changed files: ' + JSON.stringify(slip.changedFiles))
    assert.deepEqual(slip.commands, ['npm test', 'npm run build', 'false'], 'commands: ' + JSON.stringify(slip.commands))
    assert.strictEqual(slip.web, 1)
    assert.strictEqual(slip.searches, 1)
    assert.strictEqual(slip.other, 1)
    assert(slip.endedAt >= slip.startedAt && slip.durationMs === slip.endedAt - slip.startedAt, 'duration derived from the run clock')
    assert.strictEqual(slip.appendedAt, 0, 'fresh slip is not logged yet')
    assert(vtext(dockCapsule(rt)).includes('已收工'), 'done capsule')
    await sleep(4700); settle()
    assert.strictEqual(rt.vnode, null, 'capsule gone after hold')

    // a new run clears the old slip; an empty run leaves no slip
    state.running = true
    settle()
    assert.strictEqual(storage.get('dsh-scratchpad.v1.receipt.s1'), undefined, 'old slip cleared when a new run starts')
    assert(dockCapsule(rt).props.className.includes('is-running'), 'capsule back to running')
    state.running = false
    settle(); settle()
    assert.strictEqual(storage.get('dsh-scratchpad.v1.receipt.s1'), undefined, 'empty run leaves no slip')
    assert.strictEqual(rt.vnode, null, 'no done capsule without a slip')
    rt.unmount()
    ok('receipt counts only the current run: steps, calls, chars, read/changed files (incl. apply_patch), commands, searches, other, errors; new run replaces; empty run ignored')
  }

  section('work slip in the scratchpad: stats, 记到便签, undo, dismiss, live hand-off')
  {
    storage.clear(); hostSync.length = 0
    const endedAt = new Date(2026, 11, 25, 22, 31).getTime()
    const baseReceipt = { v: 1, sessionId: 's1', startedAt: endedAt - 372000, endedAt, durationMs: 372000, steps: 18, calls: 24, chars: 512, errors: 1, readFiles: ['app.js', 'README.md'], changedFiles: ['report.md', 'data.csv'], commands: ['npm test', 'npm run build'], web: 2, searches: 3, other: 1, appendedAt: 0, appendedText: '', beforeText: '' }
    const original = '周五前：\n· 写周报'
    storage.set('dsh-scratchpad.v1.s1', JSON.stringify({ text: original, updatedAt: 1700000000000, todos: [{ id: 't1', text: '写周报', done: false }] }))
    storage.set('dsh-scratchpad.v1.receipt.s1', JSON.stringify(baseReceipt))
    const { rt, settle } = mountNote({ sessionId: 's1' })
    settle()
    let slipEl = byClass(rt.vnode, 'dsh-sp-receipt')[0]
    assert(slipEl && slipEl.props['data-state'] === 'pending', 'pending slip shown at the top of the scratchpad')
    const cardV = byClass(rt.vnode, 'dsh-sp-card')[0]
    const firstCardChild = cardV.props.children.filter(Boolean)[0]
    assert(firstCardChild && typeof firstCardChild.props.onLog === 'function', 'slip is rendered above the editor inside the sheet')
    let text = vtext(slipEl)
    for (const piece of ['收工小票', '6 分 12 秒', '18 步', '24 次工具调用', '输出约 512 字', '读了 2 个文件', 'app.js、README.md', '改了 2 个文件', 'report.md、data.csv', '运行了 2 条命令', '查了 2 次资料', '搜索了 3 次', '其他工具 1 次', '报错 1 次']) {
      assert(text.includes(piece), 'slip text missing ' + piece + ' in: ' + text)
    }
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, original, 'note untouched before logging')

    const expectedBlock = '🧾 收工小票 · ' + dayText(endedAt) + '\n用时 6 分 12 秒 · 18 步 · 24 次工具调用 · 输出约 512 字\n读了 2 个文件：app.js、README.md\n改了 2 个文件：report.md、data.csv\n运行了 2 条命令 · 查了 2 次资料 · 搜索了 3 次 · 其他工具 1 次 · 报错 1 次'
    const expectedText = original + '\n\n' + expectedBlock

    // 记到便签
    rt.click(buttonByText(rt, '记到便签')); settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, expectedText, 'work log appended to the end of the note')
    let stored = JSON.parse(storage.get('dsh-scratchpad.v1.s1'))
    assert.strictEqual(stored.text, expectedText, 'appended note persisted')
    assert.strictEqual(stored.todos.length, 1, 'to-dos untouched')
    let storedSlip = JSON.parse(storage.get('dsh-scratchpad.v1.receipt.s1'))
    assert(storedSlip.appendedAt > 0 && storedSlip.appendedText === expectedBlock && storedSlip.beforeText === original, 'slip remembers what it appended')
    slipEl = byClass(rt.vnode, 'dsh-sp-receipt')[0]
    assert.strictEqual(slipEl.props['data-state'], 'logged', 'slip switches to logged state')
    assert(vtext(byClass(slipEl, 'dsh-sp-rc-logged')[0]).includes('已记到便签'), 'logged label')
    assert(buttonByText(rt, '撤销'), 'undo available')
    const lastSync = hostSync[hostSync.length - 1]
    assert(lastSync && lastSync.body && lastSync.body.text === expectedText, 'appended note mirrored to the host')

    // 撤销
    rt.click(buttonByText(rt, '撤销')); settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, original, 'undo restores the original note')
    stored = JSON.parse(storage.get('dsh-scratchpad.v1.s1'))
    assert.strictEqual(stored.text, original, 'undo persisted')
    storedSlip = JSON.parse(storage.get('dsh-scratchpad.v1.receipt.s1'))
    assert(storedSlip.appendedAt === 0 && storedSlip.appendedText === '', 'slip back to pending after undo')
    slipEl = byClass(rt.vnode, 'dsh-sp-receipt')[0]
    assert.strictEqual(slipEl.props['data-state'], 'pending', 'pending actions shown again')
    assert(buttonByText(rt, '记到便签'), 'log button back')

    // 记到便签 again, then dismiss with ×: the note keeps the log
    rt.click(buttonByText(rt, '记到便签')); settle()
    rt.click(byClass(byClass(rt.vnode, 'dsh-sp-receipt')[0], 'is-ico')[0]); settle()
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-receipt').length, 0, 'dismissed slip removed')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.receipt.s1'), undefined, 'dismissed slip cleared from storage')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-textarea')[0].props.value, expectedText, 'dismissing keeps the logged note')
    rt.unmount()

    // a slip on an empty note: log, undo, then ignore
    storage.clear(); hostSync.length = 0
    storage.set('dsh-scratchpad.v1.receipt.s2', JSON.stringify(Object.assign({}, baseReceipt, { sessionId: 's2', endedAt: endedAt + 60000 })))
    const m2 = mountNote({ sessionId: 's2' }); m2.settle()
    assert.strictEqual(byClass(m2.rt.vnode, 'dsh-sp-textarea')[0].props.value, '', 'empty note')
    m2.rt.click(buttonByText(m2.rt, '记到便签')); m2.settle()
    const emptyLogged = byClass(m2.rt.vnode, 'dsh-sp-textarea')[0].props.value
    assert(emptyLogged.startsWith('🧾 收工小票 · '), 'log block starts the empty note without leading blank lines: ' + JSON.stringify(emptyLogged.slice(0, 20)))
    m2.rt.click(buttonByText(m2.rt, '撤销')); m2.settle()
    assert.strictEqual(byClass(m2.rt.vnode, 'dsh-sp-textarea')[0].props.value, '', 'undo returns the empty note to empty')
    m2.rt.click(buttonByText(m2.rt, '忽略')); m2.settle()
    assert.strictEqual(byClass(m2.rt.vnode, 'dsh-sp-receipt').length, 0, 'ignore removes the slip')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.receipt.s2'), undefined, 'ignore clears the slip from storage')
    m2.rt.unmount()

    // live hand-off: a finished run reaches an already-open scratchpad
    storage.clear(); hostSync.length = 0
    const note = mountNote({ sessionId: 's7' })
    assert.strictEqual(byClass(note.rt.vnode, 'dsh-sp-receipt').length, 0, 'no slip before a run finishes')
    const card = mountTaskCard({ sessionId: 's7', running: true, snapshot: { legacy: { nodes: [], runningCalls: [], partial: null } } })
    card.settle()
    card.state.snapshot = { legacy: { nodes: [
      { seq: 1, kind: 'assistant', step: 1, blocks: [{ kind: 'text', text: '完成了。' }] },
      { seq: 2, kind: 'tool-result', name: 'write', args: argsOf({ file_path: 'notes/out.md' }) },
    ], runningCalls: [], partial: null } }
    card.state.running = false
    card.settle(); card.settle()
    activeReact = note.rt.react; activeReset = note.rt.resetHooks
    note.settle()
    const liveSlip = byClass(note.rt.vnode, 'dsh-sp-receipt')[0]
    assert(liveSlip && liveSlip.props['data-state'] === 'pending', 'slip appears in the open scratchpad without a reload')
    note.rt.click(buttonByText(note.rt, '记到便签')); note.settle()
    const liveText = byClass(note.rt.vnode, 'dsh-sp-textarea')[0].props.value
    for (const piece of ['1 步', '1 次工具调用', '输出约 4 字', '改了 1 个文件：out.md']) assert(liveText.includes(piece), 'live-logged note missing ' + piece + ': ' + liveText)
    card.rt.unmount(); note.rt.unmount()
    ok('slip at the top of the scratchpad; 记到便签 appends a work log; 撤销 restores; ×/忽略 dismiss; also works on an empty note and arrives live from a finishing run')
  }

  section('handoff note: build from open to-dos + slip + note, copy, insert, remember, bring into the next session')
  {
    const byAttr = (v, attr) => find(v, (n) => n.props && attr in n.props)[0]
    storage.clear(); hostSync.length = 0; clipboardWrites.length = 0
    winListeners.keydown = []

    // nothing to hand over yet: the strip is shown but disabled
    let m = mountNote({ sessionId: 'h1' })
    let strip = byClass(m.rt.vnode, 'dsh-sp-handoff-btn')[0]
    assert(strip && strip.props.disabled === true, 'handoff strip disabled on an empty note')
    assert(vtext(strip).includes(tZh('handoffButton')) && vtext(strip).includes(tZh('handoffEmpty')), 'empty strip label')
    m.rt.click(strip); m.settle()
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-ho').length, 0, 'clicking a disabled strip opens nothing')
    m.rt.unmount()

    // full content: mixed to-dos + a work slip + a multi-line note, plus an existing draft
    const endedAt = new Date(2026, 11, 25, 22, 31).getTime()
    const receipt = { v: 1, sessionId: 'h2', startedAt: endedAt - 372000, endedAt, durationMs: 372000, steps: 18, calls: 24, chars: 512, errors: 1, readFiles: ['app.js', 'README.md'], changedFiles: ['report.md', 'data.csv'], commands: ['npm test', 'npm run build'], web: 2, searches: 3, other: 1, appendedAt: 0, appendedText: '', beforeText: '' }
    const noteText = '周五前：\n· 写周报\n· 给客户回邮件\n\n灵感：便签能不能导出成 Markdown？'
    storage.set('dsh-scratchpad.v1.h2', JSON.stringify({ text: noteText, updatedAt: 1700000000000, todos: [
      { id: 'a', text: '写周报', done: true },
      { id: 'b', text: '给客户回邮件', done: false },
      { id: 'c', text: '整理数据', done: false },
    ] }))
    storage.set('dsh-scratchpad.v1.receipt.h2', JSON.stringify(receipt))
    m = mountNote({ sessionId: 'h2', draft: '已有一行草稿' })
    m.settle()
    strip = byClass(m.rt.vnode, 'dsh-sp-handoff-btn')[0]
    assert(strip && strip.props.disabled === false, 'handoff strip enabled when there is a note / to-dos / slip')
    assert(vtext(strip).includes(tZh('handoffButton')) && vtext(strip).includes(tZh('handoffSub')), 'strip label and sub-line')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.last-handoff'), undefined, 'nothing remembered before the handoff is opened')

    m.rt.click(strip); m.settle()
    const portal = find(m.rt.vnode, (n) => n.type === 'portal')[0]
    const dialog = byClass(m.rt.vnode, 'dsh-sp-ho')[0]
    assert(portal && portal.props.container === document.body, 'dialog is portaled to document.body')
    assert(dialog && dialog.props.role === 'dialog' && dialog.props['aria-modal'] === 'true' && dialog.props['aria-label'] === tZh('handoffTitle'), 'dialog a11y attributes')
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-ho-backdrop')[0].props['data-dsh-scratchpad-handoff'], 'current', 'backdrop marks a current handoff')
    const preview = byClass(m.rt.vnode, 'dsh-sp-ho-preview')[0]
    const handoffText = vtext(preview)
    assert(handoffText.startsWith('【交接单 · 请接手】\n\n' + tZh('handoffIntro') + '\n\n'), 'handoff opens with heading and intro: ' + JSON.stringify(handoffText.slice(0, 60)))
    assert(handoffText.includes('## 现在要做（未完成的待办）\n\n1. 给客户回邮件\n2. 整理数据\n（已完成 1/3 项）'), 'to-do section lists open items in order and notes the done count: ' + JSON.stringify(handoffText.slice(0, 260)))
    const todoSection = handoffText.split('## 上次做到哪')[0]
    assert(todoSection.includes('给客户回邮件') && !todoSection.includes('写周报') && !todoSection.includes('1. 3.'), 'done to-dos are not listed as open work')
    assert(handoffText.includes('## 上次做到哪（最近一轮收工）\n\n🧾 收工小票 · '), 'work-slip section with the logged slip block')
    for (const piece of ['用时 6 分 12 秒', '18 步', '24 次工具调用', '输出约 512 字', '读了 2 个文件：app.js、README.md', '改了 2 个文件：report.md、data.csv', '运行了 2 条命令', '报错 1 次']) {
      assert(handoffText.includes(piece), 'handoff slip missing ' + piece)
    }
    assert(handoffText.includes('## 背景与备注（便签原文）\n\n' + noteText + '\n\n---\n' + tZh('handoffOutro')), 'note section keeps line breaks and ends with the outro')
    assert(handoffText.indexOf('## 现在要做') < handoffText.indexOf('## 上次做到哪') && handoffText.indexOf('## 上次做到哪') < handoffText.indexOf('## 背景与备注'), 'section order: open to-dos → work slip → note')

    const remembered = JSON.parse(storage.get('dsh-scratchpad.v1.last-handoff'))
    assert(remembered.text === handoffText && remembered.fromSessionId === 'h2' && remembered.savedAt > 0, 'opening the handoff remembers it as the last handoff')

    // copy
    let copyBtn = byAttr(m.rt.vnode, 'data-dsh-scratchpad-handoff-copy')
    m.rt.click(copyBtn)
    await sleep(0)
    m.settle()
    assert.strictEqual(clipboardWrites.length, 1, 'clipboard.writeText called once')
    assert.strictEqual(clipboardWrites[0], handoffText, 'clipboard receives the exact handoff text')
    copyBtn = byAttr(m.rt.vnode, 'data-dsh-scratchpad-handoff-copy')
    assert(vtext(copyBtn).includes(tZh('copied')) && copyBtn.props['aria-label'] === tZh('handoffCopied'), 'copy button flashes 已复制')

    // insert: existing draft is kept, handoff appended with a blank line
    let insertBtn = byAttr(m.rt.vnode, 'data-dsh-scratchpad-handoff-insert')
    assert(insertBtn && insertBtn.props.disabled !== true, 'insert button enabled')
    m.rt.click(insertBtn); m.settle()
    assert.strictEqual(m.store.draft, '已有一行草稿\n\n' + handoffText, 'handoff appended after the existing composer draft')
    insertBtn = byAttr(m.rt.vnode, 'data-dsh-scratchpad-handoff-insert')
    assert(vtext(insertBtn).includes(tZh('inserted')) && insertBtn.props['aria-label'] === tZh('handoffInserted'), 'insert button flashes 已插入输入框')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.last-handoff') !== undefined, true, 'a current handoff stays remembered for the next session')
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-ho').length, 1, 'dialog stays open after inserting')

    // Esc closes and removes the key listener
    assert(winListeners.keydown.length === 1, 'one Esc listener while the dialog is open')
    for (const fn of winListeners.keydown.slice()) fn(keyEvent('Escape'))
    m.settle()
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-ho').length, 0, 'Esc closes the dialog')
    assert.strictEqual(winListeners.keydown.length, 0, 'Esc listener removed after closing')

    // reopen: backdrop click closes only when the click is on the backdrop itself
    m.rt.click(byClass(m.rt.vnode, 'dsh-sp-handoff-btn')[0]); m.settle()
    let backdrop = byClass(m.rt.vnode, 'dsh-sp-ho-backdrop')[0]
    backdrop.props.onClick({ target: {}, currentTarget: backdrop })
    m.settle()
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-ho').length, 1, 'clicking inside the dialog does not close it')
    backdrop = byClass(m.rt.vnode, 'dsh-sp-ho-backdrop')[0]
    backdrop.props.onClick({ target: backdrop, currentTarget: backdrop })
    m.settle()
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-ho').length, 0, 'clicking the backdrop closes the dialog')

    // the × button closes too
    m.rt.click(byClass(m.rt.vnode, 'dsh-sp-handoff-btn')[0]); m.settle()
    m.rt.click(byClass(m.rt.vnode, 'dsh-sp-ho-x')[0]); m.settle()
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-ho').length, 0, '× closes the dialog')
    m.rt.unmount()
    assert.strictEqual(winListeners.keydown.length, 0, 'no key listener left behind')

    // next new session: the remembered handoff is offered, can be viewed and brought in
    storage.set('dsh-scratchpad.v1.last-handoff', JSON.stringify({ text: handoffText, fromSessionId: 'h2', savedAt: Date.now() }))
    let n = mountNote({ sessionId: 'h3' })
    n.settle()
    let resume = byClass(n.rt.vnode, 'dsh-sp-resume')[0]
    assert(resume && resume.props['data-dsh-scratchpad-handoff-resume'] === 'h2', 'new empty session shows the resume banner')
    assert(vtext(resume).includes(tZh('handoffResumeTitle')) && vtext(resume).includes(tZh('handoffResumeSub')), 'resume banner copy')
    n.rt.click(byClass(n.rt.vnode, 'dsh-sp-resume-use')[0]); n.settle()
    assert.strictEqual(byClass(n.rt.vnode, 'dsh-sp-ho-backdrop')[0].props['data-dsh-scratchpad-handoff'], 'saved', 'dialog shows the saved handoff')
    assert.strictEqual(vtext(byClass(n.rt.vnode, 'dsh-sp-ho-preview')[0]), handoffText, 'saved handoff preview text matches what was remembered')
    assert(vtext(byClass(n.rt.vnode, 'dsh-sp-ho-sub')[0]).includes(tZh('handoffFromSaved')), 'subtitle marks it as from the previous session')
    let savedInsert = byAttr(n.rt.vnode, 'data-dsh-scratchpad-handoff-insert')
    n.rt.click(savedInsert); n.settle()
    assert.strictEqual(n.store.draft, handoffText, 'saved handoff inserted into an empty composer without a leading blank line')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.last-handoff'), undefined, 'saved handoff cleared once it has been brought in')
    n.rt.click(byClass(n.rt.vnode, 'dsh-sp-ho-x')[0]); n.settle()
    assert.strictEqual(byClass(n.rt.vnode, 'dsh-sp-ho').length, 0, 'dialog closed')
    assert.strictEqual(byClass(n.rt.vnode, 'dsh-sp-resume').length, 0, 'resume banner is gone after bringing it in')
    n.rt.unmount()

    // dismiss: the × on the banner forgets the handoff
    storage.set('dsh-scratchpad.v1.last-handoff', JSON.stringify({ text: handoffText, fromSessionId: 'h2', savedAt: Date.now() }))
    n = mountNote({ sessionId: 'h4' }); n.settle()
    assert(byClass(n.rt.vnode, 'dsh-sp-resume').length === 1, 'banner shown again for another new session')
    n.rt.click(byClass(n.rt.vnode, 'dsh-sp-resume-x')[0]); n.settle()
    assert.strictEqual(byClass(n.rt.vnode, 'dsh-sp-resume').length, 0, 'dismissing hides the banner')
    assert.strictEqual(storage.get('dsh-scratchpad.v1.last-handoff'), undefined, 'dismissing forgets the saved handoff')
    n.rt.unmount()

    // a session that already has its own content or to-dos is not interrupted by the banner
    storage.set('dsh-scratchpad.v1.last-handoff', JSON.stringify({ text: handoffText, fromSessionId: 'h2', savedAt: Date.now() }))
    storage.set('dsh-scratchpad.v1.h6', JSON.stringify({ text: '我自己的便签', updatedAt: 1, todos: [] }))
    n = mountNote({ sessionId: 'h6' }); n.settle()
    assert.strictEqual(byClass(n.rt.vnode, 'dsh-sp-resume').length, 0, 'no resume banner when the note already has text')
    n.rt.click(byClass(n.rt.vnode, 'dsh-sp-handoff-btn')[0]); n.settle()
    const currentPreview = vtext(byClass(n.rt.vnode, 'dsh-sp-ho-preview')[0])
    assert(currentPreview.includes('我自己的便签') && !currentPreview.includes('给客户回邮件'), 'opening in a non-empty session builds from the current note, not the saved handoff')
    assert(vtext(byClass(n.rt.vnode, 'dsh-sp-ho-sub')[0]).includes(tZh('handoffDialogSub')), 'current handoff uses the normal subtitle')
    n.rt.click(byClass(n.rt.vnode, 'dsh-sp-ho-x')[0]); n.settle()
    const savedAfter = JSON.parse(storage.get('dsh-scratchpad.v1.last-handoff'))
    assert(savedAfter.text.includes('我自己的便签') && savedAfter.fromSessionId === 'h6', 'opening a current handoff refreshes the remembered handoff')
    n.rt.unmount()

    ok('handoff: disabled when empty; builds to-dos → slip → note; copy/insert; remembered; next session banner, view, bring in, dismiss; ignored when the new session already has content')
  }

  section('handoff note: edge cases (all done, logged slip dedupe, long note, empty slip)')
  {
    const byAttr = (v, attr) => find(v, (n) => n.props && attr in n.props)[0]
    storage.clear()

    // all to-dos done, no slip: the to-do section says so and lists nothing as open
    storage.set('dsh-scratchpad.v1.h5', JSON.stringify({ text: '', updatedAt: 1, todos: [{ id: 'x', text: '收尾', done: true }, { id: 'y', text: '发版', done: true }] }))
    let m = mountNote({ sessionId: 'h5' }); m.settle()
    m.rt.click(byClass(m.rt.vnode, 'dsh-sp-handoff-btn')[0]); m.settle()
    let text = vtext(byClass(m.rt.vnode, 'dsh-sp-ho-preview')[0])
    assert(text.includes('## 现在要做（未完成的待办）\n\n待办已全部完成（共 2 项）。'), 'all-done to-do section: ' + JSON.stringify(text))
    assert(!text.includes('上次做到哪') && !text.includes('背景与备注'), 'no slip and no note sections when neither has content')
    assert(text.endsWith('---\n' + tZh('handoffOutro')), 'outro kept when there is no note')
    m.rt.click(byClass(m.rt.vnode, 'dsh-sp-ho-x')[0]); m.settle(); m.rt.unmount()

    // a slip already logged into the note appears once (in the slip section), not twice
    storage.clear()
    const endedAt = new Date(2026, 11, 25, 22, 31).getTime()
    const slip = { v: 1, sessionId: 'h7', startedAt: endedAt - 372000, endedAt, durationMs: 372000, steps: 18, calls: 24, chars: 512, errors: 1, readFiles: ['app.js'], changedFiles: ['report.md'], commands: ['npm test'], web: 0, searches: 0, other: 0, appendedAt: 0, appendedText: '', beforeText: '' }
    // build the exact log block through a first mount + 记到便签, then remount
    storage.set('dsh-scratchpad.v1.h7', JSON.stringify({ text: '开头一段', updatedAt: 1, todos: [{ id: 'z', text: '下一步', done: false }] }))
    storage.set('dsh-scratchpad.v1.receipt.h7', JSON.stringify(slip))
    let first = mountNote({ sessionId: 'h7' }); first.settle()
    first.rt.click(buttonByText(first.rt, '记到便签')); first.settle()
    first.rt.unmount()
    storage.delete('dsh-scratchpad.v1.last-handoff')
    let second = mountNote({ sessionId: 'h7' }); second.settle()
    second.rt.click(byClass(second.rt.vnode, 'dsh-sp-handoff-btn')[0]); second.settle()
    text = vtext(byClass(second.rt.vnode, 'dsh-sp-ho-preview')[0])
    const slipHeadCount = text.split('🧾 收工小票 · ').length - 1
    assert.strictEqual(slipHeadCount, 1, 'a slip that was logged into the note appears only once in the handoff')
    assert(text.includes('## 上次做到哪（最近一轮收工）\n\n🧾 收工小票 · '), 'slip section still present')
    assert(text.includes('## 背景与备注（便签原文）\n\n开头一段'), 'note section keeps the user text and drops the logged slip copy')
    second.rt.click(byClass(second.rt.vnode, 'dsh-sp-ho-x')[0]); second.settle(); second.rt.unmount()

    // a very long note is trimmed in the handoff, keeping its beginning; a long to-do stays whole
    storage.clear()
    const longNote = '长便签开头 ' + '很长的内容。'.repeat(1300) + ' 结尾标记'
    assert(longNote.length > 7000, 'fixture is longer than the handoff note cap')
    storage.set('dsh-scratchpad.v1.h8', JSON.stringify({ text: longNote, updatedAt: 1, todos: [{ id: 'l', text: '最后一项', done: false }] }))
    m = mountNote({ sessionId: 'h8' }); m.settle()
    m.rt.click(byClass(m.rt.vnode, 'dsh-sp-handoff-btn')[0]); m.settle()
    text = vtext(byClass(m.rt.vnode, 'dsh-sp-ho-preview')[0])
    assert(text.includes('长便签开头'), 'truncated note keeps its beginning')
    assert(!text.includes('结尾标记'), 'note tail beyond the cap is dropped')
    assert(text.includes('1. 最后一项'), 'open to-do survives long-note trimming')
    const notePart = text.split('## 背景与备注（便签原文）\n\n')[1]
    assert(notePart && notePart.endsWith('…\n\n---\n' + tZh('handoffOutro')), 'trimmed note ends with an ellipsis before the outro')
    assert(notePart.length < 6300, 'trimmed note section is bounded: ' + notePart.length)
    m.rt.unmount()

    // an empty slip (all counters zero) does not count as content: no slip section, banner still offered
    storage.clear()
    const emptySlip = { v: 1, sessionId: 'h9', startedAt: endedAt - 1000, endedAt, durationMs: 1000, steps: 0, calls: 0, chars: 0, errors: 0, readFiles: [], changedFiles: [], commands: [], web: 0, searches: 0, other: 0, appendedAt: 0, appendedText: '', beforeText: '' }
    storage.set('dsh-scratchpad.v1.receipt.h9', JSON.stringify(emptySlip))
    storage.set('dsh-scratchpad.v1.last-handoff', JSON.stringify({ text: '旧交接单', fromSessionId: 'h2', savedAt: 1 }))
    m = mountNote({ sessionId: 'h9' }); m.settle()
    assert(byClass(m.rt.vnode, 'dsh-sp-resume').length === 1, 'an empty slip does not hide the resume banner')
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-handoff-btn')[0].props.disabled, true, 'an empty slip alone does not enable the handoff strip')
    m.rt.click(byClass(m.rt.vnode, 'dsh-sp-resume-use')[0]); m.settle()
    assert.strictEqual(vtext(byClass(m.rt.vnode, 'dsh-sp-ho-preview')[0]), '旧交接单', 'saved handoff renders as-is')
    m.rt.click(byClass(m.rt.vnode, 'dsh-sp-ho-x')[0]); m.settle(); m.rt.unmount()

    // corrupted remember slot is ignored
    storage.clear()
    storage.set('dsh-scratchpad.v1.last-handoff', '{not json')
    m = mountNote({ sessionId: 'h10' }); m.settle()
    assert.strictEqual(byClass(m.rt.vnode, 'dsh-sp-resume').length, 0, 'corrupt remembered handoff is ignored')
    m.rt.unmount()
    ok('handoff edge cases: all-done copy, logged-slip dedupe, long-note trim, empty slip ignored, corrupt remember slot ignored')
  }

  section('chat snapshot compatibility: 0.3.x legacy shape and 0.4.x keyed nodes')
  {
    const compat = exportsObj.__compat
    assert(compat && typeof compat.adaptChatSnapshot === 'function', 'compat adapter exposed for tests')
    assert.strictEqual(compat.adaptChatSnapshot(null), null, 'null snapshot stays null')
    const oldLegacy = { nodes: [], runningCalls: [], partial: null }
    assert.strictEqual(compat.adaptChatSnapshot({ legacy: oldLegacy }), oldLegacy, 'legacy snapshots pass through untouched')
    const bare = { nodes: [], runningCalls: [], partial: null }
    assert.strictEqual(compat.adaptChatSnapshot(bare), bare, 'legacy-like bare snapshots pass through')
    // 0.4.0-rc.1 ChatSnapshot: no `legacy`; nodes is a keyed store whose
    // `values()` yields every materialised row (hidden ones included, unordered).
    const storeOf = (list) => {
      const map = new Map(list.map((n) => [n.kind + ':' + n.anchorSeq, n]))
      return { get(key) { return map.get(key) }, values() { return map.values() } }
    }
    const newShape = (list) => ({
      order: list.map((n) => n.kind + ':' + n.anchorSeq),
      nodes: storeOf(list),
      locations: {},
      navigation: {},
      timeline: {},
    })

    storage.clear(); hostSync.length = 0
    const beforeNode = {
      kind: 'assistant-step', anchorSeq: 5, visibility: 'visible',
      data: { status: 'settled', turn: 1, step: 1, blocks: [{ kind: 'text', text: '旧的' }], finalNode: { kind: 'assistant', seq: 5, step: 1, blocks: [{ kind: 'text', text: '上一轮旧回答' }] } },
    }
    const initial = newShape([beforeNode])
    const { rt, state, settle } = mountTaskCard({ running: true, snapshot: initial })
    settle()

    // ---- live: streaming assistant-step + preparing/started tool heads
    const runningNodes = [
      { kind: 'user', anchorSeq: 9, visibility: 'visible', data: {} },
      { kind: 'assistant-step', anchorSeq: 10, visibility: 'visible', data: { status: 'running', turn: 2, step: 2, blocks: [{ kind: 'text', text: '好的，我来处理。' }, { kind: 'tool', name: 'web_search' }] } },
      { kind: 'tool-call', anchorSeq: 11, visibility: 'visible', data: { root: { phase: 'preparing', callId: 'c1', name: 'read', turn: 2, step: 2, time: 1, subCalls: [], args: {} } } },
      { kind: 'tool-call', anchorSeq: 12, visibility: 'visible', data: { root: { phase: 'start', callId: 'c2', name: 'web_search', turn: 2, step: 2, time: 2, subCalls: [], args: {}, argsRaw: '{"query":"x"}' } } },
      { kind: 'tool-call', anchorSeq: 13, visibility: 'hidden', data: { root: { phase: 'start', callId: 'c3', name: 'read', turn: 2, step: 2, time: 3, subCalls: [], args: {}, argsRaw: '{}' } } },
      { kind: 'assistant-step', anchorSeq: 20, visibility: 'hidden', data: { status: 'running', turn: 2, step: 3, blocks: [{ kind: 'text', text: '隐藏的流式内容' }] } },
      { kind: 'turn-tail', anchorSeq: 14, visibility: 'visible', data: { turn: 2 } },
      beforeNode,
    ]
    const runningSnap = newShape(runningNodes)
    state.snapshot = runningSnap; settle()
    const adaptedRunning = compat.adaptChatSnapshot(runningSnap)
    assert.strictEqual(compat.adaptChatSnapshot(runningSnap), adaptedRunning, 'adapter result cached per snapshot object (selector stays reference-stable)')
    assert.strictEqual(adaptedRunning.nodes.length, 1, 'running snapshot: only durable prior nodes in nodes[]')
    assert.strictEqual(adaptedRunning.nodes[0].seq, 5, 'prior assistant node kept')
    assert.strictEqual(adaptedRunning.runningCalls.length, 2, 'two visible running tool heads; hidden one ignored')
    assert.deepStrictEqual(Array.from(adaptedRunning.runningCalls, (c) => c.name), ['read', 'web_search'], 'running calls follow the store order')
    assert(adaptedRunning.partial && adaptedRunning.partial.step === 2, 'visible streaming step picked (hidden one ignored)')
    assert.strictEqual(adaptedRunning.partial.blocks[0].text, '好的，我来处理。', 'streaming text preserved')
    const live = compat.collectRun(adaptedRunning, 5, true)
    assert.deepStrictEqual(
      { steps: live.steps, calls: live.calls, chars: live.chars, errors: live.errors },
      { steps: 1, calls: 2, chars: 8, errors: 0 },
      'live stats from keyed snapshot: ' + JSON.stringify({ steps: live.steps, calls: live.calls, chars: live.chars, errors: live.errors })
    )
    rt.click(dockCapsule(rt)); settle()
    let pop = dockPop(rt)
    assert(pop, 'popover opens on a keyed snapshot')
    assert.deepStrictEqual(
      byClass(pop, 'dsh-sp-pop-stat').map((n) => vtext(byClass(n, 'dsh-sp-pop-stat-v')[0])),
      ['00:00', '1', '2', '8'],
      'popover tiles read the keyed snapshot'
    )

    // ---- settled: durable assistant/tool/turn-error rows; hidden rows and subcalls
    const patch = '*** Begin Patch\n*** Update File: docs/a.md\n@@\n-old\n+new\n*** Add File: docs/b.md\n+hello\n*** End Patch'
    const finalNodes = [
      { kind: 'turn-error', anchorSeq: 17, visibility: 'visible', data: { seq: 17, time: 9, turn: 2, step: 2, message: 'boom', code: 'AUTH' } },
      { kind: 'tool-call', anchorSeq: 16, visibility: 'visible', data: { root: { kind: 'tool-result', seq: 16, time: 8, callId: 'c6', name: 'pwsh', args: argsOf({ command: 'npm test' }), call: { name: 'pwsh', argsRaw: '{"command":"npm test"}' }, callTime: 1, content: [], isError: false, subCalls: [] } } },
      { kind: 'assistant-step', anchorSeq: 12, visibility: 'visible', data: { status: 'settled', turn: 2, step: 2, blocks: [{ kind: 'text', text: '读完了，开始改。' }], finalNode: { kind: 'assistant', seq: 12, step: 2, blocks: [{ kind: 'text', text: '读完了，开始改。' }] } } },
      { kind: 'tool-call', anchorSeq: 13, visibility: 'visible', data: { root: { kind: 'tool-result', seq: 13, time: 4, callId: 'c1', name: 'read', args: argsOf({ file_path: 'C:\\repo\\src\\app.js' }), call: { name: 'read', argsRaw: '{"file_path":"C:\\\\repo\\\\src\\\\app.js"}' }, callTime: 2, content: [], isError: false, subCalls: [{ phase: 'start', callId: 'sub1', name: 'grep', turn: 2, step: 2, time: 2, subCalls: [], args: {}, argsRaw: '{}' }] } } },
      { kind: 'tool-call', anchorSeq: 14, visibility: 'visible', data: { root: { kind: 'tool-result', seq: 14, time: 5, callId: 'c4', name: 'web_fetch', args: argsOf({ url: 'https://example.com' }), call: { name: 'web_fetch', argsRaw: '{"url":"https://example.com"}' }, callTime: 3, content: [], isError: true, subCalls: [] } } },
      { kind: 'tool-call', anchorSeq: 15, visibility: 'visible', data: { root: { kind: 'tool-result', seq: 15, time: 6, callId: 'c5', name: 'apply_patch', args: argsOf({ input: patch }), call: { name: 'apply_patch', argsRaw: JSON.stringify({ input: patch }) }, callTime: 4, content: [], isError: false, subCalls: [] } } },
      { kind: 'tool-call', anchorSeq: 18, visibility: 'hidden', data: { root: { kind: 'tool-result', seq: 18, time: 10, callId: 'c7', name: 'read', args: argsOf({ file_path: 'hidden.js' }), call: null, callTime: 5, content: [], isError: false, subCalls: [] } } },
      { kind: 'assistant-step', anchorSeq: 19, visibility: 'hidden', data: { status: 'settled', turn: 2, step: 3, blocks: [{ kind: 'text', text: '隐藏的收尾' }], finalNode: { kind: 'assistant', seq: 19, step: 3, blocks: [{ kind: 'text', text: '隐藏的收尾' }] } } },
      beforeNode,
    ]
    const finalSnap = newShape(finalNodes)
    state.snapshot = finalSnap
    state.running = false
    settle(); settle()
    const adaptedFinal = compat.adaptChatSnapshot(finalSnap)
    assert.deepStrictEqual(Array.from(adaptedFinal.nodes, (n) => n.seq), [5, 12, 13, 14, 15, 16, 17, 19], 'adapted nodes sorted by seq; hidden settled assistant kept, hidden tool ignored')
    assert.strictEqual(adaptedFinal.runningCalls.length, 0, 'no running calls once settled')
    assert.strictEqual(adaptedFinal.partial, null, 'no partial once settled')
    const stored = JSON.parse(storage.get('dsh-scratchpad.v1.receipt.s1'))
    assert(stored, 'work slip written for the keyed-snapshot run')
    assert.deepStrictEqual(
      { steps: stored.steps, calls: stored.calls, chars: stored.chars, errors: stored.errors, readFiles: stored.readFiles, changedFiles: stored.changedFiles, commands: stored.commands, web: stored.web, searches: stored.searches, other: stored.other },
      { steps: 2, calls: 4, chars: 13, errors: 2, readFiles: ['app.js'], changedFiles: ['a.md', 'b.md'], commands: ['npm test'], web: 1, searches: 0, other: 0 },
      'receipt counters from keyed snapshot: ' + JSON.stringify(stored)
    )
    assert(stored.readFiles.indexOf('hidden.js') < 0, 'hidden tool result does not enter the slip')
    assert(dockCapsule(rt) && dockCapsule(rt).props['data-dsh-scratchpad-task-dock'] === 'done', 'done capsule shown after the keyed-snapshot run')
    assert.strictEqual(byClass(rt.vnode, 'dsh-sp-pop').length, 0, 'popover closed after the run')
    rt.unmount()
    ok('0.4.x keyed snapshot: adapter (running partial + preparing/started calls + settled rows + hidden rules + caching) and end-to-end work slip match the legacy shape')
  }

  console.log('\nALL ' + passed + ' CHECKS PASSED')
  process.exit(0)
}

main().catch((e) => { console.error('\nFAILED:', e && e.stack || e); process.exit(1) })
