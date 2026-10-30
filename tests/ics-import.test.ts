import { describe, expect, it } from "vitest";

import {
  parseIcsDate,
  parseIcsEvents,
  parseIcsProperty,
  unfoldIcsLines,
  unescapeIcsText,
  zonedWallClockToIso,
} from "../lib/ics-import";

/** 拼一个最小 VCALENDAR，body 为 VEVENT 内部属性行 */
function ics(...vevents: string[]): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Test//Test//CN",
    ...vevents.flatMap((body) => ["BEGIN:VEVENT", body, "END:VEVENT"]),
    "END:VCALENDAR",
  ].join("\r\n");
}

describe("unfoldIcsLines", () => {
  it("还原 CRLF 折行（续行以空格开头）", () => {
    const lines = unfoldIcsLines("SUMMARY:高等数学\r\n 课程\r\nDTSTART:20261104T140000");
    expect(lines).toEqual(["SUMMARY:高等数学课程", "DTSTART:20261104T140000"]);
  });

  it("兼容 LF 与 TAB 续行", () => {
    const lines = unfoldIcsLines("A:1\n\t2\nB:3");
    expect(lines).toEqual(["A:12", "B:3"]);
  });
});

describe("parseIcsProperty", () => {
  it("按第一个冒号切分，值里可以含冒号", () => {
    const prop = parseIcsProperty("SUMMARY:会议: 周会");
    expect(prop?.name).toBe("SUMMARY");
    expect(prop?.value).toBe("会议: 周会");
  });

  it("解析带引号的 TZID 参数", () => {
    const prop = parseIcsProperty('DTSTART;TZID="Asia/Shanghai":20261104T140000');
    expect(prop?.params.get("TZID")).toBe("Asia/Shanghai");
    expect(prop?.value).toBe("20261104T140000");
  });
});

describe("unescapeIcsText", () => {
  it("反转义逗号、分号、换行", () => {
    expect(unescapeIcsText("A\\, B\\;C\\nD")).toBe("A, B;C\nD");
  });
});

describe("zonedWallClockToIso", () => {
  it("上海墙钟 14:00 换算为 +08:00", () => {
    expect(zonedWallClockToIso(2026, 11, 4, 14, 0, 0, "Asia/Shanghai")).toBe(
      "2026-11-04T14:00:00+08:00",
    );
  });
});

describe("parseIcsDate", () => {
  it("UTC 值保留 Z", () => {
    expect(parseIcsDate("20261104T060000Z", new Map(), "Asia/Shanghai")).toEqual({
      value: "2026-11-04T06:00:00Z",
      allDay: false,
    });
  });

  it("显式偏移值原样保留", () => {
    expect(parseIcsDate("20261104T140000+0800", new Map(), "Asia/Shanghai")).toEqual({
      value: "2026-11-04T14:00:00+08:00",
      allDay: false,
    });
  });

  it("VALUE=DATE 解析为全天", () => {
    expect(parseIcsDate("20261104", new Map([["VALUE", "DATE"]]), "Asia/Shanghai")).toEqual({
      value: "2026-11-04",
      allDay: true,
    });
  });

  it("非法日期返回 null", () => {
    expect(parseIcsDate("2026-13-40", new Map(), "Asia/Shanghai")).toBeNull();
    expect(parseIcsDate("not-a-date", new Map(), "Asia/Shanghai")).toBeNull();
  });
});

