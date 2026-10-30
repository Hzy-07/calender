# 手机「日程 Agent」App 三端可行性调研（Android 优先）

> 调研日期：2026-10-25　范围：Android / iOS / HarmonyOS 的「自动创建日程」能力与数据来源边界　性质：决策级可行性报告

## 一、结论摘要

| 平台 | 自动建日程可行性 | 关键权限 | 最低系统版本 | 主要卡点 | 结论等级 |
| --- | --- | --- | --- | --- | --- |
| Android | 可全自动：授权后直接写 CalendarProvider，无逐条确认 | `android.permission.WRITE_CALENDAR`（读账户需 `READ_CALENDAR`） | API 14（Android 4.0） | 截屏每次会话都要用户授权；Play 需数据申报 | **可用** |
| iOS | 写入可全自动；「截图自动」不可行，只能等用户主动分享/选图 | `NSCalendarsWriteOnlyAccessUsageDescription` + EventKit `requestWriteOnlyAccessToEvents` | iOS 17（更早版本用 `NSCalendarsUsageDescription` 兜底） | 无截屏事件监听；后台无法持续读图 | **受限** |
| HarmonyOS | 可全自动：`addEvent` 授权后静默写入 | `ohos.permission.WRITE_CALENDAR`（跨账户需 `WRITE_WHOLE_CALENDAR`，API 21+） | API 10（Calendar Kit 首批） | 需 ArkTS 原生重写，日历类目审核风险 | **受限（成本最高）** |

1. **Android 是唯一能把「给图→解析→写日历」做到接近全自动的平台**，但「自动截屏」在三端都不成立：`MediaProjection` 每次会话都必须用户点确认，所以本期正确形态是「用户主动给图，后续全自动」，不是「后台偷图」。
2. **iOS 写入没问题（iOS 17 写权限可静默落库），卡点在取图**：系统不提供截屏事件，只能前台读相册或走分享扩展。更麻烦的是苹果智能视觉已把「截屏/拍传单→加到日历」做成系统级入口，第三方再做同款属于替代而非创新。
3. **HarmonyOS 写入体验最顺，但要从零建 ArkTS 技术栈**，日历类目审核与生成式 AI 资质门槛更高，投入产出比最差，应放到最后。
4. **唯一的商业红线**：BYO key 在三端商店政策里都没有被明文禁止；但「默认额度＋付费充值」在 Play 与 App Store 必须走官方内购，不能接外部支付。
5. **建议：分两段立项**——先用 Web demo（开源轻量 chatbox，已选定 NextChat v2.16.1/MIT + 系统提示词）验证「图片/文字→结构化日程→用户确认」，再由 **Android 单端完成写入**，范围压到「分享/选图→解析→确认→写入」；把「免确认」留给取得数据后验证的 v2 差异化。
6. **2026-10-26 范围冻结**（见 [Web demo 决策清单](./docs/web-demo-decisions.md)）：Web demo 为**纯 BYO Key 前端**（无服务端、无账号、无额度、无日志），确认后**导出 `.ics`** 由用户自行导入；允许一次多图（≤4 张）、默认长边 768 压缩、**完全支持 RRULE**（识别/展示/原样导出，不做编辑器）；解析缺关键时间时由模型**追问一次**，低置信度由模型判断是否需确认；结果以 **Markdown 表格**展示与编辑；上传前告知 **M0 不做**（公网前必须补）。账号、默认预配通道、额度与准确率硬口径全部后移到 M1。这意味着本报告第四节的成本与配额模型在 M0 **不产生服务端支出**，只在 M1 引入默认通道时适用。

## 二、三端日历写入与数据来源能力边界

### 2.1 Android

