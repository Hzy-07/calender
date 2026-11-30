import { describe, expect, it } from "vitest";
import {
  parseCalendarContractRows,
  rowsFromBridgePayload,
} from "../lib/calendar-contract";

const TZ = "Asia/Shanghai";
/** 2026-11-04 14:00 (+08:00) 的毫秒时间戳 */
const MS_20261104_1400 = Date.UTC(2026, 10, 4, 6, 0, 0);
/** 2026-11-05 00:00 (+08:00) 的毫秒时间戳（全天事件的当地零点） */
const MS_20261105_0000 = Date.UTC(2026, 10, 4, 16, 0, 0);

describe("rowsFromBridgePayload", () => {
  it("直接数组", () => {
    expect(rowsFromBridgePayload([{ a: 1 }])).toHaveLength(1);
  });

  it("{ rows } 形态", () => {
    expect(rowsFromBridgePayload({ rows: [{ a: 1 }, { b: 2 }] })).toHaveLength(2);
  });

  it("Bridge 信封 { type, payload: { rows } }", () => {
    const input = { type: "calendar.query.result", payload: { rows: [{ a: 1 }] } };
    expect(rowsFromBridgePayload(input)).toHaveLength(1);
  });

  it("非法输入返回空数组", () => {
    expect(rowsFromBridgePayload(null)).toEqual([]);
    expect(rowsFromBridgePayload("rows")).toEqual([]);
    expect(rowsFromBridgePayload({})).toEqual([]);
    expect(rowsFromBridgePayload({ payload: 1 })).toEqual([]);
  });
});

describe("parseCalendarContractRows：正常行", () => {
  it("驼峰键 + 毫秒时间戳 → 带偏移 ISO", () => {
    const result = parseCalendarContractRows(
      [
        {
          uid: "101",
          title: "高等数学",
          startAt: MS_20261104_1400,
          endAt: MS_20261104_1400 + 90 * 60 * 1000,
          allDay: false,
          timeZone: TZ,
          rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=8",
          location: "教学楼 A301",
        },
      ],
      { fallbackTimeZone: TZ },
    );
    expect(result.skipped).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      uid: "101",
      title: "高等数学",
      startAt: "2026-11-04T14:00:00+08:00",
      endAt: "2026-11-04T15:30:00+08:00",
      allDay: false,
      timeZone: TZ,
      rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=8",
      location: "教学楼 A301",
      source: "calendar-contract",
    });
  });

  it("CalendarContract 大写列名同样可解析", () => {
    const result = parseCalendarContractRows(
      [
        {
          _ID: "200",
          TITLE: "大学英语",
          DTSTART: MS_20261104_1400,
          DTEND: MS_20261104_1400 + 60 * 60 * 1000,
          ALL_DAY: 0,
          EVENT_TIMEZONE: TZ,
          EVENT_LOCATION: "B204",
          CALENDAR_ID: "3",
        },
      ],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0]).toMatchObject({
      uid: "200",
      title: "大学英语",
      startAt: "2026-11-04T14:00:00+08:00",
      allDay: false,
      location: "B204",
      source: "calendar-contract",
    });
  });

  it("ISO 字符串带偏移时原样保留", () => {
    const result = parseCalendarContractRows(
      [{ uid: "1", title: "线上评审", startAt: "2026-11-05T10:00:00+08:00" }],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0].startAt).toBe("2026-11-05T10:00:00+08:00");
  });

  it("无时区的墙钟字符串按 fallbackTimeZone 解释", () => {
    const result = parseCalendarContractRows(
      [{ uid: "1", title: "会议", startAt: "2026-11-05T09:30:00" }],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0].startAt).toBe("2026-11-05T09:30:00+08:00");
  });

  it("墙钟字符串在非本地时区也按事件时区解释（回归：CI 跑 UTC 时曾差 8 小时）", () => {
    const result = parseCalendarContractRows(
      [{ uid: "1", title: "纽约会议", startAt: "2026-11-05 09:30" }],
      { fallbackTimeZone: "America/New_York" },
    );
    expect(result.events[0].startAt).toBe("2026-11-05T09:30:00-05:00");
  });

  it("纯数字字符串时间戳（13 位毫秒）", () => {
    const result = parseCalendarContractRows(
      [{ uid: "1", title: "会议", startAt: String(MS_20261104_1400) }],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0].startAt).toBe("2026-11-04T14:00:00+08:00");
  });

  it("source 可覆盖", () => {
    const result = parseCalendarContractRows(
      [{ uid: "1", title: "会议", startAt: MS_20261104_1400 }],
      { fallbackTimeZone: TZ, source: "export-history" },
    );
    expect(result.events[0].source).toBe("export-history");
  });

  it("rrule / location 缺省为 null", () => {
    const result = parseCalendarContractRows(
      [{ uid: "1", title: "会议", startAt: MS_20261104_1400 }],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0].rrule).toBeNull();
    expect(result.events[0].location).toBeNull();
  });
});

