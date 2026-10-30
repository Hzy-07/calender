import type { ExistingEvent, ParsedEvent } from "./types";
import { browserTimeZone, eventEndDate, eventStartDate, isDateOnly, toDate, zonedParts } from "./time";

/**
 * 把某个时刻换算成「事件时区下的墙钟 Date」：
 * 返回值的本地字段（getHours 等）就是该时区看到的年月日时分，与运行环境时区无关。
 * 这样预览网格（startOfDay / laid out by hour）天然按事件时区排布，
 * 不会出现「表格显示 14:00、日历显示 06:00」这种差 8 小时的问题。
 */
export function zonedWallClock(value: string, timeZone?: string | null): Date | null {
  const base = toDate(value);
  if (!base || !timeZone || isDateOnly(value)) return base;
  const parts = zonedParts(base, timeZone);
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/* ------------------------------------------------------------------ *
 * 日历预览的纯计算：月视图 / 3 日 / 日视图的取格与时间轴布局
 * 与渲染完全解耦，便于单测（faketime 固定用本地时区日期）
 * ------------------------------------------------------------------ */

/** 视图里展示的一条日程 */
export interface PreviewEvent {
  id: string;
  title: string;
  /** 事件时区下的「墙钟」Date：本地字段即该时区的年月日时分（见 zonedWallClock） */
  start: Date;
  end: Date;
  allDay: boolean;
  /** 来源标记：解析结果 / 系统日历 / .ics 快照 */
  origin: "parsed" | "system" | "snapshot";
  location?: string | null;
  colorIndex?: number;
  /** 事件时区（IANA）；展示用，预览按它换算时间 */
  timeZone?: string | null;
}

export type CalendarView = "month" | "3day" | "day";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addCalendarDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** 周日为一周第一天（与 Google 日历默认一致） */
export function startOfWeek(date: Date): Date {
  const day = startOfDay(date);
  return addCalendarDays(day, -day.getDay());
}

export function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

/** 月视图固定 6 行 × 7 列，首行补齐到周日 */
export function monthMatrix(cursor: Date): Date[][] {
  const first = startOfWeek(startOfMonth(cursor));
  const weeks: Date[][] = [];
  for (let week = 0; week < 6; week += 1) {
    const row: Date[] = [];
    for (let day = 0; day < 7; day += 1) {
      row.push(addCalendarDays(first, week * 7 + day));
    }
    weeks.push(row);
  }
  return weeks;
}

/** 3 日视图：cursor 当天 + 后两天 */
export function threeDayRange(cursor: Date): Date[] {
  const first = startOfDay(cursor);
  return [0, 1, 2].map((offset) => addCalendarDays(first, offset));
}

export function dayRange(cursor: Date): Date[] {
  return [startOfDay(cursor)];
}

export function activeDays(view: CalendarView, cursor: Date): Date[] {
  if (view === "month") return monthMatrix(cursor).flat();
  if (view === "3day") return threeDayRange(cursor);
  return dayRange(cursor);
}

/** 事件是否与某天相交（含全天事件与跨天事件） */
export function eventTouchesDay(event: PreviewEvent, day: Date): boolean {
  const dayStart = startOfDay(day).getTime();
  const dayEnd = dayStart + MS_PER_DAY;
  const start = startOfDay(event.start).getTime();
  // 结束时间按「最后一刻所属的日期」处理；无结束时间视作当天
  const endBase = event.end.getTime() > event.start.getTime() ? event.end : event.start;
  const end = startOfDay(endBase).getTime() + MS_PER_DAY;
  return start < dayEnd && end > dayStart;
}

export function eventsOfDay(events: PreviewEvent[], day: Date): PreviewEvent[] {
  return events
    .filter((event) => eventTouchesDay(event, day))
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.start.getTime() - b.start.getTime();
    });
}

export interface TimedLayout {
  event: PreviewEvent;
  /** 0–1 的相对顶部位置（一天按 24h 计） */
  top: number;
  /** 0–1 的相对高度 */
  height: number;
  /** 并列第几列 */
  column: number;
  /** 当天并列总列数 */
  columns: number;
}

/**
 * 时间轴布局：把一天内的定时事件换算成相对位置，并对重叠事件分列。
 * 全天事件由调用方单独渲染（不进时间轴）。
 */
