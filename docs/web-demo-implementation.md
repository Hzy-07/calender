# Web demo 实现记录（M0）

对应规格：[web-demo-spec.md](./web-demo-spec.md)、解析契约：[parsing-contract.md](./parsing-contract.md)。
记录日期：2026-10-26。

## 1. 结论

M0 Web demo 已完成并跑通：纯前端、BYO Key、多图解析、Markdown 表格交互、追问、RRULE 展示、`.ics` 导出、8 类错误态、示例模式、移动端布局与 `?debug=1` 调试面板。

| 验证项 | 结果 |
| --- | --- |
| 单元测试 `pnpm test` | 10 个文件 **177 个用例全绿**（2026-10-30 口径） |
| 端到端 `pnpm e2e` | **17/17 步骤通过**（Playwright + Chrome，含图片压缩、多图、追问、6 类错误、示例模式、移动端、调试面板） |
| 类型检查 `pnpm typecheck` | 通过（`tsc --noEmit`，strict） |
| 生产构建 `pnpm build` | 通过；首页静态预渲染，First Load JS **142 kB**（shared 102 kB） |
| 首屏（本地 `next start`，Chrome 冷启动） | 约 **390 ms** 完成 load，传输约 **151 kB** |
| 图片压缩（1080×2400 → 长边 768） | 平均 **152 ms/张**（3 次：185/136/134 ms），远低于 500 ms 目标 |
| 依赖许可 | 无 GPL/AGPL；唯一非宽松项是 Next.js 可选的 `@img/sharp-win32-x64`（`Apache-2.0 AND LGPL-3.0-or-later`），不进浏览器产物 |

## 2. 前端底座：采用「自研极简 Next.js 对话壳」而不是 fork NextChat

[docs/chatbox-selection.md](./chatbox-selection.md) 的结论是 fork NextChat v2.16.1（MIT），并在第六节给出回退顺序：NextChat → big-AGI → **自研极简 Next.js 对话壳**。实现阶段跳过前两项、直接采用第三顺位，理由如下：

1. **拉取失败**：`git clone https://github.com/ChatGPTNextWeb/NextChat` 在本机被 RST（codeload 可下载，但 fork 工作流需要完整 git 历史与后续 cherry-pick）。
2. **构建链风险**：NextChat 锁定 yarn + 部分依赖走 GitHub tarball（如 `rt-client`），与仓库既定的 pnpm 工作流冲突，且离线/镜像环境不可复现。
3. **裁剪面反而更大**：M0 只需要「对话 + 传图 + 表格 + 导出」，NextChat 的 PWA、MCP、云同步、模型市场都要裁掉；自研壳按契约直接实现，代码量约 5.5k 行、无第三方 UI 库。
4. **回退条款已覆盖**：该方案是选型文档预先列明的合法回退项，不是临时改口径。差异范围：不使用 NextChat 的任何代码/品牌资源，因此 MIT 上游署名义务不适用（本仓库自身许可另行确定）。

代价：没有 NextChat 的多会话同步、插件生态等能力；M0 规格也不需要。

## 3. 代码结构

```text
app/                 Next.js App Router 外壳（layout / page / globals.css）
components/          UI 组件（CSS Modules，无 UI 库、图标为内联 SVG）
  Sidebar            会话列表
  Composer           粘贴/拖拽/上传、压缩、≤4 张、Enter 发送
  MessageList        消息流、错误卡、示例横幅、复制 Markdown
  CalendarTable      可交互表格（勾选/分组/置信度/编辑/删除/导出）
  EventEditDialog    行编辑（全天、结束自动纠正、RRULE 快捷插入）
  ClarifyBubble      追问气泡（missing_time / confirm）
  ModelField         模型名：从 /models 拉取 + 下拉选择 + 手动兜底
  OnboardingWizard   首启向导（三项必填 + 测试连接可跳过）
  SettingsDialog     设置（允许清空 Key、长边档位、连接测试）
  ImportGuideDialog  导出后的 4 条导入路径
  Toast / DebugPanel 全局提示、?debug=1 浮层
lib/                 纯逻辑（无 React 依赖，可单测）
  types.ts           类型唯一事实来源
  time.ts            时区/格式化（浏览器时区 + TZID）
  storage.ts         localStorage 读写（前缀 calendar-agent:）
  image.ts           校验 + 压缩（长边 512/768/1024/原图）
  prompt.ts          契约 §7 系统提示词 + 追问/修复提示
  llm.ts             OpenAI 兼容 chat/completions、90s 超时、JSON 修复重试
  contract.ts        信封解析/校验/归一化、按标题+startAt 合并、≤10 截断
  rrule.ts           RRULE → 人话、校验
  ics.ts             手写 RFC 5545 序列化（CRLF、75 octet 折行、VTIMEZONE、VALARM、UID 哈希）
  markdown.ts        纯 Markdown 表格生成（复制用）
  errors.ts          HTTP/网络错误分类 + 12 类中文文案与下一步动作
  models.ts          GET {baseUrl}/models（口径照搬 NextChat 的 models()）
  use-chat.ts        会话状态机：逐图解析、追问暂停/恢复、取消、重试、持久化
e2e/                 mock 模型服务 + Playwright 端到端脚本（17 个场景）
tests/               vitest 单测（contract / ics / rrule / markdown / prompt / llm）
```

