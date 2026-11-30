/* ------------------------------------------------------------------ *
 * 读日历后的重复判定（纯函数，无第三方依赖）
 *
 * 判定策略：
 *   1. 标题归一化后比较相似度（归一化 + 包含 + 字符二元组 Dice 系数）
 *   2. 开始时间：普通事件用分钟容差，全天事件比自然日，重复事件落在发生序列上
 *   3. 同一 parsed event 只保留得分最高的一条 existing
 * ------------------------------------------------------------------ */

import type {
  DuplicateReason,
  DuplicateRef,
  ExistingEvent,
  ParsedEvent,
} from "./types";
import { toDate } from "./time";

/* ------------------------------------------------------------------ *
 * 公共类型
 * ------------------------------------------------------------------ */

export interface DedupeOptions {
  /** 标题相似度阈值，默认 0.86 */
  titleThreshold?: number;
  /** 开始时间容差（分钟），默认 5 */
  startToleranceMinutes?: number;
  /** 只与开始时间相差 ≤ windowDays 的现有事件比对（有 RRULE 的不受此限），默认 30 */
  windowDays?: number;
}

export interface DuplicateMatch {
  /** ParsedEvent.id */
  eventId: string;
  existing: ExistingEvent;
  /** 0–1 */
  score: number;
  reason: DuplicateReason;
}

export interface ConflictPair {
  aId: string;
  bId: string;
  overlapMinutes: number;
}

const DEFAULT_TITLE_THRESHOLD = 0.86;
const DEFAULT_START_TOLERANCE_MINUTES = 5;
const DEFAULT_WINDOW_DAYS = 30;
const DEFAULT_MIN_OVERLAP_MINUTES = 1;

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** RRULE 展开的最大发生次数（含起点） */
const MAX_OCCURRENCES = 500;
/** RRULE 展开的硬循环上限，避免非法规则导致死循环 */
const MAX_ITERATIONS = 20000;

/* ------------------------------------------------------------------ *
 * 标题归一化 / 相似度
 * ------------------------------------------------------------------ */

/**
 * 归一化标题：NFKC → 小写 → 去掉全部空白与标点（中英文标点、括号、引号、破折号等）。
 * @param title 原始标题；空串或非字符串输入按空串处理
 */
export function normalizeTitle(title: string): string {
  if (!title) return "";
  return String(title)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "")
    .trim();
}

/** 字符二元组集合（按码点切分，兼容中文与 emoji） */
function bigrams(text: string): Set<string> {
  const chars = Array.from(text);
  const set = new Set<string>();
  for (let i = 0; i + 1 < chars.length; i += 1) {
    set.add(chars[i] + chars[i + 1]);
  }
  return set;
}

/**
 * 标题相似度（0–1）：归一化后相等为 1；一方包含另一方且较短者 ≥3 字为 0.9；
 * 否则用字符二元组集合的 Dice 系数。
 * @param a 标题 A
 * @param b 标题 B
 */
export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const la = Array.from(na).length;
  const lb = Array.from(nb).length;
  const shorter = Math.min(la, lb);
  // 单字标题：只有完全相同才算相似
  if (shorter < 2) return 0;
  if ((na.includes(nb) || nb.includes(na)) && shorter >= 3) return 0.9;
  const setA = bigrams(na);
  const setB = bigrams(nb);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  return (2 * intersection) / (setA.size + setB.size);
}

/* ------------------------------------------------------------------ *
 * RRULE 解析与展开
 * ------------------------------------------------------------------ */

type Frequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

interface ParsedRrule {
  freq: Frequency;
  interval: number;
  /** 0=周日 … 6=周六；±n 前缀（如 2MO）只取星期，序号忽略 */
  byday: number[];
  count: number | null;
  until: Date | null;
}

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** 解析 UNTIL：支持 YYYYMMDD、YYYYMMDDTHHMMSSZ（UTC）与 YYYYMMDDTHHMMSS（本地） */
function parseUntil(value: string | undefined): Date | null {
  if (!value) return null;
  const text = value.trim().toUpperCase();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (m) {
    // 只给日期：按当天结束时刻
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999);
  }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(text);
  if (m) {
    return new Date(
      Date.UTC(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6]),
      ),
    );
  }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(text);
  if (m) {
    return new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6]),
    );
  }
  return null;
}

