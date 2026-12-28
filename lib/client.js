/**
 * dsh-sidebar-scratchpad — client half.
 *
 * The module id below MUST equal package.json "name": DSH's client-modules host
 * keys the browser module graph by manifest package name. Runtime ids for the
 * tab type, slot keys and localStorage prefix intentionally stay
 * `dsh-scratchpad(.v1.)` so existing notes and the open right-sidebar tab keep
 * working across the rename.
 *
 * One lightweight sheet per session, docked in the right sidebar, plus a
 * small "auto-paste page errors" switch and a quiet "agent at work" pill in
 * the session header:
 *   · a guide entry ("草稿纸") opens the page tab;
 *   · the note and its to-do list are saved to this browser's localStorage,
 *     keyed by session id, and mirrored to the host so agents can read them
 *     with the `read_scratchpad` tool;
 *   · 复制 copies the whole note, 插入输入框 appends it to the composer
 *     draft (Ctrl/Cmd+Enter does the same from the editor), 清空 asks once;
 *   · the to-do list lets you add, check/uncheck, edit (double-click) and
 *     delete items; done state and text live in the same per-session record;
 *   · while a turn is running, a small capsule sits in the header cluster
 *     ("正在干活 · 02:14"). Clicking it opens a 320px popover with aggregate
 *     stats only — elapsed, steps, tool calls, chars written — so it never
 *     mirrors DSH's own live activity line. The popover can be dragged,
 *     snaps to the nearest edge / corner on release, remembers its place
 *     and resets via a button or a double-click on its title;
 *   · when the run ends the pill turns into a brief "done" check and fades;
 *     a "收工小票" (work slip) then appears at the top of the scratchpad
 *     sheet with the run's duration, steps, files read / changed, commands,
 *     searches and errors. It can be dismissed, or logged into the note
 *     (appended at the end, with one-click undo);
 *   · 「交接单」 packs the open to-dos, the latest work slip and the note into
 *     one handoff block for the next session: it can be copied or inserted
 *     into the composer, and the next new session offers to bring it back in;
 *   · while the switch is on, newly shown page errors (a failed turn, an
 *     error toast / inline alert, or an uncaught script error) are appended
 *     to the composer draft as a short quoted block — never sent, never
 *     overwriting what the user already typed.
 *
 * The note is drawn as one soft sheet (DSH radius / elevation tokens) that
 * follows the theme's content font size, so it sits in the sidebar like a
 * native panel. Registration uses only public DSH extension points:
 *   ctx.locale.register, ctx.sidebarRightTabs.register,
 *   ctx.slots.register on `sidebar.right.pane.tab` (+ `.title`) and
 *   `conversation.session.header.utilities` (error watcher + task dock).
 */
