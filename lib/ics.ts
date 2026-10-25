/**
 * RFC 5545 `.ics` 序列化（手写实现，不引入第三方库）
 * 规格：docs/parsing-contract.md 第 6 节
 *
 * 要点：
 * - CRLF；UTF-8 75 octet 折行（续行以单个空格开头，不切断多字节字符）；
 * - 非全天事件用 TZID + 自动生成 VTIMEZONE（Intl 逐日扫描偏移变化，DST/无 DST 均覆盖）；
 * - 全天事件 VALUE=DATE，DTEND 为排他结束日；
 * - UID 由 id + startAt 的 FNV-1a 哈希稳定生成，重复导出不变。
 */
import type { ParsedEvent } from "./types";
import {
  timeZoneOffsetMinutes,
  toDate,
  ymdCompact,
  zonedParts,
} from "./time";

export interface IcsBuildOptions {
  /** 导出时刻，默认 new Date()（测试可注入固定值） */
  now?: Date;
  prodId?: string;
}

const DEFAULT_PROD_ID = "-//Calendar Agent//Web Demo//CN";
const DEFAULT_TIME_ZONE = "Asia/Shanghai";
const UID_DOMAIN = "calendar-agent.local";
const DAY_MS = 24 * 60 * 60 * 1000;

const textEncoder = new TextEncoder();

