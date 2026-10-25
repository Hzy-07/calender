import { describe, expect, it } from "vitest";
import {
  extractCalendarJsonBlock,
  mergeEventsByImage,
  normalizeEvent,
  parseEnvelope,
  reindexEvents,
  sortEvents,
  validateClarify,
} from "../lib/contract";
import type { ParsedEvent } from "../lib/types";

const TZ = "Asia/Shanghai";

function wrap(payload: unknown, info = "calendar-json"): string {
  return "```" + info + "\n" + JSON.stringify(payload) + "\n```";
}

function makeEvent(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "默认日程",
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

const minimalEvent = {
  id: "e1",
  title: "周会",
  startAt: "2026-11-04T14:00:00+08:00",
  allDay: false,
  timeZone: TZ,
  confidence: { title: 0.9, start: 0.8 },
  inferred: { start: false, end: false, location: false, rrule: false },
  imageIndex: 0,
};

/* ------------------------------------------------------------------ *
 * 围栏提取
 * ------------------------------------------------------------------ */

describe("extractCalendarJsonBlock", () => {
  it("只认 calendar-json 围栏，忽略普通代码块", () => {
    const text = [
      "这是模型的解释文字",
      "```json",
      '{"ignored":true}',
      "```",
      "```calendar-json",
      '{"version":"1","type":"events"}',
      "```",
      "结尾",
    ].join("\n");
    expect(extractCalendarJsonBlock(text)).toBe('{"version":"1","type":"events"}');
  });

  it("支持大小写与空白变体", () => {
    const text = "```Calendar-Json  \r\n{\"a\":1}\r\n```";
    expect(extractCalendarJsonBlock(text)).toBe('{"a":1}');
  });

  it("没有 calendar-json 围栏时返回 null", () => {
    expect(extractCalendarJsonBlock("只有文本")).toBeNull();
    expect(extractCalendarJsonBlock("```ts\nconst a = 1;\n```")).toBeNull();
    expect(extractCalendarJsonBlock("```calendar-json\n没有闭合")).toBeNull();
    expect(extractCalendarJsonBlock("")).toBeNull();
  });

  it("多个 calendar-json 围栏时取第一个", () => {
    const text =
      "```calendar-json\n{\"n\":1}\n```\n```calendar-json\n{\"n\":2}\n```";
    expect(extractCalendarJsonBlock(text)).toBe('{"n":1}');
  });
});

/* ------------------------------------------------------------------ *
 * parseEnvelope / normalizeEvent
 * ------------------------------------------------------------------ */

describe("parseEnvelope", () => {
  it("解析 events 信封并归一化默认值", () => {
    const result = parseEnvelope(
      wrap({
        version: "1",
        type: "events",
        events: [{ ...minimalEvent, imageIndex: undefined }],
      }),
      { now: new Date("2026-10-26T00:00:00+08:00"), imageIndex: 2 },
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.envelope.type !== "events") throw new Error("unexpected");

    const event = result.envelope.events[0];
    expect(event.id).toBe("e1");
    expect(event.endAt).toBe("2026-11-04T15:00:00+08:00");
    expect(event.inferred.end).toBe(true);
    expect(event.location).toBeNull();
    expect(event.locationMapUrl).toBeNull();
    expect(event.rrule).toBeNull();
    expect(event.rruleInferred).toBe(false);
    expect(event.reminderMinutes).toBeNull();
    expect(event.sourceText).toBeNull();
    expect(event.needsConfirm).toBe(false);
    expect(event.defaultChecked).toBe(true);
    // confidence.end/location/rrule 缺省 0.5
    expect(event.confidence.end).toBe(0.5);
    expect(event.confidence.location).toBe(0.5);
    expect(event.confidence.rrule).toBe(0.5);
    // 未提供 imageIndex → 使用 opts.imageIndex
    expect(event.imageIndex).toBe(2);
  });

  it("只有日期 → 全天事件，endAt 补次日（排他），标题兜底", () => {
    const result = parseEnvelope(
      wrap({
        version: "1",
        type: "events",
        events: [{ title: "  ", startAt: "2026-11-04" }],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok || result.envelope.type !== "events") throw new Error("unexpected");
    const event = result.envelope.events[0];
    expect(event.allDay).toBe(true);
    expect(event.startAt).toBe("2026-11-04");
    expect(event.endAt).toBe("2026-11-05");
    expect(event.title).toBe("未命名日程");
    expect(event.inferred.start).toBe(true);
    expect(event.inferred.end).toBe(true);
    expect(event.timeZone).toBe(TZ);
  });

  it("非法 JSON / 缺少围栏 / 版本与类型错误给出中文错误", () => {
    expect(parseEnvelope("没有围栏").ok).toBe(false);
    const noFence = parseEnvelope("没有围栏");
    if (!noFence.ok) expect(noFence.error).toContain("calendar-json");

    const badJson = parseEnvelope("```calendar-json\n{not json}\n```");
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) expect(badJson.error).toContain("JSON 解析失败");

    const badVersion = parseEnvelope(wrap({ version: 2, type: "events", events: [] }));
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) expect(badVersion.error).toContain("version");

    const badType = parseEnvelope(wrap({ version: "1", type: "other" }));
    expect(badType.ok).toBe(false);
    if (!badType.ok) expect(badType.error).toContain('"events" 或 "clarify"');
  });

  it("events 条数必须 1–10", () => {
    const empty = parseEnvelope(wrap({ version: "1", type: "events", events: [] }));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toContain("1–10");

    const eleven = Array.from({ length: 11 }, (_, i) => ({
      ...minimalEvent,
      id: `e${i + 1}`,
    }));
    const tooMany = parseEnvelope(
      wrap({ version: "1", type: "events", events: eleven }),
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.error).toContain("1–10");
  });

  it("校验必填字段、时间可解析、allDay 与日期格式一致、confidence 范围", () => {
    const cases: Array<{ payload: unknown; message: string }> = [
      {
        payload: { version: "1", type: "events", events: [{ startAt: "2026-11-04T14:00:00+08:00" }] },
        message: "title",
      },
      {
        payload: {
          version: "1",
          type: "events",
          events: [{ ...minimalEvent, startAt: "不是时间" }],
        },
        message: "无法解析",
      },
      {
        payload: {
          version: "1",
          type: "events",
          events: [{ ...minimalEvent, allDay: true }],
        },
        message: "allDay 为 true",
      },
      {
        payload: {
          version: "1",
          type: "events",
          events: [{ ...minimalEvent, startAt: "2026-11-04", allDay: false }],
        },
        message: "不能是纯日期",
      },
      {
        payload: {
          version: "1",
          type: "events",
          events: [
            {
              ...minimalEvent,
              confidence: { title: 0.9, start: 0.8, end: 1.5 },
            },
          ],
        },
        message: "confidence.end",
      },
      {
        payload: {
          version: "1",
          type: "events",
          events: [{ ...minimalEvent, reminderMinutes: 2000 }],
        },
        message: "reminderMinutes",
      },
    ];

    for (const testCase of cases) {
      const result = parseEnvelope(wrap(testCase.payload));
      expect(result.ok, JSON.stringify(testCase.payload)).toBe(false);
      if (!result.ok) expect(result.error).toContain(testCase.message);
    }
  });

  it("normalizeEvent 可单独使用并逐字段兜底", () => {
    const event = normalizeEvent(
      { title: "  ", startAt: "2026-11-04T14:00:00+08:00", needsConfirm: true },
      {
        now: new Date("2026-10-26T00:00:00+08:00"),
        imageIndex: -1,
        timeZone: TZ,
        fallbackId: "e9",
      },
    );
    expect(event.id).toBe("e9");
    expect(event.title).toBe("未命名日程");
    expect(event.defaultChecked).toBe(false);
    expect(event.imageIndex).toBe(-1);
    expect(event.endAt).toBe("2026-11-04T15:00:00+08:00");
  });
});

/* ------------------------------------------------------------------ *
 * clarify 校验
 * ------------------------------------------------------------------ */

const missingTimePayload = {
  version: "1",
  type: "clarify",
  kind: "missing_time",
  question: "这张图里只写了「下周三」，具体指哪一天？",
  options: [
    { label: "11/4 周三", value: "2026-11-04" },
    { label: "11/11 周三", value: "2026-11-11" },
  ],
};

const confirmPayload = {
  version: "1",
  type: "clarify",
  kind: "confirm",
  question: "这 2 条我拿不准，是否按下面理解？",
  items: [
    {
      title: "交作业",
      startAt: "2026-10-30T23:59:00+08:00",
      reason: "只写了「本周五前」，无法确认具体时间",
    },
  ],
  options: [
    { label: "都是", value: "yes" },
    { label: "都不是", value: "no" },
  ],
};

describe("clarify 校验", () => {
  it("接受合法的 missing_time", () => {
    const result = parseEnvelope(wrap(missingTimePayload));
    expect(result.ok).toBe(true);
    if (!result.ok || result.envelope.type !== "clarify") throw new Error("unexpected");
    expect(result.envelope.kind).toBe("missing_time");
    expect(result.envelope.options).toHaveLength(2);
    expect(validateClarify(missingTimePayload)).not.toBeNull();
  });

  it("接受合法的 confirm 并固定「都是/都不是」选项", () => {
    const result = parseEnvelope(wrap(confirmPayload));
    expect(result.ok).toBe(true);
    if (!result.ok || result.envelope.type !== "clarify") throw new Error("unexpected");
    if (result.envelope.kind !== "confirm") throw new Error("unexpected");
    expect(result.envelope.items).toHaveLength(1);
    expect(result.envelope.options.map((o) => o.label)).toEqual(["都是", "都不是"]);
  });

  it("拒绝非法 kind / 选项数量 / items 过多 / 固定选项不符", () => {
    const badKind = parseEnvelope(wrap({ ...missingTimePayload, kind: "other" }));
    expect(badKind.ok).toBe(false);
    if (!badKind.ok) expect(badKind.error).toContain("kind");

    const oneOption = parseEnvelope(
      wrap({ ...missingTimePayload, options: [missingTimePayload.options[0]] }),
    );
    expect(oneOption.ok).toBe(false);
    if (!oneOption.ok) expect(oneOption.error).toContain("2–3");

    const tooManyItems = parseEnvelope(
      wrap({
        ...confirmPayload,
        items: Array.from({ length: 4 }, () => confirmPayload.items[0]),
      }),
    );
    expect(tooManyItems.ok).toBe(false);
    if (!tooManyItems.ok) expect(tooManyItems.error).toContain("1–3");

    const badOptions = parseEnvelope(
      wrap({
        ...confirmPayload,
        options: [
          { label: "是", value: "yes" },
          { label: "否", value: "no" },
        ],
      }),
    );
    expect(badOptions.ok).toBe(false);
    if (!badOptions.ok) expect(badOptions.error).toContain("都是");

    expect(validateClarify({ ...missingTimePayload, kind: "other" })).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * 合并 / 排序 / 重排
 * ------------------------------------------------------------------ */

describe("mergeEventsByImage", () => {
  it("按标题+startAt 去重，优先保留 needsConfirm=false、其次 defaultChecked=true", () => {
    const startAt = "2026-11-04T14:00:00+08:00";
    const uncertain = makeEvent({
      id: "e1",
      title: "周会",
      startAt,
      needsConfirm: true,
      defaultChecked: false,
    });
    const best = makeEvent({
      id: "e2",
      title: "周会",
      startAt,
      needsConfirm: false,
      defaultChecked: true,
    });
    const middle = makeEvent({
      id: "e3",
      title: "周会",
      startAt,
      needsConfirm: false,
      defaultChecked: false,
    });

    const result = mergeEventsByImage([uncertain, best, middle]);
    expect(result.duplicates).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].needsConfirm).toBe(false);
    expect(result.events[0].defaultChecked).toBe(true);
    expect(result.events[0].id).toBe("e1");
  });

  it("超过 10 条截断并重排 id", () => {
    const events = Array.from({ length: 12 }, (_, i) => {
      const day = String(i + 1).padStart(2, "0");
      return makeEvent({
        id: `x${i + 1}`,
        title: `事件 ${i + 1}`,
        startAt: `2026-11-${day}T10:00:00+08:00`,
        endAt: `2026-11-${day}T11:00:00+08:00`,
      });
    });
    const result = mergeEventsByImage(events, { max: 10 });
    expect(result.truncated).toBe(true);
    expect(result.events).toHaveLength(10);
    expect(result.events.map((e) => e.id)).toEqual(
      Array.from({ length: 10 }, (_, i) => `e${i + 1}`),
    );
    expect(result.events.map((e) => e.title)).toEqual(
      Array.from({ length: 10 }, (_, i) => `事件 ${i + 1}`),
    );
  });
});

describe("sortEvents / reindexEvents", () => {
  it("startAt 升序，同日全天排最前，稳定排序", () => {
    const allDay = makeEvent({
      id: "a",
      title: "全天",
      startAt: "2026-11-04",
      endAt: null,
      allDay: true,
    });
    const morning = makeEvent({
      id: "b",
      title: "早",
      startAt: "2026-11-04T09:00:00+08:00",
      endAt: "2026-11-04T10:00:00+08:00",
    });
    const evening = makeEvent({
      id: "c",
      title: "晚",
      startAt: "2026-11-04T18:00:00+08:00",
      endAt: "2026-11-04T19:00:00+08:00",
    });
    const later = makeEvent({
      id: "d",
      title: "后",
      startAt: "2026-11-05T09:00:00+08:00",
      endAt: "2026-11-05T10:00:00+08:00",
    });

    const sorted = sortEvents([later, evening, allDay, morning]);
    expect(sorted.map((e) => e.title)).toEqual(["全天", "早", "晚", "后"]);

    const stableA = makeEvent({ id: "s1", title: "A" });
    const stableB = makeEvent({ id: "s2", title: "B" });
    expect(sortEvents([stableA, stableB]).map((e) => e.title)).toEqual(["A", "B"]);
  });

  it("reindexEvents 重新生成 e1..eN", () => {
    const events = [makeEvent({ id: "x" }), makeEvent({ id: "y" })];
    expect(reindexEvents(events).map((e) => e.id)).toEqual(["e1", "e2"]);
  });
});