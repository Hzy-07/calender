# 「日程 Agent」App 需求文档（PRD）

| 项目 | 内容 |
| --- | --- |
| 产品名 | 日程 Agent（暂定，品牌名待定） |
| 文档版本 | v0.3.2（Web demo 范围冻结 + 三路线/读先于写增补，决策全部收敛） |
| 日期 | 2026-10-26（v0.3.2：2026-10-30） |
| 状态 | Web demo 已实现并通过验证；Android M1 方案见 [docs/android-m1-plan.md](./docs/android-m1-plan.md) |
| 立项范围 | Web demo（解析 + 预览确认 + 导出 `.ics`，不写系统日历）+ Android MVP（写入系统日历） |
| 首期平台 | Web + Android（iOS / HarmonyOS 本期不做） |
| 决策依据 | [Web demo 决策清单](./docs/web-demo-decisions.md)（2026-10-26 拍板）、[三端可行性调研](./feasibility.md)、[前端底座选型](./docs/chatbox-selection.md) |
| 明细文档 | [Web demo 规格](./docs/web-demo-spec.md)、[解析契约](./docs/parsing-contract.md) |

## 1. 背景与问题

用户每天从课件、海报、群聊截图、会议邀请里获得日程信息，但把它变成手机日历里的一条真实日程，仍要手动新建、逐项填时间地点。对话式大模型（如豆包、DeepSeek 等 App）能看懂图片和自然语言，却没有手机日历的写入权限——「看懂」和「落库」之间断了一环。

本产品要补的就是这一环：**把用户给的图片/文字，变成手机系统日历里真实存在的日程**。

## 2. 产品目标

- **北极星指标**：每周成功写入系统日历的日程条数。
- **体验目标**：从选图/发图到 Android 落库 ≤15 秒、用户操作 ≤3 次（选图 → 确认 → 完成）。
- **质量目标**：时间/日期/地点字段解析准确率 ≥90%（**M1 起作为口径**；M0 不以准确率为门禁，改以演示场景跑通验收，见第 9/10 节）。
- **成本目标**：单次日程解析成本 ≤¥0.02（**M1 起**）。M0 为纯 BYO Key，模型调用成本由用户自付，产品无服务端成本。

## 3. 目标用户与核心场景

| 用户 | 场景 | 输入形态 |
| --- | --- | --- |
| 学生 | 课程表、考试安排、作业截止 | 课件照片、班级群截图（常为多图/长截图） |
| 职场人 | 会议邀请、活动通知 | 邮件/IM 截图、海报 |
| 家长 | 学校通知、班级活动 | 群聊截图、纸质通知拍照 |
| 通用 | 口头安排转日程 | 自然语言文本 |

## 4. 范围

### 4.1 M0：Web demo（范围已冻结）

对话式入口 → 图片（可多张）/文本 → 模型解析为结构化日程 → **Markdown 表格**展示与编辑 + 勾选 → **导出 `.ics`**。浏览器没有系统日历写入能力，Web demo 不写日历；`.ics` 可由系统日历/Google Calendar/Outlook 导入，Android 端写入由 M1 完成。

已冻结的决策（详细论证见 [决策清单](./docs/web-demo-decisions.md)）：

