# dsh-sidebar-scratchpad · 右侧栏草稿纸

给 DeepSeek Harness 右侧栏加一个轻量的「草稿纸」Tab：**每个会话一张便签**，随手记想法、提纲或待办，内容只保存在本机当前会话，不会串会话。

English: a lightweight, per-session scratchpad tab for DeepSeek Harness's right sidebar. Notes live in this browser's `localStorage`, autosave after typing pauses, and can be copied or inserted into the composer draft in one click.

![草稿纸在右侧栏中的样子（无文字示意图）](docs/preview.svg)

> 仓库 / npm 包名：**`dsh-sidebar-scratchpad`**（AAAlpha2128）。界面里的标题仍是「草稿纸」/ “Scratchpad”。

## 它能做什么

- **每会话一份**：按会话 ID 存取（`localStorage` 键为 `dsh-scratchpad.v1.<sessionId>`），切换会话自动换成对应那份，互不干扰。
- **自动保存**：停止输入约 300ms 后写入本机存储，并显示「已保存 HH:MM」；清空后删除该会话的存储条目。
- **复制**：一键复制全文，按钮短暂变成「已复制」。
- **插入输入框**：把草稿追加到当前对话输入框的草稿里（不会直接发送）；在编辑器里按 `Ctrl+Enter`（macOS 为 `Cmd+Enter`）同效。按钮短暂变成「已插入」。
- **清空要确认**：第一次点变成「确认清空？」，3 秒内再点一次才清空；移开焦点/超时自动恢复。
- **轻量提示**：底部显示「仅保存在本机 · 仅当前会话」与字数；存储不可用时提示内容不会保留。
- **中英双语**：跟随界面语言（`zh` / `en`）。
- **原生观感**：一张浮起的便签纸（16px 圆角、细描边、DSH 的 soft elevation）；正文排版跟随 DSH 的内容字号与正文字体变量，按钮、占位文字、焦点环、滚动条全部取 `--dsw-*` 主题变量并自动适配明暗主题；窄侧栏自动收起次要按钮文字；无额外依赖、无构建步骤、无全局 CSS 污染。
- **入口**：打开右侧边栏（`打开右侧边栏`）后，直接点引导卡「草稿纸」，或在右侧栏标签里选择它。

> 数据边界：草稿只存在当前浏览器 / 当前设备的 `localStorage` 里，不会上传、不会写进会话记录、也不会给模型看。换设备、换浏览器、清除站点数据或卸载重装后不保留。

## 截图与预览

| 中文界面 | English UI |
| --- | --- |
| ![草稿纸中文界面示意](assets/screenshot-1.png) | ![草稿纸英文界面示意](assets/screenshot-2.png) |

- `assets/screenshot-1.png` / `assets/screenshot-2.png`（1280×800）与 `docs/preview.svg`、`icon.svg`、`assets/icon-180.png` 都是**按真实界面布局、真实主题变量与真实文案向量重绘的展示图**（不是窗口截屏）；中英双语内容一致、不含用户真实笔记。想换成真实窗口截图时，保持 `assets/screenshot-*.png` 文件名替换即可，`screenshots.json` 不用改。
- 市场详情页按 `screenshots.json` 展示这两张图；`docs/preview.svg` 是详情页正文（`docs/DETAIL*.md`）里唯一的那张无文字插画。

## 安装

发布到市场 / npm 后（首选，二选一）：

```sh
# 从 GitHub
dsh plugin --profile web add github:AAAlpha2128/dsh-sidebar-scratchpad

# 或从 npm（发布后）
dsh plugin --profile web add dsh-sidebar-scratchpad@0.2.0
```

桌面端使用的 profile 是 `desktop`：命令行装进 `web` 不会出现在桌面端，桌面端请走应用内 **插件 → 添加插件**（填仓库地址 / 本地路径 / npm 包名）。

本机开发（link 方式）：

1. 把本目录放到任意位置，例如 `<你的仓库>/dsh-sidebar-scratchpad`。
2. 在 DSH 里用 **插件 → 添加插件** 安装本地路径；或 `dsh plugin --profile web add link:/absolute/path/to/dsh-sidebar-scratchpad`。
3. 本机桌面端 profile（`desktop`）已用新包名 `dsh-sidebar-scratchpad` 以 `link:` 方式重新装好，打开桌面端即可看到。

卸载：在 **插件 → 已安装** 里停用或移除 `dsh-sidebar-scratchpad`。草稿数据留在浏览器 `localStorage`，需要的话在站点数据里清理 `dsh-scratchpad.v1.*`。

## 文件结构

