# Web demo 前端底座（开源 chatbox）选型报告

> 决策日期：2026-10-25　范围：仅 **MIT 协议** 项目　关系：[PRD v0.3.1](../PRD.md) FR-01 / FR-02 / FR-05 / FR-10、[feasibility.md](../feasibility.md) 第六节
> 2026-10-26 补充：Web demo 范围已冻结，本报告第五节按 [决策清单](./web-demo-decisions.md) 更新为可执行的集成方案。

## 一、结论

**选定 `ChatGPTNextWeb/NextChat`（MIT），基线锁定 v2.16.1。**

- 仓库：https://github.com/ChatGPTNextWeb/NextChat
- 许可证：MIT（Copyright (c) 2023-2025 NextChat），已核对 `LICENSE` 原文
- 锁定基线：release tag **v2.16.1**（2025-07-29 发布）
- 上游活跃度：main 分支最近提交 **1d3dc33**（2026-10-20，"harden MCP server action authorization"），仓库未归档
- 选它的三条硬理由：
  1. **许可最省事**：MIT，可闭源修改、可商用、可去品牌化，无 AGPL/GPL 传染，也不像 LobeHub / Open WebUI 那样带附加条款；
  2. **接口与 Key 能力现成**：设置页原生支持「自定义接口」（Azure / OpenAI 兼容 Base URL）+「API Key」，Key 存浏览器本地，符合 FR-05「Key 不出浏览器」，也正好匹配 M0「纯 BYO Key、无服务端」的冻结决策；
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
- **商标不在 MIT 授权范围**：`NextChat` 名称、Logo、应用图标需替换。M0 先统一为文字标「日程 Agent」（正式产品名待定），Logo 后补。
- 上游同时运营官方 SaaS 与商业定制服务，但仓库代码为 MIT，不影响 fork。
- 传递依赖许可需在 M0 引入 `license-checker` 复核（Next.js / React / Tailwind 均为 MIT；若引入非 MIT 的图标或字体需替换）。
- **导出 `.ics` 不引入新依赖**：优先手写 ICS 序列化（约 200 行，见 [parsing-contract.md](./parsing-contract.md) 第 6 节），避免多一个许可面；若改用 `ical.js`（MIT）需补一次审查。
- MCP 模块裁剪后，上游 `1d3dc33` 的授权加固补丁**不需要** cherry-pick；需 grep 验证 MCP 路由/依赖已删除（质量门禁已定：GPL 硬门禁 + audit 高危必修，见 D30）。
- 结论：**许可合规无阻断**。

## 五、fork 与集成方案（M0 任务拆解，已按冻结决策更新）