/** 解析 RRULE 字符串；不支持的 FREQ 或缺 FREQ 返回 null */
function parseRrule(input: string | null | undefined): ParsedRrule | null {
  if (!input) return null;
  const text = input.trim();
  if (!text) return null;
  const parts = new Map<string, string>();
  for (const chunk of text.split(";")) {
    const idx = chunk.indexOf("=");
    if (idx <= 0) continue;
    parts.set(chunk.slice(0, idx).trim().toUpperCase(), chunk.slice(idx + 1).trim());
  }
  const freqRaw = (parts.get("FREQ") ?? "").toUpperCase();
  if (
    freqRaw !== "DAILY" &&
    freqRaw !== "WEEKLY" &&
    freqRaw !== "MONTHLY" &&
    freqRaw !== "YEARLY"
  ) {
    return null;
  }
  const intervalRaw = Number.parseInt(parts.get("INTERVAL") ?? "1", 10);
  const interval =
    Number.isFinite(intervalRaw) && intervalRaw > 0 ? intervalRaw : 1;

  const byday: number[] = [];
  const bydayRaw = parts.get("BYDAY");
  if (bydayRaw) {
    for (const token of bydayRaw.toUpperCase().split(",")) {
      // 允许 ±n 前缀（如 2MO / -1FR）：取最后两个字母
      const code = token.trim().slice(-2);
      const idx = WEEKDAY_CODES.indexOf(code);
      if (idx >= 0 && !byday.includes(idx)) byday.push(idx);
    }
  }

  const countRaw = Number.parseInt(parts.get("COUNT") ?? "", 10);
  const count = Number.isFinite(countRaw) && countRaw > 0 ? countRaw : null;

  return {
    freq: freqRaw,
    interval,
    byday,
    count,
    until: parseUntil(parts.get("UNTIL")),
  };
}

/**
 * 从 start 起展开发生时刻，最多 MAX_OCCURRENCES 次，且不超过 hardStop；
 * 遵守 COUNT（含起点）与 UNTIL 边界。
 */
function collectOccurrences(
  start: Date,
  rule: ParsedRrule,
  hardStop: number,
): Date[] {
  const out: Date[] = [];
  let stopped = false;
  let iterations = 0;

  const startYear = start.getFullYear();
  const startMonth = start.getMonth();
  const startDay = start.getDate();
  const hour = start.getHours();
  const minute = start.getMinutes();
  const second = start.getSeconds();
  const ms = start.getMilliseconds();

  const push = (candidate: Date): void => {
    if (rule.until && candidate.getTime() > rule.until.getTime()) {
      stopped = true;
      return;
    }
    if (candidate.getTime() > hardStop) {
      stopped = true;
      return;
    }
    out.push(candidate);
    if (rule.count !== null && out.length >= rule.count) stopped = true;
    if (out.length >= MAX_OCCURRENCES) stopped = true;
  };

  if (rule.freq === "DAILY" || rule.freq === "WEEKLY") {
    const weeklyDays =
      rule.byday.length > 0 ? rule.byday : [start.getDay()];
    for (let offset = 0; !stopped; offset += 1) {
      iterations += 1;
      if (iterations > MAX_ITERATIONS) break;
      const candidate = new Date(
        startYear,
        startMonth,
        startDay + offset,
        hour,
        minute,
        second,
        ms,
      );
      if (candidate.getTime() > hardStop) break;
      const weekday = candidate.getDay();
      if (rule.freq === "DAILY") {
        // 近似：DAILY+BYDAY 时先按星期过滤，INTERVAL 仍按自然日计算
        const weekdayOk =
          rule.byday.length === 0 || rule.byday.includes(weekday);
        const intervalOk = rule.byday.length > 0 || offset % rule.interval === 0;
        if (weekdayOk && intervalOk) push(candidate);
      } else {
        const weekIndex = Math.floor(offset / 7);
        const weekdayOk = weeklyDays.includes(weekday);
        if (weekdayOk && weekIndex % rule.interval === 0) push(candidate);
      }
    }
    return out;
  }

  if (rule.freq === "MONTHLY") {
    for (let step = 0; !stopped; step += 1) {
      iterations += 1;
      if (iterations > MAX_ITERATIONS) break;
      const monthDate = new Date(startYear, startMonth + step * rule.interval, 1);
      if (monthDate.getTime() > hardStop) break;
      const year = monthDate.getFullYear();
      const month = monthDate.getMonth();
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      if (rule.byday.length > 0) {
        // 近似：月内所有匹配星期的日子（忽略 2MO / -1FR 的序号语义）
        for (let day = 1; day <= daysInMonth && !stopped; day += 1) {
          const candidate = new Date(year, month, day, hour, minute, second, ms);
          if (rule.byday.includes(candidate.getDay())) push(candidate);
        }
      } else if (startDay <= daysInMonth) {
        push(new Date(year, month, startDay, hour, minute, second, ms));
      }
    }
    return out;
  }

  // YEARLY
  for (let step = 0; !stopped; step += 1) {
    iterations += 1;
    if (iterations > MAX_ITERATIONS) break;
    const year = startYear + step * rule.interval;
    const yearStart = new Date(year, startMonth, 1, hour, minute, second, ms);
    if (yearStart.getTime() > hardStop) break;
    if (rule.byday.length > 0) {
      const daysInMonth = new Date(year, startMonth + 1, 0).getDate();
      for (let day = 1; day <= daysInMonth && !stopped; day += 1) {
        const candidate = new Date(
          year,
          startMonth,
          day,
          hour,
          minute,
          second,
          ms,
        );
        if (rule.byday.includes(candidate.getDay())) push(candidate);
      }
    } else {
      const daysInMonth = new Date(year, startMonth + 1, 0).getDate();
      if (startDay <= daysInMonth) {
        push(new Date(year, startMonth, startDay, hour, minute, second, ms));
      }
    }
  }
  return out;
}