describe("parseCalendarContractRows：全天事件", () => {
  it("ALL_DAY=1 + 当地零点毫秒 → YYYY-MM-DD", () => {
    const result = parseCalendarContractRows(
      [
        {
          _ID: "300",
          TITLE: "国庆假期",
          DTSTART: MS_20261105_0000,
          DTEND: MS_20261105_0000 + 24 * 60 * 60 * 1000,
          ALL_DAY: 1,
          EVENT_TIMEZONE: TZ,
        },
      ],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0]).toMatchObject({
      startAt: "2026-11-05",
      endAt: "2026-11-06",
      allDay: true,
    });
  });

  it("全天事件按事件时区取日期（回归：机器时区不同不能差一天）", () => {
    // 2026-11-05 00:00 America/New_York = 04:00Z
    const result = parseCalendarContractRows(
      [
        {
          uid: "301",
          title: "纽约假日",
          DTSTART: Date.UTC(2026, 10, 5, 5, 0, 0),
          ALL_DAY: 1,
          EVENT_TIMEZONE: "America/New_York",
        },
      ],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0]).toMatchObject({ startAt: "2026-11-05", allDay: true });
  });

  it("只给日期没标 allDay → 按全天处理 + warning", () => {
    const result = parseCalendarContractRows(
      [{ uid: "1", title: "调休", startAt: "2026-11-07" }],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0]).toMatchObject({ startAt: "2026-11-07", allDay: true });
    expect(result.warnings.join("\n")).toContain("按全天事件处理");
  });
});

describe("parseCalendarContractRows：坏行与警告", () => {
  it("缺标题 / 缺开始时间 → skipped", () => {
    const result = parseCalendarContractRows(
      [
        { uid: "1", startAt: MS_20261104_1400 },
        { uid: "2", title: "没有开始时间" },
        { uid: "3", title: "正常", startAt: MS_20261104_1400 },
      ],
      { fallbackTimeZone: TZ },
    );
    expect(result.skipped).toBe(2);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].title).toBe("正常");
  });

  it("非对象行计入 skipped", () => {
    const result = parseCalendarContractRows(["bad", null, 42], { fallbackTimeZone: TZ });
    expect(result.skipped).toBe(3);
    expect(result.events).toHaveLength(0);
  });

  it("uid 重复 → 跳过后面的行 + warning", () => {
    const result = parseCalendarContractRows(
      [
        { uid: "dup", title: "A", startAt: MS_20261104_1400 },
        { uid: "dup", title: "B", startAt: MS_20261104_1400 + 60 * 60 * 1000 },
      ],
      { fallbackTimeZone: TZ },
    );
    expect(result.events).toHaveLength(1);
    expect(result.events[0].title).toBe("A");
    expect(result.skipped).toBe(1);
    expect(result.warnings.join("\n")).toContain("uid 重复");
  });

  it("缺 uid → 占位 uid + warning", () => {
    const result = parseCalendarContractRows(
      [{ title: "占位", startAt: MS_20261104_1400 }],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0].uid).toBe("android:0");
    expect(result.warnings.join("\n")).toContain("缺少 uid");
  });

  it("结束时间不晚于开始时间 → 忽略结束时间 + warning", () => {
    const result = parseCalendarContractRows(
      [
        {
          uid: "1",
          title: "倒挂",
          startAt: MS_20261104_1400,
          endAt: MS_20261104_1400,
        },
      ],
      { fallbackTimeZone: TZ },
    );
    expect(result.events[0].endAt).toBeNull();
    expect(result.warnings.join("\n")).toContain("结束时间不晚于开始时间");
  });

  it("超过 maxEvents 截断 + warning", () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({
      uid: String(i),
      title: `事件 ${i}`,
      startAt: MS_20261104_1400 + i * 60_000,
    }));
    const result = parseCalendarContractRows(rows, { fallbackTimeZone: TZ, maxEvents: 3 });
    expect(result.events).toHaveLength(3);
    expect(result.warnings.join("\n")).toContain("只读取前 3 条");
  });

  it("多个 CALENDAR_ID → 提示跨日历比对", () => {
    const result = parseCalendarContractRows(
      [
        { uid: "1", title: "A", startAt: MS_20261104_1400, CALENDAR_ID: "1" },
        { uid: "2", title: "B", startAt: MS_20261104_1400 + 60 * 60 * 1000, CALENDAR_ID: "2" },
      ],
      { fallbackTimeZone: TZ },
    );
    expect(result.events).toHaveLength(2);
    expect(result.warnings.join("\n")).toContain("2 个日历账户");
  });
});

describe("行数据 → 去重引擎可用", () => {
  it("归一化结果可传入 findDuplicates（uid 用作 existingUid）", async () => {
    const { findDuplicates } = await import("../lib/dedupe");
    const existing = parseCalendarContractRows(
      [{ _ID: "900", TITLE: "高等数学", DTSTART: MS_20261104_1400, EVENT_TIMEZONE: TZ }],
      { fallbackTimeZone: TZ },
    ).events;
    const parsed = [
      {
        id: "e1",
        title: "高等数学",
        startAt: "2026-11-04T14:00:00+08:00",
        endAt: null,
        allDay: false,
        timeZone: TZ,
        location: null,
        locationMapUrl: null,
        reminderMinutes: null,
        rrule: null,
        rruleInferred: false,
        confidence: { title: 0.9, start: 0.9, end: 0.9, location: 0.9, rrule: 0.9 },
        inferred: { start: false, end: false, location: false, rrule: false },
        imageIndex: -1,
        needsConfirm: false,
        defaultChecked: true,
        sourceText: null,
      },
    ];
    const matches = findDuplicates(parsed, existing);
    expect(matches).toHaveLength(1);
    expect(matches[0].existing.uid).toBe("900");
  });
});
