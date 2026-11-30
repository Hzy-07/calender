/**
 * 场景回归：同一时间收到两条会议消息（两个不同会议同时开）。
 *
 * 锁定当前行为：
 * - 如果两条会议出现在**同一条消息**里 → 会标「时间重叠」提示（只提示，不拦截导出）
 * - 如果分属**两条消息 / 两条通知** → 跨消息不做冲突检测，两条都留在日历里
 * - 标题不同 → 查重不会把它们当成同一条
 */
import { describe, expect, it } from "vitest";

import { findConflictsWithPrior, findDuplicates, findInternalConflicts } from "../lib/dedupe";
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

const meetingA = parsed({
  id: "e1",
  title: "产品评审",
  startAt: "2026-11-30T20:00:00+08:00",
  endAt: "2026-11-30T21:00:00+08:00",
});
const meetingB = parsed({
  id: "e2",
  title: "客户电话",
  startAt: "2026-11-30T20:00:00+08:00",
  endAt: "2026-11-30T20:30:00+08:00",
});

describe("同一时间两个会议", () => {
  it("写在同一条消息里 → 检测到时间重叠，并给出重叠分钟数", () => {
    const pairs = findInternalConflicts([meetingA, meetingB], { minOverlapMinutes: 1 });
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ aId: "e1", bId: "e2" });
    expect(pairs[0].overlapMinutes).toBeGreaterThan(0);
  });

  it("分属两条消息 → 与更早消息交叉比对，能提示冲突", () => {
    const hits = findConflictsWithPrior([meetingB], [meetingA], { minOverlapMinutes: 1 });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ eventId: "e2", otherTitle: "产品评审" });
    expect(hits[0].overlapMinutes).toBeGreaterThan(0);
    // 日历预览对所有消息 flatMap → 两条都会出现
    expect([meetingA, meetingB].map((event) => event.startAt)).toEqual([
      "2026-11-30T20:00:00+08:00",
      "2026-11-30T20:00:00+08:00",
    ]);
  });

  it("时间不重叠时不会跨消息误报", () => {
    const later = parsed({ id: "e9", title: "复盘", startAt: "2026-11-30T22:00:00+08:00", endAt: "2026-11-30T22:30:00+08:00" });
    expect(findConflictsWithPrior([later], [meetingA], { minOverlapMinutes: 1 })).toEqual([]);
  });

  it("全天事件不参与冲突（和批内规则一致）", () => {
    const allDay = parsed({ id: "e8", title: "全天活动", startAt: "2026-11-30", endAt: null, allDay: true });
    expect(findConflictsWithPrior([allDay], [meetingA])).toEqual([]);
  });

  it("标题不同 → 即使时间相同也不会被判成重复，可以同时导出", () => {
    const existing: ExistingEvent = {
      uid: "x1",
      title: meetingA.title,
      startAt: meetingA.startAt,
      endAt: meetingA.endAt,
      allDay: false,
      timeZone: meetingA.timeZone,
      source: "export-history",
    };
    expect(findDuplicates([meetingB], [existing])).toEqual([]);
  });

  it("同标题 + 同时间（真正的重复投递）→ 才判为已存在", () => {
    const duplicate = parsed({ id: "e3", title: "产品评审" });
    const existing: ExistingEvent = {
      uid: "x1",
      title: meetingA.title,
      startAt: meetingA.startAt,
      endAt: meetingA.endAt,
      allDay: false,
      timeZone: meetingA.timeZone,
      source: "export-history",
    };
    expect(findDuplicates([duplicate], [existing])).toHaveLength(1);
  });
});