/** 判断某个时刻是否落在「起点 + RRULE」展开出的发生序列上 */
function occurrenceHit(
  start: Date,
  rrule: string | null | undefined,
  at: Date,
  toleranceMinutes: number,
): boolean {
  const rule = parseRrule(rrule);
  if (!rule) return false;
  if (at.getTime() < start.getTime()) return false;
  const toleranceMs = Math.max(0, toleranceMinutes) * MINUTE_MS;
  const occurrences = collectOccurrences(
    start,
    rule,
    at.getTime() + toleranceMs,
  );
  return occurrences.some(
    (occ) => Math.abs(occ.getTime() - at.getTime()) <= toleranceMs,
  );
}

/**
 * 判断某个时刻是否落在该重复事件的一次发生上（含 COUNT/UNTIL 边界）。
 * 比较的是完整时刻（含时分），不是只比日期。
 * @param existing 已存在的日历事件
 * @param at 待判断的时刻
 * @param toleranceMinutes 时间容差（分钟），默认 5
 */
export function matchesRecurringOccurrence(
  existing: ExistingEvent,
  at: Date,
  toleranceMinutes = DEFAULT_START_TOLERANCE_MINUTES,
): boolean {
  const start = toDate(existing.startAt);
  if (!start) return false;
  return occurrenceHit(start, existing.rrule, at, toleranceMinutes);
}

/* ------------------------------------------------------------------ *
 * 重复判定
 * ------------------------------------------------------------------ */

function hasRrule(event: { rrule?: string | null }): boolean {
  return typeof event.rrule === "string" && event.rrule.trim() !== "";
}

function sameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function resolveOptions(opts: DedupeOptions | undefined) {
  const titleThreshold =
    typeof opts?.titleThreshold === "number" && Number.isFinite(opts.titleThreshold)
      ? opts.titleThreshold
      : DEFAULT_TITLE_THRESHOLD;
  const startToleranceMinutes =
    typeof opts?.startToleranceMinutes === "number" &&
    Number.isFinite(opts.startToleranceMinutes)
      ? opts.startToleranceMinutes
      : DEFAULT_START_TOLERANCE_MINUTES;
  const windowDays =
    typeof opts?.windowDays === "number" && Number.isFinite(opts.windowDays)
      ? opts.windowDays
      : DEFAULT_WINDOW_DAYS;
  return { titleThreshold, startToleranceMinutes, windowDays };
}