```text
dsh-sidebar-scratchpad/
├── package.json              # 包名/版本/exports/files/engines/repository + dsh.bundle + dsh.client
├── cordis.patch.yml          # 把 dsh-sidebar-scratchpad 这一行插进 profile 的配置树
├── index.js                  # Host 半侧：空壳，仅让宿主发现 dsh.client 并把客户端 bundle 发给 Web GUI
├── lib/
│   └── client.js             # 浏览器半侧：全部界面与逻辑（约 700 行，含自绘图标、引导卡插画与主题化样式；无构建）
├── locale/
│   ├── zh.json               # 市场/详情页中文元数据：meta.title / meta.description / meta.detail
│   └── en.json               # 同上，英文
├── icon.svg                  # 插件图标：36×36 扁平便签+铅笔，无底色、无文字
├── docs/
│   ├── DETAIL.md             # 详情页正文（英文）：仅一行图片引用
│   ├── DETAIL.zh.md          # 详情页正文（中文）：仅一行图片引用
│   ├── preview.svg           # 详情页配图：640×300 无文字插画
│   └── awesome-dsh-plugin-entry.yml  # 可直接复制到 PR 里的市场收录条目
├── assets/
│   ├── icon-180.png          # 商店卡片位图图标（180×180）
│   ├── screenshot-1.png      # 中文界面展示图 1280×800
│   └── screenshot-2.png      # 英文界面展示图 1280×800
├── screenshots.json          # 市场详情页截图声明（相对路径数组）
├── scripts/
│   └── verify-package.mjs    # 包元数据自检（无依赖，已接入 npm run check）
├── CHANGELOG.md
├── README.md
└── LICENSE                   # MIT
```

## 市场元数据（已按 awesome-dsh-plugin / dsh-doc 规范补齐）

| 项目 | 位置 | 要点 |
| --- | --- | --- |
| 双语标题与简介 | `locale/zh.json`、`locale/en.json` | `meta.title`（草稿纸 / Scratchpad）、`meta.description`、`meta.detail`；两文件结构一致；通过 `exports["./locale/*.json"]` 暴露给详情页 |
| 插件图标 | `icon.svg` + `assets/icon-180.png` | `icon.svg`：36×36 视框、仅扁平图形（琥珀便签 `#FFCD78`/`#F3AE45` + 蓝铅笔 `#539CFA`）、透明底、无 `<text>`/`<style>`/脚本，约 1.5 KB；通过 `exports["./icon"]` 暴露。`assets/icon-180.png` 是给市场卡片用的 180×180 位图 |
| 详情页配图 | `docs/preview.svg` + `docs/DETAIL.md` / `docs/DETAIL.zh.md` | 640×300、无文字、自包含矢量；`DETAIL*.md` 只有一行图片引用（`![…](preview.svg)`），中英文 locale 的 `meta.detail` 各指向对应 md |
| 商店截图 | `screenshots.json` → `assets/screenshot-1.png`、`assets/screenshot-2.png` | 1–8 张、相对路径、无 `..` / 绝对 URL；中英各一张。不声明时市场会从 README 抽取，现在由仓库自己控制顺序 |
| 包元数据 | `package.json` | `repository` / `homepage` / `bugs` 指向 GitHub；`engines.dsh: "^0.3.0-rc.3"`；`exports` 增加 `./locale/*.json`、`./icon`；`files` 收录 `locale`、`docs`、`assets`、`screenshots.json`、`icon.svg`、`CHANGELOG.md`；`keywords` 含 `dsh-plugin` |
| 自检脚本 | `scripts/verify-package.mjs` | 校验上述文件是否存在、locale 是否对齐、详情图数量、SVG 是否合规、screenshots.json 路径、files 覆盖、repository/engines 等；`npm run check` 自动执行 |

## 实现要点

只使用 DSH 的公开客户端扩展点：

| 扩展点 | 用途 |
| --- | --- |
| `ctx.locale.register(ns, { zh, en })` / `ctx.locale.bind(ns)` | 注册并读取 `dshScratchpad` 命名空间的文案 |
| `ctx.sidebarRightTabs.register({ id, kind, keepMounted: true, guide: [{ id, order: 40, title, description, icon? }] })` | 注册右侧栏 Tab 类型及「草稿纸」引导卡 |
| `ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'dsh-scratchpad' }, Body)` | 右侧栏正文面板（`useTabInfo()` 拿到当前 `tab.navigation.sessionId`） |
| `ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: 'dsh-scratchpad' }, Title)` | 右侧栏标签标题与图标 |

