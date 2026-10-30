# 输入路线与「读先于写」（input-routes）

> 版本：v0.1（2026-10-30）　状态：决策文档
> 上游：[PRD.md](../PRD.md) FR-01 / FR-03 / FR-04 / FR-09、[parsing-contract.md](./parsing-contract.md) contract-v1
> 类型依据：[lib/types.ts](../lib/types.ts)（`SourceType` / `MessageSource` / `ExistingEvent` / `DuplicateRef` / `CalendarSnapshot` / `ParsedEvent.duplicateOf`）
> 相关：[web-demo-spec.md](./web-demo-spec.md)、[project-proposal.md](./project-proposal.md) 第 5 节

本文把 [PRD.md](../PRD.md) 第 9 节的 M1 主线「图片 → Android 写日历」扩展为**多入口 + 读先于写**：数据源不限于图片/截图；写日历之前必须先读日历，避免重复添加。PRD 仍是范围与验收的唯一口径，本文只补充输入路线、统一信封与查重规则的落地约定，不改变里程碑与 DoD。

## 1. 结论与范围
数据源分三条路线；首期只有 ①③ 进 Web demo，② 放 Android 内测版。

| 路线 | 入口 | 权限成本 | 能否后台自动 | 首期是否做 | 落点（`SourceType`） |
| --- | --- | --- | --- | --- | --- |
| ① 用户主动给 | 聊天框选图/粘贴、拖拽、系统分享、相册、相机 | 无系统权限（Photo Picker 免存储权限） | 否，每次都要用户动作 | **做** | `image`、`share` |
| ② 系统侧捕获 | 通知监听、剪贴板 | 高：通知使用权手动开；剪贴板只能前台读 | 通知可（服务存活时），剪贴板不可 | 通知**不做**（Android 内测版）；前台剪贴板 Web demo 已有显式按钮 | `notification`、`clipboard` |
| ③ 自然语言 | 文本框、后续语音转文字 | 无 | 否 | **做** | `text` |

- 「读日历」首期用**导入 `.ics` 快照**充当适配器（Web 无系统日历读写能力），Android 用 `CalendarContract` 实时读；两者输出同一个 `ExistingEvent[]`。
- 硬约束：**未完成读日历就不生成导出**——快照为空也允许导出，但必须显式提示「本次未查重」。

