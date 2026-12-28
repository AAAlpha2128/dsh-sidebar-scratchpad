# Changelog

## 0.5.0 — 2026-12-28

### Added

- **兼容 DSH 0.3.x 与 0.4.x**：`engines.dsh` 改为 `>=0.3.0-rc.3 <0.5.0-0`。
  - DSH 0.3.x：继续读取会话快照里旧的 `legacy` 结构；
  - DSH 0.4.x（自 `0.4.0-rc.1` 起）：任务胶囊与收工小票改读按 key 索引的新会话节点（`assistant-step`、`tool-call` 的 `data.root`、`turn-error` 等），不再依赖已被移除的 `legacy` 字段。运行中的工具调用（准备中 / 已开始）、流式回复、已完成的工具结果、隐藏步骤与 `turn-error` 都按新节点语义统计；收工小票的用时、步数、工具调用、读改文件、命令与报错数字与旧版保持一致。
- 离线测试新增第 25 项「chat snapshot compatibility: 0.3.x legacy shape and 0.4.x keyed nodes」：直接按 0.4.x 的节点结构构造新快照，验证运行中视图（2 个工具调用、流式回复、隐藏步骤过滤）、收工统计、`✓ 已收工` 胶囊与快照缓存引用稳定。

### Changed

- README 兼容性说明更新为支持 DSH 0.3.x 与 0.4.x，并分别说明两代快照的读取方式；测试从 24 项增至 25 项。

### Notes

- 界面、交互与文案没有变化（同 0.4.1）；`assets/screenshot-*.png` 与 `docs/preview.svg` 仍是 0.4.1 的界面示意。
- 实机验证：Windows 桌面端 `0.3.0-rc.3` 全量验证；另在隔离的 `0.4.0-rc.1` Web 实例上实测插件正常加载（插件页显示「草稿纸 · 运行中」、版本 v0.5.0、bundle 含本插件）。该隔离实例只验证到插件加载层，会话内的任务胶囊与收工小票由离线兼容测试按新节点结构覆盖。

## 0.4.1 — 2026-12-27

### Added

- **交接单（Handoff note）**：草稿纸底部的「交接单 · 把进展留给下一个会话」。把还没勾掉的待办、最近一轮收工小票和便签原文按顺序合成一段进展摘要（`【交接单 · 请接手】` 开头，结尾请接手方先复述理解与下一步计划）；软上限约 6000 字，已记进便签的小票不会重复出现。弹窗里可预览全文，**复制交接单** 或 **插入输入框**（只追加、不清空、不发送）；Esc、点外面或 × 关闭。
  - 生成时自动存为本机的「上一会话的交接单」（`dsh-scratchpad.v1.last-handoff`，不上传、不写进会话记录）；新开一个还没有便签、待办或小票的会话时，草稿纸顶部提示「上一会话留了一份交接单」，可 **查看并带入**、**不用了，清除这份交接单**，或点 × 暂时收起。
  - 点「插入输入框」后清除记录并收起提示；只复制不清除。新会话已有自己的内容时不提示，点底部的交接单生成的是新会话自己的交接单并替换旧记录。
- 中英文界面文案、README 用法与数据说明、详情图、商店截图同步更新为 0.4.1 的界面。

### Changed

- 测试 `scripts/test-errorwatch.cjs` 从 22 项扩到 24 项：新增交接单两段——禁用态与空状态、预览文本（未完成待办、已记到便签的小票去重、便签截断、已完成计数）及复制 / 插入、带入新会话提示、查看并带入、清除、新会话已有内容时不提示、6000 字上限。

### Notes

- `assets/screenshot-1.png`、`assets/screenshot-2.png` 与 `docs/preview.svg` 已换成 0.4.1 界面示意：含便签与待办、标题栏任务胶囊、顶部收工小票和底部交接单入口（按真实布局与文案重绘，不是截屏；浮层与交接单弹窗未在图中展开）。

## 0.4.0 — 2026-12-25

### Added

