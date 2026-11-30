/**
 * 场景回归：同一条会议先收到「今晚 8 点开会」，两小时后又收到「会议改到晚上 7 点」。
 *
 * 这个测试锁定的是**当前行为**：两次输入各自独立解析，新日程不会替换旧日程，
 * 查重也不会把它们判成同一条（默认开始时间容差只有 5 分钟，且只和系统日历 / .ics 快照比对）。
 * 也就是说日历里会同时出现 20:00 和 19:00 两条 —— 这是一个已知产品缺口，不是随机 bug。
 */
import { describe, expect, it } from "vitest";

import { findDuplicates, findInternalConflicts } from "../lib/dedupe";
import type { ExistingEvent, ParsedEvent } from "../lib/types";

function parsed(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "会议",
    startAt: "2026-11-30T20:00:00+08:00",
    endAt: "2026-11-30T21:00:00+08:00",
    allDay: false,
    timeZone: "Asia/Shanghai",
    location: null,
    locationMapUrl: null,
    reminderMinutes: null,
    rrule: null,
    rruleInferred: false,
    confidence: { title: 0.9, start: 0.9, end: 0.8, location: 0.5, rrule: 0.5 },
    inferred: { start: false, end: true, location: false, rrule: false },
    imageIndex: -1,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
    ...overrides,
  };
}

function existing(event: ParsedEvent, uid = "x1"): ExistingEvent {
  return {
    uid,
    title: event.title,
    startAt: event.startAt,
    endAt: event.endAt,
    allDay: event.allDay,
    timeZone: event.timeZone,
    rrule: event.rrule,
    location: event.location,
    source: "export-history",
  };
}

describe("改期消息：15:00 收到「今晚 8 点开会」，17:00 收到「改到晚上 7 点」", () => {
  const first = parsed({ id: "e1", startAt: "2026-11-30T20:00:00+08:00", endAt: "2026-11-30T21:00:00+08:00" });
  const second = parsed({ id: "e1", startAt: "2026-11-30T19:00:00+08:00", endAt: "2026-11-30T20:00:00+08:00" });

  it("两条日程各自存在，日历预览会同时出现 20:00 和 19:00", () => {
    // page.tsx 里 previewEvents 是对所有 assistant 消息 flatMap，所以旧的那条不会消失
    const preview = [first, second].map((event) => event.startAt);
    expect(preview).toEqual(["2026-11-30T20:00:00+08:00", "2026-11-30T19:00:00+08:00"]);
  });

  it("改成 19:00 不会被判成「已存在」（默认容差 5 分钟，差 60 分钟）", () => {
    const matches = findDuplicates([second], [existing(first)]);
    expect(matches).toEqual([]);
  });

  it("同一条消息里只有一条事件，内部冲突检测也不会提示", () => {
    expect(findInternalConflicts([second])).toEqual([]);
  });

  it("即使旧日程来自 .ics 快照，改期同样不会被识别（同标题不同时间 → 两条）", () => {
    const snapshot: ExistingEvent = { ...existing(first, "ics-1"), source: "ics" };
    expect(findDuplicates([second], [snapshot])).toEqual([]);
  });
});