/**
 * 找出每条解析结果与已有日历事件的重复关系（同一事件只保留得分最高的一条）。
 * @param events 本次解析出的日程
 * @param existing 已存在的日历事件
 * @param opts 阈值 / 容差 / 时间窗口
 */
export function findDuplicates(
  events: ParsedEvent[],
  existing: ExistingEvent[],
  opts?: DedupeOptions,
): DuplicateMatch[] {
  const { titleThreshold, startToleranceMinutes, windowDays } =
    resolveOptions(opts);
  const windowMs = windowDays * DAY_MS;
  const toleranceMs = startToleranceMinutes * MINUTE_MS;
  const best = new Map<string, DuplicateMatch>();

  for (const parsed of events) {
    const parsedStart = toDate(parsed.startAt);
    if (!parsedStart) continue;

    for (const candidate of existing) {
      const existingStart = toDate(candidate.startAt);
      if (!existingStart) continue;

      // 时间窗口：没有 RRULE 的 existing 只在窗口内比对
      if (
        !hasRrule(candidate) &&
        Math.abs(parsedStart.getTime() - existingStart.getTime()) > windowMs
      ) {
        continue;
      }

      // 全天与定时事件不互相判重
      if (parsed.allDay !== candidate.allDay) continue;

      const similarity = titleSimilarity(parsed.title, candidate.title);
      let reason: DuplicateReason | null = null;

      if (parsed.allDay && candidate.allDay) {
        // 双方全天：比自然日
        if (sameCalendarDay(parsedStart, existingStart) && similarity >= titleThreshold) {
          reason = "title+start";
        }
      } else if (hasRrule(candidate)) {
        if (
          occurrenceHit(
            existingStart,
            candidate.rrule,
            parsedStart,
            startToleranceMinutes,
          ) &&
          similarity >= titleThreshold
        ) {
          reason = "recurring";
        }
      } else if (hasRrule(parsed)) {
        // existing 是单条、parsed 是序列：existing.startAt 落在 parsed 的一次发生上
        if (
          occurrenceHit(
            parsedStart,
            parsed.rrule,
            existingStart,
            startToleranceMinutes,
          ) &&
          similarity >= titleThreshold
        ) {
          reason = "recurring";
        }
      } else if (
        Math.abs(parsedStart.getTime() - existingStart.getTime()) <= toleranceMs &&
        similarity >= titleThreshold
      ) {
        reason = "title+start";
      }

      if (!reason) continue;

      const current = best.get(parsed.id);
      if (!current || similarity > current.score) {
        best.set(parsed.id, {
          eventId: parsed.id,
          existing: candidate,
          score: similarity,
          reason,
        });
      }
    }
  }

  return Array.from(best.values());
}

/**
 * 给解析结果打上重复标记：不修改入参，返回新数组。
 * 命中项 duplicateOf 有值、defaultChecked=false、needsConfirm=true；未命中项为浅拷贝。
 * @param events 本次解析出的日程
 * @param existing 已存在的日历事件
 * @param opts 阈值 / 容差 / 时间窗口
 */
export function markDuplicates(
  events: ParsedEvent[],
  existing: ExistingEvent[],
  opts?: DedupeOptions,
): { events: ParsedEvent[]; duplicates: DuplicateMatch[] } {
  const duplicates = findDuplicates(events, existing, opts);
  const byId = new Map<string, DuplicateMatch>();
  for (const match of duplicates) byId.set(match.eventId, match);

  const marked = events.map((event) => {
    const match = byId.get(event.id);
    if (!match) {
      return { ...event };
    }
    const duplicateOf: DuplicateRef = {
      existingUid: match.existing.uid,
      title: match.existing.title,
      startAt: match.existing.startAt,
      score: match.score,
      reason: match.reason,
    };
    return {
      ...event,
      duplicateOf,
      defaultChecked: false,
      needsConfirm: true,
    };
  });

  return { events: marked, duplicates };
}

/* ------------------------------------------------------------------ *
 * 内部冲突
 * ------------------------------------------------------------------ */

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * 跨消息冲突：本次解析的每个事件，与更早消息里的事件比较时间重叠。
 * 与 `findInternalConflicts` 的区别：结果按「当前事件」聚合，只给出重叠最长的那条，
 * 便于在界面上写成「与「XX」时间重叠 N 分钟」。
 * 全天事件不参与（和批内冲突保持一致）。
 */
