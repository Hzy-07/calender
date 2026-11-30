# 日程 Agent（Calendar Agent）

把截图、课件照片、聊天记录和自然语言，变成手机系统日历里真实存在的日程。

## 文档

| 文档 | 说明 |
| --- | --- |
| [PRD.md](./PRD.md) | 产品需求文档 v0.3.1：Web demo 范围冻结，M0/M1 拆分，验收标准（2026-10-26） |
| [feasibility.md](./feasibility.md) | 三端（Android / iOS / HarmonyOS）可行性调研与竞品矩阵（2026-10-25，2026-10-26 按冻结范围更新） |
| [docs/web-demo-decisions.md](./docs/web-demo-decisions.md) | Web demo 决策清单：32 个决策点、拍板记录与 D30 追问说明（2026-10-26） |
| [docs/web-demo-spec.md](./docs/web-demo-spec.md) | Web demo 规格：用户流程、界面裁剪、Markdown 表格交互、导出、验收清单 |
| [docs/parsing-contract.md](./docs/parsing-contract.md) | 解析契约：JSON 信封、字段、推断规则、追问、RRULE、`.ics` 映射、系统提示词 |
| [docs/chatbox-selection.md](./docs/chatbox-selection.md) | Web demo 前端底座选型：仅限 MIT 协议，选定 NextChat v2.16.1（2026-10-25） |
| [docs/web-demo-implementation.md](./docs/web-demo-implementation.md) | Web demo 实现记录：底座偏离说明、代码结构、验收核对、测试与构建结果（2026-10-26） |
| [docs/input-routes.md](./docs/input-routes.md) | 三路线输入（主动给 / 系统侧捕获 / 自然语言）+ 读日历先于写去重：定义、权限边界、时序、API、分层评测、分期（2026-10-30） |
| [docs/android-m1-plan.md](./docs/android-m1-plan.md) | Android M1 方案：WebView 壳 + JS Bridge 协议 + CalendarContract 读写骨架 + 工具链现状与里程碑（2026-10-30） |
| [docs/calendar-preview.md](./docs/calendar-preview.md) | 日历预览（月 / 3 日 / 日）：版式、数据来源、纯逻辑拆分与验证（2026-10-30） |
| [eval/README.md](./eval/README.md) | 事件抽取评测：字段规范、标注表、`evaluate.py`，以及 App 里「导出评测 CSV」的对拍流程（2026-11-23） |
| [docs/known-issues.md](./docs/known-issues.md) | 已知问题清单：已确认但未修的产品缺口、复现步骤、根因与修法候选（2026-11-30） |
| [docs/project-proposal.md](./docs/project-proposal.md) | 双百工程项目申报表填写稿：研究目的与基本思路、前沿性与独特之处、应用价值、已有成果、未来工作安排、预期成果（2026-10-27） |

## 一句话结论

取图需要用户主动发送。Android 可以 1-click 写入（`WRITE_CALENDAR` 授权后静默写入）；iOS 写入可行；HarmonyOS 侧载需要开发者账号。首期只做 Web demo 和 Android：Web demo 做到解析 + 预览确认 + **导出 `.ics`**（浏览器没有系统日历写入能力），写入由 Android 完成。

## 快速开始

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm test         # 单元测试（vitest）
pnpm lint         # ESLint（next/core-web-vitals）
pnpm e2e          # 端到端（Playwright + 本地 mock 模型，需本机 Chrome）
pnpm build        # 生产构建
pnpm build:webview  # 静态导出并塞进 Android 壳 assets（android/app/src/main/assets）
```

### Windows 一键启动

双击根目录的 `启动.bat`：起本地服务 → 等端口就绪 → 用 Edge 的**应用模式**打开一个无地址栏窗口（等价于桌面应用）。关闭控制台窗口即停止服务。

- 3000 已被占用时自动顺延到 3001…3010，窗口跟着**真实端口**走，不会开错页面
- 如果 3000 上已经是本应用（比如重复双击），只开窗口、不重复起服务

- 前置：装 Node.js 20+（本机装在 `C:\Users\PC\tools\node`，脚本会自动把它加进 PATH）
- 桌面快捷方式指向这个 bat，双击即可；找不到 Edge 时回退默认浏览器

### Windows 通知采集（可选）

桌面浏览器读不到系统通知，项目用本机小服务补上这条链路：

双击 `启动通知采集.bat` → PowerShell 轮询通知中心（WinRT `UserNotificationListener`）→ 投递给 `http://127.0.0.1:3101` → 网页顶栏出现「通知 · N」→ 点开，选一条「解析成日程」。

- 需要一次「通知访问」授权（设置 → 隐私和安全性 → 通知 → 允许应用访问通知；本机已授权）
- 数据只在本机流转，不上传；通知历史落盘到 `.notify-history.json`（gitignore），**桥重启不丢**；关闭采集窗口即停止采集
- 页面通过 SSE（`GET /events`）实时接收，窗口切到后台/最小化也能立刻收到并自动解析——不再受浏览器定时器节流影响；SSE 不可用时退回 10 秒轮询
- 桥只放行 `localhost` / `127.0.0.1` 来源的网页请求，其它站点一律 403 —— 防止任意网页读走通知或伪造投递
- 局限：只能拿到通知中心里**尚未被清理**的通知；用户清空通知中心后就取不到了
- 相关脚本：`scripts/win/notify-bridge.mjs`（桥 + SSE + 落盘）、`scripts/win/notification-collector.ps1`（采集）、`scripts/win/probe-notifications.ps1`（权限自检）

