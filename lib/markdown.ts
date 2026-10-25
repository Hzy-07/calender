/**
 * Markdown 表格 / calendar-json 序列化（复制消息即纯 Markdown）
 * 规格：docs/web-demo-spec.md 第 4 节、docs/parsing-contract.md 第 4 节
 *
 * 表格列固定为：勾选/标题/开始/结束/全天/地点/提醒/重复/置信度（不含操作列）。
 * 单元格中 `|` 与换行需转义；`inferred`/`rruleInferred` 字段值后加 `*`。
 */
import type { AssistantMessage, ParsedEvent } from "./types";
import {
  formatConfidence,
  formatEventEnd,
  formatEventTime,
  formatReminder,
} from "./time";
import { describeRrule } from "./rrule";

/** 表格展示用的单元格转义（转义 | 与换行） */
export function escapeTableCell(value: string): string {
  return value.replace(/\r\n|\r|\n/g, "<br>").replace(/\|/g, "\\|");
}

function withInferredStar(value: string, inferred: boolean): string {
  const escaped = escapeTableCell(value);
  return inferred ? `${escaped}*` : escaped;
}

/** GFM Markdown 表格（列：勾选/标题/开始/结束/全天/地点/提醒/重复/置信度；不含按钮列） */
export function eventsToMarkdownTable(
  events: ParsedEvent[],
  checkedIds: string[],
): string {
  const checkedSet = new Set(checkedIds);
  const header = "| 勾选 | 标题 | 开始 | 结束 | 全天 | 地点 | 提醒 | 重复 | 置信度 |";
  const separator = "| --- | --- | --- | --- | --- | --- | --- | --- | --- |";

  const rows = events.map((event) => {
    const location =
      event.location !== null
        ? withInferredStar(event.location, event.inferred.location)
        : "—";
    const rrule = event.rrule
      ? withInferredStar(describeRrule(event), event.rruleInferred)
      : "—";
    const cells = [
      checkedSet.has(event.id) ? "☑" : "☐",
      escapeTableCell(event.title),
      withInferredStar(formatEventTime(event), event.inferred.start),
      withInferredStar(formatEventEnd(event), event.inferred.end),
      event.allDay ? "是" : "否",
      location,
      escapeTableCell(formatReminder(event.reminderMinutes)),
      rrule,
      escapeTableCell(formatConfidence(event)),
    ];
    return `| ${cells.join(" | ")} |`;
  });

  return [header, separator, ...rows].join("\n");
}

/** 生成 ```calendar-json 代码块（用于更新消息内的数据块） */
export function eventsToCalendarJsonBlock(
  events: ParsedEvent[],
  note?: string,
): string {
  const envelope: {
    version: "1";
    type: "events";
    events: ParsedEvent[];
    note?: string;
  } = { version: "1", type: "events", events };
  const trimmedNote = note?.trim();
  if (trimmedNote) envelope.note = trimmedNote;
  return ["```calendar-json", JSON.stringify(envelope, null, 2), "```"].join("\n");
}

/** 复制助手消息得到的文本（表格 + 可选备注） */
export function messageToCopyText(message: AssistantMessage): string {
  if (message.kind === "events") {
    const events = message.events ?? [];
    const checkedIds =
      message.checkedIds ??
      events.filter((event) => event.defaultChecked).map((event) => event.id);
    const table = eventsToMarkdownTable(events, checkedIds);
    const note = message.note?.trim();
    return note ? `${table}\n\n${note}` : table;
  }

  if (message.kind === "clarify" && message.clarify) {
    const clarify = message.clarify;
    const lines: string[] = [clarify.question];
    if (clarify.kind === "confirm") {
      lines.push("");
      for (const item of clarify.items) {
        const reason = item.reason ? `：${item.reason}` : "";
        lines.push(`- ${item.title}（${item.startAt}）${reason}`);
      }
    }
    lines.push("");
    for (const option of clarify.options) {
      lines.push(`- ${option.label}`);
    }
    return lines.join("\n");
  }

  if (message.kind === "error") {
    return message.error?.message?.trim() || message.rawText?.trim() || "解析失败，请稍后重试";
  }

  return message.rawText?.trim() ?? "";
}