export interface PriorConflictHit {
  eventId: string;
  otherTitle: string;
  otherStartAt: string;
  overlapMinutes: number;
}

export function findConflictsWithPrior(
  events: ParsedEvent[],
  prior: ParsedEvent[],
  opts?: { minOverlapMinutes?: number },
): PriorConflictHit[] {
  const minOverlap =
    typeof opts?.minOverlapMinutes === "number" && Number.isFinite(opts.minOverlapMinutes)
      ? opts.minOverlapMinutes
      : DEFAULT_MIN_OVERLAP_MINUTES;

  interface Span {
    event: ParsedEvent;
    start: number;
    end: number;
  }

  const toSpan = (event: ParsedEvent): Span | null => {
    if (event.allDay) return null;
    const start = toDate(event.startAt);
    if (!start) return null;
    const startMs = start.getTime();
    const end = event.endAt ? toDate(event.endAt) : null;
    return { event, start: startMs, end: end ? end.getTime() : startMs + 60 * MINUTE_MS };
  };

  const priorSpans = prior.map(toSpan).filter((span): span is Span => Boolean(span));
  const best = new Map<string, PriorConflictHit>();

  for (const event of events) {
    const span = toSpan(event);
    if (!span) continue;
    for (const other of priorSpans) {
      const overlapMs = Math.min(span.end, other.end) - Math.max(span.start, other.start);
      if (overlapMs <= 0) continue;
      if (!(overlapMs / MINUTE_MS > minOverlap)) continue;
      const overlapMinutes = Math.round(overlapMs / MINUTE_MS);
      const current = best.get(event.id);
      if (current && current.overlapMinutes >= overlapMinutes) continue;
      best.set(event.id, {
        eventId: event.id,
        otherTitle: other.event.title || "未命名日程",
        otherStartAt: other.event.startAt,
        overlapMinutes,
      });
    }
  }

  return [...best.values()].sort((a, b) => b.overlapMinutes - a.overlapMinutes);
}

/**
 * 找出同一批解析结果内部互相重叠的定时事件对（不含全天事件）。
 * 重叠时长 > minOverlapMinutes 才输出；aId < bId，结果按 aId、bId 排序。
 * @param events 待检查的日程
 * @param opts.minOverlapMinutes 最小重叠分钟，默认 1
 */
export function findInternalConflicts(
  events: ParsedEvent[],
  opts?: { minOverlapMinutes?: number },
): ConflictPair[] {
  const minOverlap =
    typeof opts?.minOverlapMinutes === "number" &&
    Number.isFinite(opts.minOverlapMinutes)
      ? opts.minOverlapMinutes
      : DEFAULT_MIN_OVERLAP_MINUTES;

  interface Span {
    id: string;
    start: number;
    end: number;
  }

  const spans: Span[] = [];
  for (const event of events) {
    if (event.allDay) continue;
    const start = toDate(event.startAt);
    if (!start) continue;
    const startMs = start.getTime();
    let endMs: number;
    if (event.endAt) {
      const end = toDate(event.endAt);
      endMs = end ? end.getTime() : startMs + 60 * MINUTE_MS;
    } else {
      endMs = startMs + 60 * MINUTE_MS;
    }
    spans.push({ id: event.id, start: startMs, end: endMs });
  }

  const seen = new Set<string>();
  const pairs: ConflictPair[] = [];
  for (let i = 0; i < spans.length; i += 1) {
    for (let j = i + 1; j < spans.length; j += 1) {
      const left = spans[i];
      const right = spans[j];
      const overlapMs =
        Math.min(left.end, right.end) - Math.max(left.start, right.start);
      if (overlapMs <= 0) continue;
      const overlapMinutes = Math.round(overlapMs / MINUTE_MS);
      if (!(overlapMs / MINUTE_MS > minOverlap)) continue;
      const [aId, bId] =
        compareIds(left.id, right.id) <= 0
          ? [left.id, right.id]
          : [right.id, left.id];
      const key = `${aId}\u0000${bId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ aId, bId, overlapMinutes });
    }
  }

  pairs.sort((x, y) => {
    const byA = compareIds(x.aId, y.aId);
    return byA !== 0 ? byA : compareIds(x.bId, y.bId);
  });
  return pairs;
}
