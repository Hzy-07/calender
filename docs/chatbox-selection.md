# Web demo 前端底座（开源 chatbox）选型报告

> 决策日期：2026-10-25　决策人：项目组　范围：仅 **MIT 协议** 项目　关系：[PRD.md](../PRD.md) FR-01 / FR-02 / FR-05、[feasibility.md](../feasibility.md) 第六节

## 一、结论

**选定 `ChatGPTNextWeb/NextChat`（MIT），基线锁定 v2.16.1。**

- 仓库：https://github.com/ChatGPTNextWeb/NextChat
- 许可证：MIT（Copyright (c) 2023-2025 NextChat），已核对 `LICENSE` 原文
- 锁定基线：release tag **v2.16.1**（2025-07-29 发布）
- 上游活跃度：main 分支最近提交 **1d3dc33**（2026-10-20，"harden MCP server action authorization"），仓库未归档
- 选它的三条硬理由：
  1. **许可最省事**：MIT，可闭源修改、可商用、可去品牌化，无 AGPL/GPL 传染，也不像 LobeHub / Open WebUI 那样带附加条款；
  2. **接口与 Key 能力现成**：设置页原生支持「自定义接口」（Azure / OpenAI 兼容 Base URL）+「API Key」+ 访问码 `CODE`，Key 存浏览器本地，符合 FR-05「Key 不出浏览器」；
  3. **够轻、够熟**：Next.js + TypeScript 单体应用，仓库约 24 MB（对比 LibreChat ≈287 MB、LobeHub ≈1 GB），支持 PWA、Docker/Vercel 一键部署，中文文档与中文 UI 齐全，视觉模型（图片输入）已内置。

## 二、筛选口径

1. 必须是 **MIT**（用户口径）——排除 GPL-3.0 / AGPL-3.0 / Apache-2.0 / 自定义许可；
2. 形态必须是**可自托管的 Web 聊天前端**（能 fork 改 UI、能塞系统提示词、能传图）；
3. 需要具备：自定义 Base URL + BYO Key、图片输入、流式输出、中文 i18n、移动端可用；
4. 维护状态以「最近提交时间 + 最近发版时间」双指标衡量，归档/停滞者排除。

## 三、候选矩阵（数据抓取于 2026-10-25）

| 项目 | 许可证 | Stars | 最近提交 | 最近发版 | 技术形态 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| ChatGPTNextWeb/NextChat | **MIT** | 88,891 | 2026-10-20 | v2.16.1（2025-07-29） | TS / Next.js，PWA + 桌面壳 | ✅ **选定** |
| LibreChat-AI/LibreChat | MIT | 46,295 | 2026-10-25 | 发布频繁（2026-10-21） | TS / Node + MongoDB + 多用户鉴权 | 备选：功能全但重，demo 阶段运维成本高 |
| enricoros/big-AGI | MIT | 7,154 | 2026-10-25 | v2.1.2（2026-10-25） | TS / Next.js，功能密集 | 备选：维护最活跃，但 UI 复杂、裁剪面大 |
| mckaywrigley/chatbot-ui | MIT | 33,325 | 2024-08-03 | 无 release | TS / Next.js | ❌ 维护停滞约 2 年 |
| Chanzhaoyu/chatgpt-web | MIT | 31,370 | 2024-08-16 | — | Vue3 + Express | ❌ 仓库已归档 |
| chatboxai/chatbox | GPL-3.0 | 42,141 | 2026-09-24 | v1.23.5 | TS / Tauri 桌面客户端 | ❌ 非 MIT，且形态是桌面端 |
| CherryHQ/cherry-studio | AGPL-3.0 | 52,963 | 2026-10-25 | v2.1.8 | TS / Electron 桌面端 | ❌ 非 MIT |
| lobehub/lobehub（LobeChat） | LobeHub Community License（Apache-2.0 + 商业附加条件） | 83,480 | 2026-10-25 | nightly | TS / Next.js + 服务端 | ❌ 非 MIT，带附加条款 |
| open-webui/open-webui | Open WebUI License（BSD-3 + 品牌条款） | 156,714 | 2026-10-25 | v0.12.4 | Python + Svelte | ❌ 非 MIT，带品牌限制 |
| vercel/chatbot | Apache-2.0 | 21,004 | 2026-07-08 | — | TS / Next.js | ❌ 非 MIT |

> 说明：Stars 为 GitHub API 读数；「最近发版」取 releases feed。MIT 三家（NextChat / LibreChat / big-AGI）都能满足许可要求，差别在轻量与改造面，故按「轻量优先」取 NextChat。