export function layoutTimedEvents(events: PreviewEvent[], day: Date): TimedLayout[] {
  const dayStartMs = startOfDay(day).getTime();
  const dayEndMs = dayStartMs + MS_PER_DAY;
  const timed = events
    .filter((event) => !event.allDay && eventTouchesDay(event, day))
    .map((event) => {
      const startMs = Math.max(event.start.getTime(), dayStartMs);
      const endMs = Math.min(
        Math.max(event.end.getTime(), event.start.getTime() + 15 * 60 * 1000),
        dayEndMs,
      );
      return { event, startMs, endMs };
    })
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  const layouts: TimedLayout[] = [];
  // 逐个事件找「不与已占用列重叠」的最小列号；同一重叠簇内列数统一
  let cluster: { startMs: number; endMs: number; items: TimedLayout[] } | null = null;

  const closeCluster = () => {
    if (!cluster) return;
    const columnCount = Math.max(...cluster.items.map((item) => item.column)) + 1;
    cluster.items.forEach((item) => {
      item.columns = columnCount;
    });
    cluster = null;
  };

  for (const item of timed) {
    if (cluster && item.startMs >= cluster.endMs) closeCluster();
    if (!cluster) cluster = { startMs: item.startMs, endMs: item.endMs, items: [] };
    cluster.endMs = Math.max(cluster.endMs, item.endMs);

    const used = new Set(cluster.items.map((entry) => entry.column));
    let column = 0;
    while (used.has(column)) column += 1;

    const layout: TimedLayout = {
      event: item.event,
      top: (item.startMs - dayStartMs) / MS_PER_DAY,
      height: (item.endMs - item.startMs) / MS_PER_DAY,
      column,
      columns: 1,
    };
    cluster.items.push(layout);
    layouts.push(layout);
  }
  closeCluster();
  return layouts;
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function weekdayLabels(): string[] {
  return [...WEEKDAY_LABELS];
}

export function formatMonthTitle(cursor: Date): string {
  return `${cursor.getFullYear()} 年 ${cursor.getMonth() + 1} 月`;
}

export function formatDayTitle(cursor: Date): string {
  return `${cursor.getFullYear()} 年 ${cursor.getMonth() + 1} 月 ${cursor.getDate()} 日 ${
    WEEKDAY_LABELS[cursor.getDay()]
  }`;
}

/** 事件的「日期 + 时间段」文案，例如 `11/4 周三 14:00–15:40`；全天事件只给日期 */
export function formatEventRange(event: PreviewEvent): string {
  const start = event.start;
  const day = `${start.getMonth() + 1}/${start.getDate()} ${WEEKDAY_LABELS[start.getDay()]}`;
  if (event.allDay) return `${day} · 全天`;
  const pad = (value: number) => String(value).padStart(2, "0");
  const from = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
  const to = `${pad(event.end.getHours())}:${pad(event.end.getMinutes())}`;
  const sameDay =
    start.getFullYear() === event.end.getFullYear() &&
    start.getMonth() === event.end.getMonth() &&
    start.getDate() === event.end.getDate();
  if (sameDay) return `${day} ${from}–${to}`;
  return `${day} ${from} – ${event.end.getMonth() + 1}/${event.end.getDate()} ${to}`;
}

/** 引用到对话时的完整描述：标题 + 时间 + 地点，模型据此改期/改地点 */
export function describeEventForChat(event: PreviewEvent): string {
  const parts = [`「${event.title}」`, formatEventRange(event)];
  if (event.location) parts.push(`地点：${event.location}`);
  return parts.join("，");
}

export function formatRangeTitle(view: CalendarView, cursor: Date): string {
  if (view === "month") return formatMonthTitle(cursor);
  if (view === "day") return formatDayTitle(cursor);
  const days = threeDayRange(cursor);
  const first = days[0];
  const last = days[days.length - 1];
  if (first.getMonth() === last.getMonth()) {
    return `${first.getFullYear()} 年 ${first.getMonth() + 1} 月 ${first.getDate()}–${last.getDate()} 日`;
  }
  return `${first.getMonth() + 1} 月 ${first.getDate()} 日 – ${last.getMonth() + 1} 月 ${last.getDate()} 日`;
}

/** 把解析出来的日程转成预览事件（时间非法则丢弃）；idPrefix 用于区分不同消息里的 e1/e2 */
export function previewEventsFromParsed(
  events: ParsedEvent[],
  origin: PreviewEvent["origin"] = "parsed",
  idPrefix = "",
): PreviewEvent[] {
  const result: PreviewEvent[] = [];
  for (const event of events) {
    const timeZone = event.timeZone || browserTimeZone();
    // 按事件时区换算，避免设备时区与事件时区不同时显示错位
    const start = event.allDay
      ? eventStartDate(event)
      : zonedWallClock(event.startAt, timeZone);
    if (!start) continue;
    const rawEnd = eventEndDate(event);
    const end = event.allDay
      ? (rawEnd ?? new Date(start.getTime() + 24 * 60 * 60 * 1000))
      : (zonedWallClock(event.endAt ?? "", timeZone) ?? new Date(start.getTime() + 60 * 60 * 1000));
    result.push({
      id: `${origin}:${idPrefix}${event.id}`,
      title: event.title,
      start,
      end,
      allDay: event.allDay,
      origin,
      location: event.location,
      timeZone,
    });
  }
  return result;
}

/** 把「已存在事件」（系统日历 / .ics 快照）转成预览事件 */
export function previewEventsFromExisting(
  events: ExistingEvent[],
  origin: PreviewEvent["origin"],
): PreviewEvent[] {
  const result: PreviewEvent[] = [];
  for (const event of events) {
    const timeZone = event.timeZone || browserTimeZone();
    const start = event.allDay ? toDate(event.startAt) : zonedWallClock(event.startAt, timeZone);
    if (!start) continue;
    const rawEnd = toDate(event.endAt ?? "");
    const end = event.allDay
      ? (rawEnd ?? new Date(start.getTime() + 24 * 60 * 60 * 1000))
      : (zonedWallClock(event.endAt ?? "", timeZone) ?? new Date(start.getTime() + 60 * 60 * 1000));
    result.push({
      id: `${origin}:${event.uid}`,
      title: event.title,
      start,
      end,
      allDay: event.allDay,
      origin,
      location: event.location ?? null,
      timeZone,
    });
  }
  return result;
}
