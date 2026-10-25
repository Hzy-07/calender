import type { ParsedEvent } from "./types";
import { browserTimeZone, pad2 } from "./time";

/* ------------------------------------------------------------------ *
 * 未配置 Key 时的内置示例（1 条带重复 + 1 条普通），只读走通界面
 * ------------------------------------------------------------------ */

function isoWithOffset(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:00` +
    `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
  );
}

function nextWeekday(from: Date, weekday: number, hour: number, minute: number): Date {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), hour, minute, 0, 0);
  const delta = (weekday - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + delta);
  return d;
}

export function createSampleEvents(now = new Date()): ParsedEvent[] {
  const tz = browserTimeZone();
  const wed = nextWeekday(now, 3, 14, 0);
  const wedEnd = new Date(wed.getTime() + 100 * 60 * 1000);
  const fri = nextWeekday(now, 5, 23, 59);
  const friEnd = new Date(fri.getTime() + 60 * 60 * 1000);

  return [
    {
      id: "e1",
      title: "高等数学（第 3–10 周）",
      startAt: isoWithOffset(wed),
      endAt: isoWithOffset(wedEnd),
      allDay: false,
      timeZone: tz,
      location: "教学楼 A301",
      locationMapUrl: null,
      reminderMinutes: 15,
      rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=8",
      rruleInferred: false,
      confidence: { title: 0.97, start: 0.96, end: 0.9, location: 0.88, rrule: 0.92 },
      inferred: { start: false, end: true, location: false, rrule: false },
      imageIndex: 0,
      needsConfirm: false,
      defaultChecked: true,
      sourceText: "第 3–10 周 每周三 14:00–15:40 高等数学 教学楼 A301",
    },
    {
      id: "e2",
      title: "提交实验报告",
      startAt: isoWithOffset(fri),
      endAt: isoWithOffset(friEnd),
      allDay: false,
      timeZone: tz,
      location: null,
      locationMapUrl: null,
      reminderMinutes: 1440,
      rrule: null,
      rruleInferred: false,
      confidence: { title: 0.95, start: 0.82, end: 0.5, location: 0.5, rrule: 0.5 },
      inferred: { start: true, end: true, location: false, rrule: false },
      imageIndex: 0,
      needsConfirm: false,
      defaultChecked: true,
      sourceText: "本周五前提交实验报告",
    },
  ];
}