## 2. 三路线定义
| 路线 | 入口 | 用户步数 | 失败回退 |
| --- | --- | --- | --- |
| ① | 聊天框选图 / `Ctrl+V` 粘贴图片 / 拖拽 | 2（选 → 发） | 格式非 PNG/JPEG/WebP → 提示转换；超 4 张或单张 >10MB → 提示可压缩重试 |
| ① | Android 分享 `ACTION_SEND`（image/*） | 1（从别的 App 分享进来） | 分享内容非图片 → 按 `share` 收下文本，走 ③ |
| ① | 相册 Photo Picker / 相机 | 2 | 相机权限被拒 → 退 `ACTION_IMAGE_CAPTURE`；仍失败 → 改用相册 |
| ① | 剪贴板里是图片（前台粘贴） | 2（复制 → 粘贴） | 无图片 → 退化为 `text`；仍为空 → 按钮置灰，提示「先复制一段文字或一张图片」 |
| ② | `NotificationListenerService` 抓其他 App 通知 | 首次 4 步（设置 → 通知使用权 → 本 App → 开），之后 0 | 未开启 → 入口只显示开启说明，不影响 ①③；正文过短/纯图标 → 本地丢弃计数，不送模型 |
| ② | 前台剪贴板（`onResume` 或「从剪贴板导入」按钮） | 1 | 为空 → 按钮置灰；Android 10+ 后台读被系统拒绝 → 只前台读一次，不轮询 |
| ② | 同一通知重复推送 | 0 | `rawHash` 相同 → 直接丢弃（见 §4） |
| ③ | 文本框（可多行，如整张课程表） | 1–2 | 未识别出日程 → 返回 `note` 说明，不伪造条目 |
| ③ | 语音转文字（本期不做） | — | 转写失败 → 保留音频并提示重试（预留） |

失败回退的共同底线：**任何一路失败都不阻断另外两路**，且不静默丢用户输入（[parsing-contract.md](./parsing-contract.md) §1.4）。

## 3. 权限与合规边界
前提：**一期只上国内应用商店，不做 Google Play 审核申报**。`READ_CALENDAR` / `WRITE_CALENDAR` 在国内商店仍是 dangerous 运行时权限，必须在使用点按需申请、并在隐私政策写明用途。

| 项 | 事实 | 文档/产品要求 |
| --- | --- | --- |
| 日历写入 | `WRITE_CALENDAR` 授权后静默写 `CalendarContract` | 首次写入前申请；拒绝后仍可解析/预览/导出 `.ics` |
| 日历读取 | 读 `CalendarContract.Events` / `Instances`，需 `READ_CALENDAR` | 拒绝则不查重，UI 明示「未查重，可能重复」 |
| 通知使用权 | `NotificationListenerService` 只能由用户在系统设置手动开启，代码无法申请 | 隐私政策逐项列明「读取通知用于识别日程」、不落库、不上传未命中内容，并提供关闭路径 |
| 剪贴板 | Android 10+ 后台/无焦点读剪贴板被系统禁止；Android 12+ 读取弹系统提示 | 只在前台读，不做后台轮询；UI 提前告知会出现系统「已粘贴」提示 |
| 无障碍读屏 | 明确不做（PRD 4.3） | 不申请 `BIND_ACCESSIBILITY_SERVICE`，不以读屏替代通知监听 |
| 上传前第三方模型告知 | PRD FR-09 / D20 仍为**公网演示前阻塞项** | Web 内网演示可暂缺；Android 内测版 APK 外发即算外部演示，必须补齐同意流程 |

## 4. 统一输入信封
三路共用 [lib/types.ts](../lib/types.ts) 的 `MessageSource`，不允许各路线自带字段：

```ts
export type SourceType = "image" | "text" | "clipboard" | "notification" | "share";

export interface MessageSource {
  type: SourceType;
  /** 通知来源应用名或包名；其他来源为 null */
  originApp?: string | null;
  /** 采集时刻（毫秒）。相对时间以它为准，不能用解析时刻 */
  capturedAt: number;
  /** 原文指纹（标题+正文归一化后的短哈希），用于同源去重 */
  rawHash?: string | null;
}
```

| `SourceType` | `capturedAt` 取什么 | `originApp` | `rawHash` 组成 |
| --- | --- | --- | --- |
| `image` | 用户点发送/粘贴完成的时刻 | `null` | 图片字节 sha-256 前 8 位（同图重发去重） |
| `text` | 用户点发送的时刻 | `null` | 归一化文本短哈希 |
| `clipboard` | 用户点「从剪贴板导入」的时刻 | `null` | 归一化文本/图片哈希 |
| `notification` | 收到通知回调的时刻 | 通知包名 | `title + body` 归一化后哈希 |
| `share` | 收到 `ACTION_SEND` Intent 的时刻 | `null`（类型约定仅通知使用） | 分享文本/图片哈希 |

- **`capturedAt` 必须是采集时刻**：相对时间「下周三」以它为基准。通知/剪贴板可能几小时后才进解析队列，用解析时刻会把「下周三」算成后一周。解析前把 `capturedAt` 渲染成提示词里的「当前时间」锚点（[parsing-contract.md](./parsing-contract.md) §7 的 `formatNow()` 锚点），**不要用 `Date.now()`**。
- **`rawHash` 只做同源去重**：同一通知重复推送、同一图片二次分享 → 直接丢弃，不消耗模型调用；不替代 §5 的跨源查重。
- 旧会话缺 `source` 时按「有图=`image` / 无图=`text`」回填，`capturedAt` 用消息 `createdAt`（类型注释已约定）。

## 5. 读先于写（核心）
### 5.1 时序
```ts
// 用户点击「导出 / 写入」
1. readCalendar()                          // Web: .ics 快照；Android: CalendarContract ±30 天
2. normalise → ExistingEvent[]              // uid/title/startAt/endAt/allDay/timeZone/rrule/source
3. markDuplicates(events, existing, opts)   // 打 duplicateOf / defaultChecked / needsConfirm
4. render                                   // duplicateOf 非空 → 标「已存在」、默认不勾选
5. write or export                          // 只处理 checked && !duplicateOf
6. readBack()                               // Android: 按 uid 或 title+startAt 回查，条数不符则提示
```

- Web demo 无写入能力，第 6 步退化为「导出后由用户导入，本产品不回读」（PRD FR-10 明确不伪造系统日历写入）。
- Android 回读失败（条数不符 / 命中 0 条）→ 该条标「写入待确认」并给「查看日历」跳转，不做静默重试。

### 5.2 两个适配器
**Web：`.ics` 快照** — `lib/ics-import.ts` 的 `parseIcsEvents(text: string): ExistingEvent[]`，`source = "ics"`，外层包成 `CalendarSnapshot`：

| `.ics` 字段 | `ExistingEvent` | 规则 |
| --- | --- | --- |
| `UID` | `uid` | 缺省时用 `hash(SUMMARY+DTSTART)` 补齐 |
| `SUMMARY` | `title` | 反转义 `\,` `\;` `\n` |
| `DTSTART` / `DTEND` | `startAt` / `endAt` | `TZID=x` 用 `Intl.DateTimeFormat` 迭代换算成本地偏移 ISO；`VALUE=DATE` → `YYYY-MM-DD` 且 `allDay=true` |
| `RRULE` | `rrule` | 原样保留，**不展开**，交给 §5.3 判定 |
| `LOCATION` | `location` | 可空 |

无 `VEVENT` 或非 UTF-8 → 返回 `[]` 并提示「该文件没有可读日程」，不阻断解析流程。

**Android：`CalendarContract`** — `READ_CALENDAR` 后查询 `CalendarContract.Events` / `Instances`（`source = "calendar-contract"`），**已由 `lib/calendar-contract.ts` 实现**（`parseCalendarContractRows(rows, { fallbackTimeZone })`，兼容驼峰键与 CalendarContract 列名，坏行跳过并返回 `warnings`）。列映射：

| 列 | 映射 | 说明 |
| --- | --- | --- |
| `_ID` | `uid` | 原样使用；缺省时占位 `android:<index>` 并给 warning（不伪造前缀，避免与 ICS UID 语义混淆） |
| `TITLE` | `title` | 原样，空标题行跳过 |
| `DTSTART` / `DTEND` | `startAt` / `endAt` | 毫秒时间戳 → 带偏移 ISO 8601（按 `EVENT_TIMEZONE`，缺省用回退时区）；日期串 → `YYYY-MM-DD` |
| `ALL_DAY` | `allDay` | `1` = 全天；全天时间统一成 `YYYY-MM-DD` |
| `EVENT_TIMEZONE` | `timeZone` | IANA 名 |
| `RRULE` | `rrule` | 原样 |
| `CALENDAR_ID` | — | 内部分组键，不进 `ExistingEvent`；出现多个时给「跨日历比对」提示 |

- 查询窗口 **±30 天**（`now ± 30d`），一次 ≤2000 行（`maxEvents` 截断并 warning），超出按 `CALENDAR_ID` 分页。
- 重复事件用 `CalendarContract.Instances` 展开（`BEGIN`/`END` 落窗口内），`Instances.EVENT_ID` 关联 `_ID`；展开结果只服务「单侧 RRULE」判定，不改 `ExistingEvent.rrule`。
- `READ_CALENDAR` 被拒 → 跳过查重，只提示，不阻断写入。
- Bridge 传输形态（`{type:"calendar.query.result", payload:{rows}}` 等）见 [android-m1-plan.md](./android-m1-plan.md) §4。

### 5.3 判定规则
| 维度 | 规则 |
| --- | --- |
| 标题归一化 | NFKC → 小写 → 去标点/空白/emoji → trim |
| 相似度 | Dice 双字组系数 **≥0.86**；归一化后一方包含另一方直接给 **0.9**（兜「高数课」vs「高数课（补课）」这类） |
| 开始时间 | 非全天：容差 **±5 分钟**；全天：只比较日期（同日即命中） |
| RRULE 发生匹配 | 解析 `FREQ` / `INTERVAL` / `BYDAY` / `COUNT` / `UNTIL`，**时间部分（HH:mm + 时区）必须同时匹配**；规则等价或「落在对方的一次发生上」才算命中 |
| 单侧有 RRULE | 无规则的 `startAt` 是否落在有规则的一次发生上；命中 → `reason = "recurring"` |
| 多日历 | 按 `CALENDAR_ID`（Android）或同一个 `.ics` 文件（Web）分别判定，命中任一即标重复 |
| 同日同时刻不同标题 | 不算重复，交给 `findInternalConflicts` |

> 注：`DuplicateReason` 里的 `uid` 目前不产生命中（`.ics` 与解析结果尚无共同 UID 体系），保留给 v1 Android 的「同一事件回读」场景。

### 5.4 判定结果处理
- 命中即写 `duplicateOf = { existingUid, title, startAt, score, reason }`，同时 `defaultChecked = false`、`needsConfirm = true`，表格标「已存在」。
- 导出/写入过滤：**按勾选状态**导出 `checked`；命中项在解析后已自动取消勾选，所以默认不进 `.ics`、不进 `ContentResolver.insert`。
- **仍允许用户手动勾选**：用户在另一本日历里想再建一份是合法场景。手动重新勾选后导出会包含该条，并提示「已包含 N 条日历中已存在的日程（你手动勾选的）」；**不静默跳过用户明确勾选的条目**。
- `DuplicateReason` 语义：`title+start` = 标题相似且开始时间在容差内（当前实现的两种命中之一）；`recurring` = RRULE 发生匹配，含单侧有规则（另一种）；`title+time`（标题高度相似、时刻相同但日期不同，疑似改期）与 `uid`（UID 完全相同）为 v1 Android 回读场景预留，**当前实现不产生**。
- 不确定命中（`0.86 ≤ score < 0.92` 或时间差 1–5 分钟）→ 仍标记，文案降级为「可能是同一条」，由用户裁决；**不静默删除任何条目**。
- 内部冲突单独提示：同一批解析结果里两条时间重叠 → 两张行都标「时间重叠」（`data-testid="conflict-badge"`）+ 汇总条「时间重叠 N 处」，**默认仍勾选**（冲突不等于重复，用户自己决定改时间还是都留）。Web demo 已实现：`app/page.tsx` 的 `conflictsByMessage` 先过滤 `duplicateOf` 再调 `findInternalConflicts`。

### 5.5 已知近似与风险
| 风险 | 现状 | 应对 |
| --- | --- | --- |
| `.ics` 快照不是实时日历 | 只代表导入那一刻，之后新增的事件查不到 | UI 常驻显示「快照导入于 …」；超过 24h 提示重新导入；Android 每次写入前实时查询 |
| TZID 换算边界误差 | `Intl` 迭代求偏移，遇自定义 `VTIMEZONE`、未注册 TZID、夏令时切换日可能差 1 小时 | 偏移不可信时 `timeZone` 留空、按浏览器时区解释，并降级为「仅比较日期」 |
| 重复事件展开有窗口上限 | Android 只在 ±30 天内展开，远期发生查不到 | 优先用规则判定而非展开；窗口上限写进 UI 说明 |
| 多账户 / 多日历 | 同一事件在不同日历各一份，可能命中多条 | 分日历判定，`duplicateOf` 只留 score 最高一条，其余条数进 `note` |
| 标题本地化差异 | 「数学课」vs「高数课」类漏判 | 取舍：**宁可多提示一次，也不静默多写一条** |

## 6. API 用法

`lib/dedupe.ts` 与 `lib/ics-import.ts` 已实现并接入 Web demo，**签名以本节为准**：

```ts
// lib/dedupe.ts 默认值：titleThreshold 0.86 / startToleranceMinutes 5 / windowDays 30
export interface DedupeOptions {
  titleThreshold?: number;
  startToleranceMinutes?: number;
  /** 只与开始时间相差 ≤ windowDays 的现有事件比对；有 RRULE 的不受此限 */
  windowDays?: number;
}
export interface DuplicateMatch {
  eventId: string;          // ParsedEvent.id
  existing: ExistingEvent;
  score: number;            // 0–1
  reason: "title+start" | "title+time" | "recurring" | "uid";
}
export interface ConflictPair { aId: string; bId: string; overlapMinutes: number }

