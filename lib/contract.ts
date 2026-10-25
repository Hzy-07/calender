/**
 * 契约解析与校验（手写实现，不引入运行时依赖）
 * 规格：docs/parsing-contract.md 第 2/3/4/5/8 节
 *
 * 设计：
 * - 提取：只认 ```calendar-json 围栏（大小写/空白容错），忽略普通代码块；
 * - 校验：必填字段、类型、startAt 可解析、allDay 与日期格式一致、confidence ∈ [0,1]、
 *   条数 1–10、clarify.kind 合法、missing_time options 2–3、confirm items ≤3；
 * - 归一化：逐字段兜底，保证 UI / 导出拿到的永远是完整 ParsedEvent；
 * - 错误信息用具体中文，可直接拼进「修复重试」提示。
 */
import type {
  ClarifyOption,
  ClarifyPayload,
  Confidence,
  ConfirmClarify,
  ConfirmItem,
  Envelope,
  EventsEnvelope,
  Inferred,
  MissingTimeClarify,
  ParsedEvent,
} from "./types";
import {
  isDateOnly,
  timeZoneOffsetMinutes,
  toDate,
  zonedParts,
} from "./time";

export type EnvelopeValidation =
  | { ok: true; envelope: Envelope }
  | { ok: false; error: string };

/* ------------------------------------------------------------------ *
 * 基础工具
 * ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function describeValue(value: unknown): string {
  if (value === undefined) return "undefined";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function trimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function safeZonedParts(date: Date, timeZone: string) {
  try {
    return zonedParts(date, timeZone);
  } catch {
    return zonedParts(date, "UTC");
  }
}

function safeOffsetMinutes(date: Date, timeZone: string): number {
  try {
    return timeZoneOffsetMinutes(date, timeZone);
  } catch {
    return 0;
  }
}

function dateOnlyFromDate(date: Date, timeZone: string): string {
  const p = safeZonedParts(date, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

function isoFromDate(date: Date, timeZone: string): string {
  const p = safeZonedParts(date, timeZone);
  const offset = safeOffsetMinutes(date, timeZone);
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${p.year}-${pad2(p.month)}-${pad2(p.day)}` +
    `T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}` +
    `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
  );
}

/** 全天日期（YYYY-MM-DD）的次日 */
function nextDateOnly(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + 1);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/* ------------------------------------------------------------------ *
 * 代码块提取
 * ------------------------------------------------------------------ */

/**
 * 从模型输出中提取 ```calendar-json 代码块（仅认该标记）；无则返回 null。
 * info string 允许大小写与首尾空白变体（如 ```Calendar-Json / ``` calendar-json ）。
 */
export function extractCalendarJsonBlock(text: string): string | null {
  if (typeof text !== "string" || !text) return null;
  const match = /```[ \t]*calendar-json[ \t]*\r?\n([\s\S]*?)(?:\r?\n)?[ \t]*```(?=\r?\n|$)/i.exec(text);
  if (!match) return null;
  return match[1].replace(/^\r?\n/, "").trim();
}

/* ------------------------------------------------------------------ *
 * 校验（返回具体中文错误）
 * ------------------------------------------------------------------ */

const CONFIDENCE_KEYS = ["title", "start", "end", "location", "rrule"] as const;
const INFERRED_KEYS = ["start", "end", "location", "rrule"] as const;

