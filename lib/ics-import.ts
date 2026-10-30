/**
 * 读日历（Web 侧适配器）：把用户导入的 `.ics` 日历快照解析成 ExistingEvent[]
 *
 * 用途：浏览器没有系统日历读取能力，因此「写之前先读日历」在 Web demo 里
 * 退化为「用户从系统日历导出 .ics → 导入本页 → 解析结果先与快照比对」。
 * Android 侧的等价适配器是 CalendarContract 查询（见 docs/input-routes.md）。
 *
 * 只依赖浏览器 Intl 与 lib/time.ts，无第三方库。支持：
 *   - 行折行（RFC 5545 §3.1：续行以一个空格或 TAB 开头）
 *   - VALUE=DATE 全天事件
 *   - DTSTART 的 UTC（...Z）、显式偏移（+0800）、TZID 三种形态
 *   - RRULE / LOCATION 原样透传
 */
import type { ExistingEvent, ExistingEventSource } from "./types";
import { timeZoneOffsetMinutes, zonedParts } from "./time";

export interface IcsImportOptions {
  /** 来源标记，默认 "ics" */
  source?: ExistingEventSource;
  /** TZID 缺失或无法识别时的回退时区，默认浏览器时区 */
  fallbackTimeZone?: string;
  /** 单次最多导入条数，默认 2000（防止超大快照卡死主线程） */
  maxEvents?: number;
}

export interface IcsImportResult {
  events: ExistingEvent[];
  /** 命中 VEVENT 但缺关键字段（DTSTART 无法解析）而跳过的条数 */
  skipped: number;
  /** 非致命问题：未知时区、超出上限被截断等 */
  warnings: string[];
}

function defaultTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  } catch {
    return "Asia/Shanghai";
  }
}

/** RFC 5545 §3.1：把折行还原为逻辑行 */
export function unfoldIcsLines(text: string): string[] {
  const raw = text.replace(/\r\n?/g, "\n").split("\n");
  const lines: string[] = [];
  for (const line of raw) {
    if (line.length > 0 && (line[0] === " " || line[0] === "\t") && lines.length > 0) {
      lines[lines.length - 1] += line.slice(1);
    } else if (line.length > 0) {
      lines.push(line);
    }
  }
  return lines;
}

/** 反转义 iCalendar 文本值（\\n \\, \\; \\\\） */
export function unescapeIcsText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_m, ch: string) => (ch === "n" || ch === "N" ? "\n" : ch));
}

interface IcsProperty {
  name: string;
  params: Map<string, string>;
  value: string;
}