export function normalizeTitle(title: string): string;
export function titleSimilarity(a: string, b: string): number;
export function findDuplicates(events: ParsedEvent[], existing: ExistingEvent[], opts?: DedupeOptions): DuplicateMatch[];

/** 返回新数组：命中项写 duplicateOf，并置 defaultChecked=false、needsConfirm=true（不修改入参） */
export function markDuplicates(events: ParsedEvent[], existing: ExistingEvent[], opts?: DedupeOptions): { events: ParsedEvent[]; duplicates: DuplicateMatch[] };

/** 只比较本次解析结果内部的时间重叠，不涉及已有日历；allDay 事件不参与 */
export function findInternalConflicts(events: ParsedEvent[], opts?: { minOverlapMinutes?: number }): ConflictPair[];

/** 判断某时刻是否落在该重复事件的一次发生上（COUNT/UNTIL 边界内） */
export function matchesRecurringOccurrence(existing: ExistingEvent, at: Date, toleranceMinutes?: number): boolean;
```

```ts
import { parseIcsEvents } from "@/lib/ics-import";
import { findDuplicates, markDuplicates, findInternalConflicts } from "@/lib/dedupe";

const parsed = parseIcsEvents(await file.text());          // IcsImportResult：{ events, skipped, warnings }
const snapshot: CalendarSnapshot = { fileName: file.name, importedAt: Date.now(), events: parsed.events };

