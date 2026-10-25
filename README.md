# 日程 Agent（Calendar Agent）

把截图、课件照片、聊天记录和自然语言，变成手机系统日历里真实存在的日程。

## 文档

| 文档 | 说明 |
| --- | --- |
| [PRD.md](./PRD.md) | 项目需求文档（v0.2.1 草案，2026-10-25） |
| [feasibility.md](./feasibility.md) | 三端（Android / iOS / HarmonyOS）可行性调研与竞品矩阵（2026-10-25） |
| [docs/chatbox-selection.md](./docs/chatbox-selection.md) | Web demo 前端底座选型：仅限 MIT 协议，选定 NextChat v2.16.1（2026-10-25） |

## 一句话结论

取图需要用户主动发送。Android 可以 1-click 写入（`WRITE_CALENDAR` 授权后静默写入）；iOS 写入可行；HarmonyOS 侧载需要开发者账号。首期只做 Web demo 和 Android：Web demo 做到解析 + 预览确认（浏览器没有系统日历写入能力），写入由 Android 完成。

## 当前状态

- 阶段：需求评审中（v0.2.1）；Web demo 前端底座已定：NextChat v2.16.1（MIT，锁定版本）
- 代码：暂无（Web demo 已立项，尚未开工）