## Android 壳（A1，可构建）

```powershell
# 前置：JDK 21（AGP 8.x 不兼容 JDK 25）+ Android SDK；Gradle 依赖可走镜像，见 docs/android-m1-plan.md §2
node scripts/build-webview.mjs   # Web 产物 → android/app/src/main/assets（首次必须）
android\build-apk.bat            # 自动定位 JDK/SDK 并 assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk（≈2.3 MB）
```

本机已验证的工具链（2026-11-30）：JDK 21 在 `%USERPROFILE%\tools\jdk-21`、SDK 在 `D:\Android\sdk`（platform-tools / platform-35 / build-tools 35 / emulator / `system-images;android-35;google_apis;x86_64`）。

- `android/`：WebView 壳（`MainActivity.kt` + `CalendarStore.kt`），解析与查重仍走 Web 层，原生只做权限、`CalendarContract` 读写和「系统分享 → 文本注入」
- 实现细节、构建命令与三个必知坑（`const val` 不能是 Array、AGP 丢弃下划线开头目录、Gradle 不读系统代理）见 [docs/android-m1-plan.md](./docs/android-m1-plan.md) §7.1
- 当前 `assembleDebug` 通过、APK ≈2.3 MB 且 Web assets 全部打进包；AVD `CalendarAgent`（Android 15 / API 35、WHPX 加速）实测可安装并跑通首启向导，模拟器带 `CalendarProvider`，壳内「写入系统日历」能真实落库；设备联调用 `scripts/android-device-smoke.mjs`（WebView CDP + Playwright），桥排查用 `scripts/android-diag-bridge.mjs snapshot`

首次打开会走「配置 Key」向导：填 OpenAI 兼容的 Base URL / API Key / 模型名即可；不配置也能用内置示例表格走通界面。

## 当前状态