function validateConfidence(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} 必须是对象`;
  for (const key of CONFIDENCE_KEYS) {
    const field = value[key];
    if (field === undefined || field === null) continue;
    if (typeof field !== "number" || !Number.isFinite(field)) {
      return `${path}.${key} 必须是 0–1 的数字`;
    }
    if (field < 0 || field > 1) {
      return `${path}.${key} 超出范围（必须为 0–1，当前 ${field}）`;
    }
  }
  return null;
}

function validateInferred(value: unknown, path: string): string | null {
  if (!isRecord(value)) return `${path} 必须是对象`;
  for (const key of INFERRED_KEYS) {
    const field = value[key];
    if (field !== undefined && typeof field !== "boolean") {
      return `${path}.${key} 必须是布尔值`;
    }
  }
  return null;
}

/** 校验单条事件原始输入（在归一化之前） */
function validateEventInput(input: unknown, path: string): string | null {
  if (!isRecord(input)) return `${path} 必须是对象`;
  if (input.id !== undefined && typeof input.id !== "string") {
    return `${path}.id 必须是字符串`;
  }
  if (typeof input.title !== "string") return `${path}.title 必须是字符串`;
  if (typeof input.startAt !== "string" || !input.startAt.trim()) {
    return `${path}.startAt 必须是非空字符串`;
  }

  const startAt = input.startAt.trim();
  const startDate = toDate(startAt);
  if (!startDate) return `${path}.startAt 无法解析为时间：${startAt}`;

  if (input.allDay !== undefined && typeof input.allDay !== "boolean") {
    return `${path}.allDay 必须是布尔值`;
  }
  const dateOnlyStart = isDateOnly(startAt);
  const allDay = typeof input.allDay === "boolean" ? input.allDay : dateOnlyStart;
  if (allDay && !dateOnlyStart) {
    return `${path}.allDay 为 true 时 startAt 必须是 YYYY-MM-DD（当前 ${startAt}）`;
  }
  if (!allDay && dateOnlyStart) {
    return `${path}.allDay 为 false 时 startAt 不能是纯日期（当前 ${startAt}）`;
  }

  if (input.endAt !== undefined && input.endAt !== null) {
    if (typeof input.endAt !== "string" || !input.endAt.trim()) {
      return `${path}.endAt 必须是非空字符串或 null`;
    }
    const endAt = input.endAt.trim();
    const endDate = toDate(endAt);
    if (!endDate) return `${path}.endAt 无法解析为时间：${endAt}`;
    if (allDay && !isDateOnly(endAt)) {
      return `${path}.allDay 为 true 时 endAt 必须是 YYYY-MM-DD（当前 ${endAt}）`;
    }
    if (!allDay && isDateOnly(endAt)) {
      return `${path}.allDay 为 false 时 endAt 不能是纯日期（当前 ${endAt}）`;
    }
  }

  if (
    input.timeZone !== undefined &&
    (typeof input.timeZone !== "string" || !input.timeZone.trim())
  ) {
    return `${path}.timeZone 必须是非空 IANA 时区字符串`;
  }

  if (input.confidence !== undefined) {
    const err = validateConfidence(input.confidence, `${path}.confidence`);
    if (err) return err;
  }
  if (input.inferred !== undefined) {
    const err = validateInferred(input.inferred, `${path}.inferred`);
    if (err) return err;
  }

  if (input.imageIndex !== undefined && !Number.isInteger(input.imageIndex)) {
    return `${path}.imageIndex 必须是整数`;
  }
  if (input.reminderMinutes !== undefined && input.reminderMinutes !== null) {
    if (
      typeof input.reminderMinutes !== "number" ||
      !Number.isInteger(input.reminderMinutes) ||
      input.reminderMinutes < 0 ||
      input.reminderMinutes > 1440
    ) {
      return `${path}.reminderMinutes 必须是 0–1440 的整数或 null`;
    }
  }
  if (
    input.rrule !== undefined &&
    input.rrule !== null &&
    typeof input.rrule !== "string"
  ) {
    return `${path}.rrule 必须是字符串或 null`;
  }
  if (input.rruleInferred !== undefined && typeof input.rruleInferred !== "boolean") {
    return `${path}.rruleInferred 必须是布尔值`;
  }
  if (input.needsConfirm !== undefined && typeof input.needsConfirm !== "boolean") {
    return `${path}.needsConfirm 必须是布尔值`;
  }
  if (input.defaultChecked !== undefined && typeof input.defaultChecked !== "boolean") {
    return `${path}.defaultChecked 必须是布尔值`;
  }
  if (input.location !== undefined && input.location !== null && typeof input.location !== "string") {
    return `${path}.location 必须是字符串或 null`;
  }
  if (input.sourceText !== undefined && input.sourceText !== null && typeof input.sourceText !== "string") {
    return `${path}.sourceText 必须是字符串或 null`;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 归一化
 * ------------------------------------------------------------------ */

function numInRange(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

/** 单条事件归一化：补 endAt / allDay / confidence / inferred / needsConfirm / defaultChecked / title 兜底 */
export function normalizeEvent(
  input: unknown,
  opts: {
    now: Date;
    imageIndex: number;
    timeZone: string;
    fallbackId: string;
  },
): ParsedEvent {
  const rec: Record<string, unknown> = isRecord(input) ? input : {};

  const rawTimeZone = typeof rec.timeZone === "string" ? rec.timeZone.trim() : "";
  const timeZone = rawTimeZone || opts.timeZone;

  /* ---------------- 时间 ---------------- */
  const rawStart = typeof rec.startAt === "string" ? rec.startAt.trim() : "";
  const parsedStart = rawStart ? toDate(rawStart) : null;
  const startDate = parsedStart ?? opts.now;
  const dateOnlyStart = isDateOnly(rawStart);
  const providedAllDay = typeof rec.allDay === "boolean" ? rec.allDay : undefined;
  const allDay = dateOnlyStart || providedAllDay === true;

  const startAt = allDay
    ? dateOnlyStart
      ? rawStart
      : dateOnlyFromDate(startDate, timeZone)
    : rawStart && parsedStart
      ? rawStart
      : isoFromDate(startDate, timeZone);

  const rawEnd = typeof rec.endAt === "string" ? rec.endAt.trim() : "";
  const parsedEnd = rawEnd ? toDate(rawEnd) : null;

  let endAt: string;
  let inferredEnd = false;
  if (allDay) {
    if (
      rawEnd &&
      isDateOnly(rawEnd) &&
      parsedEnd !== null &&
      parsedEnd.getTime() > startDate.getTime()
    ) {
      endAt = rawEnd;
    } else {
      endAt = nextDateOnly(startAt);
      inferredEnd = true;
    }
  } else if (rawEnd && parsedEnd !== null && parsedEnd.getTime() > startDate.getTime()) {
    endAt = rawEnd;
  } else {
    // 缺结束时间 / 非法 / 早于开始：默认 +1 小时
    endAt = isoFromDate(new Date(startDate.getTime() + 60 * 60 * 1000), timeZone);
    inferredEnd = true;
  }

  const inferredStart = dateOnlyStart || (allDay && !dateOnlyStart);

  /* ---------------- 字段兜底 ---------------- */
  const rawTitle = trimmedString(rec.title);
  const title = rawTitle || "未命名日程";

  const confidenceRec = isRecord(rec.confidence) ? rec.confidence : {};
  const confidence: Confidence = {
    title: numInRange(confidenceRec.title, 0.5),
    start: numInRange(confidenceRec.start, 0.5),
    end: numInRange(confidenceRec.end, 0.5),
    location: numInRange(confidenceRec.location, 0.5),
    rrule: numInRange(confidenceRec.rrule, 0.5),
  };

  const inferredRec = isRecord(rec.inferred) ? rec.inferred : {};
  const inferred: Inferred = {
    start: inferredStart || inferredRec.start === true,
    end: inferredEnd || inferredRec.end === true,
    location: inferredRec.location === true,
    rrule: inferredRec.rrule === true,
  };

  const location = trimmedString(rec.location) || null;
  const rrule = trimmedString(rec.rrule) || null;
  const rruleInferred = rrule ? rec.rruleInferred === true : false;

  const needsConfirm = rec.needsConfirm === true;
  const defaultChecked =
    typeof rec.defaultChecked === "boolean" ? rec.defaultChecked : !needsConfirm;

  let reminderMinutes: number | null = null;
  if (typeof rec.reminderMinutes === "number" && Number.isFinite(rec.reminderMinutes)) {
    const rounded = Math.round(rec.reminderMinutes);
    if (rounded >= 0 && rounded <= 1440) reminderMinutes = rounded;
  }

  const sourceTextRaw = trimmedString(rec.sourceText);
  const sourceText = sourceTextRaw ? sourceTextRaw.slice(0, 200) : null;

  const imageIndex =
    typeof rec.imageIndex === "number" && Number.isInteger(rec.imageIndex)
      ? rec.imageIndex
      : opts.imageIndex;

  const id = trimmedString(rec.id) || opts.fallbackId;

  return {
    id,
    title,
    startAt,
    endAt,
    allDay,
    timeZone,
    location,
    locationMapUrl: null,
    reminderMinutes,
    rrule,
    rruleInferred,
    confidence,
    inferred,
    imageIndex,
    needsConfirm,
    defaultChecked,
    sourceText,
  };
}

/* ------------------------------------------------------------------ *
 * clarify 校验
 * ------------------------------------------------------------------ */

interface OptionValidationOk {
  ok: true;
  options: ClarifyOption[];
}
interface ValidationErr {
  ok: false;
  error: string;
}
type OptionValidation = OptionValidationOk | ValidationErr;

function validateOptions(
  value: unknown,
  min: number,
  max: number,
  path: string,
): OptionValidation {
  if (!Array.isArray(value)) return { ok: false, error: `${path} 必须是数组` };
  if (value.length < min || value.length > max) {
    return { ok: false, error: `${path} 必须为 ${min}–${max} 个（当前 ${value.length} 个）` };
  }
  const options: ClarifyOption[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const item = value[i];
    if (!isRecord(item)) return { ok: false, error: `${path}[${i}] 必须是 {label,value} 对象` };
    const label = trimmedString(item.label);
    const optionValue = trimmedString(item.value);
    if (!label) return { ok: false, error: `${path}[${i}].label 必须是非空字符串` };
    if (!optionValue) return { ok: false, error: `${path}[${i}].value 必须是非空字符串` };
    options.push({ label, value: optionValue });
  }
  return { ok: true, options };
}

function validateConfirmOptions(value: unknown): OptionValidation {
  const result = validateOptions(value, 2, 2, "clarify.options");
  if (!result.ok) return result;
  const labels = result.options.map((o) => o.label);
  const values = result.options.map((o) => o.value);
  const labelsOk = labels.includes("都是") && labels.includes("都不是");
  const valuesOk = values.includes("yes") && values.includes("no");
  if (!labelsOk || !valuesOk) {
    return {
      ok: false,
      error: "clarify.options 必须固定为「都是 / 都不是」（value 为 yes / no）",
    };
  }
  return {
    ok: true,
    options: [
      { label: "都是", value: "yes" },
      { label: "都不是", value: "no" },
    ],
  };
}

interface ClarifyValidationOk {
  ok: true;
  clarify: ClarifyPayload;
}

type ClarifyValidation = ClarifyValidationOk | ValidationErr;

interface NormalizeContext {
  now: Date;
  imageIndex: number;
  timeZone: string;
}

function validateClarifyDetailed(
  input: unknown,
  ctx: NormalizeContext,
): ClarifyValidation {
  if (!isRecord(input)) return { ok: false, error: "clarify 必须是 JSON 对象" };
  if (input.type !== "clarify") {
    return { ok: false, error: `type 必须为 "clarify"（当前 ${describeValue(input.type)}）` };
  }
  if (input.version !== undefined && input.version !== "1") {
    return { ok: false, error: `version 必须为 "1"（当前 ${describeValue(input.version)}）` };
  }

  const kind = input.kind;
  if (kind !== "missing_time" && kind !== "confirm") {
    return {
      ok: false,
      error: `clarify.kind 必须为 "missing_time" 或 "confirm"（当前 ${describeValue(kind)}）`,
    };
  }

  const question = trimmedString(input.question);
  if (!question) return { ok: false, error: "clarify.question 必须是非空字符串" };

  if (kind === "missing_time") {
    const optionsResult = validateOptions(input.options, 2, 3, "clarify.options");
    if (!optionsResult.ok) return optionsResult;
    for (let i = 0; i < optionsResult.options.length; i += 1) {
      const value = optionsResult.options[i].value;
      if (!isDateOnly(value) && toDate(value) === null) {
        return {
          ok: false,
          error: `clarify.options[${i}].value 必须是 YYYY-MM-DD 或可解析的 ISO 时间（当前 ${value}）`,
        };
      }
    }
    let partial: ParsedEvent | null = null;
    if (input.partial !== undefined && input.partial !== null) {
      const partialErr = validateEventInput(input.partial, "clarify.partial");
      if (partialErr) return { ok: false, error: partialErr };
      partial = normalizeEvent(input.partial, {
        now: ctx.now,
        imageIndex: ctx.imageIndex,
        timeZone: ctx.timeZone,
        fallbackId: "e1",
      });
    }
    const clarify: MissingTimeClarify = {
      version: "1",
      type: "clarify",
      kind: "missing_time",
      question,
      options: optionsResult.options,
      partial,
    };
    return { ok: true, clarify };
  }

  const rawItems = input.items;
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 3) {
    return {
      ok: false,
      error: `clarify.items 必须为 1–3 条（当前 ${Array.isArray(rawItems) ? rawItems.length : "非数组"}）`,
    };
  }
  const items: ConfirmItem[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i];
    if (!isRecord(item)) return { ok: false, error: `clarify.items[${i}] 必须是对象` };
    const title = trimmedString(item.title);
    if (!title) return { ok: false, error: `clarify.items[${i}].title 必须是非空字符串` };
    const startAt = trimmedString(item.startAt);
    if (!startAt || toDate(startAt) === null) {
      return {
        ok: false,
        error: `clarify.items[${i}].startAt 必须可解析（当前 ${startAt || "空"}）`,
      };
    }
    const reason = trimmedString(item.reason);
    items.push({ title, startAt, reason });
  }

  const optionsResult = validateConfirmOptions(input.options);
  if (!optionsResult.ok) return optionsResult;

  const clarify: ConfirmClarify = {
    version: "1",
    type: "clarify",
    kind: "confirm",
    question,
    items,
    options: optionsResult.options,
  };
  return { ok: true, clarify };
}

/** 校验 clarify 信封；非法时返回 null（parseEnvelope 内部使用带错误信息的版本） */
export function validateClarify(input: unknown): ClarifyPayload | null {
  const result = validateClarifyDetailed(input, {
    now: new Date(),
    imageIndex: 0,
    timeZone: "Asia/Shanghai",
  });
  return result.ok ? result.clarify : null;
}

/* ------------------------------------------------------------------ *
 * parseEnvelope
 * ------------------------------------------------------------------ */

/** 提取 + JSON.parse + 校验 + 归一化（默认值兜底） */
export function parseEnvelope(
  raw: string,
  opts?: { now?: Date; imageIndex?: number; timeZone?: string },
): EnvelopeValidation {
  const now = opts?.now ?? new Date();
  const imageIndex = opts?.imageIndex ?? 0;
  const timeZone = opts?.timeZone ?? "Asia/Shanghai";

  const block = extractCalendarJsonBlock(raw);
  if (block === null) {
    return {
      ok: false,
      error: "未找到 ```calendar-json 代码块（只认该标记，普通代码块会被忽略）",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(block);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `JSON 解析失败：${message}` };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: "信封根节点必须是 JSON 对象" };
  }
  if (parsed.version !== "1") {
    return {
      ok: false,
      error: `version 必须为字符串 "1"（当前 ${describeValue(parsed.version)}）`,
    };
  }

  if (parsed.type === "events") {
    const rawEvents = parsed.events;
    if (!Array.isArray(rawEvents)) {
      return { ok: false, error: `events 必须是数组（当前 ${describeValue(rawEvents)}）` };
    }
    if (rawEvents.length < 1 || rawEvents.length > 10) {
      return {
        ok: false,
        error: `events 条数必须在 1–10 之间（当前 ${rawEvents.length} 条）`,
      };
    }
    const events: ParsedEvent[] = [];
    for (let i = 0; i < rawEvents.length; i += 1) {
      const eventErr = validateEventInput(rawEvents[i], `events[${i}]`);
      if (eventErr) return { ok: false, error: eventErr };
      events.push(
        normalizeEvent(rawEvents[i], {
          now,
          imageIndex,
          timeZone,
          fallbackId: `e${i + 1}`,
        }),
      );
    }

    const envelope: EventsEnvelope = { version: "1", type: "events", events };
    if (parsed.note !== undefined) {
      if (typeof parsed.note !== "string") {
        return { ok: false, error: "note 必须是字符串" };
      }
      const note = parsed.note.trim();
      if (note) envelope.note = note;
    }
    return { ok: true, envelope };
  }

  if (parsed.type === "clarify") {
    const result = validateClarifyDetailed(parsed, { now, imageIndex, timeZone });
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, envelope: result.clarify };
  }

  return {
    ok: false,
    error: `type 必须为 "events" 或 "clarify"（当前 ${describeValue(parsed.type)}）`,
  };
}

