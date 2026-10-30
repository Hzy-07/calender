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

## 5. 验证

| 验证项 | 结果 |
| --- | --- |
| 单测 `tests/calendar-grid.test.ts` | 26/26 |
| Web E2E「日历预览：月 / 3 日 / 日三视图可切换且有日程方块」 | 通过（月视图 42 格、有 chip、切 3 日=3 列、切日=1 列、标题带星期） |
| Android 设备脚本 `scripts/android-device-preview.mjs` | 通过（42 格 / 6 个 chip / 3 列 / 1 列 / 关闭后回对话）；截图 `e2e/artifacts/33-35-device-preview-*.png` |

## 6. 未做（后续）

- 点击事件弹详情/编辑（目前只有 hover title）
- 拖动改时间、新建事件
- 周视图（用户当前只要求月 / 3 日 / 日）
- 多日历分色（现在按来源分色，不是按日历）
