# Changelog

## 0.3.1 — 2026-12-22

### Fixed

- **Auto-paste missed failures in DSH's built-in browser.** A failed page load is shown there as a `.failure[role="status"]` notice ("页面加载失败；请刷新重试或在系统浏览器中打开。" / "页面加载失败 (-102): ERR_CONNECTION_REFUSED"), not as `role="alert"`. The watcher now treats visible `.failure` notices as error notices too, so opening a site whose server is down (or any page that fails to load) pastes `【页面报错】…` into the draft.
- **Error-level console messages from pages in the built-in browser** are now quoted as `【网页报错】…` with a short `source:line` suffix: uncaught page script errors and failed resources logged by the web view. Warning/info messages are ignored.

### Changed

- DSH's own computer-use preview overlay ("应用投屏") failures such as "无法显示预览画面 Native channel closed." are skipped — they belong to the agent's preview channel and no longer fill the draft while the computer tool is in use.
- README: "报错自动贴入会贴什么" now lists browser load failures and web-page console errors, and explains the limit — errors that exist only inside the page's own rendered text cannot be read from the web view.
- Tests: `scripts/test-errorwatch.cjs` grows from 13 to 16 scenarios (browser load failure, overlay noise skipped, web-view console errors incl. dedupe and listener cleanup).

## 0.3.0 — 2026-12-22

### Added

- **Auto-paste page errors** (报错自动贴入): a persistent switch in the session header (registered in `conversation.session.header.utilities`, order -2). It is on by default, can be turned off with one click, and remembers the choice.
  - Quotes a failed turn's title, message and error code (the red "本轮运行失败 / 任务已停止" row); skips max-token warnings, hidden rows, rows already on screen, and rows that appear during a 1.2 s cool-down after switching sessions.
  - Quotes newly shown, visible `role="alert"` notices that read like errors; ignores success banners and neutral toasts, and also catches error text filled into a container after it appeared.
  - Quotes uncaught script errors and unhandled promise rejections (`window` error / `unhandledrejection`), skipping cross-origin "Script error." noise.
  - Appends to the composer draft only — never sends, never overwrites existing text. Skips when the draft already exceeds 8000 characters, clips a single block to 1200 characters, de-duplicates identical blocks within 4 s and blocks already present in the draft, and restores the draft if the composer refuses the update.
  - The switch flashes and announces "报错已贴入输入框 / Error pasted into the input box" for screen readers after each paste.

### Changed

- README rewritten for end users: feature and usage docs, data/privacy notes, compatibility and feedback; publishing, store-submission and internal implementation notes removed.
- Screenshots (`assets/screenshot-1.png`, `assets/screenshot-2.png`) updated to show the new header switch.
- Storefront metadata (`locale/*.json`, `docs/awesome-dsh-plugin-entry.yml`) updated to mention the new capability.

## 0.2.0 — 2026-12-21

First public release, prepared for the DSH plugin market.

### Added

- Bilingual storefront/doc metadata: `locale/en.json`, `locale/zh.json` (`meta.title`, `meta.description`, `meta.detail`), exported as `./locale/*.json`.
- Plugin icon `icon.svg` (36×36, flat, text-free), exported as `./icon`.
- Detail-page illustration `docs/preview.svg` (640×300, text-free) with `docs/DETAIL.md` / `docs/DETAIL.zh.md` (one image line each).
- Storefront assets: `assets/screenshot-1.png` (中文), `assets/screenshot-2.png` (English), `assets/icon-180.png` (raster tile) and `screenshots.json`.
- `scripts/verify-package.mjs` — dependency-free metadata check wired into `npm run check`.
- `repository`, `homepage`, `bugs`, `engines.dsh`, `engines.node` and market keywords in `package.json`.

### Changed

- Renamed the package from `dsh-scratchpad` to **`dsh-sidebar-scratchpad`**: the npm name `dsh-scratchpad` is already taken by an unrelated plugin, and the market already lists two plugins called `dsh-scratchpad`. The browser module id and `cordis.patch.yml` row name follow the new package name. Tab type / slot key / `localStorage` prefix intentionally stay `dsh-scratchpad` so existing notes and an open tab survive the rename; guide title and UI copy are unchanged (“草稿纸” / “Scratchpad”).

### Unchanged (baseline from the internal 0.1.0)

- Per-session note in the right sidebar, autosaved to `localStorage` (`dsh-scratchpad.v1.<sessionId>`), copy, insert into composer draft, two-step clear, character count, save status, storage-unavailable hint.
- Light/dark theme-token styling, `zh` / `en` UI, guide card entry, narrow-sidebar container query, reduced-motion fallback.
- No runtime dependencies, no build step; `index.js` host half is intentionally empty.

## 0.1.0 — internal

- First working version, installed locally in the desktop profile via `link:`; never published to npm or the market.
