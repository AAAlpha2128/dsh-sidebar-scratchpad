/**
 * dsh-sidebar-scratchpad — client half.
 *
 * The module id below MUST equal package.json "name": DSH's client-modules host
 * keys the browser module graph by manifest package name. Runtime ids for the
 * tab type, slot keys and localStorage prefix intentionally stay
 * `dsh-scratchpad(.v1.)` so existing notes and the open right-sidebar tab keep
 * working across the rename.
 *
 * One lightweight note per session, docked in the right sidebar:
 *   · a guide entry ("草稿纸") opens the page tab;
 *   · the note is saved to this browser's localStorage, keyed by session id;
 *   · 复制 copies the whole note, 插入输入框 appends it to the composer
 *     draft (Ctrl/Cmd+Enter does the same from the editor), 清空 asks once.
 *
 * The note is drawn as one soft sheet (DSH radius / elevation tokens) that
 * follows the theme's content font size, so it sits in the sidebar like a
 * native panel. Registration uses only public DSH extension points:
 *   ctx.locale.register, ctx.sidebarRightTabs.register,
 *   ctx.slots.register on `sidebar.right.pane.tab` (+ `.title`).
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
    }

    exports.apply = apply
    exports.inject = ['slots', 'sidebarRightTabs', 'locale']
    return module.exports
  },
})
