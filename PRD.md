# 「日程 Agent」App 需求文档（PRD）

| 项目 | 内容 |
| --- | --- |
| 产品名 | 日程 Agent（暂定） |
| 文档版本 | v0.2.1（草案） |
| 日期 | 2026-10-25 |
| 状态 | 待评审 |
| 立项范围 | Web demo（解析 + 预览确认，不写日历）+ Android MVP（写入系统日历） |
| 首期平台 | Web + Android（iOS / HarmonyOS 本期不做） |
| 依据 | [三端可行性调研](./feasibility.md)（2026-10-25） |

## 1. 背景与问题

用户每天从课件、海报、群聊截图、会议邀请里获得日程信息，但把它变成手机日历里的一条真实日程，仍要手动新建、逐项填时间地点。对话式大模型（如豆包、DeepSeek 等 App）能看懂图片和自然语言，却没有手机日历的写入权限——「看懂」和「落库」之间断了一环。

本产品要补的就是这一环：**把用户给的图片/文字，变成手机系统日历里真实存在的日程**。

## 2. 产品目标

- **北极星指标**：每周成功写入系统日历的日程条数。
- **体验目标**：从选图/发图到 Android 落库 ≤15 秒、用户操作 ≤3 次（选图 → 确认 → 完成）。
- **质量目标**：时间/日期/地点字段解析准确率 ≥90%；写入成功率 ≥99%。
- **成本目标**：单次日程解析成本 ≤¥0.02；免费额度 20 次/日/账号。

## 3. 目标用户与核心场景

| 用户 | 场景 | 输入形态 |
| --- | --- | --- |
| 学生 | 课程表、考试安排、作业截止 | 课件照片、班级群截图 |
| 职场人 | 会议邀请、活动通知 | 邮件/IM 截图、海报 |
| 家长 | 学校通知、班级活动 | 群聊截图、纸质通知拍照 |
| 通用 | 口头安排转日程 | 自然语言文本 |

## 4. 范围

**立项（Web demo）**：单张图片或一段文字 → 解析出 1–10 条日程 → 用户在聊天式界面预览、勾选确认。浏览器没有系统日历写入能力，**Web demo 只做到确认，不写日历**；写入由 Android 端完成。

**首期（Android MVP）**：在 Web demo 的解析/确认结果之上，把用户选中的日程写入手机系统日历。

**本期不做**：iOS / HarmonyOS 客户端；系统级截屏监听与后台取图；无障碍读屏抓取；实时语音输入；复杂重复规则（RRULE）可视化编辑；多人邀请与会议室；双向日历同步；应用内支付与充值。

**技术前提**（见可行性报告）：Android 授权 `WRITE_CALENDAR` 后可静默写入；`MediaProjection` 每次会话都需用户确认，因此**不做自动截屏**，取图一律由用户主动上传/发送。Web 端复用开源轻量 chatbox，已选定 **NextChat v2.16.1（MIT，锁定版本）**，选型与许可审查见 [docs/chatbox-selection.md](./docs/chatbox-selection.md)。

## 5. 功能需求

优先级：P0 = MVP 必须；P1 = 第二迭代。

### FR-01 图片与文本输入（P0）

