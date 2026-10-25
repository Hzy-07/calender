import type { ParsedEvent } from "./types";

/* ------------------------------------------------------------------ *
 * 时区 / 日期格式化工具（浏览器 Intl 实现，无第三方依赖）
 * ------------------------------------------------------------------ */

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  } catch {
    return "Asia/Shanghai";
  }
}

/** 在指定 IANA 时区下解析某个时刻的本地墙钟字段 */
export function zonedParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = fmt.formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour,
    minute: Number(get("minute")),
    second: Number(get("second")),
  };
}

/** 指定时刻在某个时区的 UTC 偏移（分钟，东为正） */
export function timeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUTC - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** 解析 startAt/endAt：全天为 YYYY-MM-DD，其余为 ISO 8601 */
export function toDate(value: string): Date | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** 把事件开始时间转换为浏览器本地 Date */
export function eventStartDate(event: ParsedEvent): Date | null {
  return toDate(event.startAt);
}

export function eventEndDate(event: ParsedEvent): Date | null {
  if (event.endAt) return toDate(event.endAt);
  const start = eventStartDate(event);
  if (!start) return null;
  return new Date(start.getTime() + 60 * 60 * 1000);
}

/** 表格展示用：开始时间（本地时区，如 11/4 周三 14:00） */
export function formatEventTime(event: ParsedEvent): string {
  const d = toDate(event.startAt);
  if (!d) return event.startAt || "—";
  if (event.allDay || isDateOnly(event.startAt)) {
    const p = zonedParts(d, event.timeZone || browserTimeZone());
    return `${p.month}/${p.day} ${WEEKDAY_CN[new Date(p.year, p.month - 1, p.day).getDay()]} 全天`;
  }
  const p = zonedParts(d, event.timeZone || browserTimeZone());
  return `${p.month}/${p.day} ${WEEKDAY_CN[new Date(p.year, p.month - 1, p.day).getDay()]} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** 表格展示用：结束时间（同日只显示时间） */
export function formatEventEnd(event: ParsedEvent): string {
  const d = toDate(event.startAt);
  const e = eventEndDate(event);
  if (!d || !e) return "—";
  const tz = event.timeZone || browserTimeZone();
  if (event.allDay || isDateOnly(event.startAt)) {
    const p = zonedParts(e, tz);
    return `${p.month}/${p.day}`;
  }
  const sp = zonedParts(d, tz);
  const ep = zonedParts(e, tz);
  const sameDay =
    sp.year === ep.year && sp.month === ep.month && sp.day === ep.day;
  return sameDay ? `${pad(ep.hour)}:${pad(ep.minute)}` : `${ep.month}/${ep.day} ${pad(ep.hour)}:${pad(ep.minute)}`;
}

/** datetime-local 输入值（浏览器本地时间，YYYY-MM-DDTHH:mm） */
export function toDateTimeLocal(event: ParsedEvent): string {
  const d = toDate(event.startAt);
  if (!d) return "";
  const p = zonedParts(d, browserTimeZone());
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** 把 datetime-local 的本地时间转换为带偏移的 ISO 字符串 */
export function fromDateTimeLocal(value: string, timeZone = browserTimeZone()): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return `${value}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export function toDateInput(event: ParsedEvent): string {
  const d = toDate(event.startAt);
  if (!d) return "";
  const p = zonedParts(d, event.timeZone || browserTimeZone());
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** 提醒分钟 → 人话 */
export function formatReminder(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || minutes === 0) return "—";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes === 60) return "1 小时前";
  if (minutes % 1440 === 0) return `${minutes / 1440} 天前`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时前`;
  return `${minutes} 分钟前`;
}

/** 置信度：取关键字段最低分（0–1） */
export function minConfidence(event: ParsedEvent): number {
  const c = event.confidence;
  const values = [c.title, c.start, c.end, c.location, c.rrule].filter(
    (v) => typeof v === "number",
  );
  const min = Math.min(...values);
  return Number.isFinite(min) ? min : 0.5;
}

export function formatConfidence(event: ParsedEvent): string {
  const percent = Math.round(minConfidence(event) * 100);
  return event.needsConfirm ? `⚠ ${percent}%` : `${percent}%`;
}

/** 日期加法（天） */
export function addDays(date: Date, days: number): Date {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

/** YYYYMMDD（用于文件名） */
export function ymdCompact(date = new Date()): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

export function pad2(n: number): string {
  return pad(n);
}