# Changelog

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
