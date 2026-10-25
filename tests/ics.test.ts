import { describe, expect, it } from "vitest";
import {
  buildIcs,
  downloadIcsFile,
  escapeIcsText,
  foldIcsLine,
  icsFileName,
  stableHash,
} from "../lib/ics";
import type { ParsedEvent } from "../lib/types";

const TZ = "Asia/Shanghai";

function makeEvent(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "周会",
    startAt: "2026-11-04T14:00:00+08:00",
    endAt: "2026-11-04T15:00:00+08:00",
    allDay: false,
    timeZone: TZ,
    location: null,
    locationMapUrl: null,
    reminderMinutes: null,
    rrule: null,
    rruleInferred: false,
    confidence: { title: 0.9, start: 0.9, end: 0.9, location: 0.5, rrule: 0.5 },
    inferred: { start: false, end: false, location: false, rrule: false },
    imageIndex: 0,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
    ...overrides,
  };
}

const NOW = new Date("2026-10-26T01:02:03Z");

/** 展开折行后的逻辑行 */
function unfold(ics: string): string[] {
  const logical: string[] = [];
  for (const line of ics.split("\r\n")) {
    if (!line) continue;
    if (line.startsWith(" ") && logical.length > 0) {
      logical[logical.length - 1] += line.slice(1);
    } else {
      logical.push(line);
    }
  }
  return logical;
}

describe("buildIcs 基础结构", () => {
  it("输出 CRLF、文件头与 DTSTAMP", () => {
    const ics = buildIcs([makeEvent()], { now: NOW });
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    // 不允许裸 LF / 裸 CR
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
    expect(ics.replace(/\r\n/g, "")).not.toContain("\r");

    const lines = unfold(ics);
    expect(lines).toContain("VERSION:2.0");
    expect(lines).toContain("PRODID:-//Calendar Agent//Web Demo//CN");
    expect(lines).toContain("CALSCALE:GREGORIAN");
    expect(lines).toContain("METHOD:PUBLISH");
    expect(lines).toContain("DTSTAMP:20261026T010203Z");
  });

  it("支持自定义 PRODID", () => {
    const ics = buildIcs([makeEvent()], { now: NOW, prodId: "-//Custom//Test//EN" });
    expect(ics).toContain("PRODID:-//Custom//Test//EN");
  });

  it("UID 稳定且符合约定格式", () => {
    const event = makeEvent();
    const first = buildIcs([event], { now: NOW });
    const second = buildIcs([event], { now: NOW });
    expect(first).toBe(second);

    const uidLine = unfold(first).find((line) => line.startsWith("UID:"));
    expect(uidLine).toBeDefined();
    expect(uidLine).toMatch(/^UID:calendar-agent-[a-z0-9]+@calendar-agent\.local$/);

    // 同 id + startAt 的哈希稳定
    expect(stableHash("e1" + event.startAt)).toBe(stableHash("e1" + event.startAt));
    expect(stableHash("a")).not.toBe(stableHash("b"));
  });

  it("非全天事件使用 TZID + 墙钟时间，且 VTIMEZONE 在 VEVENT 之前", () => {
    const ics = buildIcs([makeEvent()], { now: NOW });
    const lines = unfold(ics);
    expect(lines).toContain("DTSTART;TZID=Asia/Shanghai:20261104T140000");
    expect(lines).toContain("DTEND;TZID=Asia/Shanghai:20261104T150000");
    expect(lines).toContain("TZID:Asia/Shanghai");
    expect(ics).toContain("BEGIN:VTIMEZONE");
    expect(ics.indexOf("BEGIN:VTIMEZONE")).toBeLessThan(ics.indexOf("BEGIN:VEVENT"));
  });

  it("无 DST 时区（Asia/Shanghai）只生成 STANDARD observance", () => {
    const ics = buildIcs([makeEvent()], { now: NOW });
    expect(ics).toContain("BEGIN:STANDARD");
    expect(ics).not.toContain("BEGIN:DAYLIGHT");
    expect(ics).toContain("TZOFFSETFROM:+0800");
    expect(ics).toContain("TZOFFSETTO:+0800");
    expect(ics).toContain("TZNAME:");
  });

  it("有 DST 时区（America/New_York）生成 STANDARD + DAYLIGHT", () => {
    const event = makeEvent({
      timeZone: "America/New_York",
      startAt: "2026-07-01T14:00:00-04:00",
      endAt: "2026-07-01T15:00:00-04:00",
    });
    const ics = buildIcs([event], { now: NOW });
    expect(ics).toContain("BEGIN:DAYLIGHT");
    expect(ics).toContain("BEGIN:STANDARD");
    expect(ics).toContain("TZOFFSETFROM:-0500");
    expect(ics).toContain("TZOFFSETTO:-0400");
    expect(ics).toContain("TZOFFSETFROM:-0400");
    expect(ics).toContain("TZOFFSETTO:-0500");
    // 墙钟时间按 TZID 输出（7 月为 EDT）
    expect(ics).toContain("DTSTART;TZID=America/New_York:20260701T140000");
  });

  it("全天事件用 VALUE=DATE，DTEND 为排他结束日", () => {
    const missingEnd = buildIcs(
      [makeEvent({ allDay: true, startAt: "2026-11-04", endAt: null })],
      { now: NOW },
    );
    expect(missingEnd).toContain("DTSTART;VALUE=DATE:20261104");
    expect(missingEnd).toContain("DTEND;VALUE=DATE:20261105");
    expect(missingEnd).not.toContain("BEGIN:VTIMEZONE");

    const explicitEnd = buildIcs(
      [makeEvent({ allDay: true, startAt: "2026-11-04", endAt: "2026-11-06" })],
      { now: NOW },
    );
    expect(explicitEnd).toContain("DTEND;VALUE=DATE:20261106");
  });
});