/* ------------------------------------------------------------------ *
 * 基础工具
 * ------------------------------------------------------------------ */

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function utf8Length(value: string): number {
  return textEncoder.encode(value).length;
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

/** UTC 时刻 → YYYYMMDDTHHMMSSZ */
function formatUtcCompact(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`
  );
}

/** 用「UTC 字段」表示一个墙钟时间 → YYYYMMDDTHHMMSS（不带 Z） */
function formatWallClockCompact(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
    `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}`
  );
}

/** 时区偏移（分钟）→ ±HHMM */
function formatOffset(minutes: number): string {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(Math.round(minutes));
  return `${sign}${pad2(Math.floor(abs / 60))}${pad2(abs % 60)}`;
}

function tzNameAt(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(date);
    const name = parts.find((part) => part.type === "timeZoneName")?.value;
    return name && name.trim() ? name.trim() : formatOffset(safeOffsetMinutes(date, timeZone));
  } catch {
    return formatOffset(safeOffsetMinutes(date, timeZone));
  }
}

/* ------------------------------------------------------------------ *
 * ICS 转义与折行
 * ------------------------------------------------------------------ */

/** SUMMARY / LOCATION / DESCRIPTION 等 TEXT 值转义：\ ; , 换行 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** 单行折行到 ≤75 octet；续行以单个空格开头，且不切断多字节字符 */
export function foldIcsLine(line: string): string {
  const physical: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const char of line) {
    const charBytes = utf8Length(char);
    // 首行上限 75 octet；续行含 1 个前导空格，内容上限 74 octet
    if (currentBytes + charBytes > 75) {
      physical.push(current);
      current = " ";
      currentBytes = 1;
    }
    current += char;
    currentBytes += charBytes;
  }
  physical.push(current);
  return physical.join("\r\n");
}

/* ------------------------------------------------------------------ *
 * 时间字段
 * ------------------------------------------------------------------ */

interface Ymd {
  year: number;
  month: number;
  day: number;
}

function parseYmd(value: string | null): Ymd | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function nextYmd(value: Ymd): Ymd {
  const d = new Date(Date.UTC(value.year, value.month - 1, value.day));
  d.setUTCDate(d.getUTCDate() + 1);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function ymdCompactValue(value: Ymd): string {
  return `${value.year}${pad2(value.month)}${pad2(value.day)}`;
}

function eventStartYmd(event: ParsedEvent): Ymd | null {
  const direct = parseYmd(event.startAt);
  if (direct) return direct;
  const date = toDate(event.startAt);
  if (!date) return null;
  const p = safeZonedParts(date, event.timeZone || DEFAULT_TIME_ZONE);
  return { year: p.year, month: p.month, day: p.day };
}

function timedWallClock(date: Date, timeZone: string): string {
  const p = safeZonedParts(date, timeZone);
  return (
    `${p.year}${pad2(p.month)}${pad2(p.day)}` +
    `T${pad2(p.hour)}${pad2(p.minute)}${pad2(p.second)}`
  );
}

function eventEndDate(event: ParsedEvent): Date | null {
  if (event.endAt) {
    const parsed = toDate(event.endAt);
    if (parsed) return parsed;
  }
  const start = toDate(event.startAt);
  return start ? new Date(start.getTime() + 60 * 60 * 1000) : null;
}

/* ------------------------------------------------------------------ *
 * VTIMEZONE
 * ------------------------------------------------------------------ */

interface TzTransition {
  at: Date;
  from: number;
  to: number;
}

function collectTransitions(timeZone: string, years: number[]): TzTransition[] {
  const transitions: TzTransition[] = [];
  for (const year of years) {
    const startMs = Date.UTC(year, 0, 1);
    const endMs = Date.UTC(year + 1, 0, 1);
    let prevMs = startMs;
    let prevOffset = safeOffsetMinutes(new Date(prevMs), timeZone);

    for (let ms = startMs + DAY_MS; ms <= endMs; ms += DAY_MS) {
      const offset = safeOffsetMinutes(new Date(ms), timeZone);
      if (offset !== prevOffset) {
        // 在 [prevMs, ms] 内二分到分钟，定位切换时刻
        let lo = prevMs;
        let hi = ms;
        while (hi - lo > 60_000) {
          const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
          if (mid <= lo) break;
          if (safeOffsetMinutes(new Date(mid), timeZone) === prevOffset) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        transitions.push({ at: new Date(hi), from: prevOffset, to: offset });
        prevOffset = offset;
      }
      prevMs = ms;
    }
  }
  return transitions;
}

function eventYears(events: ParsedEvent[], now: Date): number[] {
  let minYear = Number.POSITIVE_INFINITY;
  let maxYear = Number.NEGATIVE_INFINITY;
  for (const event of events) {
    if (event.allDay) continue;
    const start = toDate(event.startAt);
    if (!start) continue;
    minYear = Math.min(minYear, start.getUTCFullYear());
    const end = eventEndDate(event);
    const endYear = end ? end.getUTCFullYear() : start.getUTCFullYear();
    maxYear = Math.max(maxYear, endYear);
  }
  if (!Number.isFinite(minYear) || !Number.isFinite(maxYear)) {
    return [now.getUTCFullYear()];
  }
  const years: number[] = [];
  if (maxYear - minYear <= 4) {
    for (let year = minYear; year <= maxYear; year += 1) years.push(year);
  } else {
    for (const year of [minYear, minYear + 1, maxYear - 1, maxYear]) {
      if (!years.includes(year)) years.push(year);
    }
  }
  return years;
}

function buildVTimezone(timeZone: string, years: number[], now: Date): string[] {
  const lines: string[] = ["BEGIN:VTIMEZONE", `TZID:${timeZone}`];
  const transitions = collectTransitions(timeZone, years);

  const standards = transitions.filter((t) => t.to < t.from);
  const daylights = transitions.filter((t) => t.to > t.from);
  const latest = (list: TzTransition[]): TzTransition =>
    list.reduce((a, b) => (a.at.getTime() >= b.at.getTime() ? a : b));

  const observances: Array<{ type: "STANDARD" | "DAYLIGHT"; transition: TzTransition }> = [];

  if (standards.length > 0) {
    observances.push({ type: "STANDARD", transition: latest(standards) });
  }
  if (daylights.length > 0) {
    observances.push({ type: "DAYLIGHT", transition: latest(daylights) });
  }

  if (standards.length === 0) {
    // 无标准时区切换（或只找到 DST 侧）：补一个 STANDARD，保证至少一条
    const refYear = years[0] ?? now.getUTCFullYear();
    const reference = new Date(Date.UTC(refYear, 0, 1));
    const offset = safeOffsetMinutes(reference, timeZone);
    observances.push({
      type: "STANDARD",
      transition: { at: reference, from: offset, to: offset },
    });
  }

  observances.sort((a, b) => {
    const diff = a.transition.at.getTime() - b.transition.at.getTime();
    if (diff !== 0) return diff;
    return a.type === b.type ? 0 : a.type === "DAYLIGHT" ? -1 : 1;
  });

  for (const observance of observances) {
    const { transition, type } = observance;
    const wallClock = new Date(transition.at.getTime() + transition.from * 60_000);
    lines.push(
      `BEGIN:${type}`,
      `TZOFFSETFROM:${formatOffset(transition.from)}`,
      `TZOFFSETTO:${formatOffset(transition.to)}`,
      `TZNAME:${tzNameAt(transition.at, timeZone)}`,
      `DTSTART:${formatWallClockCompact(wallClock)}`,
      `END:${type}`,
    );
  }

  lines.push("END:VTIMEZONE");
  return lines;
}

/* ------------------------------------------------------------------ *
 * VEVENT
 * ------------------------------------------------------------------ */

/** FNV-1a 32bit → base36（稳定、可预期） */
export function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function uidFor(event: ParsedEvent): string {
  return `calendar-agent-${stableHash(`${event.id}${event.startAt}`)}@${UID_DOMAIN}`;
}

function descriptionText(event: ParsedEvent): string {
  const percent = (value: number): string =>
    `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
  const parts: string[] = [];
  if (event.sourceText) parts.push(`原文：${event.sourceText}`);
  parts.push(
    `置信度：标题 ${percent(event.confidence.title)}` +
      ` / 开始 ${percent(event.confidence.start)}` +
      ` / 结束 ${percent(event.confidence.end)}` +
      ` / 地点 ${percent(event.confidence.location)}` +
      ` / 重复 ${percent(event.confidence.rrule)}`,
  );
  if (event.rruleInferred) parts.push("重复规则待确认");
  return parts.join("\n");
}

