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
| [docs/project-proposal.md](./docs/project-proposal.md) | 双百工程项目申报表填写稿：研究目的与基本思路、前沿性与独特之处、应用价值、已有成果、未来工作安排、预期成果（2026-10-27） |

## 一句话结论

取图需要用户主动发送。Android 可以 1-click 写入（`WRITE_CALENDAR` 授权后静默写入）；iOS 写入可行；HarmonyOS 侧载需要开发者账号。首期只做 Web demo 和 Android：Web demo 做到解析 + 预览确认 + **导出 `.ics`**（浏览器没有系统日历写入能力），写入由 Android 完成。

## 快速开始

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm test       # 单元测试（vitest）
pnpm e2e        # 端到端（Playwright + 本地 mock 模型，需本机 Chrome）
pnpm build      # 生产构建
```

首次打开会走「配置 Key」向导：填 OpenAI 兼容的 Base URL / API Key / 模型名即可；不配置也能用内置示例表格走通界面。

## 当前状态

- 阶段：**M0 Web demo 已实现并通过验证**（2026-10-26）
- 代码：`app/` + `components/` + `lib/` + `tests/` + `e2e/`；纯前端 BYO Key，无服务端/账号/额度，无第三方 UI 库
- 验证：单测 95 用例全绿；E2E 17/17 场景通过（图片压缩、多图、追问、6 类错误、示例模式、移动端、调试面板）；生产构建 First Load JS 142 kB，首屏约 390 ms；图片压缩平均 152 ms/张
- 实现偏离：前端底座由「fork NextChat v2.16.1」改为选型文档预留的回退项「自研极简 Next.js 对话壳」，原因与差异见 [docs/web-demo-implementation.md](./docs/web-demo-implementation.md) 第 2 节
- 剩余待定：M0 工期/人力（D32）、正式品牌名、公网部署时点（公网前需补上传前告知与密钥扫描）