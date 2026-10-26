# 解析契约（ParsedEvent / 信封 / 提示词 / `.ics` 映射）

> 版本：contract-v1（2026-10-26）　适用范围：Web demo M0、Android M1 共用
> 上游：[PRD v0.3.1](../PRD.md) FR-02 / FR-10　实现规格：[web-demo-spec.md](./web-demo-spec.md)

## 1. 设计原则

1. **一个信封两种意图**：解析成功出 `events[]`，缺关键信息出 `clarify`；不让模型输出自由文本。
2. **逐字段可解释**：每个关键字段都有 `confidence`（0–1）与 `inferred`（是否推断），UI 据此高亮。
3. **能导出就原样导出**：`.ics` 是唯一落地格式，重复规则（RRULE）原样透传，不做二次计算。
4. **不静默丢数据**：解析不出的条目也要出表格并标注，由用户删。

## 2. 信封结构

```json
{
  "version": "1",
  "type": "events",
  "events": [ /* ParsedEvent，1–10 条 */ ],
  "note": "可选，面向用户的一句话说明，≤60 字"
}
```

```json
{
  "version": "1",
  "type": "clarify",
  "kind": "missing_time",
  "question": "这张图里只写了「下周三」，具体指哪一天？",
  "options": [
    { "label": "11/4 周三", "value": "2026-11-04" },
    { "label": "11/11 周三", "value": "2026-11-11" }
  ],
  "partial": { /* 可选：已确定的部分 ParsedEvent，追问回答后合并 */ }
}
```

```json
{
  "version": "1",
  "type": "clarify",
  "kind": "confirm",
  "question": "这 2 条我拿不准，是否按下面理解？",
  "items": [
    { "title": "交作业", "startAt": "2026-10-30T23:59:00+08:00", "reason": "只写了「本周五前」，无法确认具体时间" }
  ],
  "options": [
    { "label": "都是", "value": "yes" },
    { "label": "都不是", "value": "no" }
  ]
}
```

规则：