- **权限与申请方式**：清单声明 `android.permission.READ_CALENDAR` / `android.permission.WRITE_CALENDAR`，二者均为 dangerous 级，须运行时弹窗授权一次。
- **写入路径**：`ContentResolver.insert(CalendarContract.Events.CONTENT_URI, values)`，必须带 `CALENDAR_ID`、`DTSTART`、`EVENT_TIMEZONE`，非重复事件还需 `DTEND`；写入是静默的，无系统 UI、不逐条确认。
- **降级形态**：`Intent("android.intent.action.INSERT", Events.CONTENT_URI)` 不需要 `WRITE_CALENDAR`，但会把用户送到日历 App 手动保存——只能算半自动，且受后台启动 Activity 限制。
- **后台**：直接插入不依赖前台 Activity；但权限弹窗必须在前台发起。真正让「全自动」打折的是取图。
- **截屏**：官方明确「每次 media projection 会话前都要用户同意，一个 token 只能用一次」；Android 14 起须声明 `foregroundServiceType="mediaProjection"` 与 `FOREGROUND_SERVICE_MEDIA_PROJECTION`，Android 15 起禁止从后台启动该前台服务。结论：无法静默持续截屏。
- **相册/相机**：Photo Picker（`ACTION_PICK_IMAGES`，API 33+）免权限；读取历史截图走 MediaStore 需 `READ_MEDIA_IMAGES`（API 33+）或 Android 14 的部分授权 `READ_MEDIA_VISUAL_USER_SELECTED`；相机用 `CAMERA` 权限，或 `ACTION_IMAGE_CAPTURE` 免权限。

### 2.2 iOS

（iOS 侧结论仅据官方文档评估，无实机实测。）写入能力完整：`EKEventStore` 的「仅写」授权 `requestWriteOnlyAccessToEvents` 只允许创建事件、读不到任何日历数据，事件由系统决定落到哪个日历，保存无逐条确认；全量场景用 `requestFullAccessToEvents`，Info.plist 对应 `NSCalendarsWriteOnlyAccessUsageDescription` / `NSCalendarsFullAccessUsageDescription`，iOS 10–16 用 `NSCalendarsUsageDescription` 兜底。若想零授权，可用系统 `EKEventEditViewController`，但那是人工确认的半自动。取图是硬边界：系统没有截屏事件监听，只能 PhotoKit 读相册并按 `PHAssetMediaSubtype.photoScreenshot` 过滤（iOS 14+ 有受限图库），或相机、分享扩展；`BGTaskScheduler` 是机会式后台，无法后台持续读图。因此 iOS 的「自动」只能发生在用户回到 App 或主动分享图片的那一刻。

### 2.3 HarmonyOS

Calendar Kit 自 API 10 提供 `calendarManager`，写入需 `ohos.permission.WRITE_CALENDAR`（敏感权限，user_grant，经 `abilityAccessCtrl.requestPermissionsFromUser` 弹窗一次），API 21+ 增加 `WRITE_WHOLE_CALENDAR` 用于跨账户写；授权后 `addEvent` 静默落库，需要用户确认时用 `editEvent` 跳系统日程页。取图侧，`photoAccessHelper` 的 PhotoViewPicker 免 `ohos.permission.READ_IMAGEVIDEO`，全量读相册才需该受限权限，相机为 `ohos.permission.CAMERA`。后台同样不行：系统不开放第三方静默截屏，取图只能在用户前台操作或经分享扩展接入。结构性前提是 HarmonyOS 5 起不再运行 APK，必须用 ArkTS/ArkUI 原生重写（架构层面独立成本，AOSP 移除的官方原文待核实）。

## 三、竞品矩阵