## 四、许可证审查（NextChat）

- `LICENSE` 为 MIT 原文，允许：商用、修改、分发、私有化部署，允许闭源衍生；义务：保留版权声明与许可声明。
- **商标不在 MIT 授权范围**：`NextChat` 名称、Logo、应用图标需替换（PRD 要求自有品牌，不冲突）。
- 上游同时运营官方 SaaS 与商业定制服务，但仓库代码为 MIT，不影响 fork。
- 传递依赖许可需在 M0 引入 `license-checker` 复核（Next.js / React / Tailwind 均为 MIT；若引入非 MIT 的图标或字体需替换）。
- 结论：**许可合规无阻断**。

## 五、fork 与集成方案（M0 任务拆解）

1. **基线**：fork 自 tag `v2.16.1`，落地后记录首个提交 SHA 并在 README 标注「上游基线」；升级走「季度评估 + 手动 cherry-pick」，不用自动同步。
2. **裁剪**：只保留 Web / PWA 构建目标；移除 `src-tauri`（桌面壳）、MCP Market、WebDAV/UpStash 云同步等本期不用的模块，压包体与攻击面。
3. **界面**：品牌替换（名称/Logo/主题色）；首屏直接落到对话页，隐藏「面具/Mask 市场」等运营型入口。
4. **系统提示词**：用自定义 Mask（预设）注入日程解析提示词，强制输出严格 JSON（标题、开始/结束时间、全天、地点、提醒、重复、置信度、inferred 标记）。
5. **日程卡片渲染**（核心改造）：新增自定义消息渲染器——识别 ```` ```calendar-json ```` 代码块 → 渲染为可编辑的日程卡片（字段可改、可多选/取消勾选、低置信度字段高亮）；「写入日历」在 Web 端只做确认（导出 `.ics` 或交给 Android 端），不伪造系统日历写入。
6. **BYO Key**：沿用设置页「自定义接口 + API Key」，Key 仅存 `localStorage`；关闭任何服务端中转，保证请求从浏览器直连用户填写的 Base URL（FR-05 验收项）。
7. **安全**：评估并移植上游 2026-10-20 的 MCP 授权加固（`1d3dc33`）；因裁剪掉 MCP 模块，该项默认不可达，但需在 M0 复核。
8. **合规**：保留 MIT 版权声明；上传图片前弹第三方模型告知与同意（FR-09）；隐私页说明「图片直连用户配置的模型服务商」。

### M0 出口标准（前端侧）

- 图片上传 → 视觉模型 → 日程 JSON → 卡片渲染 + 勾选确认，端到端跑通；
- 生产构建首屏 ≤2s（PRD 非功能要求），移动端 Safari/Chrome 可用；
- 抓包确认 Key 未离开浏览器、请求直达用户 Base URL；
- 代码扫描无 GPL/AGPL 依赖。

## 六、风险与回退

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 上游发版节奏放缓：最近 tag 为 2025-07-29，距今约 15 个月（main 仍在提交） | 新特性/修复只能自己 cherry-pick | 锁 v2.16.1 + 自维护分支；每季度评估一次是否迁移 big-AGI |
| 上游把新能力只放官方 SaaS | fork 能力落后 | 以当前 v2.16.1 能力已满足 M0 为前提，不依赖新特性 |
| 深度改 UI 后与上游分叉扩大 | 升级成本上升 | 卡片渲染走「新增组件 + 注册渲染器」，不改动消息主链路；保留 patch 清单 |
| NextChat 有 Tauri 桌面端代码，误引入增大包体 | 包体与攻击面 | 裁剪 `src-tauri`，CI 只构建 web 目标 |

**回退顺序**：NextChat v2.16.1 → big-AGI v2.1.2（MIT，维护更活跃，但要重做裁剪）→ 自研极简 Next.js 对话壳（约 1–2 人周，仅保留对话 + 传图 + 卡片）。

## 七、与 PRD 的对应关系

- FR-01 图片/文本输入：NextChat 原生支持粘贴/上传图片（`isVisionModel` / `uploadImage`），单图 ≤10MB 与长边 1024px 压缩在前端加钩子实现。
- FR-02 解析与预览：JSON → 可编辑日程卡片为自研渲染器，其余对话能力直接复用。
- FR-05 BYO Key：设置页「自定义接口」+「API Key」，存 `localStorage`，直连 Base URL。
- FR-09 告知同意：在 `uploadImage` 入口插入首次使用的第三方传输告知弹窗。
- 非功能「Web 首屏 ≤2s」：NextChat 为 Next.js 静态化产物，PWA 可缓存，M0 实测。