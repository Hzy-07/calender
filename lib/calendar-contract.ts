/**
 * 读日历（Android 侧适配器）：把 CalendarContract 查询结果归一化成 ExistingEvent[]
 *
 * 用途：Android 壳（WebView）查完 CalendarContract 后，通过 JS Bridge 把行数据
 * 以 JSON 注入页面；本模块负责运行时校验与归一化，让 `lib/dedupe.ts` 的查重逻辑
 * 与 Web 端 `.ics` 快照完全一致（两份适配器 → 同一份 ExistingEvent）。
 *
 * 只依赖 lib/time.ts 与浏览器 Intl，无第三方库。兼容两种键名：
 *   - 驼峰（JS 侧）：uid / title / startAt / endAt / allDay / timeZone / rrule / location
 *   - CalendarContract 列名：_ID / TITLE / DTSTART / DTEND / ALL_DAY / EVENT_TIMEZONE /
 *     RRULE / EVENT_LOCATION / CALENDAR_ID（CALENDAR_ID 只做提示，不参与判定）
 */
import type { ExistingEvent, ExistingEventSource } from "./types";
import { browserTimeZone, timeZoneOffsetMinutes, zonedParts } from "./time";

export interface CalendarContractOptions {
  /** 来源标记，默认 "calendar-contract" */
  source?: ExistingEventSource;
  /** 行里没有时区时的回退时区，默认浏览器时区 */
  fallbackTimeZone?: string;
  /** 单次最多条数，默认 2000（防止超大日历卡死主线程） */
  maxEvents?: number;
}

export interface CalendarContractResult {
  events: ExistingEvent[];
  /** 缺标题/开始时间等关键字段而跳过的行数 */
  skipped: number;
  /** 非致命问题：缺字段用默认值、重复 uid、超出上限被截断等 */
  warnings: string[];
}

const DEFAULT_MAX_EVENTS = 2000;

const UID_KEYS = ["uid", "_ID", "_id", "id"];
const TITLE_KEYS = ["title", "TITLE", "SUMMARY", "summary"];
const START_KEYS = ["startAt", "DTSTART", "start", "StartAt"];
const END_KEYS = ["endAt", "DTEND", "end", "EndAt"];
const ALLDAY_KEYS = ["allDay", "ALL_DAY", "all_day"];
const TZ_KEYS = ["timeZone", "EVENT_TIMEZONE", "timezone", "tz"];
const RRULE_KEYS = ["rrule", "RRULE"];
const LOCATION_KEYS = ["location", "EVENT_LOCATION", "eventLocation"];
const CALENDAR_KEYS = ["calendarId", "CALENDAR_ID", "calendar_id"];

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pick(row: Row, keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function readString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function readBool(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "1" || normalized === "true" || normalized === "yes";
  }
  return false;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 把毫秒时间戳渲染成带偏移的 ISO 8601（在指定时区的墙钟 + 偏移） */
function isoWithOffset(ms: number, timeZone: string): string {
  const date = new Date(ms);
  const parts = zonedParts(date, timeZone);
  const offset = timeZoneOffsetMinutes(date, timeZone);
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}` +
    `T${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}` +
    `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
  );
}

/**
 * 毫秒时间戳按「事件时区」渲染成 YYYY-MM-DD（全天事件）。
 * 不能用机器本地时区：设备时区与事件时区不一致时（跨时区、CI 跑 UTC）会整体差一天。
 */
function localDateString(ms: number, timeZone: string): string {
  const parts = zonedParts(new Date(ms), timeZone);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/**
 * 解析开始/结束时间：
 * - number / 纯数字字符串 → 毫秒时间戳（CalendarContract.DTSTART 就是这种）
 * - YYYY-MM-DD → 全天
 * - 其他字符串 → ISO 8601（含偏移/UTC/Z）
 */
function parseMoment(
  value: unknown,
  timeZone: string,
): { iso: string; dateOnly: boolean } | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return { iso: isoWithOffset(value, timeZone), dateOnly: false };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return { iso: trimmed, dateOnly: true };
    }
    if (/^\d{10,}$/.test(trimmed)) {
      const ms = Number(trimmed) * (trimmed.length <= 10 ? 1000 : 1);
      return { iso: isoWithOffset(ms, timeZone), dateOnly: false };
    }
    // 带时区（Z / ±HH:MM）的原样保留
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
      const parsed = new Date(trimmed);
      return Number.isNaN(parsed.getTime()) ? null : { iso: trimmed, dateOnly: false };
    }
    // 无时区的墙钟字符串（"2026-11-04T14:00:00" / "2026-11-04 14:00"）按事件时区解释，
    // 不能用 new Date()：那会按机器本地时区解析，设备/CI 时区不同就整体偏几小时。
    const wall = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
    if (wall) {
      const [, y, mo, d, h, mi, sec = "00"] = wall;
      const base = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(sec));
      let ms = base;
      // 两次迭代足以收敛（含夏令时切换日）
      for (let i = 0; i < 2; i += 1) {
        ms = base - timeZoneOffsetMinutes(new Date(ms), timeZone) * 60_000;
      }
      return { iso: isoWithOffset(ms, timeZone), dateOnly: false };
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return null;
    return { iso: isoWithOffset(parsed.getTime(), timeZone), dateOnly: false };
  }
  return null;
}