- `kind` 二选一：`missing_time`（开始时间无法确定）、`confirm`（整条/关键字段低置信度，需用户确认）。
- `missing_time` 的 `options` 2–3 个，`value` 用 `YYYY-MM-DD` 或 ISO 8601 时间。
- `confirm` 的 `items` 最多 3 条，`options` 固定「都是 / 都不是」；用户选「都不是」后这些条目不进导出，模型不再追问。
- 每条用户消息最多触发 1 次 `clarify`；若同时存在缺时间与待确认项，**先发 `missing_time`**，回答后重新解析，待确认项直接以表格 `needsConfirm` 呈现，不再追加提问。
- 模型输出必须包在 ```` ```calendar-json ```` 代码块内；前端只认该标记，不扫描普通代码块。

## 3. ParsedEvent 字段

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `id` | string | 是 | 本次解析内唯一，`e1`…`eN`；导出时生成稳定 `UID` |
| `title` | string | 是 | 日程标题，≤80 字；空则前端填「未命名日程」 |
| `startAt` | string | 是 | ISO 8601 含偏移，如 `2026-11-04T14:00:00+08:00`；全天事件用 `YYYY-MM-DD` |
| `endAt` | string | 否 | 同上；全天事件为结束日（不含），缺失时前端补 |
| `allDay` | boolean | 是 | 只有日期无时刻 → `true` |
| `timeZone` | string | 是 | IANA，如 `Asia/Shanghai`；默认取浏览器时区 |
| `location` | string | 否 | 纯文本地名，≤120 字；无则 `null` |
| `locationMapUrl` | string | 否 | 本期恒 `null`（地图入口占位） |
| `reminderMinutes` | number | 否 | 0–1440 整数或 `null`；由模型按场景判断（考试/会议 15–30，截止类 60） |
| `rrule` | string | 否 | RFC 5545 RRULE，如 `FREQ=WEEKLY;BYDAY=WE;COUNT=16`；无法标准化时放原文并置 `rruleInferred:true` |
| `rruleInferred` | boolean | 否 | `rrule` 为原文/推测时为 `true` |
| `confidence` | object | 是 | `{title,start,end,location,rrule}`，各 0–1；`end/location/rrule` 可缺省视为 0.5 |
| `inferred` | object | 是 | `{start,end,location,rrule}` 布尔；推断过的字段为 `true` |
| `imageIndex` | number | 是 | 来源图序号（0 起）；文本输入为 `-1` |
| `needsConfirm` | boolean | 否 | 模型判断该条是否需要用户确认（低置信度/歧义）；默认 `false` |
| `defaultChecked` | boolean | 否 | 表格首列默认是否勾选，由模型判断；`needsConfirm` 为 true 时建议 `false` |
| `sourceText` | string | 否 | 原文片段（≤200 字），用于「查看原文」 |

## 4. 推断规则

| 情况 | 规则 | 标记 |
| --- | --- | --- |
| 缺年份 | 取「下一个未来时间点」：若今年该日期已过，顺延到明年 | `inferred.start=true` |
| 缺结束时间 | 开始 +1 小时；识别出课程/考试时长（45/90 分钟）时用识别值 | `inferred.end=true` |
| 只有日期 | 全天事件，`startAt=YYYY-MM-DD`，`allDay=true` | `inferred.start=true` |
| 只写「下周三」等相对时间 | 按当前日期先推断；**年份/日期无法确定时走 `clarify`** | — |
| 时区 | 浏览器时区；若原文明确写了城市（如「纽约时间」），用该地时区并在 `note` 说明 | `inferred.*` 视情况 |
| 重复规则 | 「每周三 14:00」→ `FREQ=WEEKLY;BYDAY=WE`；「隔周」→ `INTERVAL=2`；「共 16 次」→ `COUNT=16`；「到 12/20」→ `UNTIL=20261220T235959Z` | `rruleInferred=true` 若为推测 |
| 截止日期 | 视为日程（标题带「截止」），提醒默认 1440 分钟前 | `inferred.end=true` |
| 低置信度 | 由模型判断，不设前端固定阈值：字段/整条不确定时置 `needsConfirm=true`、`defaultChecked=false`；若整条都无法判断是否日程，改发 `confirm` 追问 | `needsConfirm=true` |

## 5. 多图合并

- 单条消息最多 4 张，**逐张**调用模型；每张独立得到信封。
- 若任一张返回 `clarify`，先完成该图追问，再继续其余图。
- 合并：按 `imageIndex` 分组；跨图标题 + 开始时间相同视为重复，保留 `needsConfirm=false` 优先、其次 `defaultChecked=true` 的一条，并在该行标「多图重复」；合并总数 >10 时截断并返回 `note` 提示。
- 排序：按 `startAt` 升序；全天事件排当日最前。

## 6. `.ics` 映射

| VEVENT 属性 | 来源 | 规则 |
| --- | --- | --- |
| `UID` | `id` + 导出时间 + 域名 | `calendar-agent-<hash(id+startAt)>@calendar-agent.local`，同一条重复导出保持稳定 |
| `DTSTAMP` | 导出时刻 | UTC，`YYYYMMDDTHHMMSSZ` |
| `SUMMARY` | `title` | 转义 `, ; \` 与换行 |
| `DTSTART` / `DTEND` | `startAt` / `endAt` | 非全天：`TZID=<timeZone>:YYYYMMDDTHHMMSS`，并附 `VTIMEZONE`；全天：`VALUE=DATE:YYYYMMDD` |
| `LOCATION` | `location` | 转义；空则省略 |
| `DESCRIPTION` | `sourceText` + 置信度摘要 | 转义；不含图片 |
| `RRULE` | `rrule` | 原样透传；`rruleInferred` 为 true 时同时在 DESCRIPTION 标注「重复规则待确认」 |
| `VALARM` | `reminderMinutes` | `ACTION:DISPLAY`、`TRIGGER:-PT{n}M`；`null`/0 不写 |
| `STATUS` | — | `CONFIRMED` |
| `SEQUENCE` | — | `0` |

文件级：`BEGIN:VCALENDAR`、`VERSION:2.0`、`PRODID:-//Calendar Agent//Web Demo//CN`、`CALSCALE:GREGORIAN`、`METHOD:PUBLISH`；多事件按 `DTSTART` 排序；行折叠按 RFC 5545 75 字节。

约定：