const hits = findDuplicates(envelope.events, snapshot.events);        // 只读：拿映射做 UI 徽标
const marked = markDuplicates(envelope.events, snapshot.events);      // 写：加 duplicateOf + 取消默认勾选
const dupCount = marked.duplicates.length;
const conflicts = findInternalConflicts(
  marked.events.filter((e) => !e.duplicateOf),
  { minOverlapMinutes: 30 },
);
renderTable(marked.events, { note: `日历快照中已存在 ${dupCount} 条，默认未勾选；内部时间重叠 ${conflicts.length} 处` });
```

Web demo 的实际接法：`app/page.tsx` 用 `useMemo` 按消息调 `findDuplicates` 生成 `duplicatesByMessage`，传给 `MessageList` → `CalendarTable`（行内「已存在」徽标）；发现重复后调用 `setCheckedIds` 自动取消勾选；导出时再过滤一次。

约束：`markDuplicates` **不得**因为命中而删条目或改标题/时间；`findInternalConflicts` 只看 `startAt`/`endAt` 重叠，是否排除重复项由调用方决定（示例已排除）。

## 7. 分层评测
样本**必须按 `source.type` 分层**，准确率分来源报告，不报混算总数。

| 分层 | 信噪比 / 字段完整度 | 主要风险 | 报告指标 |
| --- | --- | --- | --- |
| `image` | 时间地点较全，标题歧义多 | 多图重复、表格类版面拆条 | 条数召回、字段级准确率、重复判定 P/R |
| `text` | 完整度取决于用户写法 | 缺年份、相对时间 | 同上 + `clarify` 触发率 |
| `notification` | 噪声最高，正文短、常缺日期 | 同一会议多 App 推送、含他人信息 | 误添加率、通知聚合准确率 |
| `clipboard` + `share` | 片段化，上下文缺失 | 只有半句话、来源不明 | 误添加率、字段缺省率 |

理由：不同来源的信噪比与字段完整度差异大，混算会让「通知噪声大」被「图片样本多」稀释，掩盖真正短板。分层后每层至少 30 条真实样本；指标数值**待 WP0 基线**（PRD 的 ≥90% 口径从 M1 起生效，不在此预设）。

## 8. 分期
| 阶段 | 路线 | 查重适配器 | 出口 |
| --- | --- | --- | --- |
| **v0**（Web demo，本迭代） | ①③ + 前台剪贴板按钮（Chrome 有 `navigator.clipboard.readText` 授权时可用） | 导入 `.ics` 快照（`parseIcsEvents`） | 导出 `.ics`（跳过重复项）+ 内部冲突提示 |
| **v1**（Android） | ① + 分享入口 + 前台剪贴板 + 通知（内测版） | `CalendarContract` 读后写 + 回读核对 | 静默写入系统日历 |
| **v2**（对齐申报表第二阶段） | 复用统一业务接口 | 读先于写 + 版本/来源映射 | MCP 出口（外部 AI 客户端同一授权范围） |

v1 入口扩到路线 ②，但②的任何失败都不得影响 ①③ 主链路；v2 的 MCP 出口复用同一套 `ExistingEvent` 与查重逻辑（[project-proposal.md](./project-proposal.md) 第 5 节「邮箱优先 → MCP」）。

## 9. 未决问题
| # | 问题 | 影响 | 倾向 / 最晚决策点 |
| --- | --- | --- | --- |
| U1 | 通知聚合去重：同一会议被微信、邮件、钉钉各推一次，`rawHash` 不同 | 可能生成 3 条重复日程 | 按「标题 + 开始时间」跨来源聚合为 1 条，`sourceText` 列多来源；v1 内测前定 |
| U2 | 剪贴板 UI 形态：自动读 vs 显式按钮 | 影响 Android 12+ 系统提示与隐私观感 | 已定：显式按钮（Web demo 与壳内一致；壳内走原生 `clipboard.read`，不做后台轮询） |
| U3 | 多日历目标选择：默认主日历 vs 每次询问 | 写错日历等于用户找不到 | 首次询问后记住，设置页可改（PRD `CalendarTarget`）；v1 开工前定 |
| U4 | `.ics` 快照时区近似 | 跨时区事件可能差 1 小时 | 偏移不可信时降级为仅比较日期；v0 可接受并文档化 |
| U5 | 群聊通知里的他人信息如何脱敏 | 合规风险 | 只上传判定含日程的片段 + 设置页「通知内容不上传，仅本地规则预筛」开关；v1 外发前必决 |
| U6 | 重复项是否参与 `findInternalConflicts` | 冲突提示噪声 | 已定：默认不参与（Web demo 已按此实现，调用方先过滤 `duplicateOf`） |
| U7 | 是否允许用户关闭「读先于写」 | 关了必然重复 | 不做开关，默认强制；只允许「未查重」降级（拒绝 `READ_CALENDAR` 的被动场景） |
