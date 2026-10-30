import { describe, expect, it } from "vitest";
import {
  findDuplicates,
  findInternalConflicts,
  markDuplicates,
  matchesRecurringOccurrence,
  normalizeTitle,
  titleSimilarity,
} from "../lib/dedupe";
import type { ExistingEvent, ParsedEvent } from "../lib/types";

const TZ = "Asia/Shanghai";

function makeEvent(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "高等数学课",
    startAt: "2026-11-04T14:00:00+08:00",
    endAt: "2026-11-04T15:40:00+08:00",
    allDay: false,
    timeZone: TZ,
    location: null,
    locationMapUrl: null,
    reminderMinutes: 15,
    rrule: null,
    rruleInferred: false,
    confidence: { title: 0.9, start: 0.9, end: 0.9, location: 0.5, rrule: 0.9 },
    inferred: { start: false, end: false, location: false, rrule: false },
    imageIndex: 0,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
    ...overrides,
  };
}

function makeExisting(overrides: Partial<ExistingEvent> = {}): ExistingEvent {
  return {
    uid: "uid-1",
    title: "高等数学课",
    startAt: "2026-11-04T14:00:00+08:00",
    endAt: "2026-11-04T15:40:00+08:00",
    allDay: false,
    timeZone: TZ,
    rrule: null,
    location: null,
    source: "ics",
    ...overrides,
  };
}

describe("normalizeTitle", () => {
  it("去掉空白、全角标点、括号与引号", () => {
    expect(normalizeTitle("　高等 数学（重修）！")).toBe("高等数学重修");
    expect(normalizeTitle("高数课 — “补课”")).toBe("高数课补课");
    expect(normalizeTitle("  A, b; c.  ")).toBe("abc");
  });

  it("NFKC 折叠全角字母与数字", () => {
    expect(normalizeTitle("ＡＢＣ１２３")).toBe("abc123");
  });

  it("空串与纯标点返回空串", () => {
    expect(normalizeTitle("")).toBe("");
    expect(normalizeTitle("   ")).toBe("");
    expect(normalizeTitle("（），。—")).toBe("");
  });
});

describe("titleSimilarity", () => {
  it("边界：空串 0、完全相同 1、单字非相同 0", () => {
    expect(titleSimilarity("", "高数")).toBe(0);
    expect(titleSimilarity("高数", "")).toBe(0);
    expect(titleSimilarity("   ", "高数")).toBe(0);
    expect(titleSimilarity("高等数学课", " 高等数学课 ")).toBe(1);
    expect(titleSimilarity("甲", "乙")).toBe(0);
    expect(titleSimilarity("甲", "甲")).toBe(1);
  });

  it("包含关系（较短 ≥3 字）得 0.9", () => {
    expect(titleSimilarity("高数课", "高数课（补课）")).toBe(0.9);
    expect(titleSimilarity("高数课（补课）", "高数课")).toBe(0.9);
    // 较短者不足 3 字不按包含处理
    expect(titleSimilarity("课", "高数课")).toBe(0);
  });

  it("字符二元组 Dice 系数（同字序但不同表述）", () => {
    // 归一化后：高等数学课 / 高等数学课改 -> 包含，0.9
    expect(titleSimilarity("高等数学课", "高等数学课改")).toBe(0.9);
    // 二元组部分重合（无包含关系）：会议讨论 / 会议安排
    const score = titleSimilarity("会议讨论", "会议安排");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(0.86);
  });
});