## 4. 关键实现口径

- **BYO Key**：`Base URL` / `API Key` / 模型名存 `localStorage`（键前缀 `calendar-agent:`），浏览器直连用户填写的 Base URL，无任何服务端中转；未配置 Key 时不发请求，直接渲染内置示例（两条：每周重复课程 + 普通截止事项）。
- **多图**：单条消息 ≤4 张、单张 ≤10MB；逐张独立请求，按「第 N 张图」分组，合并后 ≤10 条（标题 + startAt 去重，`needsConfirm=false` 优先）。
- **追问**：每个用户消息最多 1 次；`missing_time` 优先、`confirm` 其次；回答后带「用户对上一轮追问的回答」继续；二次追问降级为需确认行而不是无限循环。
- **表格**：10 列（勾选/标题/开始/结束/全天/地点/提醒/重复/置信度/操作）；`inferred` 单元格显示 `*`；置信度 <0.7 红色、<0.9 黄色；需确认行高亮且默认不勾选；窄屏（≤760px）折叠全天/重复/置信度并提示可横向滑动。
- **导出**：手写 ICS 序列化，`PRODID:-//Calendar Agent//Web Demo//CN`、`CALSCALE:GREGORIAN`、TZID + VTIMEZONE、全天 `VALUE=DATE`（结束日期排他）、`VALARM`、`RRULE` 原样透传、UID 用 FNV-1a 稳定哈希；文件名 `calendar-agent-YYYYMMDD.ics`；导出后弹导入指引。
- **错误态**：未配置 / 401 / 429 / 网络 / 超时 / 模型不支持图片 / JSON 不合法 / 图片不可用 / 导出失败 / 5xx / 已取消 / 未知，共 12 类（覆盖规格的 8 类），每类有中文文案 + 下一步动作（去配置、检查 Key、重试、换模型、压缩后重试、复制等）。
- **调试面板**：仅 `?debug=1` 渲染，记录 parse/clarify/error 与耗时，可复制 JSON；非调试 URL 下不渲染（E2E 有断言）。
- **隐私**：无服务端、无账号、不上传任何数据；构建产物与源码中无真实 Key（本仓库从未写入 Key，配置只存在于浏览器）。

## 5. 规格验收清单核对

| # | 验收项 | 状态 |
| --- | --- | --- |
| 1 | 首启向导配置 Key，请求直达用户 Base URL | ✅ 向导 + 设置页；E2E 用本地 mock Base URL 直接收到请求，可证明无中转 |
| 2 | 单图 → 表格 → 行编辑 → 勾选 → 导出 `.ics` | ✅ E2E 全链路；`.ics` 结构、CRLF、TZID、RRULE、VALARM 均有断言 |
| 3 | 表格列齐全、复制得到纯 Markdown | ✅ 10 列齐全；复制内容断言不含按钮 HTML |
| 4 | 多图（2 张）按图分组、合并 ≤10 | ✅ E2E 2 张图 4 条，分组合并、needsConfirm 不默认勾选 |
| 5 | 「下周三」触发 1 次 `missing_time` 追问 | ✅ E2E 验证选项、回答后出表格、选项随后禁用（不重复追问） |
| 6 | `needsConfirm` 高亮、默认不勾选、`confirm` 追问可用 | ✅ 多图场景验证高亮/不勾选；E2E 新增 `confirm` 追问点「都是」后继续解析 |
| 7 | 每周课程 RRULE 导出后为重复日程 | ✅ `RRULE:FREQ=WEEKLY...` 透传并有断言；真实日历导入建议按第 7 节手工抽验 |
| 8 | `inferred` 单元格有 `*` | ✅ `formatEventTime`/表格渲染 `*`，页面可见 |
| 9 | 8 类错误态文案与按钮 | ✅ 覆盖 12 类；E2E 验证 401/429/网络/不支持图片/JSON 修复/图片过大 |
| 10 | 未配置 Key 示例表格不白屏 | ✅ E2E 示例模式（只读示例 + 去配置入口） |
| 11 | 长边 768 可调，压缩 <500ms/张 | ✅ 512/768/1024/原图四档；实测 152ms/张（1080×2400） |
| 12 | 移动端可用、窄屏可读、首屏 ≤2s | ✅ 390×844 移动端 E2E；窄屏折叠 + 横向滚动；首屏约 390ms |
| 13 | 无 GPL/AGPL、产物无密钥 | ✅ 见第 1 节许可说明；源码/产物无 Key |
| 14 | 调试面板仅 `?debug=1` | ✅ E2E 断言非调试 URL 不渲染 |
| 15 | MCP 路由不可达 | N/A：自研壳无 MCP 路由（NextChat 才需要的裁剪项） |

