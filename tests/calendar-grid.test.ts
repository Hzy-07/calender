import { describe, expect, it } from "vitest";
import {
  activeDays,
  addCalendarDays,
  describeEventForChat,
  eventTouchesDay,
  eventsOfDay,
  formatEventRange,
  formatRangeTitle,
  isSameDay,
  layoutTimedEvents,
  monthMatrix,
  previewEventsFromParsed,
  startOfDay,
  startOfWeek,
  threeDayRange,
  weekdayLabels,
  zonedWallClock,
  type PreviewEvent,
} from "../lib/calendar-grid";
import type { ParsedEvent } from "../lib/types";

function at(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function event(
  id: string,
  start: Date,
  end: Date,
  allDay = false,
  origin: PreviewEvent["origin"] = "parsed",
): PreviewEvent {
  return { id, title: `事件 ${id}`, start, end, allDay, origin };
}

function parsedEvent(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "高等数学",
    startAt: "2026-11-04T14:00:00+08:00",
    endAt: "2026-11-04T15:40:00+08:00",
    allDay: false,
    timeZone: "Asia/Shanghai",
    location: "教学楼 A301",
    locationMapUrl: null,
    reminderMinutes: 15,
    rrule: null,
    rruleInferred: false,
    confidence: {
      title: 0.9,
      start: 0.9,
      end: 0.9,
      location: 0.9,
      rrule: null,
    } as unknown as ParsedEvent["confidence"],
    inferred: {} as unknown as ParsedEvent["inferred"],
    imageIndex: -1,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
    ...overrides,
  };
}

describe("日期网格", () => {
  it("startOfDay 抹掉时分秒", () => {
    const date = startOfDay(at(2026, 11, 4, 14, 30));
    expect([date.getHours(), date.getMinutes(), date.getSeconds()]).toEqual([0, 0, 0]);
  });

  it("addCalendarDays 跨月正确", () => {
    expect(addCalendarDays(at(2026, 10, 31), 1).getMonth()).toBe(10);
    expect(addCalendarDays(at(2026, 12, 31), 1).getFullYear()).toBe(2027);
  });

  it("startOfWeek 取周日", () => {
    // 2026-11-04 是周三
    expect(startOfWeek(at(2026, 11, 4)).getDay()).toBe(0);
    expect(startOfWeek(at(2026, 11, 4)).getDate()).toBe(1);
  });

  it("monthMatrix 返回 6×7 且首行从周日开始", () => {
    const weeks = monthMatrix(at(2026, 11, 15));
    expect(weeks).toHaveLength(6);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0][0].getDay()).toBe(0);
    // 2026-11-01 是周日，所以第一格就是本月 1 号
    expect(weeks[0][0].getDate()).toBe(1);
    expect(weeks[0][0].getMonth()).toBe(10);
  });

  it("monthMatrix 含跨月补齐日期", () => {
    const weeks = monthMatrix(at(2026, 9, 15));
    // 2026-09-01 是周二，首格应是 8/30（周日）
    expect(weeks[0][0].getMonth()).toBe(7);
    expect(weeks[0][0].getDate()).toBe(30);
  });

  it("threeDayRange 返回当天 + 后两天", () => {
    const days = threeDayRange(at(2026, 11, 30));
    expect(days.map((day) => `${day.getMonth() + 1}/${day.getDate()}`)).toEqual([
      "11/30",
      "12/1",
      "12/2",
    ]);
  });

  it("activeDays 按视图返回天数", () => {
    expect(activeDays("month", at(2026, 11, 15))).toHaveLength(42);
    expect(activeDays("3day", at(2026, 11, 15))).toHaveLength(3);
    expect(activeDays("day", at(2026, 11, 15))).toHaveLength(1);
  });

  it("isSameDay 忽略时间", () => {
    expect(isSameDay(at(2026, 11, 4, 1), at(2026, 11, 4, 23))).toBe(true);
    expect(isSameDay(at(2026, 11, 4), at(2026, 11, 5))).toBe(false);
  });

  it("weekdayLabels 以周日开头", () => {
    expect(weekdayLabels()[0]).toBe("周日");
    expect(weekdayLabels()).toHaveLength(7);
  });
});