describe("findDuplicates / 标题 + 时间", () => {
  it("完全同名同时间命中 title+start，score=1", () => {
    const matches = findDuplicates(
      [makeEvent()],
      [makeExisting()],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].eventId).toBe("e1");
    expect(matches[0].existing.uid).toBe("uid-1");
    expect(matches[0].reason).toBe("title+start");
    expect(matches[0].score).toBe(1);
  });

  it("相似标题（包含关系）同时间命中", () => {
    const matches = findDuplicates(
      [makeEvent({ title: "高数课（补课）" })],
      [makeExisting({ title: "高数课" })],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].score).toBeCloseTo(0.9, 5);
    expect(matches[0].reason).toBe("title+start");
  });

  it("标题完全不同但同时间不命中", () => {
    const matches = findDuplicates(
      [makeEvent({ title: "部门聚餐" })],
      [makeExisting({ title: "高等数学课" })],
    );
    expect(matches).toHaveLength(0);
  });

  it("同名不同时间（差 2 小时）不命中", () => {
    const matches = findDuplicates(
      [makeEvent({ startAt: "2026-11-04T16:00:00+08:00" })],
      [makeExisting()],
    );
    expect(matches).toHaveLength(0);
  });

  it("时间差 3 分钟命中（默认容差 5 分钟）", () => {
    const matches = findDuplicates(
      [makeEvent({ startAt: "2026-11-04T14:03:00+08:00" })],
      [makeExisting()],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].reason).toBe("title+start");
  });

  it("时间差 10 分钟不命中", () => {
    const matches = findDuplicates(
      [makeEvent({ startAt: "2026-11-04T14:10:00+08:00" })],
      [makeExisting()],
    );
    expect(matches).toHaveLength(0);
  });

  it("跨天不命中", () => {
    const matches = findDuplicates(
      [makeEvent({ startAt: "2026-11-05T14:00:00+08:00" })],
      [makeExisting()],
    );
    expect(matches).toHaveLength(0);
  });

  it("可自定义 titleThreshold / startToleranceMinutes", () => {
    const events = [makeEvent({ startAt: "2026-11-04T14:20:00+08:00" })];
    expect(findDuplicates(events, [makeExisting()])).toHaveLength(0);
    expect(
      findDuplicates(events, [makeExisting()], { startToleranceMinutes: 30 }),
    ).toHaveLength(1);
    const fuzzy = [
      makeEvent({ title: "高数课（补课）", startAt: "2026-11-04T14:00:00+08:00" }),
    ];
    expect(
      findDuplicates(fuzzy, [makeExisting({ title: "高数课" })], {
        titleThreshold: 0.95,
      }),
    ).toHaveLength(0);
  });
});

describe("findDuplicates / 全天与窗口", () => {
  it("双方全天同日命中", () => {
    const matches = findDuplicates(
      [makeEvent({ allDay: true, startAt: "2026-11-04", endAt: "2026-11-05" })],
      [
        makeExisting({
          allDay: true,
          startAt: "2026-11-04",
          endAt: "2026-11-05",
        }),
      ],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].reason).toBe("title+start");
  });

  it("全天同日但标题不同不命中", () => {
    const matches = findDuplicates(
      [makeEvent({ allDay: true, title: "运动会", startAt: "2026-11-04" })],
      [makeExisting({ allDay: true, title: "高等数学课", startAt: "2026-11-04" })],
    );
    expect(matches).toHaveLength(0);
  });

  it("全天 vs 定时不判重", () => {
    const matches = findDuplicates(
      [makeEvent({ allDay: true, startAt: "2026-11-04" })],
      [makeExisting()],
    );
    expect(matches).toHaveLength(0);
    const reverse = findDuplicates(
      [makeEvent()],
      [makeExisting({ allDay: true, startAt: "2026-11-04" })],
    );
    expect(reverse).toHaveLength(0);
  });

  it("窗口外（>30 天且无 rrule）不命中", () => {
    const matches = findDuplicates(
      [makeEvent({ startAt: "2026-12-30T14:00:00+08:00" })],
      [makeExisting()],
    );
    expect(matches).toHaveLength(0);
  });

  it("空 events 或空 existing 返回空数组", () => {
    expect(findDuplicates([], [makeExisting()])).toEqual([]);
    expect(findDuplicates([makeEvent()], [])).toEqual([]);
    expect(findDuplicates([], [])).toEqual([]);
  });

  it("同一事件命中多条 existing 时只返回最高分", () => {
    const matches = findDuplicates(
      [makeEvent({ title: "高等数学课" })],
      [
        makeExisting({ uid: "uid-exact" }),
        makeExisting({ uid: "uid-partial", title: "高等数学课（补）" }),
      ],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].existing.uid).toBe("uid-exact");
    expect(matches[0].score).toBe(1);
  });
});