## 6. 测试与构建命令

```bash
pnpm install
pnpm dev            # http://localhost:3000
pnpm typecheck      # tsc --noEmit
pnpm test           # vitest run，177 用例
pnpm build          # 生产构建
pnpm start          # 生产预览
pnpm e2e            # Playwright（自动启动 e2e/mock-llm.mjs；需本机 Chrome）
```

E2E 使用 mock 模型服务（`e2e/mock-llm.mjs`，端口 4567），不消耗真实 API Key；`pnpm e2e` 的截图与导出样例在 `e2e/artifacts/`（已 gitignore，可重新生成）。

## 7. 已知限制与后续

- **真实日历导入**：`.ics` 结构按 RFC 5545 实现并有单测，但 Google/Apple 日历的真实导入未做自动化（需要外部账号），建议在演示前手工抽验一次每周重复 + 全天事件。
- **Safari / iOS**：Windows 环境无法实测 Safari；代码已为 `createImageBitmap` 缺失、`clipboard` 失败、`download` 不可用准备回退路径（`<img>` 解码、复制降级、导出失败转复制）。
- **LGPL 依赖**：`@img/sharp-win32-x64` 是 Next.js 图像优化的可选依赖，仅服务端构建/运行时使用，不进浏览器包；若后续追求「全宽松许可」，部署到 Linux 时可裁剪 `sharp` 或改用静态导出（`output: "export"`）。
- **Mock 与真实模型差异**：E2E 验证的是交互与契约解析，真实模型的解析质量需按 PRD 在 M1 抽样评估。
- **公网部署前**：按 D20 补上传前告知；按规格做密钥扫描（gitleaks 或等价）；确认静态托管下 `?debug=1` 也不暴露敏感信息（当前调试面板只记录本地请求元信息）。

## 8. 变更记录

- 2026-10-26：M0 实现完成（自研极简 Next.js 15 对话壳，NextChat fork 偏离说明见第 2 节）；单测 85、E2E 17/17、生产构建 142 kB First Load JS。
- 2026-10-26（模型配置修正）：默认模型名原先硬编码为 `mimo-2.6-flash`，小米接口回 `400 Unsupported model`。
  - 模型名改为**从 `GET {Base URL}/models` 拉取**，不预制；实现照搬 NextChat v2.16.1 `app/client/platforms/*.ts` 的 `models()`（解析 `data[].id`、按返回顺序编号、无接口则回退手填）。新增 `lib/models.ts`、`components/ModelField.tsx`，向导与设置页共用。
  - `loadSettings()` 增加别名纠正：`mimo-2.6-flash → mimo-v2.6-flash`，避免旧 localStorage 继续报 400。
  - MiMo 端点请求体追加 `thinking:{type:"disabled"}`（思考 token 与 `max_tokens` 共用预算）。
  - user 消息追加「当前时间」锚点：无锚点时「下周三」被解析到三周后（实测 10/26 说「下周三」→ 11/19），加锚点后正确落到 11/4。
  - 单测 85 → 95（新增 `tests/models.test.ts` 7 例 + 请求体/提示词断言），typecheck 与生产构建通过，First Load JS 144 kB。
  - 真实接口验证：`/models` 返回 7 个模型；`mimo-v2.6-flash` 文本解析出 2 条日程，0 条需确认。

- 2026-10-30（三路线 + 读先于写）：
  - 输入信封 MessageSource（image/text/clipboard/notification/share）+ capturedAt 作为相对时间锚点；parseOnce 增加 
ow 参数，通知延迟到达不再算错周。
  - 新增 lib/ics-import.ts（自写 .ics 解析，26 用例）与 lib/dedupe.ts（标题相似度 + 时间容差 + RRULE 发生匹配 + 内部冲突，35 用例）；「读日历先于写」在 Web 端以 .ics 快照实现，命中即标「已存在」、默认不勾选、导出跳过。
  - 新增 lib/calendar-contract.ts（Android CalendarContract 行归一化，21 用例）+ docs/android-m1-plan.md（WebView 壳与 JS Bridge 契约）。
  - UI：日历快照导入弹窗、快照>24h 过期提示、内部时间重叠徽标、消息来源标签、输入框「读剪贴板」按钮。
  - 单测 95 → **177**，E2E 17 → **20/20**（新增读日历查重、内部冲突、剪贴板来源），生产构建 / 路由 49 kB / First Load JS 152 kB。