/** 解析 "NAME;PARAM=1;PARAM2=2:VALUE"；只按第一个冒号切分（值里可能含冒号） */
export function parseIcsProperty(line: string): IcsProperty | null {
  const colon = line.indexOf(":");
  if (colon <= 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const segments = head.split(";");
  const name = segments[0].trim().toUpperCase();
  if (!name) return null;
  const params = new Map<string, string>();
  for (const segment of segments.slice(1)) {
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    const key = segment.slice(0, eq).trim().toUpperCase();
    let val = segment.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    params.set(key, val);
  }
  return { name, params, value };
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function formatOffset(minutes: number): string {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * 把某个 IANA 时区下的墙钟时间换算成带偏移的 ISO 字符串。
 * 用两次迭代抵消夏令时边界处的偏移跳变；不存在的墙钟时间按首次偏移近似。
 */
export function zonedWallClockToIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): string {
  if (!isKnownTimeZone(timeZone)) {
    // 时区不可用时退化为浏览器的本地时区
    const local = new Date(year, month - 1, day, hour, minute, second);
    const offset = -local.getTimezoneOffset();
    return (
      `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}` +
      formatOffset(offset)
    );
  }
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  let offset = 0;
  try {
    const first = new Date(utcGuess);
    offset = timeZoneOffsetMinutes(first, timeZone);
    const adjusted = new Date(utcGuess - offset * 60_000);
    const second0 = timeZoneOffsetMinutes(adjusted, timeZone);
    if (second0 !== offset) offset = second0;
  } catch {
    offset = -new Date(utcGuess).getTimezoneOffset();
  }
  const instant = new Date(utcGuess - offset * 60_000);
  // 按目标时区的墙钟格式化（不能直接取 UTC 字段，否则会差一个偏移量）
  const wall = zonedParts(instant, timeZone);
  return (
    `${wall.year}-${pad(wall.month)}-${pad(wall.day)}` +
    `T${pad(wall.hour)}:${pad(wall.minute)}:${pad(wall.second)}` +
    formatOffset(offset)
  );
}

interface ParsedIcsDate {
  value: string;
  allDay: boolean;
}

/** 解析 ICS 日期/日期时间值；失败返回 null */
export function parseIcsDate(
  raw: string,
  params: Map<string, string>,
  fallbackTimeZone: string,
): ParsedIcsDate | null {
  const value = raw.trim();
  const isDateValue = (params.get("VALUE") ?? "").toUpperCase() === "DATE";

  // 全天：YYYYMMDD 或 YYYY-MM-DD
  const dateOnly = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(value);
  if (dateOnly && (isDateValue || !/T/i.test(value))) {
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return {
      value: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`,
      allDay: true,
    };
  }

  // 日期时间：YYYYMMDD[T]HHMMSS[Z|±HHMM]
  const dateTime = /^(\d{4})-?(\d{2})-?(\d{2})[T ](\d{2}):?(\d{2}):?(\d{2})?(Z|[+-]\d{4})?$/i.exec(
    value,
  );
  if (!dateTime) return null;

  const year = Number(dateTime[1]);
  const month = Number(dateTime[2]);
  const day = Number(dateTime[3]);
  const hour = Number(dateTime[4]);
  const minute = Number(dateTime[5]);
  const second = dateTime[6] ? Number(dateTime[6]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 60) return null;

  const zone = dateTime[7];
  if (zone && /^Z$/i.test(zone)) {
    return {
      value: `${dateTime[1]}-${dateTime[2]}-${dateTime[3]}T${pad(hour)}:${pad(minute)}:${pad(second)}Z`,
      allDay: false,
    };
  }
  if (zone) {
    const sign = zone[0] === "-" ? -1 : 1;
    const oh = Number(zone.slice(1, 3));
    const om = Number(zone.slice(3, 5));
    const offset = sign * (oh * 60 + om);
    return {
      value:
        `${dateTime[1]}-${dateTime[2]}-${dateTime[3]}T${pad(hour)}:${pad(minute)}:${pad(second)}` +
        formatOffset(offset),
      allDay: false,
    };
  }

  const tzid = params.get("TZID")?.trim();
  const timeZone = tzid && isKnownTimeZone(tzid) ? tzid : fallbackTimeZone;
  return {
    value: zonedWallClockToIso(year, month, day, hour, minute, second, timeZone),
    allDay: false,
  };
}

interface RawVevent {
  props: Map<string, { params: Map<string, string>; value: string }>;
}

function collectVevents(lines: string[]): RawVevent[] {
  const out: RawVevent[] = [];
  let current: RawVevent | null = null;
  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === "BEGIN:VEVENT") {
      current = { props: new Map() };
      continue;
    }
    if (upper === "END:VEVENT") {
      if (current) out.push(current);
      current = null;
      continue;
    }
    if (!current) continue;
    const prop = parseIcsProperty(line);
    if (!prop) continue;
    // 同名属性只保留第一个（DTSTART 等）；RDATE/EXDATE 等本期不使用
    if (!current.props.has(prop.name)) {
      current.props.set(prop.name, { params: prop.params, value: prop.value });
    }
  }
  return out;
}

/**
 * 解析 .ics 文本为已存在事件列表（读日历适配器）
 *
 * 只读用途：不写回、不上传；解析失败的条目计入 skipped，不抛异常。
 */
export function parseIcsEvents(text: string, opts?: IcsImportOptions): IcsImportResult {
  const source: ExistingEventSource = opts?.source ?? "ics";
  const fallbackTimeZone = opts?.fallbackTimeZone?.trim() || defaultTimeZone();
  const maxEvents = opts?.maxEvents && opts.maxEvents > 0 ? opts.maxEvents : 2000;

  const warnings: string[] = [];
  const events: ExistingEvent[] = [];
  let skipped = 0;

  const vevents = collectVevents(unfoldIcsLines(text));
  for (const [index, vevent] of vevents.entries()) {
    if (events.length >= maxEvents) {
      warnings.push(`超过单次导入上限（${maxEvents} 条），其余已忽略`);
      break;
    }
    const dtstart = vevent.props.get("DTSTART");
    if (!dtstart) {
      skipped += 1;
      continue;
    }
    const start = parseIcsDate(dtstart.value, dtstart.params, fallbackTimeZone);
    if (!start) {
      skipped += 1;
      continue;
    }
    const tzid = dtstart.params.get("TZID")?.trim();
    if (tzid && !isKnownTimeZone(tzid)) {
      warnings.push(`未知时区 ${tzid}，已按 ${fallbackTimeZone} 解释`);
    }

    const dtend = vevent.props.get("DTEND");
    const end = dtend ? parseIcsDate(dtend.value, dtend.params, fallbackTimeZone) : null;

    const summary = vevent.props.get("SUMMARY");
    const location = vevent.props.get("LOCATION");
    const rrule = vevent.props.get("RRULE");
    const uid = vevent.props.get("UID");

    const event: ExistingEvent = {
      uid: uid && uid.value.trim() ? uid.value.trim() : `ics-${index + 1}`,
      title: summary ? unescapeIcsText(summary.value).trim() || "（无标题）" : "（无标题）",
      startAt: start.value,
      endAt: end && !end.allDay ? end.value : null,
      allDay: start.allDay,
      source,
    };
    if (tzid) event.timeZone = tzid;
    if (rrule && rrule.value.trim()) event.rrule = rrule.value.trim();
    if (location) event.location = unescapeIcsText(location.value).trim() || null;
    events.push(event);
  }

  return { events, skipped, warnings };
}

function isKnownTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}