/* ------------------------------------------------------------------ *
 * 排序 / 合并 / 重排
 * ------------------------------------------------------------------ */

function dayKey(event: ParsedEvent): string {
  if (event.allDay || isDateOnly(event.startAt)) {
    return event.startAt.slice(0, 10);
  }
  const date = toDate(event.startAt);
  if (!date) return event.startAt.slice(0, 10);
  const p = safeZonedParts(date, event.timeZone || "Asia/Shanghai");
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** 同日内的排序值：全天为 0，其余取事件时区下的墙钟秒数 */
function timeSortValue(event: ParsedEvent): number {
  if (event.allDay) return 0;
  const date = toDate(event.startAt);
  if (!date) return Number.MAX_SAFE_INTEGER;
  const p = safeZonedParts(date, event.timeZone || "Asia/Shanghai");
  return p.hour * 3600 + p.minute * 60 + p.second;
}

/** 按 startAt 升序；同日全天事件排最前；稳定排序 */
export function sortEvents(events: ParsedEvent[]): ParsedEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => {
      const keyA = dayKey(a.event);
      const keyB = dayKey(b.event);
      if (keyA !== keyB) return keyA < keyB ? -1 : 1;

      if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;

      const timeA = timeSortValue(a.event);
      const timeB = timeSortValue(b.event);
      if (timeA !== timeB) return timeA - timeB;

      return a.index - b.index;
    })
    .map((x) => x.event);
}