/** 从 Bridge 信封里取出行数组：[] / {rows} / {type,payload:{rows}} */
export function rowsFromBridgePayload(input: unknown): unknown[] {
  if (Array.isArray(input)) return input;
  if (!isRow(input)) return [];
  if (Array.isArray(input.rows)) return input.rows;
  const payload = input.payload;
  if (isRow(payload) && Array.isArray(payload.rows)) return payload.rows;
  return [];
}

/**
 * 把 CalendarContract 行（或 Bridge 信封）归一化成 ExistingEvent[]。
 * 不抛异常：坏行计入 skipped 并给 warning，交给调用方决定是否提示用户。
 */
export function parseCalendarContractRows(
  input: unknown,
  opts: CalendarContractOptions = {},
): CalendarContractResult {
  const source: ExistingEventSource = opts.source ?? "calendar-contract";
  const fallbackTimeZone = opts.fallbackTimeZone ?? browserTimeZone();
  const maxEvents =
    typeof opts.maxEvents === "number" && Number.isFinite(opts.maxEvents) && opts.maxEvents > 0
      ? Math.floor(opts.maxEvents)
      : DEFAULT_MAX_EVENTS;

  const rows = rowsFromBridgePayload(input);
  const events: ExistingEvent[] = [];
  const warnings: string[] = [];
  const seenUids = new Set<string>();
  const seenCalendarIds = new Set<string>();
  let skipped = 0;
  let dateOnlyDowngraded = 0;

  const limited = rows.slice(0, maxEvents);
  if (rows.length > limited.length) {
    warnings.push(`日历事件超过 ${maxEvents} 条，只读取前 ${maxEvents} 条`);
  }

  limited.forEach((raw, index) => {
    if (!isRow(raw)) {
      skipped += 1;
      return;
    }
    const title = readString(pick(raw, TITLE_KEYS));
    if (!title) {
      skipped += 1;
      return;
    }
    const timeZone = readString(pick(raw, TZ_KEYS)) ?? fallbackTimeZone;
    const start = parseMoment(pick(raw, START_KEYS), timeZone);
    if (!start) {
      skipped += 1;
      return;
    }
    const allDayFlag = readBool(pick(raw, ALLDAY_KEYS));
    const allDay = allDayFlag || start.dateOnly;
    if (start.dateOnly && !allDayFlag) dateOnlyDowngraded += 1;

    let startAt = start.iso;
    if (allDay && !start.dateOnly) {
      // 全天事件统一成 YYYY-MM-DD（Android 给的是当地零点的毫秒时间戳）
      const ms = Date.parse(startAt);
      startAt = Number.isNaN(ms) ? startAt : localDateString(ms, timeZone);
    }

    const end = parseMoment(pick(raw, END_KEYS), timeZone);
    let endAt: string | null = null;
    if (end) {
      endAt = allDay
        ? end.dateOnly
          ? end.iso
          : localDateString(Date.parse(end.iso), timeZone)
        : end.iso;
      if (!allDay && endAt && startAt && Date.parse(endAt) <= Date.parse(startAt)) {
        endAt = null;
        warnings.push(`第 ${index + 1} 行结束时间不晚于开始时间，已忽略结束时间`);
      }
    }

    const rawUid = readString(pick(raw, UID_KEYS));
    const uid = rawUid ?? `android:${index}`;
    if (!rawUid) {
      warnings.push(`第 ${index + 1} 行缺少 uid，已用 "android:${index}" 占位`);
    }
    if (seenUids.has(uid)) {
      warnings.push(`uid 重复（${uid}），已跳过后面的行`);
      skipped += 1;
      return;
    }
    seenUids.add(uid);

    const calendarId = readString(pick(raw, CALENDAR_KEYS));
    if (calendarId) seenCalendarIds.add(calendarId);

    events.push({
      uid,
      title,
      startAt,
      endAt,
      allDay,
      timeZone,
      rrule: readString(pick(raw, RRULE_KEYS)),
      location: readString(pick(raw, LOCATION_KEYS)),
      source,
    });
  });

  if (dateOnlyDowngraded > 0) {
    warnings.push(`${dateOnlyDowngraded} 行只给了日期没有时间，按全天事件处理`);
  }
  if (seenCalendarIds.size > 1) {
    warnings.push(`快照来自 ${seenCalendarIds.size} 个日历账户，重复判定按标题+时间跨日历比对`);
  }

  return { events, skipped, warnings };
}
