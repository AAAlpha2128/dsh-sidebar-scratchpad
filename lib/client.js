/**
 * dsh-sidebar-scratchpad — client half.
 *
 * The module id below MUST equal package.json "name": DSH's client-modules host
 * keys the browser module graph by manifest package name. Runtime ids for the
 * tab type, slot keys and localStorage prefix intentionally stay
 * `dsh-scratchpad(.v1.)` so existing notes and the open right-sidebar tab keep
 * working across the rename.
 *
 * One lightweight note per session, docked in the right sidebar, plus a
 * small "auto-paste page errors" switch in the session header:
 *   · a guide entry ("草稿纸") opens the page tab;
 *   · the note is saved to this browser's localStorage, keyed by session id;
 *   · 复制 copies the whole note, 插入输入框 appends it to the composer
 *     draft (Ctrl/Cmd+Enter does the same from the editor), 清空 asks once;
 *   · while the switch is on, newly shown page errors (a failed turn, an
 *     error toast / inline alert, or an uncaught script error) are appended
 *     to the composer draft as a short quoted block — never sent, never
 *     overwriting what the user already typed.
 *
 * The note is drawn as one soft sheet (DSH radius / elevation tokens) that
 * follows the theme's content font size, so it sits in the sidebar like a
 * native panel. Registration uses only public DSH extension points:
 *   ctx.locale.register, ctx.sidebarRightTabs.register,
 *   ctx.slots.register on `sidebar.right.pane.tab` (+ `.title`), and
 *   `conversation.session.header.utilities` for the error watcher.
 */
window.__ModuleLoader__.load({
  id: 'dsh-sidebar-scratchpad',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var react = require('react')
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
      guideDescription: '随手记想法、提纲或待办；只保存在本机当前会话',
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
    }
    var en = {
      title: 'Scratchpad',
      guideTitle: 'Scratchpad',
      guideDescription: 'Jot down ideas, outlines or to-dos; kept only in this browser for this session',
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

    function readEntry(sessionId) {
      try {
        var raw = window.localStorage.getItem(storageKey(sessionId))
        if (raw === null || raw === '') return { text: '', updatedAt: 0 }
        var data = JSON.parse(raw)
        if (data && typeof data.text === 'string') {
          return { text: data.text, updatedAt: Number(data.updatedAt) || 0 }
        }
      } catch (error) {
        /* unavailable storage or a foreign value: start empty */
      }
      return { text: '', updatedAt: 0 }
    }

    function writeEntry(sessionId, text, updatedAt) {
      try {
        if (text === '') window.localStorage.removeItem(storageKey(sessionId))
        else window.localStorage.setItem(storageKey(sessionId), JSON.stringify({ text: text, updatedAt: updatedAt }))
        return true
      } catch (error) {
        return false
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
/* Narrow panes: drop the ghost button's label and tighten the gutters. */
@container dsh-sp (max-width: 300px){
  .dsh-sp-root{padding:8px 8px 10px;}
  .dsh-sp-editor{padding:13px 12px 6px 14px;}
  .dsh-sp-bar{padding:10px 8px 10px 14px;}
  .dsh-sp-btn{padding:0 9px;}
  .dsh-sp-btn-primary{min-width:0;padding:0 12px;}
  .dsh-sp-btn-ghost:not(.dsh-sp-btn-danger){width:32px;padding:0;}
  .dsh-sp-btn-ghost:not(.dsh-sp-btn-danger) .dsh-sp-btn-text{display:none;}
}
@media (prefers-reduced-motion: reduce){
  .dsh-sp-dot,.dsh-sp-btn{transition:none;}
  .dsh-sp-dot.is-saving{animation:none;}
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

      var taRef = useRef(null)
      var textRef = useRef(text)
      textRef.current = text
      var savedRef = useRef(savedText)
      savedRef.current = savedText
      var timers = useRef({})

      var persist = useCallback(function (value) {
        var now = Date.now()
        var ok = writeEntry(sessionId, value, now)
        setStorageOk(ok)
        if (ok) {
          savedRef.current = value
          setSavedText(value)
          setSavedAt(now)
        }
        return ok
      }, [sessionId])

      // Debounced save while typing.
      useEffect(function () {
        if (text === savedRef.current) return undefined
        var handle = setTimeout(function () { persist(textRef.current) }, SAVE_DELAY)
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
            writeEntry(sessionId, textRef.current, Date.now())
          }
        }
      }, [sessionId])

      // Clear pending feedback timers on unmount.
      useEffect(function () {
        return function () {
          var pending = timers.current
          ;['save', 'copied', 'inserted', 'confirm'].forEach(function (name) {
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
        persist('')
        var el = taRef.current
        if (el) {
          try { el.focus({ preventScroll: true }) } catch (error) { el.focus() }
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

      return h(
        'section',
        { className: 'dsh-sp-root', 'data-dsh-scratchpad': sessionId, 'aria-label': t('title') },
        h('style', { 'data-plugin': 'dsh-scratchpad' }, CSS),
        h(
          'div',
          { className: 'dsh-sp-card' },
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
    }

    exports.apply = apply
    exports.inject = ['slots', 'sidebarRightTabs', 'locale']
    return module.exports
  },
})