- 阶段：**M0 Web demo 已实现并通过验证**（2026-10-26）；**2026-10-30 增补三路线输入信封与「读日历先于写」去重**
- 代码：`app/` + `components/` + `lib/` + `tests/` + `e2e/`；纯前端 BYO Key，无服务端/账号/额度，无第三方 UI 库
- 输入来源（`MessageSource`）：图片 / 文字 / 剪贴板（粘贴即标记）/ 通知（Android 内测）/ 系统分享；相对时间以**采集时刻**为锚点，通知延迟到达也不会算错周
- 读日历去重：顶栏「日历快照」可导入系统日历导出的 `.ics`（`lib/ics-import.ts` 本地解析，不上传）；`lib/dedupe.ts` 按标题相似度 + 开始时间容差 + RRULE 发生匹配判定「已存在」，命中项标徽标并自动取消勾选（导出默认跳过，手动重新勾选可覆盖）；快照超过 24h 顶栏提示「已过期」；同一批解析结果内部时间重叠再标「时间重叠」（只提示不拦截）；Android 侧 `CalendarContract` 行数据用 `lib/calendar-contract.ts` 归一化成同一 `ExistingEvent` 形态（已接入壳，A2）
- 剪贴板入口：输入框左侧「读剪贴板」按钮（`navigator.clipboard.readText`，需浏览器授权），读入文字后来源标为「剪贴板」——Web 端对路线②的最小演示
- Android 壳（A1，2026-10-30）：`android/` 已可 `assembleDebug` 出包（≈2.4 MB），`WebViewAssetLoader` 加载静态产物、`CalendarBridge` JS 接口（`ping`/`calendar.permissions`/`calendar.ensure`/`calendar.query`/`calendar.insert`/`clipboard.read`/`notification.status`/`notification.openSettings`）、`ACTION_SEND` 文本注入 + bootstrap 下发；图片分享留 A2 后续，通知监听留 A4
- 读系统日历查重（A2，2026-10-30）：壳里收到 `bootstrap` 且已授权时自动 `calendar.query`（前后 30 天）→ `parseCalendarContractRows` → 与 `.ics` 快照合成「已存在」视图，顶栏「系统日历 · N」按钮可手动重读；浏览器行为不变
- 写系统日历（A3，2026-10-30）：壳里每张日程表多一个「写入系统日历」按钮，只写勾选条目（重复项默认未勾选），写后**回读核对**（`lib/native-insert.ts`），提示区分「全部通过 / 部分失败 / 回读没找到」
- 剪贴板与通知（A4，2026-10-30）：壳里「读剪贴板」走原生 `clipboard.read`；`NotificationRelay`（`NotificationListenerService`）把通知文字推给 Web 层并标来源「通知 · 包名」——**只做内测/侧载版**，商店版不带通知监听入口
- 默认模型（2026-11-26）：首启向导预填 DeepSeek（`https://api.deepseek.com/v1` / `deepseek-chat`）。DeepSeek 没有视觉能力，**解析截图要换视觉模型**（通义 `qwen-vl-max`、小米 MiMo 等）——这条只在首次配置时生效，已经存在 localStorage 里的旧配置不受影响
- 评测导出（2026-11-23）：表格工具栏新增「导出评测 CSV」，把解析结果拍平成 `eval/evaluate.py` 认的六列（`sample_id,title,start,end,all_day,location`）；支持「本次解析 / 本会话全部按顺序编号」，编号导出后自动 +1，时间按事件时区写成标注口径。评测链路不再是手工复制（见 [eval/README.md](./eval/README.md)）
- 评测基线（2026-11-30）：`deepseek-chat` 跑完 15 条 dev 样本——召回 91.7%、误添加 0%、开始时间 90.9%；标题规则迭代后**标题正确率 45.5% → 81.8%**，剩余 3 条是标注与原文不一致（见 eval/README.md）
- 通知桥加固（2026-11-30）：历史落盘 + SSE 实时推送；采集不再依赖 3 秒轮询，窗口最小化也能即时解析
- 构建隔离（2026-11-30）：`npm run dev` 用 `.next-dev`，`build` / `build:webview` 用 `.next`，构建不再覆盖 dev 缓存（此前每次构建后 dev 都会 500，需要重启）
- 验证：单测 **278 用例全绿**（含 `ics-import` 26、`dedupe` 35、`calendar-contract` 21、`native-insert` 7、`calendar-grid` 31）；E2E **23/23** 场景通过（2026-10-26 基线，需本机 Chrome，之后未复跑）；生产构建 `/` 路由 62.8 kB、**First Load JS 166 kB**（2026-11-30 复测；10-26 基线 57.8 / 161），首屏约 390 ms
- 实现偏离：前端底座由「fork NextChat v2.16.1」改为选型文档预留的回退项「自研极简 Next.js 对话壳」，原因与差异见 [docs/web-demo-implementation.md](./docs/web-demo-implementation.md) 第 2 节
- 无账号设备可写（A5，2026-10-30）：设备上没有可写日历时自动创建 `ACCOUNT_TYPE_LOCAL` 本地日历「日程 Agent」（桥接口 `calendar.ensure`，见 [docs/android-m1-plan.md](./docs/android-m1-plan.md) §7.6），**不需要 Google 账号、不需要 GMS、不联网**；已在未登录任何账号的 API 37 模拟器上跑通「写 2 条 → 回读核对通过 → 重复添加判「已存在」且默认不勾选」
- 可选写入目标日历（A6，2026-10-30）：设置新增「写入日历 → 目标日历」下拉（`calendar.list` 桥），可选「自动」或任意可写日历并记住选择；选具体日历后写入不再走自动建日历逻辑（见 [docs/android-m1-plan.md](./docs/android-m1-plan.md) §7.7）
- 布局修复（2026-10-30）：`.sr-only` 的表格 caption 用绝对定位把文档撑高、导致整页可滚/输入框跟着滚走 → `.scrollArea` 加 `position: relative` 后文档高度等于视口，输入框稳定固定在底部；同时给 viewport 加 `interactiveWidget: "resizes-content"`，软键盘弹出不再顶掉输入框（见 §7.8）
- 日历预览（2026-10-30，Web + 壳共用）：顶栏「日历」进入月 / 3 日 / 日三种视图（对齐 Google 日历版式：月网格 6×7 + 日程 chip + 「还有 N 项」、时间轴带全天行与红色「现在」线、`‹ 今天 ›` 翻页、视图分段切换）；数据 = 本次会话解析结果（蓝）+ 系统日历（绿）+ `.ics` 快照（橙），纯逻辑在 `lib/calendar-grid.ts`（见 [docs/calendar-preview.md](./docs/calendar-preview.md)）
- 事件详情 → 分屏编辑（2026-10-30）：点预览里的日程 chip / 时间块弹详情卡片（时间、地点、来源）；「在对话中编辑」切成**上半日历 / 下半对话**，引用条显示当前编辑的事件，输入框预填 `修改这个事件：「标题」，<时间>，地点：X。改成：`，补完「改成…」发送即可让模型改期/改地点（见 [docs/calendar-preview.md](./docs/calendar-preview.md) §4.1）
- 后续：Android 壳（WebView 复用 demo）+ `CalendarContract` 实时读日历查重 + 分享/剪贴板自动采集（内测版才加通知监听），见 [docs/input-routes.md](./docs/input-routes.md) 第 8 节分期
- 改期与冲突（2026-11-30）：后一条消息含「改到/改期/推迟」且同标题 → 旧日程标「已被改期」并默认不勾选（手动可重勾）；跨消息的同时间事件会提示「时间重叠 N 分钟」；同批到达的多条通知按队列依次自动解析。KI-1/KI-2/KI-3 均已在 [docs/known-issues.md](./docs/known-issues.md) 关闭
- 剩余待定：M0 工期/人力（D32）、正式品牌名、公网部署时点（公网前需补上传前告知与密钥扫描）