- 对话式入口，形态参考 DeepSeek App：聊天框 + 附件；支持粘贴/输入纯文本，或上传/选择单张图片。
- Web 端：浏览器上传或粘贴图片。Android 端：系统分享（`ACTION_SEND`，image/*）、相册选图（Photo Picker `ACTION_PICK_IMAGES`，API 33+，免存储权限）、相机拍照（`ACTION_IMAGE_CAPTURE` 或 `CAMERA` 权限）、纯文本输入。
- 单次最多 1 张图片，大小 ≤10MB，长边压缩至 1024px 后上传。
- 不做：读取相册全量截图、后台监听新截图、截屏授权（`MediaProjection`）——均超出本期且触发隐私与合规成本。

### FR-02 解析与预览（P0）

- 解析同 DeepSeek App 的实现思路：系统提示词 + 视觉/文本模型，输出结构化 JSON（标题、开始时间、结束时间、全天标记、地点、提醒、重复规则、置信度）。
- 前端复用 NextChat v2.16.1（MIT）的对话与传图能力，新增日程卡片渲染器把 JSON 渲染为可编辑的日程卡片；低置信度字段高亮。
- 一张图可解析出多条日程，上限 10 条；时间缺失或年份缺失时按「下一个未来时间点」推断，并标注「推断」。
- 支持多选/取消勾选要写入的日程；展示目标日历（默认主日历，可切换，Android 端）。
- 用户点「写入日历」才执行写入——这是产品对「自动」的边界：解析自动、写入前确认一次。
- 解析失败（超时、额度、模型报错）给出可重试提示，不静默失败。

### FR-03 写入系统日历（P0，Android）

- Web 端只负责预览与确认，写入由 Android 端执行；具体实现参考 GitHub 上同类日程/待办 App（选型与许可见开放问题）。
- 主路径：`ContentResolver.insert(CalendarContract.Events.CONTENT_URI)` 直接写入，需 `WRITE_CALENDAR`；读取可选日历列表需 `READ_CALENDAR`。
- 写入前必须带 `CALENDAR_ID`、`DTSTART`、`EVENT_TIMEZONE`，非全天事件带 `DTEND`。
- 兜底路径：无可用日历或写入异常时，改用 `Intent("android.intent.action.INSERT", Events.CONTENT_URI)` 拉起日历 App 由用户保存，保证不丢数据。
- 写入成功后回显「已加入日历」，提供「查看」跳转系统日历。

### FR-04 重复与冲突处理（P0，Android）

- 写入前检查同标题 + 开始时间 ±5 分钟内的已有日程，命中则提示「可能重复」，用户可跳过。
- 同日同时段多个日程不阻断，仅在预览页提示冲突。

### FR-05 自带模型 Key（BYO Key，P0）

- 用户可填写自己的模型 API Key 与 Base URL，在 chatbox 中配置。
- Key 仅保存在本地（浏览器本地存储 / Android Keystore），不上传自有服务器、不写入日志。
- 未配置 Key 时走默认预配通道。

### FR-06 默认额度与限流（P0）

- 默认通道每日 20 次免费解析，按「账号 + 设备」双维度计数，服务端为准。
- 超额提示明日恢复或引导配置自有 Key。
- 限额、滥用判定逻辑对用户可见（设置页展示今日剩余次数）。

### FR-07 解析历史（P1）

- 本地保存最近 7 天的解析记录（不含原图），支持一键重写、删除。
- 可选上传历史到服务器，实现多设备同步。

### FR-08 错误与状态（P0）

- 覆盖：无网络、模型超时、额度用尽、日历权限被拒（Android）、无可用日历账户（Android）、写入失败（Android）。
- 每类错误给出下一步动作（重试 / 去授权 / 去设置 / 改用系统日历手动添加）。

### FR-09 权限与隐私引导（P0）

- Android 端按需申请日历权限，不在启动时批量索权；日历权限被拒后仍可解析与预览，只在写入时提示授权。
- Web 端首次上传图片前告知「图片会发送给第三方模型」并取得同意。
- 设置页提供第三方模型数据处理说明与隐私政策入口。

## 6. 非功能需求

| 类别 | 要求 |
| --- | --- |
| 性能 | 解析 P90 ≤8 秒（Web / Android 同口径）；Web 首屏 ≤2 秒；Android 冷启动 ≤2 秒；Android 安装包 ≤40MB |
| 兼容 | Android 8.0–16（minSdk 26），覆盖现代 Android 机型；Web 支持 Chrome / Edge / Safari 最近两个大版本 |
| 安全 | 传输 HTTPS；API Key 仅存本地（浏览器本地存储 / Android Keystore），不上送服务器、不写日志；Web 端复用 NextChat v2.16.1（MIT）的本地 Key 存储实现，fork 后锁版本并做季度安全巡检 |
| 成本 | 单次日程 ≤¥0.02；月成本上限可配；图片长边压到 1024px 以内 |
| 可观测 | 上报解析成功率、字段准确率（抽样人工标注）、写入成功率、单次成本 |
| 合规 | Web 端上传前告知并取得同意、隐私政策列明第三方模型接收方；Android 端 Play Data safety 申报日历读写与图片上传；提供账号删除 |

## 7. 系统权限与依赖

| 端 | 用途 | 权限/接口 | 说明 |
| --- | --- | --- | --- |
| Web | 上传图片/文本 | 浏览器 File API | 无系统权限；上传前告知 |
| Web | 网络 | HTTPS | 正常 |
| Android | 写日历 | `android.permission.WRITE_CALENDAR` | dangerous，运行时申请一次 |
| Android | 读日历（选目标日历/查重） | `android.permission.READ_CALENDAR` | dangerous，可降级为不查重 |
| Android | 相册选图 | Photo Picker `ACTION_PICK_IMAGES` | API 33+，无需权限 |
| Android | 相机 | `CAMERA` 或 `ACTION_IMAGE_CAPTURE` | 二选一 |
| Android | 网络 | `INTERNET` | 正常权限 |

## 8. 核心数据模型

```
Draft { id, sourceType(image|text), sourcePlatform(web|android), rawText?, createdAt }
ParsedEvent { draftId, title, startAt, endAt, allDay, location?, reminderMinutes?,
              rrule?, confidence{title,time,location}, inferred: bool }
CalendarTarget { accountName, calendarId, displayName, isPrimary }
```

## 9. 里程碑

| 阶段 | 内容 | 出口标准 |
| --- | --- | --- |
| M0 技术验证（1–2 周） | Web demo 解析链路（NextChat 基线裁剪 + 日程卡片渲染器 + 系统提示词）；Android 日历直写验证 | 解析准确率 ≥90%；现代 Android 机型写入成功率 ≥99% |
| M1 MVP（4 周） | Web demo（FR-01、FR-02、FR-08、FR-09 的 Web 部分）+ Android 写入（FR-03、FR-04） | 内测 50 人，周确认/写入 ≥500 条 |
| M2 增强（4 周） | FR-05～FR-07、成本优化 | 单次成本 ≤¥0.02，BYO Key 占比 ≥20% |

## 10. 验收标准（DoD）

1. Web demo：上传一张课件截图，3 次点击内完成解析与确认，日程卡片可编辑、可勾选。
2. Web demo：一张含 3 条日程的图片能拆出 3 条并分别确认。
3. Android：确认后 3 次点击内完成写入，系统日历可见该日程。
4. 日历权限被拒时，产品不崩溃，解析与预览仍可用。
5. 无可用日历账户时自动走 `INSERT` Intent，不出现死路。
6. BYO Key 配置后请求确实走用户自己的 Base URL（抓包验证），Key 不出现在任何日志。
7. 断网、超时、额度用尽三类错误均有明确文案与重试入口。
8. Web 端上传前有第三方模型告知与同意；Play 预发布报告无权限相关警告，隐私政策与 Data safety 一致。

## 11. 风险与开放问题

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 厂商 ROM 对直写日历行为不一致（落到错误账户/被拦） | 写入成功率下降 | M0 覆盖现代 Android 机型；失败自动降级 `INSERT` |
| 真实课件/海报解析准确率不足 90% | 「自动」体验不成立 | 保留强制确认页；先做「半自动」再逐步放开 |
| 免费额度被刷 | 成本失控 | 设备证明 + 账号/设备双限额 + 服务端计数 |
| 已选前端底座 NextChat 上游发版放缓（最近 tag v2.16.1 于 2025-07-29，main 仍有提交） | 新修复需自行 cherry-pick，与上游分叉扩大 | 锁定 v2.16.1 + 自维护分支；卡片渲染做成插件式新增组件；季度评估迁移 big-AGI（同为 MIT） |
| 向第三方模型发送日程截图的数据合规 | 审核/合规风险 | 单独同意 + 端侧 OCR 降级路径 + 隐私政策披露 |
| Play 审核对「日历写入 + 图片上传」口径 | 上线延期 | 预提交审核问询；商店页明确用途说明 |

**开放问题**：默认预配 token 的模型选型与地区合规；免费额度是否按自然月重置；Android 写入实现参考的 GitHub 同类 App 选型与许可；Web demo 与 Android 是否共用同一套提示词与解析后端。

> 已关闭：开源轻量 chatbox 选型 → NextChat v2.16.1（MIT），见 [docs/chatbox-selection.md](./docs/chatbox-selection.md)。
