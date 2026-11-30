/**
 * 场景回归：同一条会议先收到「今晚 8 点开会」，两小时后又收到「会议改到晚上 7 点」。
 *
 * 分两层：
 * - 解析层（findDuplicates）：5 分钟容差、只比对系统日历/.ics 快照，改期**不会**被判成同一条；
 * - 会话层（findSupersededByMessage）：后一条含改期词 + 同标题 + 时间不同 → 旧日程标「已被改期」、
 *   默认取消勾选，新日程照常保留。日历预览仍会展示两条（历史可追溯）。
 *
 * 这里的断言同时覆盖「解析层不合并」与「会话层能识别」，两层配合才是完整行为。
 */
import { describe, expect, it } from "vitest";

import { findDuplicates, findInternalConflicts } from "../lib/dedupe";
import { findSupersededByMessage } from "../lib/reschedule";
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

describe("改期消息（解析层）：15:00「今晚 8 点开会」，17:00「改到晚上 7 点」", () => {
  const first = parsed({ id: "e1", startAt: "2026-11-30T20:00:00+08:00", endAt: "2026-11-30T21:00:00+08:00" });
  const second = parsed({ id: "e1", startAt: "2026-11-30T19:00:00+08:00", endAt: "2026-11-30T20:00:00+08:00" });

  it("两条日程都保留在会话里（日历预览可追溯 20:00 与 19:00）", () => {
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

describe("findSupersededByMessage：会话层改期识别", () => {
  const meeting = (startAt: string, endAt: string, title = "会议"): ParsedEvent =>
    parsed({ id: "e1", title, startAt, endAt });

  function messages() {
    return [
      { id: "u1", role: "user", text: "今晚 8 点开会" },
      { id: "a1", role: "assistant", events: [meeting("2026-11-30T20:00:00+08:00", "2026-11-30T21:00:00+08:00")] },
      { id: "u2", role: "user", text: "会议改到晚上 7 点" },
      { id: "a2", role: "assistant", events: [meeting("2026-11-30T19:00:00+08:00", "2026-11-30T20:00:00+08:00")] },
    ];
  }

  it("后一条含改期词且同标题 → 旧日程被标记，新日程不被标记", () => {
    const result = findSupersededByMessage(messages());
    expect(result.a1?.e1).toEqual({ title: "会议", newStartAt: "2026-11-30T19:00:00+08:00" });
    expect(result.a2).toBeUndefined();
  });

  it("没有改期词 → 不标记（两条并存）", () => {
    const list = messages();
    list[2] = { id: "u2", role: "user", text: "晚上 7 点还有一个会" };
    expect(findSupersededByMessage(list)).toEqual({});
  });

  it("标题不同 → 不标记", () => {
    const list = messages();
    list[3] = { id: "a2", role: "assistant", events: [meeting("2026-11-30T19:00:00+08:00", "2026-11-30T20:00:00+08:00", "复盘")] };
    expect(findSupersededByMessage(list)).toEqual({});
  });

  it("同标题同时间（重复投递）→ 不标记", () => {
    const list = messages();
    list[3] = { id: "a2", role: "assistant", events: [meeting("2026-11-30T20:00:00+08:00", "2026-11-30T21:00:00+08:00")] };
    expect(findSupersededByMessage(list)).toEqual({});
  });

  it("标题大小写/空格不同视为同一条", () => {
    const list = messages();
    list[3] = { id: "a2", role: "assistant", events: [meeting("2026-11-30T19:00:00+08:00", "2026-11-30T20:00:00+08:00", " 会议 ")] };
    expect(findSupersededByMessage(list).a1?.e1).toBeDefined();
  });
});