- **命名**：`window.__ModuleLoader__.load({ id })` 必须等于 `package.json` 的 `name`（DSH client-modules 按 manifest 包名标识浏览器模块），已改为 `dsh-sidebar-scratchpad`。而 Tab 类型 ID、slot key、`localStorage` 前缀、`data-plugin` 等运行期标识有意保留 `dsh-scratchpad` / `dsh-scratchpad.v1.`：改名后已打开的右侧栏 Tab 和已有草稿都能继续用。
- 界面：`--dsw-alias-bg-layer-2` 纸张卡片 + `--dsw-elevation-soft`；底部两行分别是「状态点 + 保存状态 · 字数」和三个操作按钮（清空 ghost / 复制 outline / 插入输入框 ink 药丸，文字色取 `--dsw-alias-label-primary-foreground` 以适配明暗反转）；状态点为 蓝=正在保存（脉冲）/ 绿=已保存 / 琥珀=存储不可用；`@container` 适配窄侧栏、`prefers-reduced-motion` 降级、`(hover: hover)` 防触屏粘滞悬停。引导卡图标是固定色板的自绘插画（36 视框、琥珀便签 + 蓝铅笔），沿用 DSH 内置插画的做法，与 `icon.svg` 同一套造型。
- `keepMounted: true` 让面板在切走时保留挂载；`useEffect` 的清理函数会在卸载或切换会话前把尚未落盘的草稿 `flush` 到存储。
- 插入输入框通过 `useTabInfo()` 里拿到的会话 `actions` 写入输入框草稿（不发送）；实际行为以宿主提供的 `tab.actions` 为准，宿主不提供时会安全地不显示成功态。
- `index.js` 的 `apply()` 是有意留空的：Host 侧不注册服务、不改路由，因此不会给宿主启动增加任何失败面。

## 本地自测

没有运行时依赖、没有构建。一条命令完成语法检查 + 包元数据自检（`package.json` 的 `npm run check`）：

```sh
npm run check
# = node --check index.js && node --check lib/client.js && node scripts/verify-package.mjs
```

当前应输出 `✓ metadata check passed`（0 error）。如果系统 PATH 里没有 `node`，可以用 DSH 自带的 Node 运行 `scripts/verify-package.mjs`，或直接在装了 Node 的终端里执行。

`lib/client.js` 是一个自包含的浏览器 bundle（`window.__ModuleLoader__.load({ id, factory })`），修改后无需打包，DSH 的客户端模块热重载会在保存后重新载入；改 `package.json` 的 `name` 或 `cordis.patch.yml` 后需要让插件重新挂载（插件管理器里停用再启用，或重启桌面端）。

## 发布 / 上架

