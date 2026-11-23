/**
 * 评测导出：把一次解析结果拍平成 eval/evaluate.py 认的 predictions CSV。
 *
 * 列：sample_id,title,start,end,all_day,location（一行一条事件）
 * 时间按标注口径写成 `YYYY-MM-DD HH:MM`，全天只写 `YYYY-MM-DD`；
 * 换算用的是事件自己的 IANA 时区，不是浏览器时区——否则跨时区样本会整体错几个小时。
 * 规格见 eval/SPEC.md、eval/README.md。
 */

import { browserTimeZone, isDateOnly, pad2, toDate, zonedParts } from "./time";
import type { ParsedEvent } from "./types";

export const PREDICTION_COLUMNS = [
  "sample_id",
  "title",
  "start",
  "end",
  "all_day",
  "location",
] as const;

export type PredictionColumn = (typeof PREDICTION_COLUMNS)[number];

export interface PredictionRow {
  sample_id: string;
  title: string;
  start: string;
  end: string;
  all_day: "0" | "1";
  location: string;
}

/** 只关心事件数组的结构，避免把 ChatSession 整个拖进来 */
export interface EvalSource {
  events?: ParsedEvent[] | null;
}

const BOM = "\uFEFF";
const EOL = "\r\n";
const SAMPLE_ID_PATTERN = /^s(\d+)$/i;

/** 序号 → `S0001`；非法序号退回 1，保证导出的文件永远有编号 */
export function formatSampleId(seq: number): string {
  const safe = Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 1;
  return `S${String(safe).padStart(4, "0")}`;
}

/** `S0001` → 1；不是这个形态（用户手填了别的编号）返回 null */
export function parseSampleId(sampleId: string): number | null {
  const matched = SAMPLE_ID_PATTERN.exec((sampleId ?? "").trim());
  if (!matched) return null;
  const seq = Number(matched[1]);
  return Number.isFinite(seq) && seq > 0 ? seq : null;
}

/** 导出后自动把编号推到下一条，连着喂样本时不用每次改 */
export function nextSampleId(current: string): string {
  return formatSampleId((parseSampleId(current) ?? 0) + 1);
}

function padZone(date: Date, timeZone: string, allowFallback = true): string {
  try {
    const p = zonedParts(date, timeZone);
    return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.minute)}`;
  } catch {
    // 模型给了不认识的时区名：退回浏览器本地墙钟，至少不会整行丢掉
    if (!allowFallback) return "";
    return padZone(date, browserTimeZone(), false);
  }
}

/** 事件时间 → 标注口径；空值或解析失败给空串（evaluate.py 会按「没有时间」处理） */
export function formatEvalDateTime(
  value: string | null | undefined,
  timeZone: string,
): string {
  const raw = (value ?? "").trim();
  if (!raw) return "";
  if (isDateOnly(raw)) return raw;
  const date = toDate(raw);
  if (!date) return "";
  return padZone(date, timeZone || browserTimeZone());
}

/** 全天事件只留日期：`2026-11-28 00:00` → `2026-11-28` */
export function formatEvalDate(value: string | null | undefined, timeZone: string): string {
  return formatEvalDateTime(value, timeZone).slice(0, 10);
}

/**
 * 一次解析 → 多行。
 * 注意：这里**不看勾选状态**。评测量的是模型抽出了什么，查重/取消勾选是系统的后处理，
 * 把它算进来会让指标虚高。
 */
export function toPredictionRows(events: readonly ParsedEvent[], sampleId: string): PredictionRow[] {
  const id = (sampleId ?? "").trim() || formatSampleId(1);
  return events.map((event) => {
    const timeZone = event.timeZone || browserTimeZone();
    return {
      sample_id: id,
      title: event.title ?? "",
      start: event.allDay ? formatEvalDate(event.startAt, timeZone) : formatEvalDateTime(event.startAt, timeZone),
      end: event.allDay ? formatEvalDate(event.endAt, timeZone) : formatEvalDateTime(event.endAt, timeZone),
      all_day: event.allDay ? "1" : "0",
      location: event.location ?? "",
    };
  });
}

/**
 * 整个会话按顺序导出：只有真正产出事件的解析结果才占号，追问/报错不占。
 * 返回的 sampleCount 就是最终导出的样本数。
 */
export function buildSessionPredictionRows(
  sources: readonly EvalSource[],
  startSeq: number,
): { rows: PredictionRow[]; sampleCount: number } {
  const rows: PredictionRow[] = [];
  let seq = Number.isFinite(startSeq) && startSeq > 0 ? Math.floor(startSeq) : 1;
  let sampleCount = 0;
  for (const source of sources) {
    const events = source.events ?? [];
    if (events.length === 0) continue;
    rows.push(...toPredictionRows(events, formatSampleId(seq)));
    seq += 1;
    sampleCount += 1;
  }
  return { rows, sampleCount };
}

/** RFC 4180：含逗号 / 引号 / 换行的字段加引号，内部引号翻倍 */
export function csvField(value: string | null | undefined): string {
  const text = value ?? "";
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export interface CsvOptions {
  /** Excel 直接双击打开不乱码；测试里可以关掉 */
  bom?: boolean;
}

/** 行 → CSV 文本（CRLF 换行，末尾带换行） */
export function toPredictionsCsv(rows: readonly PredictionRow[], options: CsvOptions = {}): string {
  const lines = [PREDICTION_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(PREDICTION_COLUMNS.map((column) => csvField(row[column])).join(","));
  }
  const body = `${lines.join(EOL)}${EOL}`;
  return options.bom === false ? body : `${BOM}${body}`;
}

/** 单条解析结果的快捷方式：events → CSV */
export function buildPredictionsCsv(
  events: readonly ParsedEvent[],
  sampleId: string,
  options: CsvOptions = {},
): string {
  return toPredictionsCsv(toPredictionRows(events, sampleId), options);
}

/** S0001.csv / S0001-S0003.csv，便于按文件名排序拼批 */
export function predictionsFileName(sampleIds: readonly string[]): string {
  const ids = sampleIds.filter((id) => Boolean(id));
  if (ids.length === 0) return "predictions.csv";
  if (ids.length === 1) return `${ids[0]}.csv`;
  return `${ids[0]}-${ids[ids.length - 1]}.csv`;
}

/** 浏览器端触发下载；返回是否成功（不支持时由 UI 走复制兜底） */
export function downloadCsvFile(csv: string, fileName: string): boolean {
  try {
    if (
      typeof document === "undefined" ||
      typeof Blob === "undefined" ||
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      return false;
    }
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    if (typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 粗校验 sample_id：逗号/引号/换行会把 CSV 列搞乱，中文和空格反而没问题。
 * 返回中文错误文案，通过校验返回 null。
 */
export function validateSampleId(sampleId: string): string | null {
  const id = (sampleId ?? "").trim();
  if (!id) return "请填 sample_id（对应 labels 里的编号，如 S0001）";
  if (/[",\r\n]/.test(id)) return "sample_id 不能包含逗号、引号或换行";
  return null;
}
