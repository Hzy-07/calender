# 日程 Agent（Calendar Agent）

把截图、课件照片、聊天记录和自然语言，变成手机系统日历里真实存在的日程。

## 文档

| 文档 | 说明 |
| --- | --- |
| [PRD.md](./PRD.md) | 项目需求文档（v0.1 草案，2026-10-25） |
| [feasibility.md](./feasibility.md) | 三端（Android / iOS / HarmonyOS）可行性调研与竞品矩阵（2026-10-25） |

## 一句话结论

Android 是唯一能做到「给图 → 自动解析 → 直接写入系统日历」的平台（`WRITE_CALENDAR` 授权后静默写入）；iOS 写入可行但取图受限；HarmonyOS 需 ArkTS 原生重写，成本最高。首期只做 Android。

## 当前状态

- 阶段：需求评审中（v0.1）
- 代码：暂无（本期只做调研与需求）