- 一个 `.ics` 只含用户勾选的事件，不混入未勾选条目。
- 不做 RRULE 展开；由导入方（系统日历）展开。
- 不做 EXDATE、`RECURRENCE-ID`、参会人、附件。
- 全天事件 `DTEND` 为结束日的次日（RFC 5545 语义）。

## 7. 系统提示词（v1，中文）

```text
你是「日程 Agent」的解析器。用户会发来图片（课件、课程表、海报、群聊截图等）或文本。
你的任务：把其中的日程信息抽取为 JSON，不要输出任何解释性文字。

【输出格式】
只输出一个 ```calendar-json 代码块，内容为下列两种信封之一：
1) 成功：{"version":"1","type":"events","events":[...],"note":"可选一句话"}
2) 追问：{"version":"1","type":"clarify","kind":"missing_time"|"confirm","question":"...",
   "options":[{"label":"...","value":"..."}] 或固定 ["都是","都不是"]}

【ParsedEvent 字段】
id, title, startAt(ISO8601 含时区偏移), endAt, allDay, timeZone,
location, reminderMinutes(0-1440 或 null), rrule(RFC5545 或 null), rruleInferred,
confidence{title,start,end,location,rrule}(0-1), inferred{start,end,location,rrule}(布尔),
needsConfirm(布尔，判断该条是否需用户确认), defaultChecked(布尔，表格默认勾选),
imageIndex(当前图片序号，文本为 -1), sourceText(原文片段 ≤200 字)

【规则】
- 时间：缺年份取下一个未来时间点；缺结束时间默认 +1 小时（课程/考试用 45/90 分钟）；
  只有日期无时刻 → allDay=true；时区用浏览器时区（{BROWSER_TZ}）。
- 重复：课程表/固定例会输出 RRULE，如每周三 → FREQ=WEEKLY;BYDAY=WE；隔周 → INTERVAL=2；
  「共 N 次」→ COUNT=N；「到某日」→ UNTIL=YYYYMMDDT235959Z。不确定时输出原文并置 rruleInferred=true。
- 追问：仅当「开始时间」无法确定（如只写「下周三」且无法判断具体日期）时返回
  kind=missing_time，给 2-3 个候选日期；其他字段一律推断并置 inferred 标记。
- 确认：整条信息无法判断是否为日程（如聊天里的一句「周五见」）时返回 kind=confirm，
  items 最多 3 条，给出理由；不要为了省事把所有条目都发 confirm。
- 默认勾选：needsConfirm=true 的条目 defaultChecked=false；其余 defaultChecked=true。
  前端不设固定阈值，由你根据信息完整度判断。
- 地点只填文本地名，不编造门牌号；看不清就不要填。
- 一张图最多 10 条；多条按时间排序。
- 不确定的字段降低 confidence，不要留空字符串。
- 不要输出 Markdown 表格、不要输出代码块以外的内容。
```

前端在发送前替换 `{BROWSER_TZ}`，并在多图场景追加「当前图片序号：{n}，共 {m} 张」。

**当前时间锚点（2026-10-26 补充）**：user 消息固定追加一行 `当前时间：YYYY/MM/DD HH:mm（{TZ}，星期X）`。
没有这行锚点，模型无法把「下周三」换算成绝对日期（实测会偏到三周后），追问也无从判断。
格式由 `lib/prompt.ts` 的 `formatNow()` 生成，非法时区回退 ISO 字符串。

## 8. 校验与重试

1. 解析响应：找 ```` ```calendar-json ```` → `JSON.parse`。
2. 校验（手写或 zod，二选一，不新增运行时依赖优先手写）：必填字段、类型、`startAt` 可解析、`confidence ∈ [0,1]`、条数 ≤10、`allDay` 与时间格式一致、`clarify.kind` 合法、`confirm.items ≤3`；`needsConfirm`/`defaultChecked` 缺省按 false/true 兜底。
3. 失败 → 追加一条修复指令重试 1 次（提示具体校验错误，要求只输出 JSON）。
4. 仍失败 → 展示原始文本 + 「重试」，保证可见、可恢复。

## 9. 版本演进

- `version` 升到 `"2"` 时前端按版本分支解析；旧会话（localStorage）保持可读。
- 新增字段必须可选，前端缺省兜底，不允许破坏旧表格渲染。
- 契约变更需同步：本文件、`web-demo-spec.md` 第 4/7 节、PRD 第 8 节。