describe("buildIcs 字段映射", () => {
  it("SUMMARY / LOCATION / DESCRIPTION 转义 \\ ; , 与换行", () => {
    const title = "会议,讨论;A\\B\n第二行";
    const ics = buildIcs(
      [
        makeEvent({
          title,
          location: "A|B;楼,3层",
          sourceText: "原文,片段;含\\斜杠",
        }),
      ],
      { now: NOW },
    );
    const lines = unfold(ics);
    expect(lines).toContain("SUMMARY:会议\\,讨论\\;A\\\\B\\n第二行");
    expect(lines).toContain("LOCATION:A|B\\;楼\\,3层");
    expect(lines).toContain("DESCRIPTION:原文：原文\\,片段\\;含\\\\斜杠\\n置信度：标题 90% / 开始 90% / 结束 90% / 地点 50% / 重复 50%");
    expect(escapeIcsText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
  });

  it("RRULE 原样透传，rruleInferred 在 DESCRIPTION 标注", () => {
    const ics = buildIcs(
      [
        makeEvent({
          rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=16",
          rruleInferred: true,
        }),
      ],
      { now: NOW },
    );
    const lines = unfold(ics);
    expect(lines).toContain("RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=16");
    expect(ics).toContain("重复规则待确认");
  });

  it("VALARM 按 reminderMinutes 生成；null/0 不生成", () => {
    const withAlarm = buildIcs([makeEvent({ reminderMinutes: 15 })], { now: NOW });
    expect(withAlarm).toContain("BEGIN:VALARM");
    expect(withAlarm).toContain("ACTION:DISPLAY");
    expect(withAlarm).toContain("TRIGGER:-PT15M");
    expect(withAlarm).toContain("END:VALARM");

    expect(buildIcs([makeEvent({ reminderMinutes: null })], { now: NOW })).not.toContain(
      "BEGIN:VALARM",
    );
    expect(buildIcs([makeEvent({ reminderMinutes: 0 })], { now: NOW })).not.toContain(
      "BEGIN:VALARM",
    );
  });

  it("STATUS / SEQUENCE 固定值", () => {
    const lines = unfold(buildIcs([makeEvent()], { now: NOW }));
    expect(lines).toContain("STATUS:CONFIRMED");
    expect(lines).toContain("SEQUENCE:0");
  });

  it("VEVENT 按 DTSTART 升序；同日全天排最前", () => {
    const november = makeEvent({
      id: "a",
      title: "十一月",
      startAt: "2026-11-04T14:00:00+08:00",
      endAt: "2026-11-04T15:00:00+08:00",
    });
    const december = makeEvent({
      id: "b",
      title: "十二月",
      startAt: "2026-12-01T10:00:00+08:00",
      endAt: "2026-12-01T11:00:00+08:00",
    });
    const sortedIcs = buildIcs([december, november], { now: NOW });
    expect(sortedIcs.indexOf("SUMMARY:十一月")).toBeLessThan(
      sortedIcs.indexOf("SUMMARY:十二月"),
    );

    const allDay = makeEvent({
      id: "c",
      title: "全天",
      allDay: true,
      startAt: "2026-11-04",
      endAt: null,
    });
    const sameDayIcs = buildIcs([november, allDay], { now: NOW });
    expect(sameDayIcs.indexOf("DTSTART;VALUE=DATE:20261104")).toBeLessThan(
      sameDayIcs.indexOf("DTSTART;TZID=Asia/Shanghai:20261104T140000"),
    );
  });
});

describe("折行（75 octet / UTF-8）", () => {
  it("长中文 SUMMARY 折行后每行 ≤75 octet，且可无损还原", () => {
    const title = "很长的日程标题".repeat(20);
    const ics = buildIcs([makeEvent({ title })], { now: NOW });

    for (const line of ics.split("\r\n")) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
      // 不切断多字节字符（往返无 U+FFFD）
      expect(Buffer.from(line, "utf8").toString("utf8")).toBe(line);
    }
    expect(ics.split("\r\n").some((line) => line.startsWith(" "))).toBe(true);

    const lines = unfold(ics);
    expect(lines).toContain(`SUMMARY:${title}`);
  });

  it("foldIcsLine 折行续行以单个空格开头", () => {
    const folded = foldIcsLine(`SUMMARY:${"a".repeat(200)}`);
    const physical = folded.split("\r\n");
    expect(physical.length).toBeGreaterThan(1);
    expect(physical[0].length).toBe(75);
    for (let i = 1; i < physical.length; i += 1) {
      expect(physical[i].startsWith(" ")).toBe(true);
      expect(Buffer.byteLength(physical[i], "utf8")).toBeLessThanOrEqual(75);
    }
  });
});

describe("文件下载与命名", () => {
  it("icsFileName 使用本地日期", () => {
    expect(icsFileName(new Date(2026, 9, 26, 12, 0, 0))).toBe(
      "calendar-agent-20261026.ics",
    );
  });

  it("Node 环境下载返回 false 而不抛错", () => {
    expect(downloadIcsFile("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", "a.ics")).toBe(
      false,
    );
  });
});