describe("事件与日期的相交", () => {
  const day = at(2026, 11, 4);

  it("当天内的事件相交", () => {
    expect(eventTouchesDay(event("a", at(2026, 11, 4, 9), at(2026, 11, 4, 10)), day)).toBe(true);
  });

  it("前一天的事件不相交", () => {
    expect(eventTouchesDay(event("a", at(2026, 11, 3, 9), at(2026, 11, 3, 10)), day)).toBe(false);
  });

  it("跨天事件在两天都相交", () => {
    const overnight = event("a", at(2026, 11, 3, 23), at(2026, 11, 4, 1));
    expect(eventTouchesDay(overnight, day)).toBe(true);
    expect(eventTouchesDay(overnight, at(2026, 11, 3))).toBe(true);
  });

  it("全天事件按日期相交", () => {
    expect(eventTouchesDay(event("a", at(2026, 11, 4), at(2026, 11, 4), true), day)).toBe(true);
  });

  it("结束早于开始也不抛错", () => {
    expect(() => eventTouchesDay(event("a", at(2026, 11, 4, 10), at(2026, 11, 4, 9)), day)).not.toThrow();
  });

  it("eventsOfDay 全天在前、其余按开始时间", () => {
    const items = eventsOfDay(
      [
        event("late", at(2026, 11, 4, 18), at(2026, 11, 4, 19)),
        event("all-day", at(2026, 11, 4), at(2026, 11, 4), true),
        event("early", at(2026, 11, 4, 8), at(2026, 11, 4, 9)),
      ],
      day,
    );
    expect(items.map((item) => item.id)).toEqual(["all-day", "early", "late"]);
  });
});

describe("时间轴布局", () => {
  const day = at(2026, 11, 4);

  it("按一天 24h 换算 top/height", () => {
    const [layout] = layoutTimedEvents([event("a", at(2026, 11, 4, 6), at(2026, 11, 4, 12))], day);
    expect(layout.top).toBeCloseTo(0.25, 5);
    expect(layout.height).toBeCloseTo(0.25, 5);
    expect(layout.column).toBe(0);
    expect(layout.columns).toBe(1);
  });

  it("重叠事件分两列", () => {
    const layouts = layoutTimedEvents(
      [
        event("a", at(2026, 11, 4, 10), at(2026, 11, 4, 11)),
        event("b", at(2026, 11, 4, 10, 30), at(2026, 11, 4, 11, 30)),
      ],
      day,
    );
    expect(layouts.map((layout) => layout.column)).toEqual([0, 1]);
    expect(layouts.every((layout) => layout.columns === 2)).toBe(true);
  });

  it("不重叠事件各占整行", () => {
    const layouts = layoutTimedEvents(
      [
        event("a", at(2026, 11, 4, 8), at(2026, 11, 4, 9)),
        event("b", at(2026, 11, 4, 10), at(2026, 11, 4, 11)),
      ],
      day,
    );
    expect(layouts.map((layout) => layout.columns)).toEqual([1, 1]);
  });

  it("全天事件不进时间轴", () => {
    const layouts = layoutTimedEvents(
      [event("a", at(2026, 11, 4), at(2026, 11, 4), true)],
      day,
    );
    expect(layouts).toHaveLength(0);
  });

  it("跨天事件在当天被裁剪到 0 点结束/24 点结束", () => {
    const layouts = layoutTimedEvents(
      [event("a", at(2026, 11, 3, 23), at(2026, 11, 4, 2))],
      day,
    );
    expect(layouts).toHaveLength(1);
    expect(layouts[0].top).toBe(0);
    expect(layouts[0].height).toBeCloseTo(2 / 24, 5);
  });

  it("极短事件有最小高度兜底", () => {
    const layouts = layoutTimedEvents(
      [event("a", at(2026, 11, 4, 10), at(2026, 11, 4, 10))],
      day,
    );
    expect(layouts[0].height).toBeGreaterThan(0);
  });
});

describe("标题格式", () => {
  it("月 / 3 日 / 日标题", () => {
    const cursor = at(2026, 11, 4);
    expect(formatRangeTitle("month", cursor)).toBe("2026 年 11 月");
    expect(formatRangeTitle("day", cursor)).toBe("2026 年 11 月 4 日 周三");
    expect(formatRangeTitle("3day", cursor)).toBe("2026 年 11 月 4–6 日");
  });

  it("3 日视图跨月时带月份", () => {
    expect(formatRangeTitle("3day", at(2026, 11, 30))).toContain("11 月 30 日");
  });
});