function buildVevent(event: ParsedEvent, now: Date): string[] {
  const lines: string[] = [
    "BEGIN:VEVENT",
    `UID:${uidFor(event)}`,
    `DTSTAMP:${formatUtcCompact(now)}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
  ];

  if (event.allDay) {
    const start = eventStartYmd(event) ?? { year: 1970, month: 1, day: 1 };
    const explicitEnd = parseYmd(event.endAt);
    const end = explicitEnd ?? nextYmd(start);
    lines.push(
      `DTSTART;VALUE=DATE:${ymdCompactValue(start)}`,
      `DTEND;VALUE=DATE:${ymdCompactValue(end)}`,
    );
  } else {
    const timeZone = event.timeZone || DEFAULT_TIME_ZONE;
    const start = toDate(event.startAt) ?? now;
    const end = eventEndDate(event) ?? new Date(start.getTime() + 60 * 60 * 1000);
    lines.push(
      `DTSTART;TZID=${timeZone}:${timedWallClock(start, timeZone)}`,
      `DTEND;TZID=${timeZone}:${timedWallClock(end, timeZone)}`,
    );
  }

  if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
  lines.push(`DESCRIPTION:${escapeIcsText(descriptionText(event))}`);
  if (event.rrule && event.rrule.trim()) lines.push(`RRULE:${event.rrule.trim()}`);

  if (
    event.reminderMinutes !== null &&
    event.reminderMinutes > 0 &&
    event.reminderMinutes <= 1440
  ) {
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `TRIGGER:-PT${Math.round(event.reminderMinutes)}M`,
      `DESCRIPTION:${escapeIcsText(event.title)}`,
      "END:VALARM",
    );
  }

  lines.push("STATUS:CONFIRMED", "SEQUENCE:0", "END:VEVENT");
  return lines;
}

/** VEVENT 的 DTSTART 序列化值（用于按 DTSTART 升序，全天排当日最前） */
function dtstartSortKey(event: ParsedEvent): string {
  if (event.allDay) {
    const start = eventStartYmd(event);
    return start ? ymdCompactValue(start) : "";
  }
  const timeZone = event.timeZone || DEFAULT_TIME_ZONE;
  const start = toDate(event.startAt);
  return start ? timedWallClock(start, timeZone) : "";
}

function sortForIcs(events: ParsedEvent[]): ParsedEvent[] {
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => {
      const keyA = dtstartSortKey(a.event);
      const keyB = dtstartSortKey(b.event);
      if (keyA !== keyB) return keyA < keyB ? -1 : 1;
      return a.index - b.index;
    })
    .map((item) => item.event);
}

/* ------------------------------------------------------------------ *
 * 公开 API
 * ------------------------------------------------------------------ */

/** 生成单文件多 VEVENT 的 .ics 文本（CRLF 换行，75 octet 折行） */
export function buildIcs(events: ParsedEvent[], options?: IcsBuildOptions): string {
  const now = options?.now ?? new Date();
  const prodId = options?.prodId ?? DEFAULT_PROD_ID;

  const sortedEvents = sortForIcs(events);

  const timeZones: string[] = [];
  for (const event of sortedEvents) {
    if (event.allDay) continue;
    const timeZone = event.timeZone || DEFAULT_TIME_ZONE;
    if (!timeZones.includes(timeZone)) timeZones.push(timeZone);
  }
  timeZones.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const logicalLines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${prodId}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  const years = eventYears(sortedEvents, now);
  for (const timeZone of timeZones) {
    logicalLines.push(...buildVTimezone(timeZone, years, now));
  }
  for (const event of sortedEvents) {
    logicalLines.push(...buildVevent(event, now));
  }
  logicalLines.push("END:VCALENDAR");

  return `${logicalLines.map((line) => foldIcsLine(line)).join("\r\n")}\r\n`;
}

/** calendar-agent-YYYYMMDD.ics */
export function icsFileName(now?: Date): string {
  return `calendar-agent-${ymdCompact(now ?? new Date())}.ics`;
}

/** 浏览器端触发下载；返回是否成功（不支持时由 UI 走复制兜底） */
export function downloadIcsFile(ics: string, fileName: string): boolean {
  try {
    if (
      typeof document === "undefined" ||
      typeof Blob === "undefined" ||
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      return false;
    }
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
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