describe("findDuplicates / RRULE", () => {
  it("每周三规则命中原序列之后的一次", () => {
    const matches = findDuplicates(
      [makeEvent({ startAt: "2026-11-18T14:00:00+08:00" })],
      [makeExisting({ rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=16" })],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].reason).toBe("recurring");
  });

  it("rrule existing 不受 30 天窗口限制", () => {
    const matches = findDuplicates(
      [makeEvent({ startAt: "2027-02-03T14:00:00+08:00" })],
      [makeExisting({ rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=100" })],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].reason).toBe("recurring");
  });

  it("rrule COUNT 用尽后不命中", () => {
    const rule = "FREQ=WEEKLY;BYDAY=WE;COUNT=2";
    // 第 2 次（11-11）仍命中
    expect(
      findDuplicates(
        [makeEvent({ startAt: "2026-11-11T14:00:00+08:00" })],
        [makeExisting({ rrule: rule })],
      ),
    ).toHaveLength(1);
    // 第 3 次（11-18）超出 COUNT
    expect(
      findDuplicates(
        [makeEvent({ startAt: "2026-11-18T14:00:00+08:00" })],
        [makeExisting({ rrule: rule })],
      ),
    ).toHaveLength(0);
  });

  it("rrule UNTIL 过期后不命中", () => {
    const rule = "FREQ=WEEKLY;BYDAY=WE;UNTIL=20261110T235959Z";
    expect(
      findDuplicates(
        [makeEvent({ startAt: "2026-11-04T14:00:00+08:00" })],
        [makeExisting({ rrule: rule })],
      ),
    ).toHaveLength(1);
    // 11-11 14:00+08:00 = 11-11T06:00Z，已过 UNTIL
    expect(
      findDuplicates(
        [makeEvent({ startAt: "2026-11-11T14:00:00+08:00" })],
        [makeExisting({ rrule: rule })],
      ),
    ).toHaveLength(0);
  });

  it("parsed 带 rrule、existing 为单条且落在发生上命中 recurring", () => {
    const matches = findDuplicates(
      [makeEvent({ rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=8" })],
      [makeExisting({ startAt: "2026-11-11T14:00:00+08:00" })],
    );
    expect(matches).toHaveLength(1);
    expect(matches[0].reason).toBe("recurring");
  });

  it("rrule 上时刻不同（同日晚间）不命中", () => {
    const matches = findDuplicates(
      [makeEvent({ startAt: "2026-11-11T20:00:00+08:00" })],
      [makeExisting({ rrule: "FREQ=WEEKLY;BYDAY=WE" })],
    );
    expect(matches).toHaveLength(0);
  });
});

describe("matchesRecurringOccurrence", () => {
  const recurring = makeExisting({
    rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=3",
  });

  it("命中起点与后续一次，且含容差", () => {
    expect(matchesRecurringOccurrence(recurring, new Date("2026-11-04T14:00:00+08:00"))).toBe(
      true,
    );
    expect(matchesRecurringOccurrence(recurring, new Date("2026-11-11T14:04:00+08:00"))).toBe(
      true,
    );
    expect(matchesRecurringOccurrence(recurring, new Date("2026-11-11T14:10:00+08:00"))).toBe(
      false,
    );
  });

  it("起点之前、COUNT 用尽、无 rrule 均为 false", () => {
    expect(matchesRecurringOccurrence(recurring, new Date("2026-11-03T14:00:00+08:00"))).toBe(
      false,
    );
    // COUNT=3：11-04 / 11-11 / 11-18，11-25 已用尽
    expect(matchesRecurringOccurrence(recurring, new Date("2026-11-25T14:00:00+08:00"))).toBe(
      false,
    );
    expect(
      matchesRecurringOccurrence(makeExisting(), new Date("2026-11-04T14:00:00+08:00")),
    ).toBe(false);
  });

  it("DAILY + INTERVAL 与 MONTHLY 规则", () => {
    const daily = makeExisting({
      startAt: "2026-11-04T09:00:00+08:00",
      rrule: "FREQ=DAILY;INTERVAL=2",
    });
    expect(matchesRecurringOccurrence(daily, new Date("2026-11-08T09:00:00+08:00"))).toBe(
      true,
    );
    expect(matchesRecurringOccurrence(daily, new Date("2026-11-09T09:00:00+08:00"))).toBe(
      false,
    );
    const monthly = makeExisting({
      startAt: "2026-11-04T09:00:00+08:00",
      rrule: "FREQ=MONTHLY",
    });
    expect(matchesRecurringOccurrence(monthly, new Date("2027-01-04T09:00:00+08:00"))).toBe(
      true,
    );
  });
});

describe("markDuplicates", () => {
  it("不修改入参，命中项打标 defaultChecked=false / needsConfirm=true", () => {
    const inputEvents = [makeEvent()];
    const inputExisting = [makeExisting()];
    const snapshot = JSON.parse(JSON.stringify(inputEvents));

    const result = markDuplicates(inputEvents, inputExisting);

    // 入参数组与对象均未被修改
    expect(JSON.parse(JSON.stringify(inputEvents))).toEqual(snapshot);
    expect(inputEvents[0].duplicateOf).toBeUndefined();
    expect(inputEvents[0].defaultChecked).toBe(true);
    // 返回新数组 / 新对象
    expect(result.events).not.toBe(inputEvents);
    expect(result.events[0]).not.toBe(inputEvents[0]);
    expect(result.events[0].duplicateOf).toEqual({
      existingUid: "uid-1",
      title: "高等数学课",
      startAt: "2026-11-04T14:00:00+08:00",
      score: 1,
      reason: "title+start",
    });
    expect(result.events[0].defaultChecked).toBe(false);
    expect(result.events[0].needsConfirm).toBe(true);
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].eventId).toBe("e1");
  });

  it("未命中项保持原 defaultChecked / needsConfirm，且是浅拷贝", () => {
    const inputEvents = [
      makeEvent({ id: "e9", title: "部门聚餐", needsConfirm: false }),
    ];
    const result = markDuplicates(inputEvents, [makeExisting()]);
    expect(result.duplicates).toHaveLength(0);
    expect(result.events[0].defaultChecked).toBe(true);
    expect(result.events[0].needsConfirm).toBe(false);
    expect(result.events[0].duplicateOf).toBeUndefined();
    expect(result.events[0]).not.toBe(inputEvents[0]);
    expect(result.events[0].title).toBe("部门聚餐");
  });

  it("空输入返回空结果", () => {
    const result = markDuplicates([], [makeExisting()]);
    expect(result.events).toEqual([]);
    expect(result.duplicates).toEqual([]);
  });
});

describe("findInternalConflicts", () => {
  it("重叠事件成对输出，aId<bId，重叠分钟四舍五入", () => {
    const events = [
      makeEvent({
        id: "e2",
        startAt: "2026-11-04T10:30:00+08:00",
        endAt: "2026-11-04T11:30:00+08:00",
      }),
      makeEvent({
        id: "e1",
        startAt: "2026-11-04T10:00:00+08:00",
        endAt: "2026-11-04T11:00:00+08:00",
      }),
      makeEvent({
        id: "e3",
        startAt: "2026-11-04T12:00:00+08:00",
        endAt: "2026-11-04T13:00:00+08:00",
      }),
    ];
    expect(findInternalConflicts(events)).toEqual([
      { aId: "e1", bId: "e2", overlapMinutes: 30 },
    ]);
  });

  it("不重叠、仅端点相接、全天事件均不算冲突", () => {
    const events = [
      makeEvent({
        id: "e1",
        startAt: "2026-11-04T10:00:00+08:00",
        endAt: "2026-11-04T11:00:00+08:00",
      }),
      makeEvent({
        id: "e2",
        startAt: "2026-11-04T11:00:00+08:00",
        endAt: "2026-11-04T12:00:00+08:00",
      }),
      makeEvent({
        id: "e3",
        startAt: "2026-11-04T15:00:00+08:00",
        endAt: "2026-11-04T16:00:00+08:00",
      }),
      makeEvent({
        id: "e4",
        allDay: true,
        startAt: "2026-11-04",
        endAt: "2026-11-05",
      }),
    ];
    expect(findInternalConflicts(events)).toEqual([]);
  });

  it("endAt 为 null 按 +60 分钟处理，minOverlapMinutes 可调", () => {
    const events = [
      makeEvent({
        id: "e1",
        startAt: "2026-11-04T10:00:00+08:00",
        endAt: null,
      }),
      makeEvent({
        id: "e2",
        startAt: "2026-11-04T10:30:00+08:00",
        endAt: "2026-11-04T11:00:00+08:00",
      }),
    ];
    expect(findInternalConflicts(events)).toEqual([
      { aId: "e1", bId: "e2", overlapMinutes: 30 },
    ]);
    expect(findInternalConflicts(events, { minOverlapMinutes: 40 })).toEqual([]);
  });
});