1. **基线**：fork 自 tag `v2.16.1`，记录首个提交 SHA 并在 README 标注「上游基线」；升级走「季度评估 + 手动 cherry-pick」，不用自动同步。
2. **裁剪**：只保留 Web / PWA 构建目标；移除 `src-tauri`（桌面壳）、MCP / MCP Market、WebDAV / UpStash 云同步、首页营销区块、模型/面具市场入口。裁剪后跑一次全量构建与路由审计。
3. **界面**：文字标「日程 Agent」+ 主题色；首屏直接落对话页；中文 UI（不做多语言）；保留多会话历史（localStorage）。
4. **系统提示词**：用自定义 Mask（预设）注入 [parsing-contract.md](./parsing-contract.md) 第 7 节提示词，强制输出 ```` ```calendar-json ```` 信封；同时在请求层做校验与 1 次修复重试（不依赖模型 JSON mode）。
5. **日程表格渲染（核心改造）**：新增自定义消息渲染器——识别 ```` ```calendar-json ```` → 输出 **GFM Markdown 表格**（勾选/标题/开始/结束/全天/地点/提醒/重复/置信度/操作），并增强为可交互：首列勾选框、行点击打开编辑面板、行尾删除、`needsConfirm` 行高亮、默认勾选取 `defaultChecked`；复制消息得到纯 Markdown 表格。`clarify` 渲染为追问气泡（`missing_time` / `confirm` 两种，每条消息最多 1 次）。
6. **多图与压缩**：放开 NextChat 多图上传（单条 ≤4 张），上传前 `canvas` 压缩（默认长边 768，设置可选 512/768/1024/原图），逐张调用模型后按图序号合并结果。
7. **BYO Key**：沿用「自定义接口 + API Key + 模型名」，Key 仅存 `localStorage`；新增首启向导（首次使用引导配置 + 测试连接）；未配置时展示只读示例表格；M0 无默认通道、无服务端中转（`stream:false`、`temperature:0.1`）。
8. **导出 `.ics`**：勾选后前端生成单文件多 `VEVENT`（`TZID`/`VTIMEZONE`/`VALARM`/`RRULE`/全天 `VALUE=DATE`），Blob 下载 + 导入指引；不伪造系统日历写入。
9. **安全**：GPL/AGPL 扫描为**硬门禁**；`npm audit` 只修高危且可达项，**不做全量依赖升级**（锁定基线与大版本 breaking change 的代价见 [决策清单 D30](./web-demo-decisions.md#d30-追问为什么不把依赖全部升级到最新)）；MCP 模块删净、不 cherry-pick `1d3dc33`；产物/构建日志不得出现 Key（CI 加密钥扫描）；调试面板仅 `?debug=1` 可见。
10. **合规**：上传前第三方模型告知与同意 **M0 不做（D20）**，公网/外部演示前必须补齐；隐私页说明「图片直连用户配置的模型服务商，本站不转发、不存储」。

### M0 出口标准（前端侧，已更新）

- 图片/文本（含多图）→ 视觉模型 → 日程 JSON → **Markdown 表格**渲染/编辑 + 勾选 + 导出 `.ics`，端到端跑通；
- `.ics` 可被 Google Calendar / Apple 日历 / Outlook 成功导入，重复日程显示正确；
- 生产构建首屏 ≤2s（PRD 非功能要求），移动端 Safari/Chrome 可用；
- 抓包确认 Key 未离开浏览器、请求直达用户 Base URL；
- 代码扫描无 GPL/AGPL 依赖；产物无任何真实 Key；MCP 路由不可达。

## 六、风险与回退

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 上游发版节奏放缓：最近 tag 为 2025-07-29，距今约 15 个月（main 仍在提交） | 新特性/修复只能自己 cherry-pick | 锁 v2.16.1 + 自维护分支；每季度评估一次是否迁移 big-AGI |
| 上游把新能力只放官方 SaaS | fork 能力落后 | 以当前 v2.16.1 能力已满足 M0 为前提，不依赖新特性 |
| 深度改 UI 后与上游分叉扩大 | 升级成本上升 | 表格渲染走「新增组件 + 注册渲染器」，不改动消息主链路；保留 patch 清单 |
| 全量升级依赖到最新以求“安全” | 基线失效、breaking change、无回归网兜底 | 只修高危且可达项；大版本升级作为季度专项，先补冒烟测试（详见决策清单 D30） |
| NextChat 有 Tauri 桌面端代码，误引入增大包体 | 包体与攻击面 | 裁剪 `src-tauri`，CI 只构建 web 目标 |
| NextChat 的多图上传/压缩行为与假设不符 | 需改消息主链路，分叉扩大 | 先做最小验证：上传 hook 与 `uploadImage` 是否可无侵入替换压缩参数（M0 第 1 周验证） |
| 用户所选模型（含默认 MiMo 2.6 Flash）不支持图片 | 视觉链路不可用 | 首日实测；不支持则换 OpenAI 兼容视觉模型，表格与契约不变 |

**回退顺序**：NextChat v2.16.1 → big-AGI v2.1.2（MIT，维护更活跃，但要重做裁剪）→ 自研极简 Next.js 对话壳（约 1–2 人周，仅保留对话 + 传图 + 表格 + 导出）。

## 七、与 PRD 的对应关系

- FR-01 输入：NextChat 原生支持粘贴/上传图片（`isVisionModel` / `uploadImage`）；多图与长边 768 压缩在前端 hook 实现，单条 ≤4 张、单张 ≤10MB。
- FR-02 解析与预览：JSON → **Markdown 表格**（可交互增强）为自研渲染器；追问（`missing_time` / `confirm`）与低置信度默认勾选同属该渲染器。
- FR-05 BYO Key：首启向导 + 设置页「自定义接口 + API Key」，存 `localStorage`，直连 Base URL；M0 无默认通道。
- FR-09 告知同意：M0 不做（D20）；入口预留在 `uploadImage` 前，公网/外部演示前补齐。
- FR-10 导出 `.ics`：新增工具栏动作 + ICS 序列化模块，无服务端参与。
- 非功能「Web 首屏 ≤2s」：NextChat 为 Next.js 静态化产物，PWA 可缓存，M0 实测。
- 准确率 ≥90%：M0 不作为门禁；M1 内测抽样时按字段级口径评估。

## 八、实施更新（2026-10-26）

M0 实现阶段**未 fork NextChat**，直接采用本文第六节的第三顺位回退项「自研极简 Next.js 对话壳」。原因（`git clone` 被 RST、上游 yarn + GitHub tarball 依赖链与 pnpm 工作流冲突、M0 裁剪面反而更小）与差异范围见 [web-demo-implementation.md](./web-demo-implementation.md) 第 2 节。本文的硬约束（MIT/无 GPL-AGPL、不引入新依赖面、`.ics` 手写序列化）仍然有效，并已按此实现与复核。