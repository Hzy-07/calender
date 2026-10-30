import { describe, expect, it } from "vitest";
import {
  toNativeInsertEvent,
  toNativeInsertEvents,
  verifyInsertedEvents,
} from "../lib/native-insert";
import type { ParsedEvent } from "../lib/types";

function makeEvent(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "  高等数学  ",
    startAt: "2026-11-04T14:00:00+08:00",
    endAt: "2026-11-04T15:40:00+08:00",
    allDay: false,
    timeZone: "Asia/Shanghai",
    location: "教学楼 A301",
    locationMapUrl: null,
    reminderMinutes: 15,
    rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=8",
    rruleInferred: false,
    confidence: { title: 0.9, start: 0.9, end: 0.8, location: 0.8, rrule: 0.8 },
    inferred: { start: false, end: false, location: false, rrule: false },
    imageIndex: -1,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
    ...overrides,
  };
}

describe("toNativeInsertEvent", () => {
  it("只保留原生认识的字段，并去掉标题首尾空白", () => {
    const mapped = toNativeInsertEvent(makeEvent());
    expect(mapped).toEqual({
      title: "高等数学",
      startAt: "2026-11-04T14:00:00+08:00",
      endAt: "2026-11-04T15:40:00+08:00",
      allDay: false,
      timeZone: "Asia/Shanghai",
      rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=8",
      location: "教学楼 A301",
      reminderMinutes: 15,
    });
    expect(Object.keys(mapped).sort()).toEqual(
      [
        "allDay",
        "endAt",
        "location",
        "reminderMinutes",
        "rrule",
        "startAt",
        "timeZone",
        "title",
      ].sort(),
    );
  });

  it("空标题回退为「未命名日程」，空 endAt 不下发", () => {
    const mapped = toNativeInsertEvent(makeEvent({ title: "   ", endAt: null }));
    expect(mapped.title).toBe("未命名日程");
    expect("endAt" in mapped).toBe(false);
  });

  it("全天事件保持 YYYY-MM-DD，且不带时区/提醒空值", () => {
    const mapped = toNativeInsertEvent(
      makeEvent({
        startAt: "2026-11-05",
        endAt: "2026-11-06",
        allDay: true,
        timeZone: "",
        reminderMinutes: null,
        rrule: null,
        location: null,
      }),
    );
    expect(mapped.startAt).toBe("2026-11-05");
    expect(mapped.endAt).toBe("2026-11-06");
    expect(mapped.allDay).toBe(true);
    expect("timeZone" in mapped).toBe(false);
    expect("reminderMinutes" in mapped).toBe(false);
    expect("rrule" in mapped).toBe(false);
    expect("location" in mapped).toBe(false);
  });

  it("批量映射保持顺序", () => {
    const mapped = toNativeInsertEvents([
      makeEvent({ id: "e1", title: "A" }),
      makeEvent({ id: "e2", title: "B" }),
    ]);
    expect(mapped.map((item) => item.title)).toEqual(["A", "B"]);
  });
});

describe("verifyInsertedEvents", () => {
  it("标题 + 开始日都命中算核对通过", () => {
    const result = verifyInsertedEvents(
      [{ title: "高等数学", id: 1 }],
      [{ title: "高等数学", startAt: "2026-11-04T14:00:00+08:00" }],
    );
    expect(result).toEqual({ verified: 1, missing: [] });
  });

  it("系统日历改写了开始日但标题一致，仍算通过（退化匹配）", () => {
    const result = verifyInsertedEvents(
      [{ title: "提交实验报告" }],
      [{ title: "提交实验报告", startAt: "2026-11-07T00:00:00+08:00" }],
    );
    expect(result.verified).toBe(1);
  });

  it("回读里完全找不到的标题进 missing", () => {
    const result = verifyInsertedEvents(
      [{ title: "方案评审会" }, { title: "项目周会" }],
      [{ title: "项目周会", startAt: "2026-11-05T10:00:00+08:00" }],
    );
    expect(result.verified).toBe(1);
    expect(result.missing).toEqual(["方案评审会"]);
  });
});
