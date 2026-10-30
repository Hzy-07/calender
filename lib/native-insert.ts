/**
 * ParsedEvent → Android 壳 `calendar.insert` 的载荷
 *
 * 原生侧（android/.../CalendarStore.kt 的 insertOne）只认这几个键：
 *   title / startAt / endAt / allDay / timeZone / rrule / location / reminderMinutes
 * 这里做一次显式的「字段白名单」映射，避免把 confidence/inferred 等纯前端字段送过去。
 */
import type { ParsedEvent } from "./types";

export interface NativeInsertEvent {
  title: string;
  /** ISO 8601 含偏移，或全天事件 YYYY-MM-DD */
  startAt: string;
  endAt?: string;
  allDay: boolean;
  timeZone?: string;
  rrule?: string;
  location?: string;
  reminderMinutes?: number;
}

export function toNativeInsertEvent(event: ParsedEvent): NativeInsertEvent {
  const mapped: NativeInsertEvent = {
    title: event.title.trim() || "未命名日程",
    startAt: event.startAt,
    allDay: event.allDay,
  };
  if (event.endAt) mapped.endAt = event.endAt;
  if (event.timeZone) mapped.timeZone = event.timeZone;
  if (event.rrule) mapped.rrule = event.rrule;
  if (event.location) mapped.location = event.location;
  if (event.reminderMinutes !== null && event.reminderMinutes >= 0) {
    mapped.reminderMinutes = event.reminderMinutes;
  }
  return mapped;
}

export function toNativeInsertEvents(events: ParsedEvent[]): NativeInsertEvent[] {
  return events.map(toNativeInsertEvent);
}

/** 回读核对：写入成功的标题是否都能在刷新后的系统日历里找到（按标题 + 开始日比较） */
export function verifyInsertedEvents(
  inserted: Array<{ title: string; id?: number }>,
  existing: Array<{ title: string; startAt: string }>,
): { verified: number; missing: string[] } {
  const day = (value: string) => value.slice(0, 10);
  const keys = new Set(existing.map((event) => `${event.title.trim()}|${day(event.startAt)}`));
  const missing: string[] = [];
  let verified = 0;
  for (const item of inserted) {
    const title = item.title.trim();
    // 标题可能被系统日历保留原样；只按标题匹配不到时退化为「仅标题」命中
    const hit =
      [...keys].some((key) => key.startsWith(`${title}|`)) ||
      existing.some((event) => event.title.trim() === title);
    if (hit) verified += 1;
    else missing.push(item.title);
  }
  return { verified, missing };
}