describe("解析结果转预览事件", () => {
  it("映射标题/时间/地点", () => {
    const [preview] = previewEventsFromParsed([parsedEvent()]);
    expect(preview.title).toBe("高等数学");
    expect(preview.start.getHours()).toBe(14);
    expect(preview.allDay).toBe(false);
    expect(preview.origin).toBe("parsed");
    expect(preview.location).toBe("教学楼 A301");
  });

  it("缺结束时间时补 1 小时", () => {
    const [preview] = previewEventsFromParsed([parsedEvent({ endAt: null })]);
    expect(preview.end.getTime() - preview.start.getTime()).toBe(60 * 60 * 1000);
  });

  it("非法时间被丢弃", () => {
    expect(previewEventsFromParsed([parsedEvent({ startAt: "not-a-date" })])).toHaveLength(0);
  });
});

describe("事件详情文案", () => {
  const base = (over: Partial<PreviewEvent> = {}): PreviewEvent => ({
    id: "parsed:1",
    title: "高等数学",
    start: new Date(2026, 10, 4, 14, 0),
    end: new Date(2026, 10, 4, 15, 40),
    allDay: false,
    origin: "parsed",
    location: "教学楼 A301",
    ...over,
  });

  it("同一天给出 日期+时段", () => {
    expect(formatEventRange(base())).toBe("11/4 周三 14:00–15:40");
  });

  it("全天事件只给日期 + 全天标记", () => {
    expect(formatEventRange(base({ allDay: true }))).toBe("11/4 周三 · 全天");
  });

  it("跨天带上结束日期", () => {
    const range = formatEventRange(
      base({ start: new Date(2026, 10, 6, 23, 59), end: new Date(2026, 10, 7, 0, 59) }),
    );
    expect(range).toBe("11/6 周五 23:59 – 11/7 00:59");
  });

  it("describeEventForChat 组合标题、时间与地点", () => {
    expect(describeEventForChat(base())).toBe("「高等数学」，11/4 周三 14:00–15:40，地点：教学楼 A301");
  });

  it("没有地点时不出现「地点：」", () => {
    expect(describeEventForChat(base({ location: undefined }))).toBe(
      "「高等数学」，11/4 周三 14:00–15:40",
    );
  });
});

describe("预览按事件时区显示（不受运行环境时区影响）", () => {
  const event = (over: Partial<ParsedEvent> = {}): ParsedEvent => ({
    id: "e1",
    title: "高等数学",
    startAt: "2026-11-04T06:00:00.000Z", // = 北京时间 14:00
    endAt: "2026-11-04T07:40:00.000Z",
    allDay: false,
    timeZone: "Asia/Shanghai",
    location: "教学楼 A301",
    reminderMinutes: 15,
    rrule: null,
    confidence: 0.9,
    inferred: [],
    needsConfirm: false,
    defaultChecked: true,
    duplicateOf: null,
    ...over,
  } as ParsedEvent);

  it("默认按事件时区把 UTC 时刻换算成墙钟", () => {
    const [preview] = previewEventsFromParsed([event()]);
    expect(formatEventRange(preview)).toBe("11/4 周三 14:00–15:40");
    expect(preview.start.getHours()).toBe(14);
    expect(preview.timeZone).toBe("Asia/Shanghai");
  });

  it("时间带 +08:00 偏移时同样得到 14:00", () => {
    const [preview] = previewEventsFromParsed([
      event({ startAt: "2026-11-04T14:00:00+08:00", endAt: "2026-11-04T15:40:00+08:00" }),
    ]);
    expect(formatEventRange(preview)).toBe("11/4 周三 14:00–15:40");
  });

  it("全天事件保持日期、不随时区漂移", () => {
    const [preview] = previewEventsFromParsed([
      event({ startAt: "2026-11-04", endAt: null, allDay: true }),
    ]);
    expect(formatEventRange(preview)).toBe("11/4 周三 · 全天");
    expect(preview.start.getDate()).toBe(4);
  });

  it("zonedWallClock 把 UTC 换算成指定时区墙钟", () => {
    const wall = zonedWallClock("2026-11-04T06:00:00.000Z", "Asia/Shanghai");
    expect(wall?.getHours()).toBe(14);
    expect(wall?.getMinutes()).toBe(0);
  });
});