插件市场（dsh-market）的列表来自精选列表 **[awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)**；站点 [awesome-dsh-plugin.com](https://awesome-dsh-plugin.com) 与 dsh-market 都会自动收录。

### 0. 为什么改名（已改好，待你建仓库时直接用新名字）

`dsh-scratchpad` 这个名字已经被占了两次，而且还有一个**同名 npm 包**：

- 市场已有 `Chaiyahang/dsh-scratchpad`（npm `@chaiyahang/dsh-scratchpad`，0.9.1，约 4.6k 下载，功能更重的笔记面板）；
- 市场和 npm 上还有 `Waverly-W/dsh-scratchpad`（npm `dsh-scratchpad@0.1.1`，临时对话/工作区管理器，与本插件无关）；
- 所以 `npm publish` 用 `dsh-scratchpad` 会直接 403，而且收录映射可能把别人的 npm 数据挂到我们条目上。

已改为 **`dsh-sidebar-scratchpad`**：截至 2026-12-21，npm 上无此包（404）、市场目录里也没有同名条目。界面文案和「草稿纸」标题不变。

### 1. 推到 GitHub（必需，还没做——需要你操作）

- 新建**公开**仓库 `AAAlpha2128/dsh-sidebar-scratchpad`（本 README、`package.json`、`docs/awesome-dsh-plugin-entry.yml` 里的 URL 都已按这个 owner/repo 写好；若换 owner/仓库名，需要同步改 `package.json` 的 `repository`/`homepage`/`bugs`、README 和 yml）。
- 把本目录内容放到**仓库根**（`package.json` 在根目录；`assets/`、`docs/`、`locale/`、`screenshots.json` 一起推上去，CI 和详情页只认仓库里的相对路径）。
- 给仓库加 topic：**`dsh-plugin`**（建议再加 `dsh`、`deepseek-harness`）。
- 仓库需**创建满 1 天**才会通过收录 CI（不是提交数门槛）。
- 可选：`npm pack` 生成 `dsh-sidebar-scratchpad-0.2.0.tgz`，在 GitHub Release（如 `v0.2.0`）里作为附件上传；之后可在 yml 加 `tarball: https://github.com/AAAlpha2128/dsh-sidebar-scratchpad/releases/download/v0.2.0/dsh-sidebar-scratchpad-0.2.0.tgz`，给不想走 npm 的用户一个预构建包。
- 可选：发完仓库后在 GitHub 简介放：「右侧栏草稿纸：每个会话一张便签，可复制或插入输入框」。

### 2. 向 awesome-dsh-plugin 提 PR（上架到市场）

在 [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提一个 PR，**只新增一个文件**（不要手改 README，README 是生成的）：

`data/plugins/AAAlpha2128__dsh-sidebar-scratchpad.yml`

内容与仓库里的 [`docs/awesome-dsh-plugin-entry.yml`](docs/awesome-dsh-plugin-entry.yml) 完全一致：

```yaml
url: https://github.com/AAAlpha2128/dsh-sidebar-scratchpad
name: AAAlpha2128/dsh-sidebar-scratchpad
category: ui
icon: https://raw.githubusercontent.com/AAAlpha2128/dsh-sidebar-scratchpad/main/assets/icon-180.png
description:
  en: A lightweight per-session scratchpad in the right sidebar that autosaves notes locally, and copies them or inserts them into the composer draft in one click.
  zh: 右侧栏里的轻量每会话草稿纸：随手记想法、提纲或待办，自动保存在本机，可一键复制或追加到输入框。
```

- `category` 选 `ui`（UI 增强）；`name` 写成 `owner/repo`；`description.en` 单行、以句号结尾，只陈述功能；`icon` 必须是 GitHub 图床上的**位图**（png/jpg/jpeg/webp，SVG 与第三方图床会被拒）——上面的 raw URL 要等仓库 push 后才会 200。
- `screenshots.json` 已放在仓库根，无需在 yml 里写截图；**不要**手写 `npm:` 字段，收录时自动映射。
- 合并后站点和 dsh-market 会自动重建收录，通常一天内生效。

### 3. 发 npm（可选，但推荐；现在 `dsh-sidebar-scratchpad` 名字是空的）

1. 确认已 `npm login` 且登录的是发布者账号；在插件根目录执行 `npm publish`（公开包，`publishConfig.access` 默认 public 即可；`files` 白名单已排除临时文件）。
2. 验证产物：`https://registry.npmjs.org/dsh-sidebar-scratchpad` 的 `dist-tags.latest` 是 `0.2.0`，且 `dist.tarball` 能下载后，才算可安装。pnpm 对 24 小时内发布的版本可能仍解析到旧缓存，立刻试装请带版本号：`dsh plugin --profile web add dsh-sidebar-scratchpad@0.2.0`。
3. npm 发布不影响收录，但市场条目能展示下载量；`package.json` 的 `repository` 已指回被收录的仓库，映射由 registry 自动采集，**不要**在 yml 里写 `npm:`。

### 4. 本地先试发布产物

```sh
# 在仓库根目录
npm pack                                   # 生成 dsh-sidebar-scratchpad-0.2.0.tgz
dsh plugin --profile <name> add ./dsh-sidebar-scratchpad-0.2.0.tgz
```

### 5. 提交前检查清单

- [ ] GitHub 仓库 `AAAlpha2128/dsh-sidebar-scratchpad` 已创建并 push（`package.json` 在根，`assets/icon-180.png` 可访问）
- [ ] 仓库 topic 含 `dsh-plugin`；仓库已创建满 1 天
- [ ] `icon` raw URL 返回 200 且是 PNG 位图
- [ ] PR 只新增 `data/plugins/AAAlpha2128__dsh-sidebar-scratchpad.yml`，内容与 `docs/awesome-dsh-plugin-entry.yml` 一致
- [ ] （可选）已 `npm publish` 且 registry 可见 `0.2.0`
- [ ] （可选）GitHub Release 已附 `.tgz`，yml 里加了 `tarball:`

## 兼容性

在 Windows 桌面端 DeepSeek Harness `0.3.0-rc.3` 上开发并验证（Node 侧无依赖，浏览器侧只依赖宿主提供的 React 与 `@deepseek-ai/*` 客户端模块的运行时注入：`@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-conversation`、`@deepseek-ai/dsh-client-ui-sidebar-right`）。`engines.dsh` 声明为 `^0.3.0-rc.3`。

## License

[MIT](./LICENSE) © 2026 Amy