describe("parseIcsEvents", () => {
  it("解析 UTC 定时事件", () => {
    const result = parseIcsEvents(
      ics("UID:evt-1\r\nSUMMARY:项目周会\r\nDTSTART:20261104T060000Z\r\nDTEND:20261104T070000Z"),
    );
    expect(result.skipped).toBe(0);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      uid: "evt-1",
      title: "项目周会",
      startAt: "2026-11-04T06:00:00Z",
      endAt: "2026-11-04T07:00:00Z",
      allDay: false,
      source: "ics",
    });
  });

  it("TZID 事件按目标时区换算并保留 timeZone", () => {
    const result = parseIcsEvents(
      ics("SUMMARY:课程\r\nDTSTART;TZID=Asia/Shanghai:20261104T140000\r\nDTEND;TZID=Asia/Shanghai:20261104T154500"),
    );
    expect(result.events[0].startAt).toBe("2026-11-04T14:00:00+08:00");
    expect(result.events[0].endAt).toBe("2026-11-04T15:45:00+08:00");
    expect(result.events[0].timeZone).toBe("Asia/Shanghai");
  });

  it("全天事件的 DTEND 日期不写入 endAt", () => {
    const result = parseIcsEvents(
      ics("SUMMARY:校运会\r\nDTSTART;VALUE=DATE:20261104\r\nDTEND;VALUE=DATE:20261105"),
    );
    expect(result.events[0]).toMatchObject({
      startAt: "2026-11-04",
      endAt: null,
      allDay: true,
    });
  });

  it("折行的 SUMMARY 被还原", () => {
    const result = parseIcsEvents(ics("SUMMARY:高等数学\r\n 课程\r\nDTSTART:20261104T060000Z"));
    expect(result.events[0].title).toBe("高等数学课程");
  });

  it("一个文件里多个 VEVENT 全部解析", () => {
    const result = parseIcsEvents(
      ics(
        "UID:a\r\nSUMMARY:A\r\nDTSTART:20261104T060000Z",
        "UID:b\r\nSUMMARY:B\r\nDTSTART:20261105T060000Z",
      ),
    );
    expect(result.events.map((e) => e.uid)).toEqual(["a", "b"]);
  });

  it("缺少 UID 时生成稳定 uid", () => {
    const result = parseIcsEvents(
      ics("SUMMARY:A\r\nDTSTART:20261104T060000Z", "SUMMARY:B\r\nDTSTART:20261105T060000Z"),
    );
    expect(result.events.map((e) => e.uid)).toEqual(["ics-1", "ics-2"]);
  });

  it("RRULE 原样透传", () => {
    const result = parseIcsEvents(
      ics("SUMMARY:体育课\r\nDTSTART:20261104T060000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=16"),
    );
    expect(result.events[0].rrule).toBe("FREQ=WEEKLY;BYDAY=WE;COUNT=16");
  });

  it("LOCATION 反转义后写入", () => {
    const result = parseIcsEvents(
      ics("SUMMARY:A\r\nDTSTART:20261104T060000Z\r\nLOCATION:一教\\, 302"),
    );
    expect(result.events[0].location).toBe("一教, 302");
  });

  it("缺少 DTSTART 的 VEVENT 计入 skipped", () => {
    const result = parseIcsEvents(ics("SUMMARY:无时间"));
    expect(result.events).toHaveLength(0);
    expect(result.skipped).toBe(1);
  });

  it("DTSTART 非法计入 skipped", () => {
    const result = parseIcsEvents(ics("SUMMARY:A\r\nDTSTART:garbage"));
    expect(result.skipped).toBe(1);
  });

  it("缺少 DTEND 时 endAt 为 null", () => {
    const result = parseIcsEvents(ics("SUMMARY:A\r\nDTSTART:20261104T060000Z"));
    expect(result.events[0].endAt).toBeNull();
  });

  it("忽略 VTIMEZONE 等非 VEVENT 块", () => {
    const text = [
      "BEGIN:VCALENDAR",
      "BEGIN:VTIMEZONE",
      "TZID:Asia/Shanghai",
      "BEGIN:STANDARD",
      "DTSTART:19700101T000000",
      "END:STANDARD",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "SUMMARY:会议",
      "DTSTART:20261104T060000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const result = parseIcsEvents(text);
    expect(result.events).toHaveLength(1);
    expect(result.skipped).toBe(0);
  });

  it("未知 TZID 回退到 fallbackTimeZone 并给出 warning", () => {
    const result = parseIcsEvents(
      ics("SUMMARY:A\r\nDTSTART;TZID=Nowhere/City:20261104T140000"),
      { fallbackTimeZone: "Asia/Shanghai" },
    );
    expect(result.events[0].startAt).toBe("2026-11-04T14:00:00+08:00");
    expect(result.warnings.join("")).toContain("Nowhere/City");
  });

  it("超过 maxEvents 时截断并给出 warning", () => {
    const result = parseIcsEvents(
      ics(
        "SUMMARY:A\r\nDTSTART:20261104T060000Z",
        "SUMMARY:B\r\nDTSTART:20261105T060000Z",
        "SUMMARY:C\r\nDTSTART:20261106T060000Z",
      ),
      { maxEvents: 2 },
    );
    expect(result.events).toHaveLength(2);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("source 可指定为 calendar-contract（未来 Android 适配器复用）", () => {
    const result = parseIcsEvents(ics("SUMMARY:A\r\nDTSTART:20261104T060000Z"), {
      source: "calendar-contract",
    });
    expect(result.events[0].source).toBe("calendar-contract");
  });

  it("空文本返回空结果且不抛异常", () => {
    expect(parseIcsEvents("").events).toEqual([]);
    expect(parseIcsEvents("BEGIN:VCALENDAR\r\nEND:VCALENDAR").skipped).toBe(0);
  });
});