| # | 决策 | 结论 |
| --- | --- | --- |
| 1 | 确认后的终点动作 | **导出 `.ics`**（多事件合并为一个文件），不做 JSON 复制、不做 Android 队列 |
| 2 | 重复日程 | **完全支持**：识别任意 RRULE → 人话展示 → `.ics` 原样导出；不做 RRULE 可视化编辑器、不做 EXDATE 编辑 |
| 3 | 文本输入 | 与图片同为演示场景，解析链路同一套 |
| 4 | 解析历史 | **不做**（留给 M2） |
| 5 | 默认通道 | **纯 BYO Key**：无后端、无账号、无额度、无日志；预配通道留 M1 |
| 6 | 默认演示模型 | MiMo 2.6 Flash（全模态、OpenAI 兼容，已确认；模型由用户在设置页填写，可替换） |
| 7 | 图片压缩 | 默认长边 **768px**，设置内可选 512 / 768 / 1024 / 原图 |
| 8 | 多图 | **允许**；单条消息最多 4 张，逐张解析后按图分组合并，总条数上限 10 |
| 9 | 缺信息处理 | **LLM 判断 + 追问确认**：仅「开始时间」无法确定时追问（最多 1 次，给快捷选项）；低置信度条目由模型判断是否需确认（`defaultChecked` / `confirm` 追问），不静默丢；其余字段推断并标 `inferred` |
| 10 | 提醒 | 由模型按场景自主判断（0–1440 分钟或空），用户可改 |
| 11 | 界面 | 先中文；品牌用**文字标**，Logo 后补 |
| 12 | 部署 | 先本地/内网运行；公网 URL 后置 |
| 13 | 账号/额度/后台 | **M0 全部不做**，随 M1 预配通道一起引入 |
| 14 | 验收 | 不以「准确率 ≥90%」验收，改为 3 个演示场景端到端跑通（见第 10 节） |
| 15 | 展示形态 | **Markdown 表格**（列：勾选/标题/开始/结束/全天/地点/提醒/重复/置信度/操作），表格增强为可交互（勾选、行点击编辑面板），复制得到纯 Markdown |
| 16 | 上传前第三方告知 | **M0 不做**；公网/外部演示前必须补齐（FR-09、D20） |

### 4.2 M1：Android MVP + 默认通道

- Android：在 Web demo 的解析/确认结果之上，把选中日程写入系统日历（`WRITE_CALENDAR`，失败降级 `INSERT` Intent）。
- **读先于写**：写之前先读日历查重（Web 用导入的 `.ics` 快照，Android 用 `CalendarContract` 实时查询），命中即标「已存在」并默认不勾选，避免重复添加；规则见 [docs/input-routes.md](./docs/input-routes.md) §5。
- 默认预配通道：引入账号、服务端计数、额度与防刷，按「账号 + 设备」双维度 20 次/日。
- 准确率与成本目标从 M1 开始作为硬口径。

### 4.3 本期不做

iOS / HarmonyOS 客户端；系统级截屏监听与后台取图；无障碍读屏抓取；实时语音输入；RRULE 可视化编辑器与例外日（EXDATE）编辑；多人邀请与会议室；双向日历同步；应用内支付与充值；解析历史与云同步；Web 端账号体系与额度。**应用商店版本不含通知监听**（`NotificationListenerService`）：该能力仅在内测/侧载版提供，详见 [docs/input-routes.md](./docs/input-routes.md) §2。

### 4.4 技术前提

- Android 授权 `WRITE_CALENDAR` + `READ_CALENDAR` 后可静默写入与查重；`MediaProjection` 每次会话都需用户确认，因此**不做自动截屏**，取图一律由用户主动上传/发送；剪贴板只在 App 前台时读取（Android 10+ 限制）。
- Web 端复用开源 chatbox，已选定 **NextChat v2.16.1（MIT，锁定版本）**，选型与许可审查见 [docs/chatbox-selection.md](./docs/chatbox-selection.md)，集成与裁剪见 [docs/web-demo-spec.md](./docs/web-demo-spec.md)。

### 4.5 多入口扩展（2026-10-30 增补）

输入按「一条解析核心 + 三路采集」组织，采集侧与解析侧通过 `MessageSource` 信封解耦：

| 路线 | 入口 | 首期 |
| --- | --- | --- |
| ① 用户主动给 | 图片上传/粘贴、系统分享、文本输入 | M0（Web）+ M1（Android） |
| ② 系统侧捕获 | 通知监听（内测版）、前台剪贴板 | M1 内测 |
| ③ 自然语言 | 对话描述，可带相对时间 | M0 |

落点两类：`.ics` 导出（Web，已有）与 Android 系统日历（M1）。三路线定义、权限边界、读先于写时序、分层评测与分期见 [docs/input-routes.md](./docs/input-routes.md)。

## 5. 功能需求

优先级：P0 = 立项必须；P1 = 第二迭代。**阶段**列标注该需求在 M0 / M1 交付。

### FR-01 图片与文本输入（P0，M0）