export function reindexEvents(events: ParsedEvent[]): ParsedEvent[] {
  return events.map((event, index) => ({ ...event, id: `e${index + 1}` }));
}

/** 多图合并：按「标题 + startAt」去重、截断（默认 10 条）、排序、重排 id */
export function mergeEventsByImage(
  events: ParsedEvent[],
  opts?: { max?: number },
): { events: ParsedEvent[]; truncated: boolean; duplicates: number } {
  const max = opts?.max ?? 10;
  const kept: ParsedEvent[] = [];
  const keyToIndex = new Map<string, number>();
  let duplicates = 0;

  for (const event of events) {
    const key = `${event.title.trim()}|${event.startAt.trim()}`;
    const existingIndex = keyToIndex.get(key);
    if (existingIndex === undefined) {
      keyToIndex.set(key, kept.length);
      kept.push(event);
      continue;
    }
    duplicates += 1;
    const current = kept[existingIndex];
    if (preferenceScore(event) > preferenceScore(current)) {
      kept[existingIndex] = event;
    }
  }

  const sorted = sortEvents(kept);
  const truncated = sorted.length > max;
  const finalEvents = truncated ? sorted.slice(0, max) : sorted;

  return {
    events: reindexEvents(finalEvents),
    truncated,
    duplicates,
  };
}

/** 去重保留优先级：needsConfirm=false 优先，其次 defaultChecked=true */
function preferenceScore(event: ParsedEvent): number {
  return (event.needsConfirm ? 0 : 2) + (event.defaultChecked ? 1 : 0);
}