| 产品 | 覆盖平台 | 输入方式 | 是否真的自动写日历 | 是否需手动确认 | 收费与免费额度 | 来源 |
| --- | --- | --- | --- | --- | --- | --- |
| 豆包 | iOS / Android | 文字、语音、拍照问答 | 未见官方「写入系统日历」能力（待核实） | 待核实 | 免费（App Store 页未见日历相关内购） | [App Store](https://apps.apple.com/cn/app/id6459478672) |
| 滴答清单 TickTick | iOS / Android / 桌面 / Web | 自然语言、NLP 提醒 | 官方只承诺多日历视图，是否写系统日历待核实 | 待核实 | 免费版 9 列表/99 任务；Premium US$49.99/年 | [官方升级页](https://beta.ticktick.com/upgrade) |
| Google 日历 | Android / iOS / Web | Gmail 邮件、文本 | 是：航班/预订类邮件自动进日历 | 邮件转事件需点「添加到日历」 | 免费 | [Google 帮助](https://support.google.com/a/users/answer/11387073) |
| 华为日历 | HarmonyOS | 语音、文本拖拽、双指识屏 | 是：拖文本进日历「自动创建日程」 | 识屏需点「新建日程提醒」 | 系统免费 | [华为支持页](https://consumer.huawei.com/cn/support/content/zh-cn16075505/) |
| Apple 智能视觉 | iOS（Apple Intelligence 机型） | 截屏/拍照识别传单、邀请函 | 半自动：识别后可「Add to Calendar」 | 是，需点按确认 | 系统免费 | [Apple 支持](https://support.apple.com/en-kz/guide/iphone/emvqp5vyxukx/27/ios/27) |
| Fantastical | iOS / iPadOS / macOS / Windows | 自然语言、转发邮件 | 是：AI 抽取后建事件（自带日历客户端） | 否 | 免费版＋订阅（价格待核实） | [官方页](https://flexibits.com/fantastical) |
| Reclaim.ai | Web / Google Calendar / Outlook | 任务与偏好设置 | 是：自动排程写入 Google Calendar | 否 | 免费版＋付费（价格待核实） | [定价页](https://reclaim.ai/pricing) |

判断：真正咬住「截图/拍照→日程」这个场景的只有系统级玩家（Apple 智能视觉、华为识屏），第三方产品普遍停在「文字/邮件→事件」。这既是空档，也说明该场景的壁垒在系统入口而不是模型能力。

## 四、算力与配额模型可行性

按一张 1080×2400 手机截图估算：图像输入约 1–3k tokens（官方图像计费口径下大图按块计 token），输出日程 JSON 约 200–400 tokens。以 Gemini 2.5 Flash 官方价（输入 $0.30/百万 tokens、输出 $2.50/百万）计，**单次成本约 $0.0005–0.0019（¥0.004–0.014）**；10 次免费 × 1 万 DAU = 10 万次/日，**日成本 $50–190、月成本约 ¥1.1 万–4.1 万**（该测算按 10 次/日免费额度；PRD 已调整为 20 次/日，月度成本按同比例翻倍）。把图片压到长边 768px、只上传裁剪区域、或端侧 OCR 后只发文本，可再降 3–10 倍——这条是成本模型能否成立的关键，不是模型选型。

**M0 口径（2026-10-26 冻结）**：Web demo 为纯 BYO Key，模型费用由用户自付，**产品侧服务端成本为 0**；上述测算只在 M1 引入默认预配通道时生效。M0 默认长边 768px（设置可调 512/768/1024/原图），同时服务体验与「未来接默认通道时的单位成本」；多图（≤4 张）会线性抬高单次调用成本，演示与内测阶段按「每消息最多 4 张」硬限。免费额度、设备证明与账号计数整体后移 M1。

滥用防护要点：设备证明（Play Integrity / App Attest）＋账号与设备双维度日限额＋服务端计数；BYO key 只存端侧安全存储、不经服务器；免费额度绑定手机号；对高频同图请求做去重与风控。商店限制：Play 明确要求数字商品用 Play 结算，BYO key 未见禁止条款，但「卖额度」必须内购；App Store 3.1.1 禁止 license key、二维码等自有机制解锁功能，默认额度＋充值必须走 IAP，BYO key 属灰区；华为应用市场推荐使用华为内购（强制条款待核实）。

## 五、风险与合规

> **2026-10-30 注**：上架目标为**国内应用商店**，不走 Google Play 审核。下面 Play / App Store 两段保留作平台差异与政策语义参考，不构成本项目的上架阻塞项。

- **Google Play**：`READ/WRITE_CALENDAR` 属 dangerous 权限，正好落入 Play「受限权限」政策的定义范围（Dangerous 类即受限），需显著披露用途并取得用户明确同意，禁止用于无正当理由的场景；其中要另填申报表的只是 SMS/Call Log 等少数权限，日历不在其列（政策页全文无 Calendar 条目）。Data safety 必须申报日历读写与截图上传；AI 内容政策要求应用内提供举报/标记入口。
- **App Store**：`NSCalendarsWriteOnlyAccessUsageDescription` 说明不充分会直接拒审；照片应优先用系统选择器而非全量相册权限（5.1.1(iii)）；向第三方（含 AI 模型）共享数据须显式告知并取得同意（5.1.2）；1.2 已把 AI 生成内容纳入 UGC 治理（过滤、举报、拉黑）。
- **华为应用市场**：日历属同质化高危类目，审核更严（条款号待核实）；权限须动态申请、弹窗同步告知目的、用户拒绝不得退出；生成式 AI 要求资质、显式与隐式标识、实名认证（12.17，待核实）。
- **数据合规**：日程含时间、地点、同行人，可能构成敏感个人信息；截图中常含他人信息与聊天内容。上传第三方模型须单独同意、隐私政策列明接收方与留存期限，跨境调用需做传输评估；建议默认提供「端侧 OCR、云端只收文本」的降级路径。

## 六、MVP 建议

**Web demo 最小可行范围（M0，2026-10-26 冻结）**：NextChat v2.16.1（MIT）裁剪版 ＋ 系统提示词，输入图片（可多图，≤4 张）/文本 → 结构化日程 JSON（见 [解析契约](./docs/parsing-contract.md)）→ **Markdown 表格**展示与编辑 + 勾选 + **导出 `.ics`**；纯 BYO Key（无服务端、无账号、无额度、无日志），浏览器直连用户配置的模型服务商；缺关键时间时模型追问 1 次；低置信度由模型判断是否需确认（默认勾选取 `defaultChecked`）；重复日程（RRULE）识别/展示/原样导出；默认长边 768 压缩（可调）；中文界面；先本地/内网运行，公网后置。不写系统日历（浏览器没有该能力），`.ics` 由用户导入，Android 写入交 M1。

**Android 最小可行范围（M1）**：系统分享/相册选图（Photo Picker）→ 上传解析 → 结构化预览（时间、地点、提醒可编辑）→ `WRITE_CALENDAR` 直接写入；写入失败或无可用日历时退回 `INSERT` Intent 让用户保存。BYO Key 端侧加密存储＋默认额度按账号限额。不做截屏、不做后台常驻。

**M1 才引入的能力**：默认预配通道（Gemini Flash / Qwen-VL 等 OpenAI 兼容视觉模型二选一）、账号与「账号+设备」双维度 20 次/日额度、服务端计数与防刷、解析准确率 ≥90% 的抽样评估、单次成本 ≤¥0.02 的门禁、上传前第三方模型告知同意（若 M0 未做）。

**本期不做**：iOS / HarmonyOS 客户端；自动截屏、无障碍读屏抓取；实时语音输入；RRULE 可视化编辑器与 EXDATE 编辑；多人邀请与会议室；双向日历同步；应用内支付。

**上线前必须验证的技术假设（按阶段）**：

- M0：① `.ics` 在 Google Calendar / Apple 日历 / Outlook 的导入兼容性（`TZID`、全天 `VALUE=DATE`、`RRULE`、`VALARM`）；② 真实课件/课程表的多条拆分与 RRULE 识别是否稳定（不设准确率门禁，但需主观可用）；③ Markdown 表格在窄屏下的可读性（列折叠/横向滚动）。
- M1：④ 小米/华为/OPPO/vivo 等 ROM 对 CalendarContract 直写是否真落到用户主日历、是否被默认日历 App 拦截（需覆盖主流 Android 机型内测）；⑤ 真实素材时间/地点/重复规则抽取准确率能否 ≥90%；⑥ 1 万 DAU 下免费额度滥用率与单位成本，以及 Play 对「截图上传＋日历写入」的审核口径。

## 待补缺口

- 豆包是否具备写系统日历能力：无官方表述，App Store 页与官方文档均未提及。
- 滴答清单日历同步是单向还是双向、是否写入系统日历：官方页只提多日历视图。
- HarmonyOS 权限等级/ACL 明细、Calendar Kit 与 HarmonyOS 版本映射：官方权限表未取到全文。
- 华为应用市场审核指南具体条款号（日历类目、生成式 AI 要求）：仅二手整理。
- Fantastical、Reclaim.ai 当前定价数字：官方页未展开价格表。
- ~~MiMo 2.6 Flash 的视觉输入能力与 OpenAI 兼容接口~~ 已闭合（2026-10-26，用户确认）：全模态、OpenAI 兼容，作为默认演示模型；模型名可由用户在设置页替换。
- **`.ics` 导入实测矩阵**：Google Calendar / Apple 日历 / Outlook / 小米与华为自带日历的 `TZID`、全天、`RRULE`、`VALARM` 兼容性，M0 验收时逐项记录。
- ~~开源轻量 chatbox 的具体选型（许可、维护活跃度、安全实现）：尚未确定，已列入 PRD 开放问题。~~ 已闭合（2026-10-25）：选定 NextChat v2.16.1（MIT），另两家 MIT 候选 LibreChat / big-AGI 列为备选；详见 [docs/chatbox-selection.md](./docs/chatbox-selection.md)。
- ~~Web demo 的确认后动作、账号/额度、压缩规格、多图、重复日程支持范围~~ 已闭合（2026-10-26）：导出 `.ics`、M0 无账号/额度、默认 768 可调、允许多图、完全支持 RRULE；详见 [docs/web-demo-decisions.md](./docs/web-demo-decisions.md)。

## 附：来源清单

- Calendar Provider 概览 —— https://developer.android.com/identity/providers/calendar-provider —— 2026-10-25
- Media projection 指南 —— https://developer.android.com/media/grow/media-projection —— 2026-10-25
- 前台服务类型 mediaProjection —— https://developer.android.com/develop/background-work/services/fg-service-types —— 2026-10-25
- Photo Picker —— https://developer.android.com/training/data-storage/shared/photopicker —— 2026-10-25
- Accessing the event store（EventKit） —— https://developer.apple.com/documentation/eventkit/accessing-the-event-store —— 2026-10-25
- App Store Review Guidelines —— https://developer.apple.com/app-store/review/guidelines/ —— 2026-10-25
- Play 政策中心：受限权限 —— https://support.google.com/googleplay/android-developer/answer/18258653 —— 2026-10-25
- 敏感权限申报表 —— https://support.google.com/googleplay/android-developer/answer/9214102 —— 2026-10-25
- AI-Generated Content 政策 —— https://support.google.com/googleplay/android-developer/answer/13985936 —— 2026-10-25
- Google Play Payments 政策 —— https://support.google.com/googleplay/android-developer/answer/10281818 —— 2026-10-25
- 从 Gmail 创建日历事件 —— https://support.google.com/a/users/answer/11387073 —— 2026-10-25
- Gemini API 定价 —— https://ai.google.dev/gemini-api/docs/pricing —— 2026-10-25
- @ohos.calendarManager（Calendar Kit） —— https://developer.huawei.com/consumer/cn/doc/doccenter-references/api/js-apis-calendarmanager —— 2026-10-25
- 华为日历：创建日程 —— https://consumer.huawei.com/cn/support/content/zh-cn16075505/ —— 2026-10-25
- Apple 视觉智能使用指南 —— https://support.apple.com/en-kz/guide/iphone/emvqp5vyxukx/27/ios/27 —— 2026-10-25
- 豆包 App Store 页 —— https://apps.apple.com/cn/app/id6459478672 —— 2026-10-25
- TickTick 升级/定价页 —— https://beta.ticktick.com/upgrade —— 2026-10-25
- Fantastical 官方页 —— https://flexibits.com/fantastical —— 2026-10-25
- Reclaim.ai 定价页 —— https://reclaim.ai/pricing —— 2026-10-25
- NextChat（Web demo 选定前端底座，MIT） —— https://github.com/ChatGPTNextWeb/NextChat —— 2026-10-25
- NextChat LICENSE 原文 —— https://raw.githubusercontent.com/ChatGPTNextWeb/NextChat/main/LICENSE —— 2026-10-25
- LibreChat（MIT，备选） —— https://github.com/LibreChat-AI/LibreChat —— 2026-10-25
- big-AGI（MIT，备选） —— https://github.com/enricoros/big-AGI —— 2026-10-25
