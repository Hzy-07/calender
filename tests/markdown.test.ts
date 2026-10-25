import { describe, expect, it } from "vitest";
import {
  escapeTableCell,
  eventsToCalendarJsonBlock,
  eventsToMarkdownTable,
  messageToCopyText,
} from "../lib/markdown";
import type { AssistantMessage, ParsedEvent } from "../lib/types";

const TZ = "Asia/Shanghai";

function makeEvent(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "项目评审",
    startAt: "2026-11-04T14:00:00+08:00",
    endAt: "2026-11-04T15:00:00+08:00",
    allDay: false,
    timeZone: TZ,
    location: "A 栋 301",
    locationMapUrl: null,
    reminderMinutes: 15,
    rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=16",
    rruleInferred: false,
    confidence: { title: 0.9, start: 0.9, end: 0.9, location: 0.9, rrule: 0.9 },
    inferred: { start: false, end: false, location: false, rrule: false },
    imageIndex: 0,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: "每周三 14:00 项目评审 A 栋 301",
    ...overrides,
  };
}

const first = makeEvent({
  id: "e1",
  title: "项目|评审\n会议",
  location: "A|B\nC",
  inferred: { start: true, end: true, location: true, rrule: false },
  rruleInferred: true,
});

const second = makeEvent({
  id: "e2",
  title: "提交实验报告",
  startAt: "2026-11-06",
  endAt: "2026-11-07",
  allDay: true,
  location: null,
  reminderMinutes: 1440,
  rrule: null,
  confidence: { title: 0.8, start: 0.8, end: 0.8, location: 0.8, rrule: 0.8 },
  inferred: { start: false, end: false, location: false, rrule: false },
  needsConfirm: true,
  defaultChecked: false,
});

function makeMessage(overrides: Partial<AssistantMessage>): AssistantMessage {
  return {
    id: "m1",
    role: "assistant",
    createdAt: 0,
    kind: "events",
    ...overrides,
  };
}

function rowFor(table: string, keyword: string): string {
  const row = table.split("\n").find((line) => line.includes(keyword));
  if (!row) throw new Error(`row not found: ${keyword}`);
  return row;
}

describe("eventsToMarkdownTable", () => {
  it("输出 GFM 表格，列齐全且不含操作列", () => {
    const table = eventsToMarkdownTable([first, second], ["e1"]);
    const lines = table.split("\n");
    expect(lines[0]).toBe(
      "| 勾选 | 标题 | 开始 | 结束 | 全天 | 地点 | 提醒 | 重复 | 置信度 |",
    );
    expect(lines[1]).toContain("---");
    expect(lines).toHaveLength(4);
    expect(table).not.toContain("操作");
  });

  it("勾选列使用 ☑/☐", () => {
    const table = eventsToMarkdownTable([first, second], ["e1"]);
    expect(rowFor(table, "项目")).toContain("| ☑ |");
    expect(rowFor(table, "提交实验报告")).toContain("| ☐ |");
  });

  it("推断字段值后加 *，rruleInferred 也加 *", () => {
    const table = eventsToMarkdownTable([first], ["e1"]);
    const row = rowFor(table, "项目");
    expect(row).toContain("11/4 周三 14:00*");
    expect(row).toContain("15:00*");
    expect(row).toContain("A\\|B<br>C*");
    expect(row).toContain("每周三 14:00（共 16 次）*");
  });

  it("转义 | 与换行，提醒/全天/置信度按工具函数输出", () => {
    const table = eventsToMarkdownTable([first, second], ["e1"]);
    expect(table).toContain("项目\\|评审<br>会议");
    expect(rowFor(table, "项目")).toContain("15 分钟前");
    expect(rowFor(table, "项目")).toContain("90%");
    expect(rowFor(table, "提交实验报告")).toContain("| 是 |");
    expect(rowFor(table, "提交实验报告")).toContain("1 天前");
    expect(rowFor(table, "提交实验报告")).toContain("⚠ 80%");
  });

  it("地点为空显示「—」，无重复规则显示「—」", () => {
    const table = eventsToMarkdownTable([second], []);
    const row = rowFor(table, "提交实验报告");
    expect(row).toContain("| 是 | — | 1 天前 | — |");
  });
});