- **待办清单（To-dos）**：便签正文下方新增待办区。输入后按 Enter 或点 ＋ 添加，Esc 取消；点圆圈或文字勾选 / 取消；铅笔改文字（Enter 保存，Esc 取消）；垃圾桶删除；全部完成后计数变成「全部完成」徽标。待办与便签存在同一条记录里（`{ text, updatedAt, todos }`），按会话分开；清空便签正文时保留待办；最多 300 条、每条最长 200 字（输入时限制 200 字，读取旧数据时统一归一化、去空白、补齐 id）。
- **让 DSH 读草稿（`read_scratchpad` 工具）**：宿主侧注册 `read_scratchpad` 工具，DSH 可在对话中读取当前会话的便签正文与待办（`{ sessionId, empty, text, todos, counts }`）。为让工具读到，客户端把同一份状态镜像到本机 `~/.dsh/dsh-sidebar-scratchpad/sessions/<session>.json`（经同源路由 `/dsh-scratchpad/state`，GET 读取 / POST 保存，只接受当前会话）。
- **标题栏任务胶囊 + 可拖动进度浮层**：一轮任务运行期间，会话标题栏右侧出现一枚小胶囊（`● 正在干活 · 00:42`；窄窗口只留圆点和时间），不占正文、不挡消息。点开后在下方展开浮层，显示已用时 / 步数 / 工具调用 / 输出字数；浮层可按住顶部拖动，松手吸附到最近的屏幕边缘或角落并记住位置（`dsh-scratchpad.v1.task-dock-pos`）；双击标题或点定位按钮复位到标题栏；Esc、点外面、点 × 收起。运行结束胶囊变为 `✓ 已收工` 并短暂停留后淡出。
  - 去掉了 0.4.0 开发中途试做的「输入框上方悬浮大卡片」与「普通 / 专业」双模式：DSH 自己已有运行状态条（正在调用工具 / 深度求索中 / 内置待办），大卡片重复且遮挡输入框；现在胶囊只补充 DSH 不显示的量化进度。
- **收工小票（Work slip）**：任务结束后在草稿纸面板顶部出现的记录卡：用时、步数、工具调用次数、输出字数，以及读了 / 改了哪些文件（含 `apply_patch` 解析）、运行了多少条命令、查了多少次资料、搜索次数、其他工具次数、报错次数。只统计刚结束的这一轮，不累计历史；没动工具的纯聊天轮次会注明「这一轮没有动工具，只是聊了聊」。同一会话新的一轮开始时替换上一张。
  - **记到便签**：把本轮整理成一段工作日志（`🧾 收工小票 · 日期` + 用时 / 步数 / 工具调用 / 输出字数 + 文件与命令摘要）追加到便签末尾；记录被修改前的原文，按钮变为「已记到便签」；点 **撤销** 删掉刚追加的这段、恢复原文（若你之后又改了便签，则只做安全校验，不覆盖你的新内容）。
  - **忽略 / ×**：关闭并清掉本会话小票；便签内容不变；下一轮结束会生成新的小票。
  - 小票存本机 `dsh-scratchpad.v1.receipt.<会话ID>`，只在草稿纸面板打开时显示。

### Changed

- 便签存储记录从 `{ text, updatedAt }` 扩展为 `{ text, updatedAt, todos }`；读取 0.3.x 旧记录时自动补空待办。
- 头部工具栏注册两个组件：报错自动贴入（`dsh-scratchpad-error-watch`，order -2）与任务胶囊（`dsh-scratchpad-task-card`，order -1；界面标识 `data-dsh-scratchpad-task-dock`）。
- README 更新：新增待办、让 DSH 读草稿、任务胶囊与收工小票的用法说明；「数据与隐私」如实说明本机镜像文件、小票与 `read_scratchpad` 的读取时机。
- 商店元数据（`locale/*.json`、`docs/awesome-dsh-plugin-entry.yml`、`package.json`）更新：描述改为待办 + 读草稿 + 标题栏任务胶囊 + 收工小票。
- 测试：`scripts/test-errorwatch.cjs` 从 16 项扩到 22 项，覆盖待办交互、待办归一化与宿主镜像、任务胶囊（标题栏内、浮层、拖动/吸附/复位、Esc/外部点击、收工停留、计时、监听器清理）、收工小票数据（仅统计当前轮、工具分类、空轮忽略）、小票在草稿纸里的统计 / 记到便签 / 撤销 / 忽略与实时到达。

### Notes

- 0.4.0 的待办区、收工小票与标题栏胶囊尚未出现在商店截图 / 详情页插画里：`assets/screenshot-1.png`、`assets/screenshot-2.png` 与 `docs/preview.svg` 仍是 0.3.x 的界面示意，等新版界面在实机确认后再更新。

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
