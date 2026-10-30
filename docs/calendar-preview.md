# 日历预览（月 / 3 日 / 日）

> 版本：v0.1（2026-10-30）　状态：已实现（Web + Android 壳共用同一套前端）

## 1. 目标

把「解析出来的日程」和「已有日程」放进一个像 Google 日历的视图里，让用户在写入前先看清楚这一周/这个月有没有撞车。三种模式：

| 视图 | 版式 | 一屏覆盖 |
| --- | --- | --- |
| 月 | 6 周 × 7 天网格，日期格内最多 3 条 chip，超出显示「还有 N 项」 | 当前月（含跨月补齐） |
| 3 日 | 3 列时间轴 + 顶部全天行，24 小时刻度 | 当天起连续 3 天 |
| 日 | 1 列时间轴 + 顶部全天行 | 当天 |

工具栏与 Google 一致：`‹ 今天 ›` + 区间标题 + 右侧「月 / 3 日 / 日」分段切换；左上角返回对话。

## 2. 数据来源（只读预览）

`app/page.tsx` 的 `previewEvents`：

1. 本次会话里所有 assistant 消息解析出的日程（`previewEventsFromParsed`，origin=`parsed`，蓝色）
2. 壳内 `calendar.query` 读到的系统日历事件（`previewEventsFromExisting`，origin=`system`，绿色）
3. Web 端导入的 `.ics` 快照事件（origin=`snapshot`，橙色）

同一事件可能同时以 parsed / system 出现（写入后就会这样），这是有意为之：一眼能看出「这条已经在日历里了」。

**时区口径（2026-10-30 修正）**：预览按**事件自带时区**渲染，不看设备/浏览器时区。`lib/calendar-grid.ts` 的 `zonedWallClock(iso, timeZone)` 用 `zonedParts` 把时刻换算成该时区的墙钟 `Date`（其 `getHours()` 等本地字段即该时区读数），网格的分日/时间轴排布因此与表格（`formatEventTime`，同样按事件时区）一致。修正前模拟器（时区非 +08:00）上会出现「表格 14:00、日历 06:00」；修正后详情卡片显示 `11/4 周三 14:00–15:40（Asia/Shanghai）`。全天事件用日期字符串，不参与换算。

## 3. 纯逻辑与渲染分离

- `lib/calendar-grid.ts`：`monthMatrix`（固定 6×7，周日开头）、`threeDayRange`、`eventTouchesDay`（含跨天与全天）、`eventsOfDay`（全天在前）、`layoutTimedEvents`（24h 相对位置 + 重叠分列 + 跨天裁剪）、`formatRangeTitle`
- `components/CalendarPreview.tsx` + `.module.css`：只负责渲染与交互（切视图、翻页、点日期进日视图），无时间计算
- `tests/calendar-grid.test.ts`：26 个用例覆盖上述函数

## 4. 交互细节

- 月视图点任意日期 → 切到该日期的「日」视图；「返回对话」回聊天
- 时间轴默认滚动到 8:00 附近；今天有红色「现在」线横跨所有可见列
- 全天事件单独一行渲染，不占时间轴
- 窄屏（≤640px）工具栏折成两行：标题独占一行，避免标题被按钮挤成省略号
- 预览打开时隐藏顶栏的「系统日历 / 日历快照」按钮，减少拥挤；`日历` 按钮变成「返回对话」
- 月视图行高有下限（58px）且月区域可滚动：分屏时六周不会被压扁到看不清 chip
- 分屏（`compact`）时每月格只显示 1 条 chip，其余折叠成「还有 N 项」

## 4.1 点事件 → 详情卡片 → 分屏编辑（2026-10-30）

**需求**：m03042「点事件弹详情，编辑的话用 chatbox 分屏。」/ m03051「上半日历，下半 chatbox，事件引用。」

**交互链路**：

1. 点月视图 chip、时间轴事件块或全天 chip → 弹 `event-detail` 详情卡片：标题、时间（`formatEventRange`：`11/4 周三 14:00–15:40`，全天只给日期，跨天带结束日期）、地点、来源徽标（对话解析 / 系统日历 / .ics 快照）。
2. 卡片底部「在对话中编辑」→ 进入分屏：**上半日历面板（46%，窄屏 42%）+ 引用条 + 下半对话（消息列表 + 输入框）**。
3. 引用条（`event-reference`）显示「编辑事件 · 标题 · 时间」+「取消引用」；输入框预填 `修改这个事件：「标题」，<时间>，地点：X。改成：`（`describeEventForChat`），用户补完「改成…」直接发送即可，模型带着完整事件上下文改期/改地点。
4. 「取消引用」→ 回到纯日历预览（对话仍在下方隐藏但状态保留）；「返回对话/关闭」清掉引用并回到聊天。

**实现要点**：

- 纯逻辑 `lib/calendar-grid.ts`：`formatEventRange(event)`、`describeEventForChat(event)`（有单测）。
- `components/CalendarPreview.tsx`：`onEditEvent?`、`compact?` 两个新 prop；内部 `selected` state 渲染 `EventDetail`；chip / 全天 chip / 时间块都变成可点按钮（月格从 `<button>` 改为 `role="button"` 的 div，避免按钮嵌套）。
- `app/page.tsx`：`referencedEvent` state + `handleReferenceEvent`（设置引用、打开预览、给输入框塞 seed）+ `clearReference`；布局改为 `calendarPane`（分屏时 `flex: 0 0 46%`）+ `referenceBar` + 原 `scrollArea/composerArea`（预览且未引用时用 `hidden` 收起对话）。
- testid：`event-detail`、`event-detail-title`、`event-detail-edit`、`event-detail-close(-btn)`、`event-reference`、`reference-title`、`clear-reference`、`split-calendar`。

## 5. 验证

| 验证项 | 结果 |
| --- | --- |
| 单测 `tests/calendar-grid.test.ts` | 31/31（含详情文案 5 条） |
| Web E2E「日历预览：月 / 3 日 / 日三视图可切换且有日程方块」 | 通过（月视图 42 格、有 chip、切 3 日=3 列、切日=1 列、标题带星期） |
| Web E2E「事件详情 + 上半日历 / 下半对话分屏编辑」 | 通过（详情标题与 chip 一致、引用条标题一致、输入框预填 `修改这个事件：`、日历面板高度 ≤60% 视口且输入框在其下方、取消引用回纯预览）；截图 `e2e/artifacts/36-event-detail.png`、`37-event-split-edit.png` |
| Android 设备脚本 `scripts/android-device-preview.mjs` | 通过（42 格 / 6 个 chip / 3 列 / 1 列 / 详情卡片 / 分屏 384px 对 914px 视口 / 取消引用 / 关闭）；截图 `e2e/artifacts/33-35-device-preview-*.png`、`38-device-event-detail.png`、`39-device-event-split.png` |

## 6. 未做（后续）

- 详情卡片里直接改字段（现在改内容要回到对话里说）
- 拖动改时间、双击新建事件
- 周视图（用户当前只要求月 / 3 日 / 日）
- 多日历分色（现在按来源分色，不是按日历）