describe("eventsToCalendarJsonBlock", () => {
  it("输出 ```calendar-json 围栏且可 JSON.parse", () => {
    const block = eventsToCalendarJsonBlock([first, second]);
    expect(block.startsWith("```calendar-json\n")).toBe(true);
    expect(block.endsWith("\n```")).toBe(true);
    const inner = block.slice("```calendar-json\n".length, -"\n```".length);
    const parsed = JSON.parse(inner) as {
      version: string;
      type: string;
      events: ParsedEvent[];
      note?: string;
    };
    expect(parsed.version).toBe("1");
    expect(parsed.type).toBe("events");
    expect(parsed.events).toHaveLength(2);
    expect(parsed.events[0].title).toBe("项目|评审\n会议");
    expect(parsed.note).toBeUndefined();
  });

  it("备注非空时写入 note", () => {
    const block = eventsToCalendarJsonBlock([first], "  共 1 条  ");
    const inner = block.slice("```calendar-json\n".length, -"\n```".length);
    const parsed = JSON.parse(inner) as { note?: string };
    expect(parsed.note).toBe("共 1 条");
  });
});

describe("messageToCopyText", () => {
  it("events：表格 + 可选备注，勾选状态来自 checkedIds 或 defaultChecked", () => {
    const message = makeMessage({
      kind: "events",
      events: [first, second],
      note: "解析出 2 条，其中 1 条需确认",
    });
    const text = messageToCopyText(message);
    expect(text).toContain("| 勾选 | 标题 |");
    expect(rowFor(text, "项目")).toContain("☑");
    expect(rowFor(text, "提交实验报告")).toContain("☐");
    expect(text.endsWith("解析出 2 条，其中 1 条需确认")).toBe(true);

    const withChecked = messageToCopyText({
      ...message,
      checkedIds: ["e1", "e2"],
    });
    expect(rowFor(withChecked, "提交实验报告")).toContain("☑");
  });

  it("clarify：问题与选项", () => {
    const message = makeMessage({
      kind: "clarify",
      clarify: {
        version: "1",
        type: "clarify",
        kind: "missing_time",
        question: "这张图里只写了「下周三」，具体指哪一天？",
        options: [
          { label: "11/4 周三", value: "2026-11-04" },
          { label: "11/11 周三", value: "2026-11-11" },
        ],
      },
    });
    const text = messageToCopyText(message);
    expect(text).toContain("这张图里只写了「下周三」，具体指哪一天？");
    expect(text).toContain("- 11/4 周三");
    expect(text).toContain("- 11/11 周三");
  });

  it("confirm：候选条目与固定选项", () => {
    const message = makeMessage({
      kind: "clarify",
      clarify: {
        version: "1",
        type: "clarify",
        kind: "confirm",
        question: "这 2 条我拿不准，是否按下面理解？",
        items: [
          {
            title: "交作业",
            startAt: "2026-10-30T23:59:00+08:00",
            reason: "只写了「本周五前」",
          },
        ],
        options: [
          { label: "都是", value: "yes" },
          { label: "都不是", value: "no" },
        ],
      },
    });
    const text = messageToCopyText(message);
    expect(text).toContain("交作业");
    expect(text).toContain("只写了「本周五前」");
    expect(text).toContain("- 都是");
    expect(text).toContain("- 都不是");
  });

  it("error：返回错误文案", () => {
    const message = makeMessage({
      kind: "error",
      error: { kind: "auth", message: "Key 无效，请检查后重试" },
    });
    expect(messageToCopyText(message)).toBe("Key 无效，请检查后重试");
  });
});

describe("escapeTableCell", () => {
  it("转义竖线与换行", () => {
    expect(escapeTableCell("a|b\nc")).toBe("a\\|b<br>c");
    expect(escapeTableCell("a\r\nb")).toBe("a<br>b");
    expect(escapeTableCell("普通文本")).toBe("普通文本");
  });
});