window.__ModuleLoader__.load({
  id: 'dsh-sidebar-scratchpad',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var react = require('react')
    var reactDom = require('react-dom')
    var h = react.createElement
    var useState = react.useState
    var useEffect = react.useEffect
    var useRef = react.useRef
    var useCallback = react.useCallback

    var NS = 'dshScratchpad'
    var ID = 'dsh-scratchpad'
    var KIND = 'scratchpad'
    var STORAGE_PREFIX = 'dsh-scratchpad.v1.'
    var SAVE_DELAY = 300
    var FLASH_MS = 1800
    var CONFIRM_MS = 3000
    var ERR_FLAG_KEY = STORAGE_PREFIX + 'error-auto-paste'
    var ERR_BLOCK_MAX = 1200
    var ERR_DRAFT_MAX = 8000
    var ERR_DEDUPE_MS = 4000
    var ERR_QUIET_MS = 1200
    /* Non-success notices are matched against this before they are treated as errors. */
    var ERR_RE = /失败|错误|出错|报错|异常|无法|不能|不可用|未找到|找不到|超时|断开|过期|拒绝|无效|不存在|已满|超限|超出|配额|余额|欠费|未登录|未授权|权限|频繁|限流|未响应|未连接|fails?|error|exception|invalid|unable|cannot|can't|couldn't|denied|refused|timeout|timed out|expired|unavailable|not found|disconnected|offline|quota|rate.?limit|too many|unauthori[sz]ed|forbidden|crash|unexpected|went wrong|try again/i
    /*
     * Toasts and inline errors use role=alert. DSH's built-in browser reports a
     * failed page load as `.failure[role="status"]` (e.g. "页面加载失败…"), which
     * would otherwise slip through a role=alert-only watcher.
     */
    var NOTICE_SELECTOR = '[role="alert"], [class*="_failure"]'
    /*
     * DSH's computer-use overlay ("应用投屏") can fail with messages such as
     * "无法显示预览画面 Native channel closed.". That is the agent's preview
     * channel, not a page error, so it is left out.
     */
    var OVERLAY_NOISE_RE = /无法显示预览画面|预览无法开始|不支持实时预览|才能显示预览|Native channel closed|The preview picture could not be shown|The preview could not start|Live previews are unavailable|Screen Recording for DSH Computer Use/i

    // ---------------------------------------------------------------- copy --

    var zh = {
      title: '草稿纸',
      guideTitle: '草稿纸',
    guideDescription: '随手记想法、待办和收工小票；一键生成交接单，带到下一个会话',
      placeholder: '随手记点什么…\n想法、提纲、待办，都行。',
      textareaLabel: '草稿纸内容',
      hint: '仅保存在本机 · 仅当前会话',
      saving: '正在保存…',
      saved: '已保存',
      savedAt: '已保存 {time}',
      count: '{count} 字',
      copy: '复制',
      copied: '已复制',
      insert: '插入输入框',
      insertHint: '把草稿追加到对话输入框（Ctrl+Enter）',
      inserted: '已插入',
      clear: '清空',
      clearConfirm: '确认清空？',
      storageUnavailable: '本机存储不可用，内容不会保留',
      errToggleOn: '报错自动贴入：已开启（点击关闭）',
      errToggleOff: '报错自动贴入：已关闭（点击开启）',
      errPrefix: '【页面报错】',
      errScriptPrefix: '【脚本错误】',
      errWebPrefix: '【网页报错】',
      errColon: '：',
      errCode: '（错误码：{code}）',
      errPasted: '报错已贴入输入框',
      todoTitle: '待办清单',
      todoPlaceholder: '添加一条待办，回车确认',
      todoAdd: '添加待办',
      todoAddBtn: '添加',
      todoEmpty: '还没有待办 · 把要做的事写下来，回车添加',
      todoToggle: '切换完成状态：{text}',
      todoEditLabel: '编辑待办：{text}',
      todoEditTitle: '双击编辑',
      todoDelete: '删除待办：{text}',
      todoAllDone: '全部完成',
      dockBusy: '正在干活',
      dockDone: '已收工',
      dockTitle: '正在干活',
      dockLabel: '任务进度',
      dockAriaBusy: '正在干活，已用时 {time}，点击查看详情',
      dockAriaDone: '已收工，用时 {time}',
      dockStatElapsed: '已用时',
      dockStatSteps: '步数',
      dockStatCalls: '工具调用',
      dockStatChars: '输出字数',
      dockHint: '详细过程在对话里。收工后，草稿纸里会留一张收工小票。',
      dockDragHint: '按住这里拖动，松手自动贴边',
      dockReset: '复位到标题栏',
      dockResetTitle: '复位到标题栏（双击标题也行）',
      dockClose: '收起',
      receiptTitle: '收工小票',
      receiptMeta: '{date}',
      receiptTimePart: '用时 {time}',
      receiptStepsOne: '{n} 步',
      receiptStepsMany: '{n} 步',
      receiptCallsOne: '{n} 次工具调用',
      receiptCallsMany: '{n} 次工具调用',
      receiptCharsOne: '输出约 {n} 字',
      receiptCharsMany: '输出约 {n} 字',
      receiptRead: '读了 {n} 个文件',
      receiptChanged: '改了 {n} 个文件',
      receiptCommands: '运行了 {n} 条命令',
      receiptWeb: '查了 {n} 次资料',
      receiptSearches: '搜索了 {n} 次',
      receiptOther: '其他工具 {n} 次',
      receiptErrors: '报错 {n} 次',
      receiptQuiet: '这一轮没有动工具，只是聊了聊。',
      receiptLog: '记到便签',
      receiptLogTitle: '在便签末尾追加一段本轮的工作日志',
      receiptLogged: '已记到便签',
      receiptUndo: '撤销',
      receiptUndoTitle: '从便签里删掉刚记的这段工作日志',
      receiptIgnore: '忽略',
      receiptDismiss: '关闭小票',
      receiptLogHead: '🧾 收工小票 · {date}',
      dateFmt: '{m}月{d}日 {time}',
      dotSep: ' · ',
      listSep: '、',
      listColon: '：',
      clockSec: '{n} 秒',
      clockMinSec: '{m} 分 {s} 秒',
      handoffTitle: '交接单',
      handoffButton: '交接单',
      handoffSub: '把进展留给下一个会话',
      handoffEmpty: '写点便签或待办就能生成',
      handoffOpenTitle: '把未完成待办、最近收工和便签合成一段进展，交给下一个会话',
      handoffDialogSub: '一段可以直接交给下一个会话的进展摘要',
      handoffFromSaved: '来自上一会话的交接单',
      handoffClose: '关闭交接单',
      handoffCopy: '复制交接单',
      handoffCopied: '已复制，去新会话粘贴即可',
      handoffInsert: '插入输入框',
      handoffInserted: '已插入输入框',
      handoffTip: '复制后新开会话粘贴即可接手；也可以直接插入当前输入框。',
      handoffResumeTitle: '上一会话留了一份交接单',
      handoffResumeSub: '带进来，agent 就能接着上次的进度做',
      handoffResumeUse: '查看并带入',
      handoffResumeDismiss: '不用了，清除这份交接单',
      handoffHeading: '【交接单 · 请接手】',
      handoffIntro: '这是一份来自上一个阶段的交接单。请先看懂下面的现场，再接着做。',
      handoffTodoHead: '现在要做（未完成的待办）',
      handoffTodoDone: '（已完成 {done}/{total} 项）',
      handoffTodoAllDone: '待办已全部完成（共 {total} 项）。',
      handoffReceiptHead: '上次做到哪（最近一轮收工）',
      handoffNoteHead: '背景与备注（便签原文）',
      handoffOutro: '请先用一两句话复述你的理解与下一步计划，再开始动手。',
    }
    var en = {
      title: 'Scratchpad',
      guideTitle: 'Scratchpad',
    guideDescription: 'Jot ideas, to-dos and work slips; turn them into a handoff for your next session',
      placeholder: 'Jot something down…\nIdeas, outlines, to-dos — anything.',
      textareaLabel: 'Scratchpad content',
      hint: 'Stored on this device · this session only',
      saving: 'Saving…',
      saved: 'Saved',
      savedAt: 'Saved {time}',
      count: '{count} chars',
      copy: 'Copy',
      copied: 'Copied',
      insert: 'Insert into input',
      insertHint: 'Append the note to the composer draft (Ctrl+Enter)',
      inserted: 'Inserted',
      clear: 'Clear',
      clearConfirm: 'Confirm clear?',
      storageUnavailable: 'Local storage unavailable — changes will not be kept',
      errToggleOn: 'Auto-paste page errors: on (click to turn off)',
      errToggleOff: 'Auto-paste page errors: off (click to turn on)',
      errPrefix: '[Page error] ',
      errScriptPrefix: '[Script error] ',
      errWebPrefix: '[Web page error] ',
      errColon: ': ',
      errCode: ' (code: {code})',
      errPasted: 'Error pasted into the input box',
      todoTitle: 'To-dos',
      todoPlaceholder: 'Add a to-do, press Enter',
      todoAdd: 'Add to-do',
      todoAddBtn: 'Add',
      todoEmpty: 'No to-dos yet · write down what needs doing, Enter to add',
      todoToggle: 'Toggle done: {text}',
      todoEditLabel: 'Edit to-do: {text}',
      todoEditTitle: 'Double-click to edit',
      todoDelete: 'Delete to-do: {text}',
      todoAllDone: 'All done',
      dockBusy: 'Working',
      dockDone: 'Done',
      dockTitle: 'Working',
      dockLabel: 'Task progress',
      dockAriaBusy: 'Working, {time} elapsed. Click for details',
      dockAriaDone: 'Done in {time}',
      dockStatElapsed: 'Elapsed',
      dockStatSteps: 'Steps',
      dockStatCalls: 'Tool calls',
      dockStatChars: 'Chars out',
      dockHint: 'The play-by-play stays in the chat. When this run ends, a work slip lands in your scratchpad.',
      dockDragHint: 'Hold to drag; release to snap to an edge',
      dockReset: 'Snap back to the header',
      dockResetTitle: 'Snap back to the header (or double-click the title)',
      dockClose: 'Collapse',
      receiptTitle: 'Work slip',
      receiptMeta: '{date}',
      receiptTimePart: '{time}',
      receiptStepsOne: '{n} step',
      receiptStepsMany: '{n} steps',
      receiptCallsOne: '{n} tool call',
      receiptCallsMany: '{n} tool calls',
      receiptCharsOne: '~{n} char written',
      receiptCharsMany: '~{n} chars written',
      receiptRead: 'Read {n} files',
      receiptChanged: 'Changed {n} files',
      receiptCommands: 'Ran {n} commands',
      receiptWeb: 'Checked {n} sources',
      receiptSearches: 'Searched {n} times',
      receiptOther: 'Other tools × {n}',
      receiptErrors: 'Errors × {n}',
      receiptQuiet: 'No tools this run — just a chat.',
      receiptLog: 'Log to note',
      receiptLogTitle: 'Append a work log for this run to the end of the note',
      receiptLogged: 'Logged to note',
      receiptUndo: 'Undo',
      receiptUndoTitle: 'Remove the work log just added from the note',
      receiptIgnore: 'Dismiss',
      receiptDismiss: 'Close slip',
      receiptLogHead: '🧾 Work slip · {date}',
      dateFmt: '{m}/{d} {time}',
      dotSep: ' · ',
      listSep: ', ',
      listColon: ': ',
      clockSec: '{n}s',
      clockMinSec: '{m}m {s}s',
      handoffTitle: 'Handoff',
      handoffButton: 'Handoff note',
      handoffSub: 'Leave the thread for your next session',
      handoffEmpty: 'Write a note or add a to-do first',
      handoffOpenTitle: 'Turn open to-dos, the latest work slip and the note into a handoff for your next session',
      handoffDialogSub: 'A progress summary you can hand straight to the next session',
      handoffFromSaved: 'Handoff from the previous session',
      handoffClose: 'Close handoff',
      handoffCopy: 'Copy handoff',
      handoffCopied: 'Copied — paste it in a new session',
      handoffInsert: 'Insert into input',
      handoffInserted: 'Inserted into input',
      handoffTip: 'Copy it and paste in a new session to take over; or insert it into the composer below.',
      handoffResumeTitle: 'The last session left a handoff',
      handoffResumeSub: 'Bring it in and the agent can pick up where you left off',
      handoffResumeUse: 'View & bring in',
      handoffResumeDismiss: 'No thanks — clear this handoff',
      handoffHeading: '[Handoff · please take over]',
      handoffIntro: 'This is a handoff note from a previous stretch of work. Read where things stand below, then pick it up from here.',
      handoffTodoHead: "What's next (open to-dos)",
      handoffTodoDone: '({done} of {total} done)',
      handoffTodoAllDone: 'All to-dos are done ({total} in total).',
      handoffReceiptHead: 'Where things stand (latest work slip)',
      handoffNoteHead: 'Context & notes (the scratchpad)',
      handoffOutro: 'First restate your understanding and next step in a sentence or two, then start.',
    }

    /** Fallback copy when the framework-injected `t` seat is missing. */
    function fallbackT(key, params) {
      var table = (typeof document !== 'undefined' && /^zh/i.test(document.documentElement.lang || '')) ? zh : en
      var text = table[key]
      if (text === undefined) text = zh[key]
      if (text === undefined) return key
      if (params) {
        text = text.replace(/\{(\w+)\}/g, function (match, name) {
          return params[name] !== undefined ? String(params[name]) : match
        })
      }
      return text
    }

    // ------------------------------------------------------------- storage --

    function storageKey(sessionId) {
      return STORAGE_PREFIX + sessionId
    }

    function normalizeTodos(value) {
      if (!Array.isArray(value)) return []
      var out = []
      for (var i = 0; i < value.length && out.length < 300; i++) {
        var item = value[i]
        if (!item || typeof item !== 'object') continue
        var text = cleanText(item.text)
        if (text === '') continue
        if (text.length > 200) text = text.slice(0, 200)
        var id = typeof item.id === 'string' && item.id !== '' ? item.id.slice(0, 64) : 'item-' + i
        out.push({ id: id, text: text, done: item.done === true })
      }
      return out
    }

    function makeTodoId() {
      return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    }

    function readEntry(sessionId) {
      try {
        var raw = window.localStorage.getItem(storageKey(sessionId))
        if (raw === null || raw === '') return { text: '', updatedAt: 0, todos: [] }
        var data = JSON.parse(raw)
        if (data && typeof data.text === 'string') {
          return { text: data.text, updatedAt: Number(data.updatedAt) || 0, todos: normalizeTodos(data.todos) }
        }
      } catch (error) {
        /* unavailable storage or a foreign value: start empty */
      }
      return { text: '', updatedAt: 0, todos: [] }
    }

    function writeEntry(sessionId, text, updatedAt, todos) {
      try {
        var list = Array.isArray(todos) ? todos : []
        if (text === '' && list.length === 0) window.localStorage.removeItem(storageKey(sessionId))
        else window.localStorage.setItem(storageKey(sessionId), JSON.stringify({ text: text, updatedAt: updatedAt, todos: list }))
        return true
      } catch (error) {
        return false
      }
    }

    /**
     * Mirror the current note + to-dos to the host route so the agent's
     * `read_scratchpad` tool can see them. Best effort: the note stays in
     * localStorage even when this request cannot be sent.
     */
    function syncHostState(sessionId, text, todos) {
      try {
        if (typeof fetch !== 'function' || typeof window === 'undefined') return
        var base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : window.location.href
        var path = new URL('/dsh-scratchpad/state', base).pathname
        var body = JSON.stringify({
          sessionId: sessionId,
          text: text,
          todos: Array.isArray(todos) ? todos : [],
          updatedAt: Date.now(),
        })
        fetch(path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: body,
          keepalive: body.length < 60000,
        }).catch(function () { /* host route unavailable: local note still works */ })
      } catch (error) {
        /* never let the mirror break the editor */
      }
    }

    function pad2(value) {
      return value < 10 ? '0' + value : String(value)
    }

    function formatTime(timestamp) {
      if (!timestamp) return ''
      var date = new Date(timestamp)
      if (Number.isNaN(date.getTime())) return ''
      return pad2(date.getHours()) + ':' + pad2(date.getMinutes())
    }

    /** Small persisted on/off flag for the error auto-paste switch. */
    function readFlag(key, fallback) {
      try {
        var raw = window.localStorage.getItem(key)
        if (raw === '1') return true
        if (raw === '0') return false
      } catch (error) {
        /* storage unavailable: use the default for this visit */
      }
      return fallback
    }

    function writeFlag(key, value) {
      try {
        window.localStorage.setItem(key, value ? '1' : '0')
        return true
      } catch (error) {
        return false
      }
    }

    function cleanText(value) {
      return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim()
    }

    function clipText(value, max) {
      var text = cleanText(value)
      return text.length > max ? text.slice(0, max - 1) + '…' : text
    }

    // ------------------------------------------------------------ artwork ----

    /**
     * Fixed-palette artwork for the guide entry: a warm note with a folded
     * corner and a blue pencil, drawn on the same 36px canvas and at the same
     * 2px stroke weight as DSH's built-in guide icons (browser, files).
     */
    function Artwork(props) {
      var size = (props && props.size) || 36
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          fill: 'none',
          xmlns: 'http://www.w3.org/2000/svg',
          className: props && props.className,
          'aria-hidden': true,
          focusable: false,
        },
        // the sheet, with its top-right corner cut for the fold
        h('path', {
          d: 'M11.6 4.5h10.8L29 11.1v15.1a4.3 4.3 0 0 1-4.3 4.3H11.6a4.3 4.3 0 0 1-4.3-4.3V8.8a4.3 4.3 0 0 1 4.3-4.3Z',
          fill: '#FFCD78',
        }),
        // the folded corner, a shade deeper
        h('path', {
          d: 'M22.4 4.5 29 11.1h-4.8a1.8 1.8 0 0 1-1.8-1.8V4.5Z',
          fill: '#F3AE45',
        }),
        // ruled lines
        h('path', {
          d: 'M12.6 15.6h8.2M12.6 20.2h8.2M12.6 24.8h4.4',
          stroke: '#FFF6E4',
          strokeWidth: 2,
          strokeLinecap: 'round',
        }),
        // pencil: body, nib and ferrule band, laid over the bottom-right corner
        h('path', { d: 'M31.68 18.01 34.72 21.19 26.49 29.01 23.45 25.83Z', fill: '#539CFA' }),
        h('path', { d: 'M23.45 25.83 26.49 29.01 21.2 31Z', fill: '#2F6FD8' }),
        h('path', { d: 'M29.51 20.08 32.55 23.26', stroke: '#DCEBFF', strokeWidth: 1.3, strokeLinecap: 'round' }),
      )
    }

    /** Shared attributes for the 14px stroke glyphs in the footer. */
    var SVG_ICON = {
      width: 14,
      height: 14,
      viewBox: '0 0 16 16',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.4,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': true,
      focusable: false,
    }

    function CopyIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('rect', { x: 5.8, y: 5.8, width: 7.4, height: 7.4, rx: 2 }),
        h('path', { d: 'M10.2 5.8V4.6A1.6 1.6 0 0 0 8.6 3H4.6A1.6 1.6 0 0 0 3 4.6v4a1.6 1.6 0 0 0 1.6 1.6h1.2' }),
      )
    }

    function CheckIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M3.2 8.5l3.1 3.1 6.5-6.9' }))
    }

    function TrashIcon() {
      return h('svg', SVG_ICON, h('path', {
        d: 'M2.8 4.5h10.4M6.2 4.5V3.4a.9.9 0 0 1 .9-.9h1.8a.9.9 0 0 1 .9.9v1.1M4.2 4.5l.5 7.9a1.3 1.3 0 0 0 1.3 1.2h4a1.3 1.3 0 0 0 1.3-1.2l.5-7.9',
      }))
    }

    /** Return/enter arrow: "put this into the composer". */
    function ReturnIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M12.4 3.2v5a2.2 2.2 0 0 1-2.2 2.2H3.8' }),
        h('path', { d: 'M6.7 7.4l-3 3 3 3' }),
      )
    }

    /** Page with an arrow leaving it: the handoff note. */
    function HandoffIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M3 2.4h5.1l2.6 2.6v2' }),
        h('path', { d: 'M3 2.4v11.2h4.4' }),
        h('path', { d: 'M8.1 2.4V5h2.6' }),
        h('path', { d: 'M7.7 10.3h5.6' }),
        h('path', { d: 'M11 7.9l2.4 2.4-2.4 2.4' }),
      )
    }

    /** Slim chevron for the handoff strip. */
    function ArrowRightIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M6.2 3.6 10.6 8l-4.4 4.4' }))
    }

    /**
     * Header switch glyph: a message bubble with a "!" inside. When the watcher
     * is on, a small accent dot sits on the bubble's shoulder so the state is
     * readable at a glance without adding a label to the header cluster.
     */
    function ErrorWatchIcon(props) {
      var on = !!(props && props.on)
      return h(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.35,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          xmlns: 'http://www.w3.org/2000/svg',
          'aria-hidden': true,
          focusable: false,
        },
        h('path', { d: 'M3.1 3.2h9.8a1.5 1.5 0 0 1 1.5 1.5v4.9a1.5 1.5 0 0 1-1.5 1.5H7.5L4.3 13.6v-2.5H3.1a1.5 1.5 0 0 1-1.5-1.5V4.7a1.5 1.5 0 0 1 1.5-1.5Z' }),
        h('path', { d: 'M8 5.4v2.8' }),
        h('path', { d: 'M8 10.1h.01' }),
        on
          ? h('circle', {
              cx: 13.3,
              cy: 2.9,
              r: 2.1,
              fill: 'var(--dsw-alias-state-business-primary,#4176e6)',
              stroke: 'var(--dsw-alias-bg-base,#fff)',
              strokeWidth: 1.2,
            })
          : null,
      )
    }

    /** Plus: add a to-do. */
    function PlusIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M8 3.2v9.6M3.2 8h9.6' }))
    }

    /** Cross: remove a to-do. */
    function XIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6' }))
    }

    /** Pencil: edit a to-do's wording in place. */
    function EditIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M10 3.3l2.7 2.7M3.2 12.8l.6-2.8 7.7-7.7a1 1 0 0 1 1.4 0l.8.8a1 1 0 0 1 0 1.4l-7.7 7.7-2.8.6Z' }),
      )
    }

    /** Little list glyph for the "待办清单" section header. */
    function TodoIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M6 4.6h7M6 8h7M6 11.4h4.6' }),
        h('circle', { cx: 3.2, cy: 4.6, r: 0.85, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 3.2, cy: 8, r: 0.85, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 3.2, cy: 11.4, r: 0.85, fill: 'currentColor', stroke: 'none' }),
      )
    }

    /** Four-point sparkle: the task card's "agent at work" badge. */
    function SparkIcon() {
      return h(
        'svg',
        {
          width: 15,
          height: 15,
          viewBox: '0 0 16 16',
          fill: 'currentColor',
          xmlns: 'http://www.w3.org/2000/svg',
          'aria-hidden': true,
          focusable: false,
        },
        h('path', { d: 'M8 1.5c.42 2.9 1.63 4.73 3.36 5.63.62.32 1.34.56 2.14.72.34.07.34.55 0 .62-.8.16-1.52.4-2.14.72-1.73.9-2.94 2.73-3.36 5.63-.05.36-.55.36-.6 0-.42-2.9-1.63-4.73-3.36-5.63-.62-.32-1.34-.56-2.14-.72-.34-.07-.34-.55 0-.62.8-.16 1.52-.4 2.14-.72 1.73-.9 2.94-2.73 3.36-5.63.05-.36.55-.36.6 0Z' }),
      )
    }

    function ChevronDownIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M4 6.2l4 4 4-4' }))
    }

    function ChevronUpIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M4 9.8l4-4 4 4' }))
    }

    /** A tiny receipt with a torn bottom edge: the work slip's stamp. */
    function ReceiptIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M3.4 2.2h9.2v11.3l-1.84-1.15-1.84 1.15-1.84-1.15-1.84 1.15-1.84-1.15V2.2Z' }),
        h('path', { d: 'M5.6 5.3h4.8M5.6 8h4.8M5.6 10.3h2.6' }),
      )
    }

    /** Six-dot grip on the popover's drag handle. */
    function GripIcon() {
      return h(
        'svg',
        { width: 12, height: 16, viewBox: '0 0 12 16', fill: 'currentColor', xmlns: 'http://www.w3.org/2000/svg', 'aria-hidden': true, focusable: false },
        h('circle', { cx: 3.6, cy: 4.4, r: 1.05 }),
        h('circle', { cx: 8.4, cy: 4.4, r: 1.05 }),
        h('circle', { cx: 3.6, cy: 8, r: 1.05 }),
        h('circle', { cx: 8.4, cy: 8, r: 1.05 }),
        h('circle', { cx: 3.6, cy: 11.6, r: 1.05 }),
        h('circle', { cx: 8.4, cy: 11.6, r: 1.05 }),
      )
    }

    /** Arrow returning to the top-right corner: snap the popover back. */
    function LocateIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M3.2 12.6V5.6a2 2 0 0 1 2-2h7.4' }),
        h('path', { d: 'M9.8 1l2.8 2.6-2.8 2.6' }),
      )
    }

    /** Plain document: "read files". */
    function FileIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M4 1.8h4.4L11.6 5v9.2H4Z' }),
        h('path', { d: 'M8.2 1.8V5h3.4' }),
      )
    }

    /** Command prompt: "ran commands". */
    function TerminalIcon() {
      return h('svg', SVG_ICON, h('path', { d: 'M2.6 3.6 6 7l-3.4 3.4M7.8 11.6h5' }))
    }

    /** Globe: "checked sources". */
    function GlobeIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('circle', { cx: 8, cy: 8, r: 5.6 }),
        h('path', { d: 'M2.6 8h10.8M8 2.4c1.7 1.5 2.6 3.4 2.6 5.6S9.7 12.1 8 13.6M8 2.4C6.3 3.9 5.4 5.8 5.4 8s.9 4.1 2.6 5.6' }),
      )
    }

    /** Magnifier: "searched". */
    function SearchIcon() {
      return h('svg', SVG_ICON, h('circle', { cx: 7, cy: 7, r: 4.2 }), h('path', { d: 'M10.2 10.2l3 3' }))
    }

    /** Three dots: other tools. */
    function MoreIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('circle', { cx: 3.4, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 8, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 12.6, cy: 8, r: 0.9, fill: 'currentColor', stroke: 'none' }),
      )
    }

    /** Small alert: errors on the slip. */
    function AlertIcon() {
      return h(
        'svg',
        SVG_ICON,
        h('path', { d: 'M8 2.3 14 12.7H2Z' }),
        h('path', { d: 'M8 6.2v3' }),
        h('path', { d: 'M8 11h.01' }),
      )
    }

    // ----------------------------------------------------------------- css --

    /*
     * Tokens only (plus the fixed palette inside the artwork, like DSH's own
     * guide art), so light and dark follow the shell:
     *   · text grows and shrinks with the content-font-size setting;
     *   · the sheet is bg-layer-2 over the pane's bg-base, lifted by the soft
     *     elevation and rounded to --dsw-radius-lg;
     *   · the primary pill flips with the theme (ink fill, foreground ink);
     *   · hover rules sit behind `@media (hover: hover)` and motion behind
     *     `prefers-reduced-motion`, matching DSH's component sheets.
     */
    var CSS = `
.dsh-sp-root{
  container:dsh-sp/inline-size;
  display:flex;flex-direction:column;
  height:100%;min-height:0;box-sizing:border-box;
  padding:10px 12px 12px;
  overflow-y:auto;
  color:var(--dsw-alias-label-primary);
  font-family:var(--dsw-font-family,inherit);
  -webkit-font-smoothing:antialiased;
}
.dsh-sp-card{
  --dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);
  flex:1 1 auto;min-height:190px;
  display:flex;flex-direction:column;min-width:0;
  box-sizing:border-box;
  background:var(--dsw-alias-bg-layer-2);
  border-radius:var(--dsw-radius-lg,16px);
  box-shadow:var(--dsw-elevation-soft);
  overflow:hidden;
}
.dsh-sp-editor{flex:1 1 auto;min-height:64px;display:flex;flex-direction:column;padding:16px 16px 8px 18px;box-sizing:border-box;}
.dsh-sp-textarea{
  flex:1 1 auto;display:block;width:100%;min-height:0;
  margin:0;padding:0;border:0;outline:none;resize:none;background:transparent;
  color:var(--dsw-alias-label-primary);
  font-family:inherit;
  font-size:var(--dsh-content-font-size,14px);
  line-height:calc(24px + var(--dsh-content-font-delta,0px));
  caret-color:var(--dsw-alias-state-business-primary);
}
.dsh-sp-textarea::placeholder{color:var(--dsw-alias-label-caption);opacity:1;}
.dsh-sp-textarea::selection{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent);}
.dsh-sp-bar{
  flex:none;display:flex;flex-direction:column;gap:9px;
  padding:11px 12px 12px 18px;
  border-top:0.5px solid var(--dsw-alias-border-l2);
}
.dsh-sp-meta{
  display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;
  font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);
}
.dsh-sp-status{display:flex;align-items:center;gap:6px;min-width:0;}
.dsh-sp-status-text{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}
.dsh-sp-warn{color:var(--dsw-alias-state-warn-label);}
.dsh-sp-dot{
  flex:none;width:5px;height:5px;border-radius:50%;
  background:var(--dsw-alias-label-caption);
  transition:background-color var(--ds-transition-duration,200ms) linear;
}
.dsh-sp-dot.is-saving{background:var(--dsw-alias-state-business-primary);}
.dsh-sp-dot.is-saved{background:var(--dsw-alias-state-success-primary);}
.dsh-sp-dot.is-warn{background:var(--dsw-alias-state-warn-primary);}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-dot.is-saving{animation:dsh-sp-pulse 1.15s ease-in-out infinite;}
}
@keyframes dsh-sp-pulse{0%,100%{opacity:1}50%{opacity:.35}}
.dsh-sp-count{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums;}
.dsh-sp-count.is-empty{color:var(--dsw-alias-label-caption);}
.dsh-sp-actions{display:flex;align-items:center;gap:4px;}
.dsh-sp-btn{
  -webkit-appearance:none;appearance:none;
  box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;
  height:32px;margin:0;padding:0 12px;
  border:0.5px solid transparent;border-radius:var(--dsw-radius-md,12px);
  background:transparent;color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:var(--dsh-content-font-size-secondary,13px);font-weight:400;line-height:1;
  white-space:nowrap;cursor:pointer;
  user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear,border-color var(--ds-transition-duration-fast,.1s) linear,opacity var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-btn svg{flex:none;display:block;width:14px;height:14px;}
.dsh-sp-btn-outline{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);}
.dsh-sp-btn-primary{
  min-width:116px;padding:0 14px;border-color:transparent;
  background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));
  color:var(--dsw-alias-label-primary-foreground,#fff);
  font-weight:500;
}
.dsh-sp-btn-danger{
  color:var(--dsw-alias-state-error-primary);
  background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);
  font-weight:500;
}
@media (hover: hover){
  .dsh-sp-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
  .dsh-sp-btn-outline:hover{border-color:var(--dsw-alias-border-l3);}
  .dsh-sp-btn-primary:hover{background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground,#fff);}
  .dsh-sp-btn-danger:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary);}
}
.dsh-sp-btn:active{background:var(--dsw-alias-interactive-bg-active);}
.dsh-sp-btn-primary:active{background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-foreground,#fff);}
.dsh-sp-btn-danger:active{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 16%,transparent);color:var(--dsw-alias-state-error-primary);}
.dsh-sp-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-btn:disabled{opacity:.36;cursor:default;pointer-events:none;}
/* ---- to-do list ---- */
.dsh-sp-todos{flex:none;display:flex;flex-direction:column;min-height:0;box-sizing:border-box;padding:8px 12px 2px 14px;border-top:0.5px solid var(--dsw-alias-border-l2);}
.dsh-sp-todos-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:24px;padding:0 4px 0 4px;}
.dsh-sp-todos-title{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:11px;font-weight:500;line-height:16px;letter-spacing:.02em;color:var(--dsw-alias-label-secondary);}
.dsh-sp-todos-title svg{flex:none;display:block;width:13px;height:13px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-todos-count{display:inline-flex;align-items:center;height:16px;padding:0 6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-tertiary);font-size:10px;font-weight:500;line-height:1;font-variant-numeric:tabular-nums;}
.dsh-sp-todos-all{display:inline-flex;align-items:center;gap:3px;font-size:11px;line-height:16px;color:var(--dsw-alias-state-success-primary);white-space:nowrap;}
.dsh-sp-todos-all svg{display:block;width:11px;height:11px;}
.dsh-sp-todos-list{display:flex;flex-direction:column;gap:1px;margin:2px 0 3px;max-height:150px;overflow-y:auto;overscroll-behavior:contain;padding:0 2px 0 0;}
.dsh-sp-todo{display:flex;align-items:flex-start;gap:8px;min-width:0;padding:4px 2px 4px 4px;border-radius:var(--dsw-radius-sm,8px);transition:background-color var(--ds-transition-duration-fast,.1s) linear;}
.dsh-sp-todo-check{
  -webkit-appearance:none;appearance:none;flex:none;box-sizing:border-box;
  width:18px;height:18px;margin:1px 0 0 0;padding:0;
  display:inline-flex;align-items:center;justify-content:center;
  border:1.25px solid var(--dsw-alias-border-l4);border-radius:6px;
  background:transparent;color:transparent;cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,border-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));
}
.dsh-sp-todo-check svg{display:block;flex:none;width:11px;height:11px;}
.dsh-sp-todo-check.is-done{background:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-label-on-color,#fff);}
.dsh-sp-todo-check:active{transform:scale(.92);}
.dsh-sp-todo-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;}
.dsh-sp-todo-text{
  -webkit-appearance:none;appearance:none;display:block;width:100%;box-sizing:border-box;
  margin:0;padding:0;border:0;background:transparent;text-align:left;font:inherit;
  font-size:var(--dsh-content-font-size-secondary,13px);font-weight:400;line-height:20px;
  color:var(--dsw-alias-label-primary);overflow-wrap:anywhere;word-break:break-word;cursor:pointer;
  transition:color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-todo.is-done .dsh-sp-todo-text{color:var(--dsw-alias-label-tertiary);text-decoration:line-through;text-decoration-thickness:1px;text-decoration-color:color-mix(in srgb,var(--dsw-alias-label-tertiary) 60%,transparent);}
.dsh-sp-todo-del,.dsh-sp-todo-editbtn{
  -webkit-appearance:none;appearance:none;flex:none;box-sizing:border-box;
  width:24px;height:24px;margin:-2px -1px 0 0;padding:0;
  display:inline-flex;align-items:center;justify-content:center;
  border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-caption);
  cursor:pointer;opacity:0;-webkit-tap-highlight-color:transparent;
  transition:opacity var(--ds-transition-duration-fast,.1s) linear,background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-todo-editbtn{margin:-2px 0 0 0;}
.dsh-sp-todo-del svg,.dsh-sp-todo-editbtn svg{display:block;flex:none;width:12px;height:12px;}
.dsh-sp-todo:focus-within .dsh-sp-todo-del,.dsh-sp-todo:focus-within .dsh-sp-todo-editbtn{opacity:1;}
.dsh-sp-todo-edit{
  display:block;width:100%;box-sizing:border-box;height:26px;margin:-3px 0 0;padding:0 6px;
  border:0;border-radius:7px;outline:none;
  background:var(--dsw-alias-bg-layer-1);
  box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3);
  font-family:inherit;font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px;
  color:var(--dsw-alias-label-primary);
}
.dsh-sp-todo-edit:focus{box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary);}
.dsh-sp-todos-empty{padding:3px 8px 5px 8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-caption);}
.dsh-sp-todo-add{display:flex;align-items:center;gap:7px;min-width:0;padding:2px 6px 6px 4px;}
.dsh-sp-todo-add-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;color:var(--dsw-alias-label-caption);}
.dsh-sp-todo-add-icon svg{display:block;width:12px;height:12px;}
.dsh-sp-todo-input{
  flex:1 1 auto;min-width:0;height:28px;box-sizing:border-box;margin:0;padding:0;border:0;outline:none;background:transparent;
  color:var(--dsw-alias-label-primary);font-family:inherit;
  font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px;
}
.dsh-sp-todo-input::placeholder{color:var(--dsw-alias-label-caption);opacity:1;}
.dsh-sp-todo-addbtn{
  -webkit-appearance:none;appearance:none;flex:none;box-sizing:border-box;
  display:inline-flex;align-items:center;justify-content:center;
  height:24px;margin:0;padding:0 9px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;
  background:transparent;color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
@media (hover: hover){
  .dsh-sp-todo:hover{background:var(--dsw-alias-interactive-bg-hover);}
  .dsh-sp-todo:hover .dsh-sp-todo-del{opacity:1;}
  .dsh-sp-todo:hover .dsh-sp-todo-editbtn{opacity:1;}
  .dsh-sp-todo-editbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
  .dsh-sp-todo-del:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 11%,transparent);color:var(--dsw-alias-state-error-primary);}
  .dsh-sp-todo-check:not(.is-done):hover{border-color:var(--dsw-alias-state-business-primary);}
  .dsh-sp-todo-addbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
}
@media (hover: none){
  .dsh-sp-todo-del,.dsh-sp-todo-editbtn{opacity:.75;}
}
.dsh-sp-todo-check:focus-visible,.dsh-sp-todo-del:focus-visible,.dsh-sp-todo-editbtn:focus-visible,.dsh-sp-todo-addbtn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-todo-text:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;border-radius:4px;}
.dsh-sp-todo-del:active{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 15%,transparent);}
.dsh-sp-todo-addbtn:active{background:var(--dsw-alias-interactive-bg-active);}

/* -- 收工小票: a warm paper slip left at the top of the sheet after a run -- */
.dsh-sp-receipt{
  flex:none;position:relative;box-sizing:border-box;min-width:0;
  margin:10px 10px 0;padding:11px 13px 10px;
  border-radius:var(--dsw-radius-md,12px);
  background:
    radial-gradient(130% 90% at 100% 0%,color-mix(in srgb,#f3b95f 20%,transparent) 0%,transparent 62%),
    color-mix(in srgb,#f5bd6a 6%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,#d99a3a 32%,var(--dsw-alias-border-l2)),0 1px 2px rgba(0,0,0,.03);
}
.dsh-sp-rc-head{display:flex;align-items:center;gap:8px;min-width:0;}
.dsh-sp-rc-stamp{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;
  color:var(--dsw-alias-label-primary);background:color-mix(in srgb,#f3b95f 30%,transparent);
}
.dsh-sp-rc-stamp svg{display:block;width:15px;height:15px;}
.dsh-sp-rc-headtext{min-width:0;flex:1 1 auto;display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;}
.dsh-sp-rc-title{font-size:var(--dsh-content-font-size-secondary,13px);font-weight:600;line-height:18px;letter-spacing:.01em;color:var(--dsw-alias-label-primary);}
.dsh-sp-rc-date{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap;}
.dsh-sp-rc-hero{display:flex;flex-direction:column;gap:5px;margin-top:6px;min-width:0;}
.dsh-sp-rc-duration{
  font-size:22px;font-weight:600;line-height:28px;letter-spacing:-.01em;color:var(--dsw-alias-label-primary);
  font-variant-numeric:tabular-nums;overflow-wrap:anywhere;
}
.dsh-sp-rc-chips{display:flex;flex-wrap:wrap;gap:4px 5px;min-width:0;}
.dsh-sp-rc-chip{
  display:inline-flex;align-items:center;height:18px;padding:0 7px;box-sizing:border-box;border-radius:6px;
  background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);
  color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1;white-space:nowrap;font-variant-numeric:tabular-nums;
}
.dsh-sp-rc-perf{position:relative;height:1px;margin:9px -3px 7px;border-top:1px dashed color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);}
.dsh-sp-rc-perf::before,.dsh-sp-rc-perf::after{
  content:'';position:absolute;top:-5px;width:10px;height:10px;border-radius:50%;
  background:var(--dsw-alias-bg-layer-2);
}
.dsh-sp-rc-perf::before{left:-8px;}
.dsh-sp-rc-perf::after{right:-8px;}
.dsh-sp-rc-lines{list-style:none;display:flex;flex-direction:column;gap:2px;margin:0;padding:0;min-width:0;}
.dsh-sp-rc-line{display:flex;align-items:flex-start;gap:6px;min-width:0;font-size:var(--dsh-content-font-size-secondary,13px);line-height:19px;color:var(--dsw-alias-label-secondary);}
.dsh-sp-rc-line-ico{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:19px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-rc-line-ico svg{display:block;width:12px;height:12px;}
.dsh-sp-rc-line-label{flex:none;white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);}
.dsh-sp-rc-line-names{
  flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  color:var(--dsw-alias-label-tertiary);font-family:var(--dsh-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);
  font-size:11px;line-height:19px;
}
.dsh-sp-rc-line.is-error .dsh-sp-rc-line-ico,.dsh-sp-rc-line.is-error .dsh-sp-rc-line-label{color:var(--dsw-alias-state-error-primary);}
.dsh-sp-rc-quiet{margin:0;font-size:11.5px;line-height:18px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-rc-actions{display:flex;align-items:center;gap:6px;margin-top:8px;min-width:0;}
.dsh-sp-rc-logged{flex:1 1 auto;min-width:0;display:inline-flex;align-items:center;gap:4px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-rc-logged svg{display:block;flex:none;width:11px;height:11px;color:var(--dsw-alias-state-success-primary);}
.dsh-sp-rc-btn{
  -webkit-appearance:none;appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;
  box-sizing:border-box;height:26px;margin:0;padding:0 10px;border:0;border-radius:8px;
  font:inherit;font-size:11.5px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));
}
.dsh-sp-rc-btn svg{display:block;flex:none;width:12px;height:12px;}
.dsh-sp-rc-btn.is-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);}
.dsh-sp-rc-btn.is-ghost{background:transparent;color:var(--dsw-alias-label-tertiary);padding:0 8px;}
.dsh-sp-rc-btn.is-ico{width:26px;padding:0;background:transparent;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-rc-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
@media (hover: hover){
  .dsh-sp-rc-btn.is-primary:hover{background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));}
  .dsh-sp-rc-btn.is-ghost:hover,.dsh-sp-rc-btn.is-ico:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
}
.dsh-sp-rc-btn:active{transform:scale(.97);}

/* -- 交接单: a small "hand this over" strip, a carry-over banner and its dialog -- */
.dsh-sp-handoff{
  flex:none;display:flex;align-items:center;min-width:0;box-sizing:border-box;
  margin:2px 10px 9px;padding:3px;border-radius:12px;
  background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 5%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,var(--dsw-alias-state-business-primary) 16%,var(--dsw-alias-border-l2));
}
.dsh-sp-handoff-btn{
  -webkit-appearance:none;appearance:none;flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:9px;
  margin:0;padding:6px 9px 6px 7px;border:0;border-radius:9px;background:transparent;color:var(--dsw-alias-label-primary);
  font:inherit;text-align:left;cursor:pointer;-webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));
}
.dsh-sp-handoff-ico{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:8px;
  color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);
}
.dsh-sp-handoff-ico svg{display:block;width:16px;height:16px;}
.dsh-sp-handoff-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px;}
.dsh-sp-handoff-title{font-size:var(--dsh-content-font-size-secondary,13px);font-weight:600;line-height:18px;color:var(--dsw-alias-label-primary);}
.dsh-sp-handoff-sub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-handoff-go{flex:none;display:inline-flex;align-items:center;padding-right:2px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-handoff-go svg{display:block;width:13px;height:13px;}
.dsh-sp-handoff-btn:focus-visible,.dsh-sp-resume-use:focus-visible,.dsh-sp-resume-x:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
@media (hover: hover){
  .dsh-sp-handoff-btn:not(:disabled):hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent);}
  .dsh-sp-handoff-btn:not(:disabled):hover .dsh-sp-handoff-go{color:var(--dsw-alias-state-business-primary);}
}
.dsh-sp-handoff-btn:not(:disabled):active{transform:scale(.99);}
.dsh-sp-handoff-btn:disabled{cursor:default;}
.dsh-sp-handoff-btn:disabled .dsh-sp-handoff-ico{color:var(--dsw-alias-label-tertiary);background:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);}
.dsh-sp-handoff-btn:disabled .dsh-sp-handoff-title{color:var(--dsw-alias-label-tertiary);}

.dsh-sp-resume{
  flex:none;display:flex;align-items:flex-start;gap:8px;min-width:0;box-sizing:border-box;
  margin:10px 10px 0;padding:9px 7px 9px 10px;border-radius:12px;
  background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 6%,var(--dsw-alias-bg-layer-1));
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,var(--dsw-alias-border-l2));
}
.dsh-sp-resume-ico{flex:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:8px;color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);}
.dsh-sp-resume-ico svg{display:block;width:15px;height:15px;}
.dsh-sp-resume-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px;padding-top:1px;}
.dsh-sp-resume-title{font-size:12px;font-weight:600;line-height:17px;color:var(--dsw-alias-label-primary);}
.dsh-sp-resume-sub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-resume-use{
  -webkit-appearance:none;appearance:none;flex:none;align-self:center;height:26px;margin:0;padding:0 10px;border:0;border-radius:8px;
  background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);
  font:inherit;font-size:11.5px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));
}
.dsh-sp-resume-use:active{transform:scale(.97);}
.dsh-sp-resume-x{
  -webkit-appearance:none;appearance:none;flex:none;align-self:center;display:inline-flex;align-items:center;justify-content:center;
  width:24px;height:24px;margin:0;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-resume-x svg{display:block;width:12px;height:12px;}
@media (hover: hover){
  .dsh-sp-resume-use:hover{background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));}
  .dsh-sp-resume-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
}

/* -- 交接单 dialog: a quiet paper sheet centered above a dimmed backdrop -- */
.dsh-sp-ho-backdrop{
  position:fixed;inset:0;z-index:900;box-sizing:border-box;
  display:flex;align-items:center;justify-content:center;padding:24px;
  background:rgba(10,12,16,.44);
  -webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);
}
.dsh-sp-ho{
  display:flex;flex-direction:column;min-width:0;box-sizing:border-box;
  width:min(480px,100%);max-height:min(660px,calc(100vh - 48px));
  border-radius:18px;overflow:hidden;
  background:
    radial-gradient(120% 80% at 100% 0%,color-mix(in srgb,#f3b95f 13%,transparent) 0%,transparent 58%),
    var(--dsw-alias-bg-layer-2,#fff);
  box-shadow:0 24px 64px rgba(0,0,0,.28),0 4px 14px rgba(0,0,0,.12),inset 0 0 0 0.5px var(--dsw-alias-border-l2);
  color:var(--dsw-alias-label-primary);
  font-family:var(--dsw-font-family,inherit);
  -webkit-font-smoothing:antialiased;
}
.dsh-sp-ho-head{flex:none;display:flex;align-items:flex-start;gap:10px;min-width:0;padding:16px 13px 12px 18px;}
.dsh-sp-ho-badge{
  flex:none;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:11px;
  color:var(--dsw-alias-label-primary);background:color-mix(in srgb,#f3b95f 30%,transparent);
  box-shadow:inset 0 0 0 0.5px color-mix(in srgb,#d99a3a 26%,transparent);
}
.dsh-sp-ho-badge svg{display:block;width:18px;height:18px;}
.dsh-sp-ho-heading{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;padding-top:1px;}
.dsh-sp-ho-title{font-size:17px;font-weight:600;line-height:22px;letter-spacing:.01em;color:var(--dsw-alias-label-primary);}
.dsh-sp-ho-sub{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-ho-x{
  -webkit-appearance:none;appearance:none;flex:none;display:inline-flex;align-items:center;justify-content:center;
  width:28px;height:28px;margin:0;padding:0;border:0;border-radius:9px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-ho-x svg{display:block;width:13px;height:13px;}
.dsh-sp-ho-preview{
  flex:1 1 auto;min-height:110px;overflow-y:auto;overscroll-behavior:contain;
  margin:0 16px;padding:13px 15px;box-sizing:border-box;border-radius:12px;
  background:color-mix(in srgb,var(--dsw-alias-bg-module-platform) 72%,transparent);
  box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l2);
  font-size:calc(var(--dsh-content-font-size-secondary,13px) - 0.5px);line-height:1.68;
  color:var(--dsw-alias-label-secondary);
  white-space:pre-wrap;overflow-wrap:anywhere;
  -webkit-user-select:text;user-select:text;
  scrollbar-width:thin;
}
.dsh-sp-ho-foot{flex:none;display:flex;flex-direction:column;gap:9px;min-width:0;padding:12px 16px 14px;}
.dsh-sp-ho-tip{display:flex;align-items:flex-start;gap:6px;margin:0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-ho-tip::before{content:'';flex:none;width:3px;height:3px;margin-top:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);opacity:.75;}
.dsh-sp-ho-actions{display:flex;align-items:center;gap:8px;min-width:0;}
.dsh-sp-ho-btn{
  -webkit-appearance:none;appearance:none;box-sizing:border-box;
  flex:1 1 0;display:inline-flex;align-items:center;justify-content:center;gap:6px;
  height:36px;margin:0;padding:0 14px;border:0;border-radius:10px;
  font:inherit;font-size:var(--dsh-content-font-size-secondary,13px);font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,box-shadow var(--ds-transition-duration-fast,.1s) linear,transform var(--ds-transition-duration-fast,.1s) var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)),color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-ho-btn svg{flex:none;display:block;width:14px;height:14px;}
.dsh-sp-ho-btn.is-outline{background:transparent;color:var(--dsw-alias-label-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3);}
.dsh-sp-ho-btn.is-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);}
.dsh-sp-ho-btn:active{transform:scale(.98);}
.dsh-sp-ho-btn:focus-visible,.dsh-sp-ho-x:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;}
@media (hover: hover){
  .dsh-sp-ho-x:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
  .dsh-sp-ho-btn.is-outline:hover{background:var(--dsw-alias-interactive-bg-hover);}
  .dsh-sp-ho-btn.is-primary:hover{background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));}
}
@keyframes dsh-sp-ho-fade{from{opacity:0}to{opacity:1}}
@keyframes dsh-sp-ho-rise{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-ho-backdrop{animation:dsh-sp-ho-fade .16s ease-out both;}
  .dsh-sp-ho{animation:dsh-sp-ho-rise .22s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)) both;}
}
@media (max-width: 520px){
  .dsh-sp-ho-backdrop{padding:14px;align-items:flex-end;}
  .dsh-sp-ho{width:100%;max-height:calc(100vh - 28px);border-radius:18px;}
  .dsh-sp-ho-actions{flex-direction:column-reverse;}
  .dsh-sp-ho-btn{flex:none;width:100%;}
}
/* Narrow panes: drop the ghost button's label and tighten the gutters. */
@container dsh-sp (max-width: 300px){
  .dsh-sp-root{padding:8px 8px 10px;}
  .dsh-sp-editor{padding:13px 12px 6px 14px;}
  .dsh-sp-bar{padding:10px 8px 10px 14px;}
  .dsh-sp-todos{padding:7px 8px 1px 9px;}
  .dsh-sp-todo-add{padding:2px 2px 5px 2px;}
  .dsh-sp-btn{padding:0 9px;}
  .dsh-sp-btn-primary{min-width:0;padding:0 12px;}
  .dsh-sp-btn-ghost:not(.dsh-sp-btn-danger){width:32px;padding:0;}
  .dsh-sp-btn-ghost:not(.dsh-sp-btn-danger) .dsh-sp-btn-text{display:none;}
  .dsh-sp-receipt{margin:8px 8px 0;padding:10px 11px 9px;}
  .dsh-sp-handoff{margin:2px 8px 8px;}
  .dsh-sp-handoff-btn{gap:7px;padding:5px 7px 5px 6px;}
  .dsh-sp-resume{margin:8px 8px 0;padding:8px 6px 8px 8px;gap:6px;}
  .dsh-sp-resume-sub{display:none;}
  .dsh-sp-resume-use{padding:0 8px;}
}
@media (prefers-reduced-motion: reduce){
  .dsh-sp-dot,.dsh-sp-btn,.dsh-sp-todo,.dsh-sp-todo-check,.dsh-sp-todo-del,.dsh-sp-todo-editbtn,.dsh-sp-todo-addbtn,.dsh-sp-rc-btn,.dsh-sp-handoff-btn,.dsh-sp-handoff-btn:not(:disabled):active,.dsh-sp-resume-use,.dsh-sp-resume-use:active,.dsh-sp-resume-x,.dsh-sp-ho-x,.dsh-sp-ho-btn,.dsh-sp-ho-btn:active{transition:none;transform:none;}
  .dsh-sp-dot.is-saving{animation:none;}
  .dsh-sp-ho-backdrop,.dsh-sp-ho{animation:none;}
}
`

    /*
     * The watcher lives in the session header, which can be mounted long before
     * the scratchpad tab is ever opened — so its small sheet travels with the
     * watcher instead of relying on the tab's stylesheet.
     *
     * The target is the 28px round icon button DSH's own header utilities use
     * (tertiary glyph, secondary glyph + translucent hover well), so the switch
     * sits in the cluster without reading as a foreign control.
     */
    var EW_CSS = `
.dsh-sp-ew{display:inline-flex;align-items:center;position:relative;margin-left:4px;flex:none;}
.dsh-sp-ew-btn{
  -webkit-appearance:none;appearance:none;
  position:relative;display:inline-flex;align-items:center;justify-content:center;
  width:28px;height:28px;margin:0;padding:0;border:0;border-radius:28px;
  background:transparent;color:var(--dsw-alias-label-tertiary);
  cursor:pointer;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;
  transition:color var(--ds-transition-duration-fast,.1s) linear,background-color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-ew-btn svg{display:block;flex:none;}
.dsh-sp-ew-btn.is-on{color:var(--dsw-alias-label-secondary);}
.dsh-sp-ew-btn.is-flash{color:var(--dsw-alias-state-business-primary);}
@media (hover: hover){
  .dsh-sp-ew-btn:hover{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover);}
  .dsh-sp-ew-btn.is-flash:hover{color:var(--dsw-alias-state-business-primary);}
}
.dsh-sp-ew-btn:focus-visible{
  color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover);
  outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));
  outline-offset:1px;
}
.dsh-sp-ew-btn:active{background:var(--dsw-alias-interactive-bg-active);}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-ew-btn.is-flash svg{animation:dsh-sp-ew-pop .42s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1));}
}
@keyframes dsh-sp-ew-pop{0%{transform:scale(1)}38%{transform:scale(1.2)}100%{transform:scale(1)}}
.dsh-sp-sr{
  position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;
  clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0;
}
@media (prefers-reduced-motion: reduce){
  .dsh-sp-ew-btn{transition:none;}
  .dsh-sp-ew-btn.is-flash svg{animation:none;}
}
`

    /*
     * Header capsule + detachable popover for "agent at work".
     *
     * DSH already narrates what the agent is doing right now (tool line,
     * thinking line, elapsed time). So this deliberately does NOT mirror those:
     *   · closed, it is one small pill in the session-header cluster — no
     *     pixels taken from the transcript, nothing covering the composer;
     *   · open, it is a 320px popover with aggregate numbers only (elapsed,
     *     steps, tool calls, chars written) plus a pointer to the chat;
     *   · the popover drags by its header, snaps to the nearest edge/corner
     *     on release and remembers its place; the reset button or a
     *     double-click on the title docks it back under the capsule.
     * Only tokens (plus a few color-mix accents), light / dark follow the shell.
     */
    var DOCK_CSS = `
.dsh-sp-dockwrap{display:inline-flex;align-items:center;position:relative;flex:none;margin-left:4px;font-family:var(--dsw-font-family,inherit);-webkit-font-smoothing:antialiased;}
.dsh-sp-cap{
  -webkit-appearance:none;appearance:none;display:inline-flex;align-items:center;gap:6px;
  height:28px;box-sizing:border-box;margin:0;padding:0 10px 0 9px;border:0;border-radius:28px;
  background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent);
  color:var(--dsw-alias-label-secondary);
  font:inherit;font-size:12px;font-weight:500;line-height:1;white-space:nowrap;
  cursor:pointer;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-cap-dot{flex:none;position:relative;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);}
.dsh-sp-cap-dot::after{content:'';position:absolute;inset:-3px;border-radius:50%;background:var(--dsw-alias-state-business-primary);opacity:.25;}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-cap-dot::after{animation:dsh-sp-cap-pulse 1.8s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)) infinite;}
}
@keyframes dsh-sp-cap-pulse{0%{transform:scale(.6);opacity:.34}70%,100%{transform:scale(1.9);opacity:0}}
.dsh-sp-cap-label{display:inline-block;max-width:8em;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-cap-time{display:inline-block;font-variant-numeric:tabular-nums;font-size:11.5px;font-weight:400;color:var(--dsw-alias-label-tertiary);letter-spacing:.02em;}
.dsh-sp-cap.is-open{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 13%,transparent);color:var(--dsw-alias-label-primary);}
.dsh-sp-cap.is-open .dsh-sp-cap-time{color:var(--dsw-alias-label-secondary);}
.dsh-sp-cap.is-done{background:transparent;padding:0 4px;cursor:default;color:var(--dsw-alias-label-tertiary);gap:5px;}
.dsh-sp-cap-check{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);}
.dsh-sp-cap-check svg{display:block;width:9px;height:9px;}
.dsh-sp-cap.is-done .dsh-sp-cap-time{color:var(--dsw-alias-label-caption);}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-cap.is-done{animation:dsh-sp-cap-done .34s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)) both;}
}
@keyframes dsh-sp-cap-done{0%{opacity:0;transform:translateY(3px) scale(.94)}100%{opacity:1;transform:none}}
@media (hover: hover){
  .dsh-sp-cap.is-running:hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 13%,transparent);color:var(--dsw-alias-label-primary);}
  .dsh-sp-cap.is-running:hover .dsh-sp-cap-time{color:var(--dsw-alias-label-secondary);}
}
.dsh-sp-cap:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px;}
@media (max-width: 860px){
  .dsh-sp-cap.is-running .dsh-sp-cap-label{display:none;}
  .dsh-sp-cap.is-running{padding:0 9px;}
}
.dsh-sp-pop{
  position:fixed;z-index:760;box-sizing:border-box;display:flex;flex-direction:column;min-width:0;
  color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,inherit);-webkit-font-smoothing:antialiased;
  background:var(--dsw-alias-bg-layer-2);
  border-radius:var(--dsw-radius-lg,16px);
  box-shadow:var(--dsw-elevation-prominent,0 3px 0 0 rgba(0,0,0,.04),0 12px 32px rgba(0,0,0,.14)),inset 0 0 0 .5px var(--dsw-alias-border-l2);
  overflow:hidden;outline:none;
}
@media (prefers-reduced-motion: no-preference){
  .dsh-sp-pop:not(.is-dragging){animation:dsh-sp-pop-in .2s var(--ds-ease-in-out,cubic-bezier(.4,0,.2,1)) both;}
}
@keyframes dsh-sp-pop-in{from{opacity:0;transform:translateY(-5px) scale(.98)}to{opacity:1;transform:none}}
.dsh-sp-pop.is-dragging{user-select:none;-webkit-user-select:none;cursor:grabbing;box-shadow:var(--dsw-elevation-prominent,0 12px 32px rgba(0,0,0,.18));}
.dsh-sp-pop-head{
  flex:none;display:flex;align-items:center;gap:6px;min-width:0;padding:9px 8px 8px 10px;
  cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;
}
.dsh-sp-pop.is-dragging .dsh-sp-pop-head{cursor:grabbing;}
.dsh-sp-pop-grip{flex:none;display:inline-flex;align-items:center;justify-content:center;width:14px;height:20px;color:var(--dsw-alias-label-caption);}
.dsh-sp-pop-grip svg{display:block;}
.dsh-sp-pop-badge{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:7px;color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 11%,transparent);}
.dsh-sp-pop-badge svg{display:block;width:13px;height:13px;}
.dsh-sp-pop-title{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:var(--dsh-content-font-size-secondary,13px);font-weight:600;line-height:18px;color:var(--dsw-alias-label-primary);}
.dsh-sp-pop-spacer{flex:1 1 auto;min-width:2px;}
.dsh-sp-pop-ico{
  -webkit-appearance:none;appearance:none;flex:none;box-sizing:border-box;width:26px;height:26px;margin:0;padding:0;border:0;border-radius:8px;
  display:inline-flex;align-items:center;justify-content:center;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;
  -webkit-tap-highlight-color:transparent;
  transition:background-color var(--ds-transition-duration-fast,.1s) linear,color var(--ds-transition-duration-fast,.1s) linear;
}
.dsh-sp-pop-ico svg{display:block;flex:none;width:13px;height:13px;}
.dsh-sp-pop-body{flex:none;display:flex;flex-direction:column;gap:9px;min-width:0;padding:0 14px 12px 14px;}
.dsh-sp-pop-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;min-width:0;}
.dsh-sp-pop-stat{display:flex;flex-direction:column;gap:3px;min-width:0;padding:7px 8px 6px;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-bg-module-platform) 82%,transparent);}
.dsh-sp-pop-stat-v{font-size:14px;font-weight:600;line-height:18px;letter-spacing:-.01em;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-pop-stat-l{font-size:10.5px;line-height:14px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-sp-pop-hint{display:flex;align-items:flex-start;gap:6px;margin:0;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-tertiary);}
.dsh-sp-pop-hint-dot{flex:none;width:3px;height:3px;margin-top:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary);opacity:.7;}
.dsh-sp-pop-foot{flex:none;display:flex;align-items:center;justify-content:center;padding:5px 12px 7px;border-top:1px dashed var(--dsw-alias-border-l2);font-size:10.5px;line-height:14px;color:var(--dsw-alias-label-caption);}
@media (hover: hover){
  .dsh-sp-pop-ico:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
}
.dsh-sp-pop-ico:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
.dsh-sp-pop-ico:active{background:var(--dsw-alias-interactive-bg-active);}
@media (prefers-reduced-motion: reduce){
  .dsh-sp-cap,.dsh-sp-pop-ico{transition:none;}
  .dsh-sp-cap.is-done,.dsh-sp-pop{animation:none;}
  .dsh-sp-cap-dot::after{animation:none;opacity:0;}
}
`

    // ----------------------------------------------- task dock geometry ----

    var DOCK_POS_KEY = STORAGE_PREFIX + 'task-dock-pos'
    var DONE_HOLD_MS = 4500
    var DOCK_W = 320
    var DOCK_H = 218
    var DOCK_M = 12

    function readDockPos() {
      try {
        var raw = window.localStorage.getItem(DOCK_POS_KEY)
        if (!raw) return null
        var data = JSON.parse(raw)
        if (data && typeof data.x === 'number' && typeof data.y === 'number' && isFinite(data.x) && isFinite(data.y)) {
          return { x: data.x, y: data.y }
        }
      } catch (error) { /* storage unavailable or foreign value */ }
      return null
    }

    function writeDockPos(pos) {
      try {
        if (pos) window.localStorage.setItem(DOCK_POS_KEY, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }))
        else window.localStorage.removeItem(DOCK_POS_KEY)
      } catch (error) { /* position lasts for this visit */ }
    }

    function viewportSize() {
      var doc = typeof document !== 'undefined' ? document.documentElement : null
      return {
        vw: window.innerWidth || (doc && doc.clientWidth) || 1024,
        vh: window.innerHeight || (doc && doc.clientHeight) || 768,
      }
    }

    function clampDock(x, y, w, h) {
      var v = viewportSize()
      var pw = w || DOCK_W
      var ph = h || DOCK_H
      var maxX = Math.max(DOCK_M, v.vw - pw - DOCK_M)
      var maxY = Math.max(DOCK_M, v.vh - ph - DOCK_M)
      return {
        x: Math.min(Math.max(DOCK_M, Math.round(x)), maxX),
        y: Math.min(Math.max(DOCK_M, Math.round(y)), maxY),
      }
    }

    /** Snap a released popover to the nearest corner or edge midpoint. */
    function snapDock(x, y, w, h) {
      var v = viewportSize()
      var pw = w || DOCK_W
      var ph = h || DOCK_H
      var cx = x + pw / 2
      var cy = y + ph / 2
      var left = DOCK_M
      var right = Math.max(DOCK_M, v.vw - pw - DOCK_M)
      var top = DOCK_M
      var bottom = Math.max(DOCK_M, v.vh - ph - DOCK_M)
      var midX = Math.max(DOCK_M, Math.round((v.vw - pw) / 2))
      var midY = Math.max(DOCK_M, Math.round((v.vh - ph) / 2))
      var candidates = [
        { x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom },
        { x: midX, y: top }, { x: midX, y: bottom }, { x: left, y: midY }, { x: right, y: midY },
      ]
      var best = candidates[0]
      var bestDistance = Infinity
      for (var i = 0; i < candidates.length; i++) {
        var dx = candidates[i].x + pw / 2 - cx
        var dy = candidates[i].y + ph / 2 - cy
        var distance = dx * dx + dy * dy
        if (distance < bestDistance) {
          bestDistance = distance
          best = candidates[i]
        }
      }
      return { x: best.x, y: best.y }
    }

    // ------------------------------------------- run stats & work slip ----

    function emptyStats() {
      return { steps: 0, calls: 0, chars: 0, errors: 0, readFiles: [], changedFiles: [], commands: [], web: 0, searches: 0, other: 0 }
    }

    function formatDurationShort(ms) {
      var total = Math.max(0, Math.floor(ms / 1000))
      return pad2(Math.floor(total / 60)) + ':' + pad2(total % 60)
    }

    function formatDurationLong(t, ms) {
      var total = Math.max(0, Math.floor(ms / 1000))
      if (total < 60) return t('clockSec', { n: total })
      return t('clockMinSec', { m: Math.floor(total / 60), s: pad2(total % 60) })
    }

    function formatChars(n) {
      if (n < 1000) return String(n)
      var k = n / 1000
      return (k >= 100 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, '')) + 'k'
    }

    function formatDay(timestamp, t) {
      var date = new Date(timestamp)
      if (Number.isNaN(date.getTime())) return ''
      return t('dateFmt', { m: date.getMonth() + 1, d: date.getDate(), time: formatTime(timestamp) })
    }

    /** Read a string argument out of a tool-result node's PartialArguments. */
    function argText(args, keys) {
      if (!args || typeof args !== 'object') return ''
      if (typeof args.text === 'function') {
        for (var i = 0; i < keys.length; i++) {
          try {
            if (typeof args.has === 'function' && !args.has(keys[i])) continue
            var value = args.text(keys[i])
            if (typeof value === 'string' && value !== '') return value
          } catch (error) { /* try the next key */ }
        }
      }
      for (var j = 0; j < keys.length; j++) {
        try {
          var raw = args[keys[j]]
          if (typeof raw === 'string' && raw !== '') return raw
        } catch (error) { /* ignore */ }
      }
      return ''
    }

    function rawCallArgs(node) {
      if (!node) return ''
      if (node.call && typeof node.call.argsRaw === 'string' && node.call.argsRaw !== '') return node.call.argsRaw
      if (typeof node.argsRaw === 'string' && node.argsRaw !== '') return node.argsRaw
      return ''
    }

    function jsonArg(raw, keys) {
      if (!raw) return ''
      try {
        var data = JSON.parse(raw)
        if (data && typeof data === 'object') {
          for (var i = 0; i < keys.length; i++) {
            if (typeof data[keys[i]] === 'string' && data[keys[i]] !== '') return data[keys[i]]
          }
        }
      } catch (error) { /* not JSON */ }
      return ''
    }

    /** The raw patch text of an apply_patch call, whichever shape it arrives in. */
    function patchTextFrom(node) {
      var candidates = []
      var raw = rawCallArgs(node)
      if (raw) {
        candidates.push(raw)
        var rawKeys = ['input', 'patch', 'text', 'diff', 'content']
        for (var i = 0; i < rawKeys.length; i++) {
          var fromRaw = jsonArg(raw, [rawKeys[i]])
          if (fromRaw) candidates.push(fromRaw)
        }
      }
      if (node && node.args && typeof node.args.text === 'function') {
        var argKeys = ['input', 'patch', 'text', 'diff']
        for (var j = 0; j < argKeys.length; j++) {
          try {
            var value = node.args.text(argKeys[j])
            if (typeof value === 'string' && value) candidates.push(value)
          } catch (error) { /* ignore */ }
        }
      }
      for (var k = 0; k < candidates.length; k++) {
        if (candidates[k].indexOf('*** ') >= 0 && /^\*\*\* (?:Add|Update|Delete) File: /m.test(candidates[k])) return candidates[k]
      }
      return ''
    }

    function pathsFromPatch(patch) {
      var out = []
      if (!patch) return out
      var lines = patch.split(/\r?\n/)
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i]
        var match = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line)
        if (match) { out.push(match[1].trim()); continue }
        match = /^\*\*\* Move to: (.+)$/.exec(line)
        if (match) out.push(match[1].trim())
      }
      return out
    }

    function fileBase(path) {
      var text = cleanText(path)
      if (text === '') return ''
      var parts = text.replace(/\\/g, '/').split('/')
      var base = parts[parts.length - 1] || text
      return clipText(base, 32)
    }

    /** Fold one finished tool call into the run's counters. */
    function classifyCall(name, node, stats) {
      var lower = String(name || '').toLowerCase()
      var args = node ? node.args : null
      var push = function (list, value) {
        if (value && list.indexOf(value) < 0 && list.length < 8) list.push(value)
      }
      if (/^(read|read_file|read_many|read_text|view|view_file|open_file)$/.test(lower)) {
        var path = argText(args, ['file_path', 'path', 'file', 'target_file', 'filePath'])
        if (!path) path = jsonArg(rawCallArgs(node), ['file_path', 'path', 'file', 'target_file'])
        push(stats.readFiles, fileBase(path))
        return
      }
      if (lower === 'apply_patch' || lower === 'patch' || /^(write|write_file|edit|edit_file|multi_edit|create_file|replace|notebook_edit)$/.test(lower)) {
        if (lower === 'apply_patch' || lower === 'patch') {
          var paths = pathsFromPatch(patchTextFrom(node))
          if (paths.length) {
            for (var i = 0; i < paths.length; i++) push(stats.changedFiles, fileBase(paths[i]))
            return
          }
        }
        var file = argText(args, ['file_path', 'path', 'file', 'target_file', 'filePath'])
        if (!file) file = jsonArg(rawCallArgs(node), ['file_path', 'path', 'file', 'target_file'])
        push(stats.changedFiles, fileBase(file))
        return
      }
      if (/^(pwsh|bash|shell|sh|exec|run_command|run_shell|terminal|powershell|cmd)$/.test(lower)) {
        var cmd = argText(args, ['command', 'cmd', 'script', 'code'])
        if (!cmd) cmd = jsonArg(rawCallArgs(node), ['command', 'cmd', 'script'])
        var firstLine = cleanText((cmd || '').split(/\r?\n/)[0] || '')
        if (firstLine) push(stats.commands, clipText(firstLine, 44))
        else if (stats.commands.length < 8 && stats.commands.indexOf('') < 0) stats.commands.push('')
        return
      }
      if (/^(web_search|web_fetch|websearch|webfetch|fetch_url|open_url|open_link|browse|browser|read_url|fetch)$/.test(lower)) {
        stats.web++
        return
      }
      if (/^(grep|glob|search|search_context|find|find_files|find_in_files|list_dir|ls|ripgrep)$/.test(lower)) {
        stats.searches++
        return
      }
      stats.other++
    }

    /** Characters of the streaming reply (text blocks only, no tool names). */
    function partialChars(partial) {
      if (!partial || !Array.isArray(partial.blocks)) return 0
      var total = 0
      for (var i = 0; i < partial.blocks.length; i++) {
        var block = partial.blocks[i]
        if (block && block.kind === 'text' && typeof block.text === 'string') total += block.text.length
      }
      return total
    }

    /**
     * Aggregate the tool activity of the current run from the chat snapshot.
     * `baseSeq` is the highest node seq when the run started; only nodes after
     * it belong to this run. `includeLive` adds in-flight tool calls and the
     * streaming reply for the open popover.
     */
    function collectRun(legacy, baseSeq, includeLive) {
      var stats = emptyStats()
      var nodes = legacy && Array.isArray(legacy.nodes) ? legacy.nodes : []
      var steps = {}
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i]
        if (!node || typeof node.seq !== 'number' || node.seq <= baseSeq) continue
        if (node.kind === 'assistant') {
          if (typeof node.step === 'number' && node.step > 0) steps[node.step] = true
          if (Array.isArray(node.blocks)) {
            for (var b = 0; b < node.blocks.length; b++) {
              var block = node.blocks[b]
              if (block && block.kind === 'text' && typeof block.text === 'string') stats.chars += block.text.length
            }
          }
        } else if (node.kind === 'tool-result') {
          stats.calls++
          if (node.isError === true) stats.errors++
          classifyCall(node.name || (node.call && node.call.name), node, stats)
        } else if (node.kind === 'turn-error') {
          stats.errors++
        }
      }
      if (includeLive) {
        var calls = legacy && Array.isArray(legacy.runningCalls) ? legacy.runningCalls : []
        stats.calls += calls.length
        for (var c = 0; c < calls.length; c++) {
          var call = calls[c] || {}
          if (typeof call.step === 'number' && call.step > 0) steps[call.step] = true
        }
        var partial = legacy && legacy.partial ? legacy.partial : null
        if (partial && typeof partial.step === 'number' && partial.step > 0) steps[partial.step] = true
        stats.chars += partialChars(partial)
      }
      stats.steps = Object.keys(steps).length
      return stats
    }

    // ------------------------------------------- chat snapshot compat -----

    /**
     * Chat snapshot shapes differ between DSH releases. Up to 0.3.x the
     * snapshot carried a ready-made `legacy` view (nodes, runningCalls,
     * streaming partial). Starting with 0.4.0-rc.1 `legacy` is gone and the
     * same information lives in the keyed `nodes` store. Normalise both shapes
     * into the small legacy view the work slip reads so one code path serves
     * every supported release.
     *
     * The result is cached per snapshot object: the selector passed to
     * `useChat` must return a stable reference while the snapshot is unchanged.
     */
    var adaptedSnapshots = typeof WeakMap === 'function' ? new WeakMap() : null

    function emptyLegacy() {
      return { nodes: [], runningCalls: [], partial: null }
    }

    function adaptChatSnapshot(snapshot) {
      if (!snapshot || typeof snapshot !== 'object') return null
      if (snapshot.legacy) return snapshot.legacy
      if (adaptedSnapshots && adaptedSnapshots.has(snapshot)) return adaptedSnapshots.get(snapshot)

      // An older/other shape that already exposes the legacy fields directly.
      var store = snapshot.nodes
      if (!store || Array.isArray(store) || typeof store.values !== 'function') {
        var passthrough = null
        if (Array.isArray(snapshot.runningCalls) || snapshot.partial || Array.isArray(snapshot.nodes)) passthrough = snapshot
        if (adaptedSnapshots) adaptedSnapshots.set(snapshot, passthrough)
        return passthrough
      }

      var legacy = emptyLegacy()
      var rawNodes = []
      try {
        rawNodes = Array.from(store.values())
      } catch (error) {
        rawNodes = []
      }
      var partialSeq = -1
      for (var i = 0; i < rawNodes.length; i++) {
        var raw = rawNodes[i]
        if (!raw || typeof raw !== 'object') continue
        var kind = raw.kind
        var data = raw.data
        var visible = raw.visibility !== 'hidden'
        var anchorSeq = typeof raw.anchorSeq === 'number' ? raw.anchorSeq : (data && typeof data.seq === 'number' ? data.seq : 0)
        if (kind === 'assistant-step') {
          if (!data) continue
          if (data.status === 'running') {
            // Only the streaming step that is actually on screen contributes.
            if (visible && anchorSeq >= partialSeq && Array.isArray(data.blocks)) {
              partialSeq = anchorSeq
              legacy.partial = { turn: data.turn, step: data.step, blocks: data.blocks }
            }
            continue
          }
          // Settled and interrupted steps both render their durable final node.
          if (data.finalNode) legacy.nodes.push(data.finalNode)
          continue
        }
        if (!visible) continue
        if (kind === 'tool-call' && data && data.root && typeof data.root === 'object') {
          var root = data.root
          // A settled root is a ToolResultNode (`kind` present); a running
          // root is a Preparing/Started call head without `kind`.
          if ('kind' in root) legacy.nodes.push(root)
          else legacy.runningCalls.push(root)
          continue
        }
        if (kind === 'turn-error' && data) {
          legacy.nodes.push({
            kind: 'turn-error',
            seq: typeof data.seq === 'number' ? data.seq : anchorSeq,
            time: data.time,
            turn: data.turn,
            step: data.step,
            message: data.message,
            code: data.code,
          })
          continue
        }
        // turn-tail, system-prompt, model-retry, user and the remaining rows
        // do not affect the work slip counters.
      }
      legacy.nodes.sort(function (a, b) {
        return (a && typeof a.seq === 'number' ? a.seq : 0) - (b && typeof b.seq === 'number' ? b.seq : 0)
      })
      if (adaptedSnapshots) adaptedSnapshots.set(snapshot, legacy)
      return legacy
    }

    function buildReceipt(sessionId, startedAt, endedAt, stats) {
      return {
        v: 1,
        sessionId: sessionId,
        startedAt: startedAt,
        endedAt: endedAt,
        durationMs: Math.max(0, endedAt - startedAt),
        steps: stats.steps,
        calls: stats.calls,
        chars: stats.chars,
        errors: stats.errors,
        readFiles: stats.readFiles.slice(0, 8),
        changedFiles: stats.changedFiles.slice(0, 8),
        commands: stats.commands.slice(0, 8),
        web: stats.web,
        searches: stats.searches,
        other: stats.other,
        appendedAt: 0,
        appendedText: '',
        beforeText: '',
      }
    }

    function hasReceiptContent(receipt) {
      if (!receipt) return false
      return !!(
        receipt.steps > 0 || receipt.calls > 0 || receipt.chars > 0 ||
        receipt.errors > 0 || receipt.readFiles.length || receipt.changedFiles.length ||
        receipt.commands.length || receipt.web > 0 || receipt.searches > 0 || receipt.other > 0
      )
    }

    // ------------------------------------------------ receipt storage ------

    var RECEIPT_PREFIX = STORAGE_PREFIX + 'receipt.'
    var receiptListeners = {}

    function receiptKey(sessionId) {
      return RECEIPT_PREFIX + sessionId
    }

    function normalizeShortList(value, max) {
      if (!Array.isArray(value)) return []
      var out = []
      for (var i = 0; i < value.length && out.length < (max || 8); i++) {
        if (typeof value[i] !== 'string') continue
        var text = cleanText(value[i])
        if (text === '') continue
        out.push(text.slice(0, 48))
      }
      return out
    }

    function cloneReceipt(receipt) {
      return {
        v: 1,
        sessionId: receipt.sessionId,
        startedAt: receipt.startedAt,
        endedAt: receipt.endedAt,
        durationMs: receipt.durationMs,
        steps: receipt.steps,
        calls: receipt.calls,
        chars: receipt.chars,
        errors: receipt.errors,
        readFiles: receipt.readFiles.slice(),
        changedFiles: receipt.changedFiles.slice(),
        commands: receipt.commands.slice(),
        web: receipt.web,
        searches: receipt.searches,
        other: receipt.other,
        appendedAt: receipt.appendedAt || 0,
        appendedText: receipt.appendedText || '',
        beforeText: receipt.beforeText || '',
      }
    }

    function normalizeReceipt(value) {
      if (!value || typeof value !== 'object') return null
      var num = function (v) { return typeof v === 'number' && isFinite(v) && v > 0 ? Math.floor(v) : 0 }
      var receipt = {
        v: 1,
        sessionId: typeof value.sessionId === 'string' ? value.sessionId : '',
        startedAt: num(value.startedAt),
        endedAt: num(value.endedAt),
        durationMs: num(value.durationMs),
        steps: num(value.steps),
        calls: num(value.calls),
        chars: num(value.chars),
        errors: num(value.errors),
        readFiles: normalizeShortList(value.readFiles, 8),
        changedFiles: normalizeShortList(value.changedFiles, 8),
        commands: normalizeShortList(value.commands, 8),
        web: num(value.web),
        searches: num(value.searches),
        other: num(value.other),
        appendedAt: num(value.appendedAt),
        appendedText: typeof value.appendedText === 'string' ? value.appendedText : '',
        beforeText: typeof value.beforeText === 'string' ? value.beforeText : '',
      }
      if (!hasReceiptContent(receipt) && receipt.appendedAt === 0) return null
      return receipt
    }

    function readReceipt(sessionId) {
      try {
        var raw = window.localStorage.getItem(receiptKey(sessionId))
        if (raw === null || raw === '') return null
        return normalizeReceipt(JSON.parse(raw))
      } catch (error) {
        return null
      }
    }

    function writeReceipt(sessionId, receipt) {
      try {
        if (!receipt) window.localStorage.removeItem(receiptKey(sessionId))
        else window.localStorage.setItem(receiptKey(sessionId), JSON.stringify(receipt))
        return true
      } catch (error) {
        return false
      }
    }

    function clearReceiptStorage(sessionId) {
      try { window.localStorage.removeItem(receiptKey(sessionId)) } catch (error) { /* ignore */ }
    }

    function emitReceipt(sessionId, receipt) {
      var list = receiptListeners[sessionId]
      if (!list || !list.length) return
      var copy = list.slice()
      for (var i = 0; i < copy.length; i++) {
        try { copy[i](receipt ? cloneReceipt(receipt) : null) } catch (error) { /* one listener must not break others */ }
      }
    }

    function subscribeReceipt(sessionId, listener) {
      if (!receiptListeners[sessionId]) receiptListeners[sessionId] = []
      receiptListeners[sessionId].push(listener)
      return function () {
        var list = receiptListeners[sessionId]
        if (!list) return
        var index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
        if (!list.length) delete receiptListeners[sessionId]
      }
    }

    /** The "work log" block appended to the note by 记到便签. */
    function receiptLogBlock(receipt, t) {
      var lines = [t('receiptLogHead', { date: formatDay(receipt.endedAt || receipt.startedAt, t) })]
      var head = [t('receiptTimePart', { time: formatDurationLong(t, receipt.durationMs) })]
      if (receipt.steps > 0) head.push(t(receipt.steps === 1 ? 'receiptStepsOne' : 'receiptStepsMany', { n: receipt.steps }))
      if (receipt.calls > 0) head.push(t(receipt.calls === 1 ? 'receiptCallsOne' : 'receiptCallsMany', { n: receipt.calls }))
      if (receipt.chars > 0) head.push(t(receipt.chars === 1 ? 'receiptCharsOne' : 'receiptCharsMany', { n: receipt.chars }))
      lines.push(head.join(t('dotSep')))
      if (receipt.readFiles.length) lines.push(t('receiptRead', { n: receipt.readFiles.length }) + t('listColon') + receipt.readFiles.join(t('listSep')))
      if (receipt.changedFiles.length) lines.push(t('receiptChanged', { n: receipt.changedFiles.length }) + t('listColon') + receipt.changedFiles.join(t('listSep')))
      var tail = []
      if (receipt.commands.length) tail.push(t('receiptCommands', { n: receipt.commands.length }))
      if (receipt.web > 0) tail.push(t('receiptWeb', { n: receipt.web }))
      if (receipt.searches > 0) tail.push(t('receiptSearches', { n: receipt.searches }))
      if (receipt.other > 0) tail.push(t('receiptOther', { n: receipt.other }))
      if (receipt.errors > 0) tail.push(t('receiptErrors', { n: receipt.errors }))
      if (tail.length) lines.push(tail.join(t('dotSep')))
      if (receipt.calls === 0 && receipt.steps === 0 && receipt.chars === 0) lines.push(t('receiptQuiet'))
      return lines.join('\n')
    }

    // ---- handoff note -------------------------------------------------------

    var HANDOFF_KEY = STORAGE_PREFIX + 'last-handoff'
    var HANDOFF_MAX = 20000
    var HANDOFF_NOTE_MAX = 6000

    /** True when a work slip actually says something about the run. */
    function receiptHasContent(receipt) {
      if (!receipt || typeof receipt !== 'object') return false
      if (receipt.calls > 0 || receipt.steps > 0 || receipt.chars > 0 || receipt.errors > 0) return true
      return false
    }

    /** Trim the note for the handoff but keep its line breaks and paragraphs. */
    function clipNote(value, max) {
      var s = String(value === null || value === undefined ? '' : value).replace(/\r\n?/g, '\n').trim()
      if (s.length <= max) return s
      return s.slice(0, max - 1).replace(/\s+$/, '') + '…'
    }

    /**
     * One plain-text handoff: open to-dos, the latest work slip and the note.
     * It is written for the next agent to read, so it says what is still open
     * and where things stand instead of copying the whole chat.
     */
    function buildHandoff(text, todos, receipt, t) {
      var lines = [t('handoffHeading'), '', t('handoffIntro'), '']
      var list = Array.isArray(todos) ? todos : []
      var pending = []
      var doneCount = 0
      for (var i = 0; i < list.length; i++) {
        if (list[i].done) doneCount++
        else pending.push(list[i])
      }
      if (list.length > 0) {
        lines.push('## ' + t('handoffTodoHead'))
        lines.push('')
        if (pending.length > 0) {
          for (var j = 0; j < pending.length; j++) lines.push(String(j + 1) + '. ' + pending[j].text)
          if (doneCount > 0) lines.push(t('handoffTodoDone', { done: doneCount, total: list.length }))
        } else {
          lines.push(t('handoffTodoAllDone', { total: list.length }))
        }
        lines.push('')
      }
      if (receiptHasContent(receipt)) {
        lines.push('## ' + t('handoffReceiptHead'))
        lines.push('')
        lines.push(receiptLogBlock(receipt, t))
        lines.push('')
      }
      var body = String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n').trim()
      // If the slip was already logged into the note, it is shown above — do
      // not repeat it in the note section.
      if (receipt && receipt.appendedAt && receipt.appendedText) {
        var at = body.lastIndexOf(receipt.appendedText)
        if (at >= 0) body = (body.slice(0, at) + body.slice(at + receipt.appendedText.length)).replace(/^\s+/, '').replace(/\s+$/, '')
      }
      if (body !== '') {
        lines.push('## ' + t('handoffNoteHead'))
        lines.push('')
        lines.push(clipNote(body, HANDOFF_NOTE_MAX))
        lines.push('')
      }
      lines.push('---')
      lines.push(t('handoffOutro'))
      return lines.join('\n')
    }

    /** The handoff kept for the next new session (one "carry-over" slot). */
    function readLastHandoff() {
      try {
        var raw = window.localStorage.getItem(HANDOFF_KEY)
        if (raw === null || raw === '') return null
        var data = JSON.parse(raw)
        if (!data || typeof data.text !== 'string' || data.text.trim() === '') return null
        return {
          text: data.text.slice(0, HANDOFF_MAX),
          fromSessionId: typeof data.fromSessionId === 'string' ? data.fromSessionId : '',
          savedAt: Number(data.savedAt) || 0,
        }
      } catch (error) {
        return null
      }
    }

    function saveLastHandoff(value) {
      try {
        var text = String(value && value.text || '').slice(0, HANDOFF_MAX)
        if (text.trim() === '') return null
        var saved = {
          text: text,
          fromSessionId: value && typeof value.fromSessionId === 'string' ? value.fromSessionId : '',
          savedAt: Number(value && value.savedAt) || Date.now(),
        }
        window.localStorage.setItem(HANDOFF_KEY, JSON.stringify(saved))
        return saved
      } catch (error) {
        return null
      }
    }

    function clearLastHandoff() {
      try { window.localStorage.removeItem(HANDOFF_KEY) } catch (error) { /* storage unavailable */ }
    }

    /**
     * Header capsule + popover. Replaces the old floating "what is the agent
     * doing" card: it no longer covers the composer or repeats DSH's own
     * activity narration. When the run stops it briefly shows a check, and the
     * work slip (see `Receipt`) takes over inside the scratchpad sheet.
     */
    function TaskCard(props) {
      var t = typeof props.t === 'function' ? props.t : fallbackT
      var sessionId = props.sessionId || 'default'
      var running = typeof props.useSession === 'function'
        ? props.useSession(function (state) { return !!(state && state.running) })
        : false
      var legacy = typeof props.useChat === 'function'
        ? props.useChat(function (snapshot) { return adaptChatSnapshot(snapshot) })
        : null
      var legacyRef = useRef(legacy)
      legacyRef.current = legacy
      var sessionRef = useRef(sessionId)
      sessionRef.current = sessionId

      var nowState = useState(function () { return Date.now() })
      var now = nowState[0]
      var setNow = nowState[1]
      var openState = useState(false)
      var open = openState[0]
      var setOpen = openState[1]
      var posState = useState(function () { return readDockPos() })
      var pos = posState[0]
      var setPos = posState[1]
      var posRef = useRef(pos)
      posRef.current = pos
      var doneState = useState(null)
      var done = doneState[0]
      var setDone = doneState[1]
      var dragState = useState(false)
      var dragging = dragState[0]
      var setDragging = dragState[1]
      var anchorState = useState({ left: 0, top: 0 })
      var anchor = anchorState[0]
      var setAnchor = anchorState[1]
      var anchorRef = useRef(anchor)
      anchorRef.current = anchor

      var startRef = useRef(0)
      var baseSeqRef = useRef(0)
      var capRef = useRef(null)
      var popRef = useRef(null)
      var dragRef = useRef(null)
      var doneTimerRef = useRef(0)

      var clearDoneTimer = function () {
        if (doneTimerRef.current) {
          clearTimeout(doneTimerRef.current)
          doneTimerRef.current = 0
        }
      }

      // Run lifecycle: start the clock when running flips on; when it flips
      // off, fold the finished run into a work slip and show the brief check.
      useEffect(function () {
        if (running) {
          clearDoneTimer()
          setDone(null)
          if (!startRef.current) {
            startRef.current = Date.now()
            var nodes = legacyRef.current && Array.isArray(legacyRef.current.nodes) ? legacyRef.current.nodes : []
            var maxSeq = 0
            for (var i = 0; i < nodes.length; i++) {
              if (nodes[i] && typeof nodes[i].seq === 'number' && nodes[i].seq > maxSeq) maxSeq = nodes[i].seq
            }
            baseSeqRef.current = maxSeq
            clearReceiptStorage(sessionId)
            emitReceipt(sessionId, null)
          }
          setNow(Date.now())
          var handle = setInterval(function () { setNow(Date.now()) }, 1000)
          return function () { clearInterval(handle) }
        }
        setOpen(false)
        if (startRef.current) {
          var startedAt = startRef.current
          var endedAt = Date.now()
          startRef.current = 0
          var stats = collectRun(legacyRef.current, baseSeqRef.current, false)
          var receipt = buildReceipt(sessionId, startedAt, endedAt, stats)
          if (hasReceiptContent(receipt)) {
            writeReceipt(sessionId, receipt)
            emitReceipt(sessionId, receipt)
            setDone({ durationMs: receipt.durationMs })
            clearDoneTimer()
            doneTimerRef.current = setTimeout(function () {
              doneTimerRef.current = 0
              setDone(null)
            }, DONE_HOLD_MS)
          }
        }
        return undefined
      }, [running, sessionId])

      // Close the popover if the dock goes away while it is open; finalize a
      // run that is cut short by an unmount (session switch / hot reload) into
      // its stored slip so nothing is lost.
      useEffect(function () {
        return function () {
          clearDoneTimer()
          if (startRef.current) {
            var startedAt = startRef.current
            startRef.current = 0
            var endedAt = Date.now()
            var stats = collectRun(legacyRef.current, baseSeqRef.current, false)
            var receipt = buildReceipt(sessionRef.current, startedAt, endedAt, stats)
            if (hasReceiptContent(receipt)) {
              writeReceipt(sessionRef.current, receipt)
              emitReceipt(sessionRef.current, receipt)
            }
          }
        }
      }, [])

      function computeAnchor() {
        var v = viewportSize()
        var w = Math.min(DOCK_W, Math.max(200, v.vw - 2 * DOCK_M))
        var rect = null
        try {
          if (capRef.current && typeof capRef.current.getBoundingClientRect === 'function') rect = capRef.current.getBoundingClientRect()
        } catch (error) { /* fall through */ }
        var left
        var top
        if (rect && rect.width) {
          left = Math.round(rect.right - w)
          top = Math.round(rect.bottom + 8)
        } else {
          left = v.vw - w - 24
          top = 64
        }
        left = Math.min(Math.max(DOCK_M, left), Math.max(DOCK_M, v.vw - w - DOCK_M))
        top = Math.min(Math.max(DOCK_M, top), Math.max(DOCK_M, v.vh - 160))
        return { left: left, top: top }
      }

      var resetDock = function () {
        dragRef.current = null
        setDragging(false)
        posRef.current = null
        setPos(null)
        writeDockPos(null)
        var next = computeAnchor()
        anchorRef.current = next
        setAnchor(next)
      }

      var toggleOpen = function () {
        if (!running) return
        if (open) {
          setOpen(false)
          return
        }
        var v = viewportSize()
        var w = Math.min(DOCK_W, Math.max(200, v.vw - 2 * DOCK_M))
        if (posRef.current) {
          var clamped = clampDock(posRef.current.x, posRef.current.y, w, DOCK_H)
          posRef.current = clamped
          setPos(clamped)
        } else {
          var next = computeAnchor()
          anchorRef.current = next
          setAnchor(next)
        }
        setOpen(true)
      }

      // Keep the popover on screen / under the capsule while it is open.
      useEffect(function () {
        if (!open || !running) return undefined
        var update = function () {
          if (posRef.current) {
            var current = posRef.current
            var next = clampDock(current.x, current.y, DOCK_W, DOCK_H)
            if (next.x !== current.x || next.y !== current.y) {
              posRef.current = next
              setPos(next)
            }
            return
          }
          var anchorNext = computeAnchor()
          var previous = anchorRef.current
          if (!previous || previous.left !== anchorNext.left || previous.top !== anchorNext.top) {
            anchorRef.current = anchorNext
            setAnchor(anchorNext)
          }
        }
        update()
        window.addEventListener('resize', update)
        return function () { window.removeEventListener('resize', update) }
      }, [open, running, pos])

      // Escape closes; a mousedown outside both the popover and the capsule
      // closes. Listening on window keeps this working for the portal.
      useEffect(function () {
        if (!open || !running) return undefined
        var onKey = function (event) {
          if (event.key !== 'Escape') return
          if (typeof event.preventDefault === 'function') event.preventDefault()
          setOpen(false)
          try {
            if (capRef.current && typeof capRef.current.focus === 'function') capRef.current.focus()
          } catch (error) { /* ignore */ }
        }
        var onDown = function (event) {
          var target = event.target
          if (popRef.current && target && (target === popRef.current || (typeof popRef.current.contains === 'function' && popRef.current.contains(target)))) return
          if (capRef.current && target && (target === capRef.current || (typeof capRef.current.contains === 'function' && capRef.current.contains(target)))) return
          setOpen(false)
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('mousedown', onDown)
        return function () {
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('mousedown', onDown)
        }
      }, [open, running])

      // Drag: live follow while moving, snap to nearest edge / corner on release.
      useEffect(function () {
        if (!dragging) return undefined
        var onMove = function (event) {
          var d = dragRef.current
          if (!d) return
          var dx = (typeof event.clientX === 'number' ? event.clientX : d.startX) - d.startX
          var dy = (typeof event.clientY === 'number' ? event.clientY : d.startY) - d.startY
          var next = clampDock(d.originX + dx, d.originY + dy, d.w, d.h)
          posRef.current = next
          setPos(next)
        }
        var onUp = function () {
          var d = dragRef.current
          dragRef.current = null
          setDragging(false)
          if (!d) return
          var current = posRef.current || { x: d.originX, y: d.originY }
          var target = snapDock(current.x, current.y, d.w, d.h)
          posRef.current = target
          setPos(target)
          writeDockPos(target)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
        return function () {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
        }
      }, [dragging])

      var onHeadMouseDown = function (event) {
        if (event.button !== undefined && event.button !== 0) return
        var target = event.target
        if (target && typeof target.closest === 'function' && target.closest('button')) return
        if (typeof event.preventDefault === 'function') event.preventDefault()
        var rect = null
        try {
          if (popRef.current && typeof popRef.current.getBoundingClientRect === 'function') rect = popRef.current.getBoundingClientRect()
        } catch (error) { /* fall through */ }
        var origin = posRef.current || computeAnchor()
        anchorRef.current = origin
        dragRef.current = {
          startX: typeof event.clientX === 'number' ? event.clientX : 0,
          startY: typeof event.clientY === 'number' ? event.clientY : 0,
          originX: origin.x !== undefined ? origin.x : origin.left,
          originY: origin.y !== undefined ? origin.y : origin.top,
          w: rect && rect.width ? rect.width : DOCK_W,
          h: rect && rect.height ? rect.height : DOCK_H,
        }
        setDragging(true)
      }

      if (!running && !done) return null

      var elapsedMs = running ? (startRef.current ? Math.max(0, now - startRef.current) : 0) : done.durationMs
      var elapsedShort = formatDurationShort(elapsedMs)
      var elapsedLong = formatDurationLong(t, elapsedMs)
      var capAria = running ? t('dockAriaBusy', { time: elapsedLong }) : t('dockAriaDone', { time: elapsedLong })

      var capsule
      if (running) {
        capsule = h(
          'button',
          {
            ref: capRef,
            type: 'button',
            className: 'dsh-sp-cap is-running' + (open ? ' is-open' : ''),
            'data-dsh-scratchpad-task-dock': 'running',
            'aria-haspopup': 'dialog',
            'aria-expanded': open ? 'true' : 'false',
            'aria-label': capAria,
            title: capAria,
            onClick: toggleOpen,
          },
          h('span', { className: 'dsh-sp-cap-dot', 'aria-hidden': true }),
          h('span', { className: 'dsh-sp-cap-label' }, t('dockBusy')),
          h('span', { className: 'dsh-sp-cap-time', 'aria-hidden': true }, elapsedShort),
        )
      } else {
        capsule = h(
          'span',
          {
            className: 'dsh-sp-cap is-done',
            role: 'status',
            'aria-live': 'polite',
            'data-dsh-scratchpad-task-dock': 'done',
            'aria-label': capAria,
          },
          h('span', { className: 'dsh-sp-cap-check', 'aria-hidden': true }, h(CheckIcon)),
          h('span', { className: 'dsh-sp-cap-label' }, t('dockDone')),
          h('span', { className: 'dsh-sp-cap-time', 'aria-hidden': true }, elapsedShort),
        )
      }

      var popover = null
      if (running && open && typeof document !== 'undefined' && typeof document.createElement === 'function' && reactDom && typeof reactDom.createPortal === 'function') {
        var v = viewportSize()
        var popWidth = Math.min(DOCK_W, Math.max(200, v.vw - 2 * DOCK_M))
        var popLeft = pos ? pos.x : anchor.left
        var popTop = pos ? pos.y : anchor.top
        var live = collectRun(legacy, baseSeqRef.current, true)
        var tiles = [
          { key: 'elapsed', value: elapsedShort, label: t('dockStatElapsed') },
          { key: 'steps', value: String(live.steps), label: t('dockStatSteps') },
          { key: 'calls', value: String(live.calls), label: t('dockStatCalls') },
          { key: 'chars', value: formatChars(live.chars), label: t('dockStatChars') },
        ]
        var pop = h(
          'div',
          {
            ref: popRef,
            className: 'dsh-sp-pop' + (dragging ? ' is-dragging' : ''),
            role: 'dialog',
            'aria-label': t('dockLabel'),
            'data-dsh-scratchpad-task-dock-pop': '',
            'data-dock-x': String(popLeft),
            'data-dock-y': String(popTop),
            style: { left: popLeft + 'px', top: popTop + 'px', width: popWidth + 'px' },
          },
          h(
            'div',
            {
              className: 'dsh-sp-pop-head',
              title: t('dockDragHint'),
              onMouseDown: onHeadMouseDown,
              onDoubleClick: resetDock,
            },
            h('span', { className: 'dsh-sp-pop-grip', 'aria-hidden': true }, h(GripIcon)),
            h('span', { className: 'dsh-sp-pop-badge', 'aria-hidden': true }, h(SparkIcon)),
            h('span', { className: 'dsh-sp-pop-title' }, t('dockTitle')),
            h('span', { className: 'dsh-sp-pop-spacer' }),
            pos
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-sp-pop-ico',
                    title: t('dockResetTitle'),
                    'aria-label': t('dockReset'),
                    onClick: resetDock,
                  },
                  h(LocateIcon),
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-sp-pop-ico',
                title: t('dockClose'),
                'aria-label': t('dockClose'),
                onClick: function () { setOpen(false) },
              },
              h(XIcon),
            ),
          ),
          h(
            'div',
            { className: 'dsh-sp-pop-body' },
            h(
              'div',
              { className: 'dsh-sp-pop-stats' },
              tiles.map(function (tile) {
                return h(
                  'div',
                  { className: 'dsh-sp-pop-stat', key: tile.key, 'data-stat': tile.key },
                  h('span', { className: 'dsh-sp-pop-stat-v' }, tile.value),
                  h('span', { className: 'dsh-sp-pop-stat-l' }, tile.label),
                )
              }),
            ),
            h(
              'p',
              { className: 'dsh-sp-pop-hint' },
              h('span', { className: 'dsh-sp-pop-hint-dot', 'aria-hidden': true }),
              h('span', null, t('dockHint')),
            ),
          ),
          pos ? h('div', { className: 'dsh-sp-pop-foot' }, t('dockDragHint')) : null,
        )
        popover = reactDom.createPortal(pop, document.body)
      }

      return h(
        'span',
        { className: 'dsh-sp-dockwrap', 'data-dsh-scratchpad-task-dock-wrap': '' },
        h('style', { 'data-plugin': 'dsh-scratchpad-task' }, DOCK_CSS),
        capsule,
        popover,
      )
    }

    /**
     * 收工小票 — the work slip left at the top of the scratchpad sheet after a
     * run. DSH's own status line only lives while the run is active; this is
     * the record the scratchpad keeps for you. 记到便签 appends a compact work
     * log to the end of the note; 撤销 removes it; 忽略 / × dismisses the slip.
     */
    function Receipt(props) {
      var t = props.t
      var receipt = props.receipt
      var logged = receipt.appendedAt > 0
      var when = receipt.endedAt || receipt.startedAt
      var chips = []
      if (receipt.steps > 0) chips.push(t(receipt.steps === 1 ? 'receiptStepsOne' : 'receiptStepsMany', { n: receipt.steps }))
      if (receipt.calls > 0) chips.push(t(receipt.calls === 1 ? 'receiptCallsOne' : 'receiptCallsMany', { n: receipt.calls }))
      if (receipt.chars > 0) chips.push(t(receipt.chars === 1 ? 'receiptCharsOne' : 'receiptCharsMany', { n: receipt.chars }))

      var lines = []
      if (receipt.readFiles.length > 0) lines.push({ key: 'read', icon: h(FileIcon), label: t('receiptRead', { n: receipt.readFiles.length }), names: receipt.readFiles.join(t('listSep')) })
      if (receipt.changedFiles.length > 0) lines.push({ key: 'changed', icon: h(EditIcon), label: t('receiptChanged', { n: receipt.changedFiles.length }), names: receipt.changedFiles.join(t('listSep')) })
      if (receipt.commands.length > 0) lines.push({ key: 'commands', icon: h(TerminalIcon), label: t('receiptCommands', { n: receipt.commands.length }), names: '' })
      if (receipt.web > 0) lines.push({ key: 'web', icon: h(GlobeIcon), label: t('receiptWeb', { n: receipt.web }), names: '' })
      if (receipt.searches > 0) lines.push({ key: 'searches', icon: h(SearchIcon), label: t('receiptSearches', { n: receipt.searches }), names: '' })
      if (receipt.other > 0) lines.push({ key: 'other', icon: h(MoreIcon), label: t('receiptOther', { n: receipt.other }), names: '' })
      if (receipt.errors > 0) lines.push({ key: 'errors', icon: h(AlertIcon), label: t('receiptErrors', { n: receipt.errors }), names: '', error: true })

      var actions
      if (logged) {
        actions = [
          h('span', { className: 'dsh-sp-rc-logged', role: 'status', key: 'logged' }, h(CheckIcon), t('receiptLogged')),
          h(
            'button',
            { type: 'button', className: 'dsh-sp-rc-btn is-ghost', key: 'undo', title: t('receiptUndoTitle'), onClick: props.onUndo },
            t('receiptUndo'),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-sp-rc-btn is-ico', key: 'close', title: t('receiptDismiss'), 'aria-label': t('receiptDismiss'), onClick: props.onDismiss },
            h(XIcon),
          ),
        ]
      } else {
        actions = [
          h(
            'button',
            { type: 'button', className: 'dsh-sp-rc-btn is-primary', key: 'log', title: t('receiptLogTitle'), onClick: props.onLog },
            h(PlusIcon),
            t('receiptLog'),
          ),
          h(
            'button',
            { type: 'button', className: 'dsh-sp-rc-btn is-ghost', key: 'ignore', onClick: props.onDismiss },
            t('receiptIgnore'),
          ),
        ]
      }

      return h(
        'section',
        {
          className: 'dsh-sp-receipt',
          'data-dsh-scratchpad-receipt': '',
          'data-state': logged ? 'logged' : 'pending',
          'aria-label': t('receiptTitle'),
        },
        h(
          'div',
          { className: 'dsh-sp-rc-head' },
          h('span', { className: 'dsh-sp-rc-stamp', 'aria-hidden': true }, h(ReceiptIcon)),
          h(
            'div',
            { className: 'dsh-sp-rc-headtext' },
            h('span', { className: 'dsh-sp-rc-title' }, t('receiptTitle')),
            h('span', { className: 'dsh-sp-rc-date' }, t('receiptMeta', { date: formatDay(when, t) })),
          ),
        ),
        h(
          'div',
          { className: 'dsh-sp-rc-hero' },
          h('div', { className: 'dsh-sp-rc-duration' }, formatDurationLong(t, receipt.durationMs)),
          chips.length > 0 ? h('div', { className: 'dsh-sp-rc-chips' }, chips.map(function (text, index) {
            return h('span', { className: 'dsh-sp-rc-chip', key: String(index) }, text)
          })) : null,
        ),
        h('div', { className: 'dsh-sp-rc-perf', 'aria-hidden': true }),
        lines.length > 0
          ? h(
              'ul',
              { className: 'dsh-sp-rc-lines' },
              lines.map(function (line) {
                return h(
                  'li',
                  { className: 'dsh-sp-rc-line' + (line.error ? ' is-error' : ''), key: line.key },
                  h('span', { className: 'dsh-sp-rc-line-ico', 'aria-hidden': true }, line.icon),
                  h('span', { className: 'dsh-sp-rc-line-label' }, line.label),
                  line.names ? h('span', { className: 'dsh-sp-rc-line-names', title: line.names }, line.names) : null,
                )
              }),
            )
          : h('p', { className: 'dsh-sp-rc-quiet' }, t('receiptQuiet')),
        h('div', { className: 'dsh-sp-rc-actions' }, actions),
      )
    }

    // ------------------------------------------------------------ component --


    /**
     * One note, keyed by session so switching sessions remounts it with the
     * right draft. `props.t` is the framework locale seat; the hooks arrive as
     * standard slot props.
     */
    function Note(props) {
      var t = props.t
      var sessionId = props.sessionId
      var inputActions = props.inputActions
      var info = props.useTabInfo ? props.useTabInfo() : null
      var visible = !!(info && info.tab && info.tab.visible !== false)
      var composerDraft = typeof props.useInput === 'function'
        ? props.useInput(function (state) { return state && state.draft })
        : undefined

      var initial = useState(function () { return readEntry(sessionId) })[0]
      var textState = useState(initial.text)
      var text = textState[0]
      var setText = textState[1]
      var savedState = useState(initial.text)
      var savedText = savedState[0]
      var setSavedText = savedState[1]
      var timeState = useState(initial.updatedAt)
      var savedAt = timeState[0]
      var setSavedAt = timeState[1]
      var okState = useState(true)
      var storageOk = okState[0]
      var setStorageOk = okState[1]
      var copiedState = useState(false)
      var copied = copiedState[0]
      var setCopied = copiedState[1]
      var insertedState = useState(false)
      var inserted = insertedState[0]
      var setInserted = insertedState[1]
      var confirmState = useState(false)
      var confirming = confirmState[0]
      var setConfirming = confirmState[1]
      var todosState = useState(function () { return initial.todos })
      var todos = todosState[0]
      var setTodos = todosState[1]
      var editingState = useState(null)
      var editingId = editingState[0]
      var setEditingId = editingState[1]
      var editingTextState = useState('')
      var editingText = editingTextState[0]
      var setEditingText = editingTextState[1]
      var todoDraftState = useState('')
      var todoDraft = todoDraftState[0]
      var setTodoDraft = todoDraftState[1]
      var receiptState = useState(function () { return readReceipt(sessionId) })
      var receipt = receiptState[0]
      var setReceipt = receiptState[1]
      var receiptRef = useRef(receipt)
      receiptRef.current = receipt
      var savedHandoffState = useState(function () { return readLastHandoff() })
      var savedHandoff = savedHandoffState[0]
      var setSavedHandoff = savedHandoffState[1]
      var handoffState = useState(null)
      var handoff = handoffState[0]
      var setHandoff = handoffState[1]
      var handoffCopiedState = useState(false)
      var handoffCopied = handoffCopiedState[0]
      var setHandoffCopied = handoffCopiedState[1]
      var handoffInsertedState = useState(false)
      var handoffInserted = handoffInsertedState[0]
      var setHandoffInserted = handoffInsertedState[1]

      var taRef = useRef(null)
      var textRef = useRef(text)
      textRef.current = text
      var savedRef = useRef(savedText)
      savedRef.current = savedText
      var todosRef = useRef(todos)
      todosRef.current = todos
      var timers = useRef({})

      // One write path for both the note and its to-dos: localStorage is the
      // source of truth, the host route is a mirror for the agent's tool.
      var persist = useCallback(function (value, list) {
        var now = Date.now()
        var nextTodos = Array.isArray(list) ? list : []
        var ok = writeEntry(sessionId, value, now, nextTodos)
        setStorageOk(ok)
        if (ok) {
          savedRef.current = value
          setSavedText(value)
          setSavedAt(now)
          syncHostState(sessionId, value, nextTodos)
        }
        return ok
      }, [sessionId])

      // Keep the host mirror in step whenever the tab becomes active again
      // (e.g. after an app restart, when the host may have lost its copy).
      useEffect(function () {
        if (visible) syncHostState(sessionId, textRef.current, todosRef.current)
      }, [sessionId, visible])

      // Work slips are written by the header capsule (another slot occupant)
      // through the module-level receipt store; follow it for this session.
      useEffect(function () {
        return subscribeReceipt(sessionId, function (next) {
          receiptRef.current = next
          setReceipt(next)
        })
      }, [sessionId])

      // Debounced save while typing.
      useEffect(function () {
        if (text === savedRef.current) return undefined
        var handle = setTimeout(function () { persist(textRef.current, todosRef.current) }, SAVE_DELAY)
        timers.current.save = handle
        return function () {
          clearTimeout(handle)
          if (timers.current.save === handle) timers.current.save = undefined
        }
      }, [text, persist])

      // Flush an unsaved tail when the note unmounts (tab closed, session switched).
      useEffect(function () {
        return function () {
          if (textRef.current !== savedRef.current) {
            writeEntry(sessionId, textRef.current, Date.now(), todosRef.current)
          }
        }
      }, [sessionId])

      // Clear pending feedback timers on unmount.
      useEffect(function () {
        return function () {
          var pending = timers.current
          ;['save', 'copied', 'inserted', 'confirm', 'handoffCopied', 'handoffInserted'].forEach(function (name) {
            if (pending[name]) clearTimeout(pending[name])
          })
        }
      }, [])

      // Focus the editor whenever the tab becomes the visible one.
      useEffect(function () {
        if (!visible) return undefined
        var handle = setTimeout(function () {
          var el = taRef.current
          if (el && document.activeElement !== el) {
            try { el.focus({ preventScroll: true }) } catch (error) { el.focus() }
          }
        }, 80)
        return function () { clearTimeout(handle) }
      }, [visible])

      var clearTimer = function (name) {
        if (timers.current[name]) clearTimeout(timers.current[name])
        timers.current[name] = undefined
      }

      var flash = function (name, setter) {
        setter(true)
        clearTimer(name)
        timers.current[name] = setTimeout(function () { setter(false) }, FLASH_MS)
      }

      var flush = function () {
        clearTimer('save')
        if (textRef.current !== savedRef.current) persist(textRef.current)
      }

      var copy = function () {
        var value = textRef.current
        if (value === '') return
        var done = function () { flash('copied', setCopied) }
        var fallback = function () {
          try {
            var el = taRef.current
            if (!el) return
            var start = el.selectionStart
            var end = el.selectionEnd
            el.focus()
            el.select()
            var ok = document.execCommand('copy')
            try { el.setSelectionRange(start, end) } catch (error) { /* ignore */ }
            if (ok) done()
          } catch (error) { /* nothing else to try */ }
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(value).then(done, fallback)
            return
          }
        } catch (error) { /* fall through */ }
        fallback()
      }

      var insert = function () {
        var value = textRef.current
        if (value.trim() === '' || !inputActions || typeof inputActions.setDraft !== 'function') return
        var existing = typeof composerDraft === 'string' ? composerDraft : ''
        var next = existing.trim() === '' ? value : existing.replace(/\s+$/, '') + '\n\n' + value
        try {
          inputActions.setDraft(next)
          flash('inserted', setInserted)
        } catch (error) { /* composer refused; keep the note untouched */ }
      }

      var askClear = function () {
        setConfirming(true)
        clearTimer('confirm')
        timers.current.confirm = setTimeout(function () { setConfirming(false) }, CONFIRM_MS)
      }

      var clear = function () {
        clearTimer('confirm')
        setConfirming(false)
        clearTimer('save')
        setText('')
        persist('', todosRef.current)
        var el = taRef.current
        if (el) {
          try { el.focus({ preventScroll: true }) } catch (error) { el.focus() }
        }
      }

      // ---- to-do list actions -------------------------------------------------

      var saveTodos = function (next, nextText) {
        setTodos(next)
        todosRef.current = next
        persist(typeof nextText === 'string' ? nextText : textRef.current, next)
      }

      var toggleTodo = function (id) {
        var next = todosRef.current.map(function (item) {
          return item.id === id ? { id: item.id, text: item.text, done: !item.done } : item
        })
        saveTodos(next)
      }

      var deleteTodo = function (id) {
        if (editingId === id) {
          setEditingId(null)
          setEditingText('')
        }
        saveTodos(todosRef.current.filter(function (item) { return item.id !== id }))
      }

      var addTodo = function () {
        var value = cleanText(todoDraft).slice(0, 200)
        if (value === '') return
        if (todosRef.current.length >= 300) return
        saveTodos(todosRef.current.concat([{ id: makeTodoId(), text: value, done: false }]))
        setTodoDraft('')
      }

      var onTodoDraftKeyDown = function (event) {
        if (event.key !== 'Enter') return
        if (event.nativeEvent && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) return
        event.preventDefault()
        addTodo()
      }

      var startEdit = function (item) {
        setEditingId(item.id)
        setEditingText(item.text)
      }

      var cancelEdit = function () {
        setEditingId(null)
        setEditingText('')
      }

      var commitEdit = function () {
        if (editingId === null) return
        var id = editingId
        var nextText = cleanText(editingText).slice(0, 200)
        var previous = todosRef.current
        var next = previous
        if (nextText === '') {
          next = previous.filter(function (item) { return item.id !== id })
        } else {
          var changed = false
          next = previous.map(function (item) {
            if (item.id !== id || item.text === nextText) return item
            changed = true
            return { id: item.id, text: nextText, done: item.done }
          })
          if (!changed) next = previous
        }
        setEditingId(null)
        setEditingText('')
        if (next !== previous) saveTodos(next)
      }

      var onEditKeyDown = function (event) {
        if (event.key === 'Enter') {
          if (event.nativeEvent && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) return
          event.preventDefault()
          commitEdit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          cancelEdit()
        }
      }

      var onKeyDown = function (event) {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault()
          insert()
          return
        }
        if (event.key === 'Escape' && confirming) {
          event.preventDefault()
          clearTimer('confirm')
          setConfirming(false)
        }
      }

      var statusText
      var dotState = ''
      if (!storageOk) {
        statusText = t('storageUnavailable')
        dotState = ' is-warn'
      } else if (text === '') {
        statusText = t('hint')
      } else if (text !== savedText) {
        statusText = t('saving')
        dotState = ' is-saving'
      } else if (savedAt) {
        statusText = t('savedAt', { time: formatTime(savedAt) })
        dotState = ' is-saved'
      } else {
        statusText = t('saved')
        dotState = ' is-saved'
      }
      var statusClass = 'dsh-sp-status' + (storageOk ? '' : ' dsh-sp-warn')
      var canInsert = text.trim() !== '' && !!inputActions && typeof inputActions.setDraft === 'function'
      var clearLabel = confirming ? t('clearConfirm') : t('clear')

      var doneCount = 0
      for (var ti = 0; ti < todos.length; ti++) {
        if (todos[ti].done) doneCount++
      }
      var todoTotal = todos.length
      var allDone = todoTotal > 0 && doneCount === todoTotal
      var handoffReady = text.trim() !== '' || todoTotal > 0 || receiptHasContent(receipt)
      var showResume = !!savedHandoff && savedHandoff.fromSessionId !== sessionId && text.trim() === '' && todoTotal === 0 && !receiptHasContent(receipt)
      var todosSection = h(
        'div',
        { className: 'dsh-sp-todos', 'data-dsh-scratchpad-todos': '' },
        h(
          'div',
          { className: 'dsh-sp-todos-head' },
          h('span', { className: 'dsh-sp-todos-title' }, h(TodoIcon), t('todoTitle')),
          allDone
            ? h('span', { className: 'dsh-sp-todos-all', role: 'status' }, h(CheckIcon), t('todoAllDone'))
            : h('span', { className: 'dsh-sp-todos-count', 'aria-label': String(doneCount) + '/' + String(todoTotal) }, String(doneCount) + '/' + String(todoTotal)),
        ),
        todoTotal === 0
          ? h('div', { className: 'dsh-sp-todos-empty' }, t('todoEmpty'))
          : h(
              'div',
              { className: 'dsh-sp-todos-list', role: 'list' },
              todos.map(function (item) {
                var editing = editingId === item.id
                return h(
                  'div',
                  {
                    key: item.id,
                    className: 'dsh-sp-todo' + (item.done ? ' is-done' : ''),
                    role: 'listitem',
                    'data-todo-id': item.id,
                  },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-sp-todo-check' + (item.done ? ' is-done' : ''),
                      role: 'checkbox',
                      'aria-checked': item.done,
                      'aria-label': t('todoToggle', { text: item.text }),
                      title: t('todoToggle', { text: item.text }),
                      onClick: function () { toggleTodo(item.id) },
                    },
                    item.done ? h(CheckIcon) : null,
                  ),
                  h(
                    'div',
                    { className: 'dsh-sp-todo-main' },
                    editing
                      ? h('input', {
                          type: 'text',
                          className: 'dsh-sp-todo-edit',
                          value: editingText,
                          maxLength: 200,
                          autoFocus: true,
                          spellCheck: false,
                          'aria-label': t('todoEditLabel', { text: item.text }),
                          onChange: function (event) { setEditingText(event.target.value) },
                          onBlur: commitEdit,
                          onKeyDown: onEditKeyDown,
                        })
                      : h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-sp-todo-text',
                            title: item.text,
                            onClick: function () { toggleTodo(item.id) },
                            onDoubleClick: function () { startEdit(item) },
                          },
                          item.text,
                        ),
                  ),
                  editing
                    ? null
                    : h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-sp-todo-editbtn',
                          title: t('todoEditTitle'),
                          'aria-label': t('todoEditLabel', { text: item.text }),
                          onClick: function () { startEdit(item) },
                        },
                        h(EditIcon),
                      ),
                  editing
                    ? null
                    : h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-sp-todo-del',
                          title: t('todoDelete', { text: item.text }),
                          'aria-label': t('todoDelete', { text: item.text }),
                          onClick: function () { deleteTodo(item.id) },
                        },
                        h(XIcon),
                      ),
                )
              }),
            ),
        h(
          'div',
          { className: 'dsh-sp-todo-add' },
          h('span', { className: 'dsh-sp-todo-add-icon', 'aria-hidden': true }, h(PlusIcon)),
          h('input', {
            type: 'text',
            className: 'dsh-sp-todo-input',
            value: todoDraft,
            placeholder: t('todoPlaceholder'),
            'aria-label': t('todoAdd'),
            maxLength: 200,
            spellCheck: false,
            autoComplete: 'off',
            onChange: function (event) { setTodoDraft(event.target.value) },
            onKeyDown: onTodoDraftKeyDown,
          }),
          todoDraft.trim() !== ''
            ? h(
                'button',
                { type: 'button', className: 'dsh-sp-todo-addbtn', onClick: addTodo, 'aria-label': t('todoAdd') },
                t('todoAddBtn'),
              )
            : null,
        ),
      )

      // ---- 收工小票 actions ------------------------------------------------
      // 记到便签 appends a compact work log to the end of the note (undoable);
      // 撤销 removes it and puts the slip back into its pending state; 忽略 / ×
      // dismisses the slip without touching the note.
      var logReceipt = function () {
        var current = receiptRef.current
        if (!current) return
        var before = textRef.current
        var block = receiptLogBlock(current, t)
        var next = before === '' ? block : before.replace(/\s+$/, '') + '\n\n' + block
        clearTimer('save')
        textRef.current = next
        setText(next)
        persist(next, todosRef.current)
        var updated = cloneReceipt(current)
        updated.appendedAt = Date.now()
        updated.appendedText = block
        updated.beforeText = before
        receiptRef.current = updated
        setReceipt(updated)
        writeReceipt(sessionId, updated)
        emitReceipt(sessionId, updated)
      }

      var undoReceipt = function () {
        var current = receiptRef.current
        if (!current || !current.appendedText) return
        var block = current.appendedText
        var nowText = textRef.current
        var expected = current.beforeText === '' ? block : current.beforeText.replace(/\s+$/, '') + '\n\n' + block
        var restored = nowText
        if (nowText === expected) {
          restored = current.beforeText
        } else {
          var at = nowText.lastIndexOf(block)
          if (at >= 0) restored = (nowText.slice(0, at) + nowText.slice(at + block.length)).replace(/\s+$/, '')
        }
        clearTimer('save')
        textRef.current = restored
        setText(restored)
        persist(restored, todosRef.current)
        var updated = cloneReceipt(current)
        updated.appendedAt = 0
        updated.appendedText = ''
        updated.beforeText = ''
        receiptRef.current = updated
        setReceipt(updated)
        writeReceipt(sessionId, updated)
        emitReceipt(sessionId, updated)
      }

      var dismissReceipt = function () {
        clearReceiptStorage(sessionId)
        receiptRef.current = null
        setReceipt(null)
        emitReceipt(sessionId, null)
      }

      // ---- 交接单 actions ----------------------------------------------------
      // A handoff packs the open to-dos, the latest work slip and the note into
      // one readable block. Opening it remembers it as "last session's handoff",
      // which the next new session offers to bring back in.

      var handoffCurrent = function () {
        var currentReceipt = receiptRef.current
        return buildHandoff(textRef.current, todosRef.current, receiptHasContent(currentReceipt) ? currentReceipt : null, t)
      }

      var stopHandoffFlash = function () {
        clearTimer('handoffCopied')
        clearTimer('handoffInserted')
        setHandoffCopied(false)
        setHandoffInserted(false)
      }

      var openHandoff = function () {
        if (!handoffReady) return
        var value = handoffCurrent()
        if (value.trim() === '') return
        var saved = saveLastHandoff({ text: value, fromSessionId: sessionId, savedAt: Date.now() })
        if (saved) setSavedHandoff(saved)
        stopHandoffFlash()
        setHandoff({ text: value, source: 'current' })
      }

      var openSavedHandoff = function () {
        if (!savedHandoff || savedHandoff.text.trim() === '') return
        stopHandoffFlash()
        setHandoff({ text: savedHandoff.text, source: 'saved' })
      }

      var closeHandoff = function () {
        stopHandoffFlash()
        setHandoff(null)
      }

      var dismissSavedHandoff = function () {
        clearLastHandoff()
        setSavedHandoff(null)
      }

      var copyHandoff = function () {
        var value = handoff && typeof handoff.text === 'string' && handoff.text !== '' ? handoff.text : handoffCurrent()
        if (value.trim() === '') return
        var done = function () { flash('handoffCopied', setHandoffCopied) }
        var fallback = function () {
          try {
            if (typeof document.createElement !== 'function' || !document.body || typeof document.body.appendChild !== 'function') return
            var area = document.createElement('textarea')
            area.value = value
            area.setAttribute('readonly', '')
            area.style.position = 'fixed'
            area.style.top = '-1000px'
            area.style.opacity = '0'
            document.body.appendChild(area)
            if (typeof area.select === 'function') area.select()
            var ok = typeof document.execCommand === 'function' && document.execCommand('copy')
            if (typeof document.body.removeChild === 'function') document.body.removeChild(area)
            if (ok) done()
          } catch (error) { /* nothing else to try */ }
        }
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            var result = navigator.clipboard.writeText(value)
            if (result && typeof result.then === 'function') {
              result.then(done, fallback)
              return
            }
          }
        } catch (error) { /* fall through */ }
        fallback()
      }

      var insertHandoff = function () {
        var value = handoff && typeof handoff.text === 'string' ? handoff.text : ''
        if (value.trim() === '' || !inputActions || typeof inputActions.setDraft !== 'function') return
        var existing = typeof composerDraft === 'string' ? composerDraft : ''
        var next = existing.trim() === '' ? value : existing.replace(/\s+$/, '') + '\n\n' + value
        try {
          inputActions.setDraft(next)
          if (handoff && handoff.source === 'saved') {
            clearLastHandoff()
            setSavedHandoff(null)
          }
          flash('handoffInserted', setHandoffInserted)
        } catch (error) { /* composer refused; keep the dialog open */ }
      }

      // Esc closes the handoff dialog (listener only while it is open).
      useEffect(function () {
        if (!handoff) return undefined
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
        var onKey = function (event) {
          if (event && event.key === 'Escape') {
            if (typeof event.preventDefault === 'function') event.preventDefault()
            closeHandoff()
          }
        }
        window.addEventListener('keydown', onKey)
        return function () { window.removeEventListener('keydown', onKey) }
      }, [handoff])

      var receiptSection = receipt
        ? h(Receipt, { t: t, receipt: receipt, onLog: logReceipt, onUndo: undoReceipt, onDismiss: dismissReceipt })
        : null

      var resumeBanner = showResume
        ? h(
            'div',
            {
              className: 'dsh-sp-resume',
              'data-dsh-scratchpad-handoff-resume': savedHandoff.fromSessionId || '',
              role: 'note',
              'aria-label': t('handoffResumeTitle'),
            },
            h('span', { className: 'dsh-sp-resume-ico', 'aria-hidden': true }, h(HandoffIcon)),
            h(
              'div',
              { className: 'dsh-sp-resume-text' },
              h('div', { className: 'dsh-sp-resume-title' }, t('handoffResumeTitle')),
              h('div', { className: 'dsh-sp-resume-sub' }, t('handoffResumeSub')),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-sp-resume-use',
                'data-dsh-scratchpad-handoff-use': '',
                'aria-label': t('handoffResumeUse'),
                onClick: openSavedHandoff,
              },
              t('handoffResumeUse'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-sp-resume-x',
                'data-dsh-scratchpad-handoff-dismiss': '',
                title: t('handoffResumeDismiss'),
                'aria-label': t('handoffResumeDismiss'),
                onClick: dismissSavedHandoff,
              },
              h(XIcon),
            ),
          )
        : null

      var handoffStrip = h(
        'div',
        { className: 'dsh-sp-handoff' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-sp-handoff-btn',
            'data-dsh-scratchpad-handoff-open': '',
            disabled: !handoffReady,
            title: handoffReady ? t('handoffOpenTitle') : t('handoffEmpty'),
            'aria-label': t('handoffOpenTitle'),
            onClick: openHandoff,
          },
          h('span', { className: 'dsh-sp-handoff-ico', 'aria-hidden': true }, h(HandoffIcon)),
          h(
            'span',
            { className: 'dsh-sp-handoff-text' },
            h('span', { className: 'dsh-sp-handoff-title' }, t('handoffButton')),
            h('span', { className: 'dsh-sp-handoff-sub' }, handoffReady ? t('handoffSub') : t('handoffEmpty')),
          ),
          h('span', { className: 'dsh-sp-handoff-go', 'aria-hidden': true }, h(ArrowRightIcon)),
        ),
      )

      var handoffModal = null
      if (handoff) {
        var modalNode = h(
          'div',
          {
            className: 'dsh-sp-ho-backdrop',
            'data-dsh-scratchpad-handoff': handoff.source,
            onClick: function (event) {
              if (event && event.target === event.currentTarget) closeHandoff()
            },
          },
          h(
            'div',
            {
              className: 'dsh-sp-ho',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('handoffTitle'),
              tabIndex: -1,
              autoFocus: true,
              onClick: function (event) { if (event && typeof event.stopPropagation === 'function') event.stopPropagation() },
            },
            h(
              'div',
              { className: 'dsh-sp-ho-head' },
              h('span', { className: 'dsh-sp-ho-badge', 'aria-hidden': true }, h(HandoffIcon)),
              h(
                'div',
                { className: 'dsh-sp-ho-heading' },
                h('div', { className: 'dsh-sp-ho-title' }, t('handoffTitle')),
                h('div', { className: 'dsh-sp-ho-sub' }, handoff.source === 'saved' ? t('handoffFromSaved') : t('handoffDialogSub')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-ho-x',
                  'data-dsh-scratchpad-handoff-close': '',
                  title: t('handoffClose'),
                  'aria-label': t('handoffClose'),
                  onClick: closeHandoff,
                },
                h(XIcon),
              ),
            ),
            h(
              'div',
              { className: 'dsh-sp-ho-preview', 'data-dsh-scratchpad-handoff-text': '', tabIndex: 0, 'aria-label': t('handoffTitle') },
              handoff.text,
            ),
            h(
              'div',
              { className: 'dsh-sp-ho-foot' },
              h('p', { className: 'dsh-sp-ho-tip' }, t('handoffTip')),
              h(
                'div',
                { className: 'dsh-sp-ho-actions' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-sp-ho-btn is-outline',
                    'data-dsh-scratchpad-handoff-copy': '',
                    title: handoffCopied ? t('handoffCopied') : t('handoffCopy'),
                    'aria-label': handoffCopied ? t('handoffCopied') : t('handoffCopy'),
                    onClick: copyHandoff,
                  },
                  handoffCopied ? h(CheckIcon) : h(CopyIcon),
                  h('span', null, handoffCopied ? t('copied') : t('handoffCopy')),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-sp-ho-btn is-primary',
                    'data-dsh-scratchpad-handoff-insert': '',
                    disabled: !canInsert || handoff.text.trim() === '',
                    title: handoffInserted ? t('handoffInserted') : canInsert ? t('handoffInsert') : t('insertHint'),
                    'aria-label': handoffInserted ? t('handoffInserted') : t('handoffInsert'),
                    onClick: insertHandoff,
                  },
                  handoffInserted ? h(CheckIcon) : h(ReturnIcon),
                  h('span', null, handoffInserted ? t('inserted') : t('handoffInsert')),
                ),
              ),
            ),
          ),
        )
        handoffModal = typeof document !== 'undefined' && document.body && reactDom && typeof reactDom.createPortal === 'function'
          ? reactDom.createPortal(modalNode, document.body)
          : modalNode
      }

      return h(
        'section',
        { className: 'dsh-sp-root', 'data-dsh-scratchpad': sessionId, 'aria-label': t('title') },
        h('style', { 'data-plugin': 'dsh-scratchpad' }, CSS),
        h(
          'div',
          { className: 'dsh-sp-card' },
          resumeBanner,
          receiptSection,
          h(
            'div',
            { className: 'dsh-sp-editor' },
            h('textarea', {
              ref: taRef,
              className: 'dsh-sp-textarea',
              value: text,
              placeholder: t('placeholder'),
              'aria-label': t('textareaLabel'),
              spellCheck: false,
              autoCapitalize: 'off',
              autoCorrect: 'off',
              onChange: function (event) { setText(event.target.value) },
              onBlur: flush,
              onKeyDown: onKeyDown,
            }),
          ),
          todosSection,
          handoffStrip,
          h(
            'div',
            { className: 'dsh-sp-bar' },
            h(
              'div',
              { className: 'dsh-sp-meta' },
              h(
                'span',
                { className: statusClass, role: 'status' },
                h('span', { className: 'dsh-sp-dot' + dotState, 'aria-hidden': true }),
                h('span', { className: 'dsh-sp-status-text' }, statusText),
              ),
              h(
                'span',
                { className: 'dsh-sp-count' + (text === '' ? ' is-empty' : '') },
                t('count', { count: text.length }),
              ),
            ),
            h(
              'div',
              { className: 'dsh-sp-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-btn dsh-sp-btn-ghost' + (confirming ? ' dsh-sp-btn-danger' : ''),
                  disabled: text === '' && !confirming,
                  title: confirming ? undefined : t('clear'),
                  'aria-label': clearLabel,
                  onClick: confirming ? clear : askClear,
                },
                h(TrashIcon),
                h('span', { className: 'dsh-sp-btn-text' }, clearLabel),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-btn dsh-sp-btn-outline',
                  disabled: text === '',
                  'aria-label': copied ? t('copied') : t('copy'),
                  onClick: copy,
                },
                copied ? h(CheckIcon) : h(CopyIcon),
                h('span', { className: 'dsh-sp-btn-text' }, copied ? t('copied') : t('copy')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-sp-btn dsh-sp-btn-primary',
                  disabled: !canInsert,
                  title: t('insertHint'),
                  'aria-label': inserted ? t('inserted') : t('insert'),
                  onClick: insert,
                },
                inserted ? h(CheckIcon) : h(ReturnIcon),
                h('span', { className: 'dsh-sp-btn-text' }, inserted ? t('inserted') : t('insert')),
              ),
            ),
          ),
          handoffModal,
        ),
      )
    }

    /** Slot body wrapper: remount the note per session and bind copy/time hooks. */
    function Body(props) {
      return h(Note, {
        key: props.sessionId || 'default',
        t: typeof props.t === 'function' ? props.t : fallbackT,
        sessionId: props.sessionId || 'default',
        inputActions: props.inputActions,
        useInput: props.useInput,
        useTabInfo: props.useTabInfo,
      })
    }

    /** Tab chip title; follows the active language through the locale seat. */
    function Title(props) {
      if (typeof props.t === 'function') return h(react.Fragment, null, props.t('title'))
      var info = props.useTabInfo ? props.useTabInfo() : null
      var captured = info && info.tab && info.tab.title
      return h(react.Fragment, null, captured || '草稿纸')
    }

    // -------------------------------------------------------- error watcher --

    /** Plain text of a rendered node, whitespace folded to one line. */
    function textOf(element) {
      if (!element) return ''
      return cleanText(element.textContent || '')
    }

    /** True when a notice carries DSH's success tone (class suffix `_success`). */
    function hasSuccessTone(root) {
      if (!root) return false
      var nodes = [root]
      if (root.querySelectorAll) {
        nodes = nodes.concat(Array.prototype.slice.call(root.querySelectorAll('[class]')))
      }
      for (var i = 0; i < nodes.length; i++) {
        var cls = nodes[i].getAttribute ? nodes[i].getAttribute('class') : ''
        if (cls && /(?:^|\s)[A-Za-z0-9_-]*_success(?:\s|$)/.test(cls)) return true
      }
      return false
    }

    /** Only errors the user can actually see on screen are worth quoting. */
    function isVisible(element) {
      if (!element || element.isConnected === false) return false
      try {
        return element.getClientRects().length > 0
      } catch (error) {
        return false
      }
    }

    /**
     * A non-success notice becomes a quoted error only when its text reads like
     * one; DSH also uses plain toasts for neutral confirmations and undo hints.
     */
    function alertBlock(element, tt) {
      if (hasSuccessTone(element)) return ''
      var text = clipText(textOf(element), ERR_BLOCK_MAX - 24)
      if (text === '' || OVERLAY_NOISE_RE.test(text) || !ERR_RE.test(text)) return ''
      return tt('errPrefix') + text
    }

    /**
     * Session-header switch that watches the page for newly shown errors and
     * appends a short quoted block to this session's composer draft.
     *
     * What it quotes (only things that appear after it starts watching):
     *   · a failed turn — the red "本轮运行失败 / 任务已停止" row, with its
     *     message and error code. Max-token warnings, tool errors and rows
     *     that were already on screen (e.g. when switching sessions) are left
     *     alone;
     *   · error notices — a freshly inserted `role="alert"` element (toasts and
     *     inline errors), or a `.failure` notice from the built-in browser
     *     (e.g. "页面加载失败…"), whose text looks like an error and is not a
     *     success banner. DSH's computer-use overlay errors are skipped;
     *   · uncaught script errors and unhandled promise rejections in the app;
     *   · error-level console messages from a page shown in DSH's built-in
     *     browser (web view guest). A page's uncaught errors usually land there
     *     as well; the watcher cannot read inside the web view itself.
     *
     * Pasting never sends anything and never overwrites existing text: the
     * block is appended after the current draft with a blank line. The same
     * block already present in the draft is not pasted twice.
     */
    function ErrorWatch(props) {
      var t = typeof props.t === 'function' ? props.t : fallbackT
      var sessionId = props.sessionId || 'default'
      var inputActions = props.inputActions
      var composerDraft = typeof props.useInput === 'function'
        ? props.useInput(function (state) { return state && state.draft })
        : undefined

      var enabledState = useState(function () { return readFlag(ERR_FLAG_KEY, true) })
      var enabled = enabledState[0]
      var setEnabled = enabledState[1]
      var flashState = useState(false)
      var flash = flashState[0]
      var setFlash = flashState[1]
      var noticeState = useState('')
      var notice = noticeState[0]
      var setNotice = noticeState[1]

      var draftRef = useRef('')
      draftRef.current = typeof composerDraft === 'string' ? composerDraft : ''
      var actionsRef = useRef(null)
      actionsRef.current = inputActions
      var enabledRef = useRef(enabled)
      enabledRef.current = enabled
      var tRef = useRef(t)
      tRef.current = t

      useEffect(function () {
        if (!enabled) return undefined
        var actions = actionsRef.current
        if (!actions || typeof actions.setDraft !== 'function') return undefined
        if (typeof MutationObserver === 'undefined' || !document.body) return undefined

        var active = true
        var seen = new WeakSet()
        var alertTexts = new WeakMap()
        var recent = {}
        // Switching sessions remounts the message list: rows that were already
        // there must never be mistaken for fresh errors.
        var quietUntil = Date.now() + ERR_QUIET_MS
        var flashTimer = null
        var noticeTimer = null
        var observer = null

        var existingRows = document.querySelectorAll('[class*="_turnErrorRow"]')
        for (var seedIndex = 0; seedIndex < existingRows.length; seedIndex++) seen.add(existingRows[seedIndex])
        var existingAlerts = document.querySelectorAll(NOTICE_SELECTOR)
        for (var alertSeed = 0; alertSeed < existingAlerts.length; alertSeed++) {
          // Remember what each notice already said at mount so only new text is quoted.
          alertTexts.set(existingAlerts[alertSeed], alertBlock(existingAlerts[alertSeed], tRef.current) || '\u0000')
        }

        function clearTimers() {
          if (flashTimer) clearTimeout(flashTimer)
          if (noticeTimer) clearTimeout(noticeTimer)
          flashTimer = null
          noticeTimer = null
        }

        function flashPasted() {
          if (!active) return
          setFlash(true)
          setNotice(tRef.current('errPasted'))
          if (flashTimer) clearTimeout(flashTimer)
          if (noticeTimer) clearTimeout(noticeTimer)
          flashTimer = setTimeout(function () { if (active) setFlash(false) }, 1200)
          noticeTimer = setTimeout(function () { if (active) setNotice('') }, 3200)
        }

        function appendError(block) {
          if (!active) return false
          block = String(block || '').replace(/[ \t]+$/gm, '').trim()
          if (block === '') return false
          if (block.length > ERR_BLOCK_MAX) block = block.slice(0, ERR_BLOCK_MAX - 1) + '…'
          var now = Date.now()
          if (recent[block] !== undefined && now - recent[block] < ERR_DEDUPE_MS) return false
          var current = draftRef.current || ''
          if (current.indexOf(block) !== -1) {
            recent[block] = now
            return false
          }
          if (current.length > ERR_DRAFT_MAX) return false
          var next = current.trim() === '' ? block + '\n' : current.replace(/\s+$/, '') + '\n\n' + block + '\n'
          draftRef.current = next
          try {
            actions.setDraft(next)
          } catch (error) {
            draftRef.current = current
            return false
          }
          recent[block] = now
          flashPasted()
          return true
        }

        /** Quote one of DSH's chat turn-error rows (title, message, code). */
        function turnErrorBlock(row) {
          var titleEl = row.querySelector('[class*="_turnErrorTitle"]')
          if (!titleEl) return ''
          var tt = tRef.current
          var title = clipText(textOf(titleEl), 90)
          if (title === '') return ''
          var line = tt('errPrefix') + title
          var messageEl = row.querySelector('[class*="_turnErrorMessage"]')
          var message = messageEl ? clipText(textOf(messageEl), 760) : ''
          if (message !== '') line += tt('errColon') + message
          var codeEl = row.querySelector('[class*="_turnErrorCode"]')
          var code = codeEl ? clipText(textOf(codeEl), 80) : ''
          if (code !== '') line += tt('errCode', { code: code })
          return line
        }

        function considerRow(row) {
          if (!row || seen.has(row)) return
          seen.add(row)
          if (!isVisible(row)) return
          var block = turnErrorBlock(row)
          if (block !== '') appendError(block)
        }

        function considerAlert(element) {
          if (!element) return
          if (!isVisible(element)) return
          var block = alertBlock(element, tRef.current)
          if (block === '') return
          if (alertTexts.get(element) === block) return
          alertTexts.set(element, block)
          appendError(block)
        }

        /**
         * Look at one freshly inserted element (and an existing row / alert it
         * landed inside, in case content was filled in after the container).
         */
        function scan(node) {
          if (!node || node.nodeType !== 1) return
          var fresh = Date.now() >= quietUntil

          var rows = []
          if (node.matches && node.matches('[class*="_turnErrorRow"]')) {
            rows.push(node)
          } else {
            var hostRow = node.closest ? node.closest('[class*="_turnErrorRow"]') : null
            if (hostRow) rows.push(hostRow)
          }
          if (node.querySelectorAll) {
            var innerRows = node.querySelectorAll('[class*="_turnErrorRow"]')
            for (var i = 0; i < innerRows.length; i++) {
              if (rows.indexOf(innerRows[i]) === -1) rows.push(innerRows[i])
            }
          }
          for (var r = 0; r < rows.length; r++) {
            if (seen.has(rows[r])) continue
            if (!fresh) {
              seen.add(rows[r])
              continue
            }
            considerRow(rows[r])
          }

          var alerts = []
          if (node.matches && node.matches(NOTICE_SELECTOR)) {
            alerts.push(node)
          } else {
            var hostAlert = node.closest ? node.closest(NOTICE_SELECTOR) : null
            if (hostAlert) alerts.push(hostAlert)
          }
          if (node.querySelectorAll) {
            var innerAlerts = node.querySelectorAll(NOTICE_SELECTOR)
            for (var j = 0; j < innerAlerts.length; j++) {
              if (alerts.indexOf(innerAlerts[j]) === -1) alerts.push(innerAlerts[j])
            }
          }
          for (var a = 0; a < alerts.length; a++) {
            if (fresh) considerAlert(alerts[a])
          }
        }

        function describeReason(reason) {
          if (reason && typeof reason === 'object') {
            var message = reason.message || reason.reason || ''
            if (!message && typeof reason.stack === 'string') message = reason.stack.split('\n')[0]
            if (message) return cleanText(String(message))
          }
          return cleanText(String(reason === undefined ? '' : reason))
        }

        function scriptBlock(message) {
          return tRef.current('errScriptPrefix') + clipText(message, ERR_BLOCK_MAX - 30)
        }

        function onWindowError(event) {
          if (!active || !enabledRef.current || Date.now() < quietUntil) return
          var message = event && event.message ? String(event.message) : ''
          if (message === '' && event && event.error) message = describeReason(event.error)
          if (message === '' || /^Script error\.?$/i.test(message)) return
          if (event && event.filename) {
            var where = String(event.filename).replace(/^https?:\/\/[^/]+/i, '')
            message += ' (' + where + (event.lineno ? ':' + event.lineno : '') + ')'
          }
          appendError(scriptBlock(message))
        }

        function onUnhandledRejection(event) {
          if (!active || !enabledRef.current || Date.now() < quietUntil) return
          var message = describeReason(event ? event.reason : '')
          if (message === '') return
          appendError(scriptBlock('Unhandled rejection: ' + message))
        }

        /**
         * DSH's built-in browser renders pages in a <webview>. Its console
         * messages are dispatched on that element; a capture listener on window
         * sees them from any tab. Only error-level entries are quoted.
         * Electron reports `level` as "error" on current versions and as 3 on
         * older ones, so both shapes are accepted.
         */
        function onWebviewConsole(event) {
          if (!active || !enabledRef.current || Date.now() < quietUntil) return
          if (!event) return
          var target = event.target
          var tag = target && (target.tagName || target.nodeName)
          if (String(tag || '').toUpperCase() !== 'WEBVIEW') return
          var source = event.details && typeof event.details === 'object' ? event.details : event
          var level = event.level !== undefined ? event.level : source.level
          if (!(level === 3 || String(level).toLowerCase() === 'error')) return
          var raw = source.message !== undefined ? source.message : event.message
          var message = cleanText(String(raw === undefined || raw === null ? '' : raw))
          if (message === '' || OVERLAY_NOISE_RE.test(message)) return
          var where = ''
          var file = source.sourceId !== undefined ? source.sourceId : event.sourceId
          if (typeof file === 'string' && file !== '') {
            var short = file.replace(/^https?:\/\/[^/]+/i, '')
            var line = source.lineNumber !== undefined ? source.lineNumber : event.line
            if (short !== '') where = ' (' + clipText(short, 120) + (line ? ':' + line : '') + ')'
          }
          appendError(tRef.current('errWebPrefix') + clipText(message, ERR_BLOCK_MAX - 160) + where)
        }

        observer = new MutationObserver(function (records) {
          if (!active) return
          for (var i = 0; i < records.length; i++) {
            var added = records[i].addedNodes
            for (var j = 0; j < added.length; j++) scan(added[j])
          }
        })
        observer.observe(document.body, { childList: true, subtree: true })
        window.addEventListener('error', onWindowError)
        window.addEventListener('unhandledrejection', onUnhandledRejection)
        window.addEventListener('console-message', onWebviewConsole, true)

        return function () {
          active = false
          clearTimers()
          if (observer) observer.disconnect()
          window.removeEventListener('error', onWindowError)
          window.removeEventListener('unhandledrejection', onUnhandledRejection)
          window.removeEventListener('console-message', onWebviewConsole, true)
        }
      }, [enabled, sessionId])

      var toggle = function () {
        var next = !enabledRef.current
        enabledRef.current = next
        setEnabled(next)
        writeFlag(ERR_FLAG_KEY, next)
        if (!next) {
          setFlash(false)
          setNotice('')
        }
      }
      var label = t(enabled ? 'errToggleOn' : 'errToggleOff')

      return h(
        'span',
        { className: 'dsh-sp-ew' },
        h('style', { 'data-plugin': 'dsh-scratchpad' }, EW_CSS),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-sp-ew-btn' + (enabled ? ' is-on' : '') + (flash ? ' is-flash' : ''),
            'data-dsh-scratchpad-error-watch': 'toggle',
            'aria-pressed': enabled,
            title: label,
            'aria-label': label,
            onClick: toggle,
          },
          h(ErrorWatchIcon, { on: enabled }),
        ),
        h('span', { className: 'dsh-sp-sr', role: 'status', 'aria-live': 'polite' }, notice),
      )
    }

    // ---------------------------------------------------------------- apply --

    function apply(ctx) {
      ctx.effect(function () {
        return ctx.locale.register(NS, { zh: zh, en: en })
      }, 'dsh-scratchpad: dictionaries')

      var t = ctx.locale.bind(NS)

      ctx.effect(function () {
        return ctx.sidebarRightTabs.register({
          id: ID,
          kind: KIND,
          priority: 'extension',
          keepMounted: true,
          title: function () { return t('title') },
          guide: [{
            id: 'new',
            order: 40,
            title: function () { return t('guideTitle') },
            description: function () { return t('guideDescription') },
            icon: Artwork,
          }],
        })
      }, 'dsh-scratchpad: sidebar tab type')

      ctx.slots.inject('sidebar.right.pane.tab', function () {
        return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: ID, locale: NS }, Body)
      })

      ctx.slots.inject('sidebar.right.pane.tab.title', function () {
        return ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: ID, locale: NS }, Title)
      })

      // Always-on switch in the session header: watches for page errors even
      // when the scratchpad tab has never been opened.
      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'dsh-scratchpad-error-watch',
          order: -2,
          locale: NS,
        }, ErrorWatch)
      })

      // "Agent at work" indicator: a 28px capsule in the header cluster (never
      // over the transcript or composer). Click opens a small draggable
      // popover; when the run ends the capsule checks off and the scratchpad
      // sheet receives the 收工小票 (work slip).
      ctx.slots.inject('conversation.session.header.utilities', function () {
        return ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'dsh-scratchpad-task-card',
          order: -1,
          locale: NS,
        }, TaskCard)
      })
    }

    exports.apply = apply
    exports.inject = ['slots', 'sidebarRightTabs', 'locale']
    // Small, side-effect-free helpers exposed for the offline compatibility
    // tests; they are pure functions over a chat snapshot.
    exports.__compat = { adaptChatSnapshot: adaptChatSnapshot, collectRun: collectRun }
    return module.exports
  },
})