- 对话式入口，形态参考 DeepSeek App：聊天框 + 附件；支持粘贴/输入纯文本，或上传/粘贴图片。
- **多图**：单条消息最多 4 张，每张 ≤10MB，支持 PNG / JPEG / WebP。
- **压缩**：默认长边压到 768px（JPEG 质量 0.8 起），设置页可选 512 / 768 / 1024 / 原图；压缩在前端完成，不改变原图比例。
- 多图解析策略：**逐张调用模型再合并**（单张失败可单独重试），结果按图片分组展示；合并后总条数上限 10。
- 文本与图片可在同一会话中交替出现；一条消息内混合图文时，文本按上下文说明处理。
- Android 端（M1）：系统分享（`ACTION_SEND`，image/*）、相册选图（Photo Picker `ACTION_PICK_IMAGES`，API 33+，免存储权限）、相机拍照（`ACTION_IMAGE_CAPTURE` 或 `CAMERA` 权限）、纯文本输入。
- 不做：读取相册全量截图、后台监听新截图、截屏授权（`MediaProjection`）。

### FR-02 解析与预览（P0，M0）

- 系统提示词 + 视觉/文本模型，输出**严格 JSON**，契约见 [docs/parsing-contract.md](./docs/parsing-contract.md)：
  - 顶层信封二选一：`events[]`（解析成功）或 `clarify`（追问）。
  - `clarify` 分两类：`missing_time`（缺开始时间）与 `confirm`（低置信度条目需用户确认）。
  - `ParsedEvent` 字段：标题、开始/结束时间、全天标记、时区、地点（可空）、提醒分钟、`rrule`、逐字段 `confidence`（0–1）、逐字段 `inferred`、`needsConfirm`、`defaultChecked`、来源图序号。
- **表格渲染**：解析结果以 **Markdown 表格**展示，列为：勾选、标题、开始、结束、全天、地点、提醒、重复、置信度、操作。表格由渲染器增强为可交互——首列勾选框、行点击打开编辑面板、行尾删除；复制表格得到纯 Markdown 文本，便于留存与分享。
- 编辑：字段可改，可新增/删除单条，可多选/取消勾选。
- 低置信度：不设前端固定阈值，由模型输出 `confidence` 与 `needsConfirm`；需确认的条目默认不勾选（`defaultChecked` 可覆盖）、整行高亮「请确认」；若整条无法判断是否为日程，模型发 `confirm` 类追问，用户确认后再进表格。
- 时间推断：
  - 缺年份 → 按「下一个未来时间点」推断，标 `inferred`；
  - 缺结束时间 → 默认 1 小时；能识别出课程/考试时长（45/90 分钟等）时用识别值；
  - 只有日期无时刻 → 全天事件；
  - 时区 → 浏览器本地时区，`.ics` 写 `TZID`。
- **追问**：仅当「开始时间」无法确定（如只写「下周三」）或整条需确认时，模型返回 `clarify`，前端渲染提问气泡 + 2–3 个快捷选项；用户回答后合并上下文再解析一次。**每条消息最多追问 1 次**，若同时存在缺时间与待确认项，先问时间，回答后其余项以表格高亮呈现，不再追加提问。
- 重复日程：`rrule` 按 RFC 5545 字符串返回；表格内用人话展示（如「每周三 14:00，共 16 次」）；解析不出标准 RRULE 时保留原文并在该行标注「重复规则需确认」。
- 一张图可解析出多条日程，**合并后上限 10 条**；超出时截断并在界面提示。
- 解析失败（超时、鉴权失败、模型报错、JSON 不合法）给出可重试提示，不静默失败；JSON 不合法自动重试 1 次。
- 未配置 Key 时展示只读「示例解析结果」（同样是表格）用于走通界面，不发起模型请求。

### FR-03 写入系统日历（P0，M1，Android）

- Web 端只负责预览、确认与导出 `.ics`，写入由 Android 端执行。
- 主路径：`ContentResolver.insert(CalendarContract.Events.CONTENT_URI)` 直接写入，需 `WRITE_CALENDAR`；读取可选日历列表需 `READ_CALENDAR`。
- 写入前必须带 `CALENDAR_ID`、`DTSTART`、`EVENT_TIMEZONE`，非全天事件带 `DTEND`。
- 兜底路径：无可用日历或写入异常时，改用 `Intent("android.intent.action.INSERT", Events.CONTENT_URI)` 拉起日历 App 由用户保存，保证不丢数据。
- 写入成功后回显「已加入日历」，提供「查看」跳转系统日历。

### FR-04 重复与冲突处理（P0，M1，Android）

- 写入前检查同标题 + 开始时间 ±5 分钟内的已有日程，命中则提示「可能重复」，用户可跳过。
- 同日同时段多个日程不阻断，仅在预览页提示冲突。

### FR-05 BYO Key（P0，M0）

- 用户填写自己的模型 API Key、Base URL、模型名，OpenAI 兼容接口。
- 入口：**首启向导**（首次使用引导配置）+ 设置页可修改；未配置时可看示例表格。
- Key 仅保存在浏览器 `localStorage`，不上传任何服务器、不写入日志；请求由浏览器直连用户填写的 Base URL。
- M0 不提供默认预配通道（M1 引入）；因此不存在服务端 Key、额度与账号。
- 图片压缩与直连均在浏览器完成，链路为：浏览器 → 用户配置的模型服务商。

### FR-06 默认额度与限流（P0，M1）

- 默认通道每日 20 次免费解析，按「账号 + 设备」双维度计数，服务端为准；M0 不实现。
- 超额提示明日恢复或引导配置自有 Key；设置页展示今日剩余次数。

### FR-07 解析历史（P1，M2）

- 本地保存最近 7 天的解析记录（不含原图），支持一键重写、删除；M0 不做。

### FR-08 错误与状态（P0，M0）

- Web 覆盖：无网络、模型超时、Key 无效/401、限流 429、模型不支持图片、返回 JSON 不合法、图片过大/格式不支持、导出失败。
- 每类错误给出下一步动作（重试 / 去设置检查 Key 与模型 / 压缩后重试 / 换文本输入）。
- Android（M1）额外覆盖：日历权限被拒、无可用日历账户、写入失败。

### FR-09 权限与隐私引导（P0；Web 部分 M0 不做）

- Android 端按需申请日历权限，不在启动时批量索权；权限被拒后仍可解析与预览，只在写入时提示授权。
- Web 端首次上传图片前告知「图片会发送给你配置的第三方模型」并取得同意：**M0 不做（D20）**；公网/外部演示前必须补齐，且不得删改本需求。
- 设置页提供第三方模型数据处理说明与隐私政策入口（M0 可只放说明文案，不做弹窗）。

### FR-10 导出 `.ics`（P0，M0，新增）

- 用户勾选若干条日程后点「导出日历」，生成**一个** `.ics` 文件（多 `VEVENT`），文件名 `calendar-agent-YYYYMMDD.ics`。
- 导出内容：`UID`（稳定可复现）、`DTSTAMP`、`SUMMARY`、`DTSTART`/`DTEND`（带 `TZID` + `VTIMEZONE`）、全天事件用 `VALUE=DATE`、`LOCATION`、`DESCRIPTION`（可含原始输入摘要）、`RRULE`（原样）、`VALARM`（按 `reminderMinutes`）。
- 导出后提示导入方式（Android/iOS/Google Calendar/Outlook），并给出「已复制/已下载」状态；**不伪造系统日历写入**。
- 重复日程导出后由日历 App 展开，本产品不做展开结果回显。

## 6. 非功能需求

| 类别 | 要求 |
| --- | --- |
| 性能 | 解析 P90 ≤8 秒（Web / Android 同口径，取决于用户所选模型）；Web 首屏 ≤2 秒；Android 冷启动 ≤2 秒；Android 安装包 ≤40MB |
| 兼容 | Android 8.0–16（minSdk 26）；Web 支持 Chrome / Edge / Safari 最近两个大版本，移动端可用 |
| 安全 | 传输 HTTPS；API Key 仅存 `localStorage`，不上送服务器、不写日志；fork 后锁 v2.16.1 并做季度巡检；GPL/AGPL 依赖扫描为**硬门禁**；`npm audit` 只修**高危且可达**项，不做全量升级（理由见 [决策清单 D30](./docs/web-demo-decisions.md#d30-追问为什么不把依赖全部升级到最新)）；MCP 模块裁剪后不 cherry-pick 补丁，grep 验证路由与依赖已移除 |
| 成本 | M0：用户自付模型费用，无服务端成本；M1：单次 ≤¥0.02，月成本上限可配 |
| 可观测 | M0：仅本地错误提示与耗时展示，不采集、不上报；M1 起上报解析成功率、字段准确率、写入成功率、单次成本 |
| 合规 | M0 不在服务端存储任何图片/文本；公网上线前必须完成第三方模型告知同意与隐私政策；Android 端在应用内隐私政策与首次授权弹窗中说明日历读写与图片上传用途（面向国内应用商店，不走 Google Play 审核） |

## 7. 系统权限与依赖

| 端 | 用途 | 权限/接口 | 说明 |
| --- | --- | --- | --- |
| Web | 上传图片/文本 | 浏览器 File API、剪贴板 | 无系统权限；上传前告知 M0 不做、公网前必须补 |
| Web | 网络 | HTTPS | 浏览器直连用户配置的模型服务商 |
| Web | 导出 `.ics` | Blob + 下载 | 无系统权限 |
| Android | 写日历 | `android.permission.WRITE_CALENDAR` | dangerous，运行时申请一次 |
| Android | 读日历（选目标日历/查重） | `android.permission.READ_CALENDAR` | dangerous，可降级为不查重 |
| Android | 相册选图 | Photo Picker `ACTION_PICK_IMAGES` | API 33+，无需权限 |
| Android | 相机 | `CAMERA` 或 `ACTION_IMAGE_CAPTURE` | 二选一 |
| Android | 网络 | `INTERNET` | 正常权限 |

## 8. 核心数据模型

完整 JSON Schema / 校验 / 提示词见 [docs/parsing-contract.md](./docs/parsing-contract.md)。

```
ParseEnvelope = { version: "1", type: "events", events: ParsedEvent[] }
              | { version: "1", type: "clarify", question, options[] }

ParsedEvent {
  id, title, startAt, endAt, allDay, timeZone,
  location?, reminderMinutes?, rrule?,
  confidence: { title, start, end, location, rrule },   // 0–1
  inferred:   { start, end, location, rrule },          // bool
  needsConfirm?, defaultChecked?, imageIndex, sourceText?
}

CalendarTarget { accountName, calendarId, displayName, isPrimary }   // M1
Draft { id, source: MessageSource, sourcePlatform(web|android), rawText?, createdAt }
MessageSource { type(image|text|clipboard|notification|share), capturedAt, originApp?, rawHash? }
CalendarSnapshot { fileName, importedAt, events: ExistingEvent[] }   // 读日历查重（M0 Web / M1 Android）
ExistingEvent { uid, title, startAt, endAt, allDay, timeZone?, rrule?, location?, source(ics|calendar-contract|export-history) }
```

## 9. 里程碑

| 阶段 | 内容 | 出口标准 |
| --- | --- | --- |
| M0 Web demo（1–2 周） | NextChat 裁剪 + 多图上传 + **Markdown 表格**渲染/编辑 + 追问 + RRULE + `.ics` 导出 + BYO Key | 3 个演示场景端到端跑通（见第 10 节）；`.ics` 可被主流日历导入；首屏 ≤2s；无 GPL/AGPL 依赖 |
| M1 MVP（4 周） | Android 写入（FR-03、FR-04）+ 默认预配通道 / 账号 / 额度 + 解析准确率与成本口径 | 内测 50 人，周确认/写入 ≥500 条；解析准确率 ≥90%；单次成本 ≤¥0.02 |
| M2 增强（4 周） | 解析历史、BYO Key 占比提升、成本优化、EXDATE/复杂重复编辑 | BYO Key 占比 ≥20% |

## 10. 验收标准（DoD）

### M0：Web demo

1. 上传一张课件截图，3 次点击内完成「解析 → 勾选 → 导出」，`.ics` 在 Google Calendar / Apple 日历导入成功且时间正确。
2. 一张含 3 条日程的图片能拆出 3 条，以 Markdown 表格展示，可分别编辑、删除、勾选。
3. 一条消息上传 2 张图，结果按图分组展示，合并后条数正确且 ≤10。
4. 含「每周三」的课程表场景，导出后日历中显示为重复日程（`RRULE` 生效）。
5. 只写「下周三」的图片触发 1 次追问并给出快捷选项，用户选择后出表格；不出现无限追问。
6. 低置信度条目由模型决定默认勾选（`defaultChecked`），需确认的行高亮；模型可发 `confirm` 追问，用户确认后进表格。
7. 表格可复制为纯 Markdown 文本，复制内容与原表一致。
8. 未配置 Key 时展示示例表格并可走通界面，不崩溃、不白屏。
9. 断网、401、429、JSON 不合法、图片过大四类错误均有明确文案与下一步动作。
10. 长边 768 压缩后解析可用；设置可调 512 / 768 / 1024 / 原图。
11. 移动端 Safari / Chrome 可用；首屏 ≤2s；表格在窄屏下可横向滚动或折叠次要列。

### M1：Android + 默认通道

12. Android：确认后 3 次点击内完成写入，系统日历可见该日程。
13. 日历权限被拒时产品不崩溃，解析与预览仍可用。
14. 无可用日历账户时自动走 `INSERT` Intent，不出现死路。
15. BYO Key 配置后请求确实走用户自己的 Base URL（抓包验证），Key 不出现在任何日志。
16. 额度用尽、无网络、超时三类错误均有文案与重试入口。
17. 上传前有第三方模型告知与同意；权限均在运行时按需申请，隐私政策与权限声明一致（国内应用商店上架要求）。
18. 内测抽样字段准确率 ≥90%；单次成本 ≤¥0.02。

## 11. 风险与开放问题

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 厂商 ROM 对直写日历行为不一致 | 写入成功率下降 | M1 覆盖现代 Android 机型；失败自动降级 `INSERT` |
| 真实课件/海报解析准确率不足 90% | 「自动」体验不成立 | 保留强制编辑与确认页；M1 内测抽样后再谈放开 |
| MiMo 2.6 Flash 的接口细节与模型名可能因服务商而异 | 用户填错后请求失败 | 已确认全模态、OpenAI 兼容；首启向导提供「测试连接」，失败给出可读错误 |
| 多图逐张解析导致成本与时延上升 | 体验变差 | 上限 4 张；前端预压缩；逐张失败可单独重试 |
| RRULE 边界（`BYSETPOS`、跨时区、`UNTIL` 时区）解析错误 | 导出到日历时间错 | 契约规定：解析不出标准 RRULE 保留原文并提示确认；导出原样透传，不做二次计算 |
| 追问被滥用成多轮对话 | 演示节奏崩、token 成本上升 | 每条消息最多 1 次追问；缺时间与待确认同时存在时先问时间，其余高亮不追加提问 |
| Markdown 表格在窄屏列过多 | 移动端难读、演示时挤 | 窄屏隐藏次要列（全天/重复/置信度可折叠），行点击打开编辑面板承载全字段 |
| M0 不做准确率验收，质量问题后移 | 到 M1 才发现模型不行 | M0 保留「低置信度高亮 + 模型判断默认勾选 + 强制确认」；M1 内测即抽样评估 |
| 上游 NextChat 发版放缓（最近 tag v2.16.1，2025-07-29） | 修复只能自行 cherry-pick | 锁定 v2.16.1 + 自维护分支；季度评估迁移 big-AGI |
| M0 不做上传前告知同意（D20） | 公网/外部演示的合规缺口 | 已明确记录为上线前阻塞项；公网/外部演示前必须补齐（FR-09） |

### 11.1 剩余待定（不阻塞开工）

| 编号 | 待定项 | 建议 | 最晚决策点 |
| --- | --- | --- | --- |
| D32 | M0 工期与人力 | 1–2 周，先出可演示版本再补 P1 项 | 开工前 |
| — | 正式品牌名 | 先用文字标「日程 Agent」，正式名与 Logo 后补 | 公网部署前 |
| — | 公网部署与告知同意补齐时点 | 先本地/内网；公网/外部演示前补上传前告知（D20） | 公网部署前 |
| — | 准确率评估启动时间 | M1 内测即抽样（30–50 张真实素材，字段级口径） | M1 开始前 |

> 已关闭（2026-10-26）：前端底座 → NextChat v2.16.1（MIT）；确认动作 → 导出 `.ics`；默认通道（M0）→ 纯 BYO Key；账号/额度 → 后移 M1；压缩长边 → 默认 768 可调；多图 → 允许（≤4 张逐张合并）；重复日程 → 完全支持（不做编辑器/EXDATE）；低置信度 → LLM 判断 + 提问确认（D14）；上传前告知 → M0 不做、公网前补（D20）；质量门禁 → GPL 硬门禁 + 高危必修 + MCP 删净（D30）；展示形态 → Markdown 表格（15）；默认模型 → MiMo 2.6 Flash 全模态/OpenAI 兼容（已确认）。