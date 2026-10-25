/**
 * RRULE 解析与人话展示
 * 规格：docs/parsing-contract.md 第 4 节「重复规则」
 *
 * 实现约定：
 * - 不做 RRULE 展开（由系统日历展开），只做人话描述与基础语法校验；
 * - 无法标准化/无法识别的规则回退原文，绝不丢信息；
 * - 无第三方依赖，纯字符串 + Intl。
 */
import type { ParsedEvent } from "./types";
import { browserTimeZone, isDateOnly, toDate, zonedParts } from "./time";

const FREQS = new Set([
  "SECONDLY",
  "MINUTELY",
  "HOURLY",
  "DAILY",
  "WEEKLY",
  "MONTHLY",
  "YEARLY",
]);

/** RRULE 的 BYDAY 两字母代号（周日在前，与 Date#getDay 对齐） */
const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

const WEEKDAY_CN: Record<string, string> = {
  SU: "周日",
  MO: "周一",
  TU: "周二",
  WE: "周三",
  TH: "周四",
  FR: "周五",
  SA: "周六",
};

/** 工作日集合（BYDAY=MO,TU,WE,TH,FR）→「每工作日」 */
const WORKDAYS = new Set(["MO", "TU", "WE", "TH", "FR"]);

interface ParsedRule {
  freq: string;
  interval: number;
  count: number | null;
  until: string | null;
  /** 原始 BYDAY 代号（含可能的序数前缀，如 2TU） */
  byday: string[] | null;
  bymonthday: number[] | null;
  bymonth: number[] | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseIntToken(value: string | undefined): number | null {
  if (value === undefined) return null;
  if (!/^[+-]?\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parsePositiveInt(value: string | undefined): number | null {
  const n = parseIntToken(value);
  return n !== null && n > 0 ? n : null;
}

function parseIntList(value: string | undefined): number[] | null {
  if (value === undefined) return null;
  const parts = value.split(",").filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  const nums: number[] = [];
  for (const part of parts) {
    const n = parseIntToken(part);
    if (n === null) return null;
    nums.push(n);
  }
  return nums;
}

/** 解析 RRULE；语法不合法或 FREQ 非法时返回 null（用于人话回退/校验） */
function parseRrule(rrule: string): ParsedRule | null {
  const trimmed = rrule.trim();
  if (!trimmed) return null;
  const segments = trimmed.split(";").filter((s) => s.length > 0);
  if (segments.length === 0) return null;

  const map = new Map<string, string>();
  for (const segment of segments) {
    const eq = segment.indexOf("=");
    if (eq <= 0 || eq === segment.length - 1) return null;
    const key = segment.slice(0, eq).trim().toUpperCase();
    const value = segment.slice(eq + 1).trim();
    if (!/^[A-Z]+$/.test(key)) return null;
    if (!value) return null;
    if (/[\r\n\x00-\x1f\x7f]/.test(value)) return null;
    map.set(key, value);
  }

  const freq = map.get("FREQ")?.toUpperCase();
  if (!freq || !FREQS.has(freq)) return null;

  let interval = 1;
  if (map.has("INTERVAL")) {
    const parsed = parsePositiveInt(map.get("INTERVAL"));
    if (parsed === null) return null;
    interval = parsed;
  }

  let count: number | null = null;
  if (map.has("COUNT")) {
    const parsed = parsePositiveInt(map.get("COUNT"));
    if (parsed === null) return null;
    count = parsed;
  }

  let byday: string[] | null = null;
  if (map.has("BYDAY")) {
    const tokens = (map.get("BYDAY") ?? "").split(",").filter((t) => t.length > 0);
    if (tokens.length === 0) return null;
    byday = tokens.map((t) => t.toUpperCase());
  }

  const bymonthday = parseIntList(map.get("BYMONTHDAY"));
  if (map.has("BYMONTHDAY") && bymonthday === null) return null;
  const bymonth = parseIntList(map.get("BYMONTH"));
  if (map.has("BYMONTH") && bymonth === null) return null;

  return {
    freq,
    interval,
    count,
    until: map.get("UNTIL")?.toUpperCase() ?? null,
    byday,
    bymonthday,
    bymonth,
  };
}

/** 去掉序数前缀后的 BYDAY 代号；含序数（如 2TU）时返回 null（人话回退原文） */
function bydayCodes(rule: ParsedRule): string[] | null {
  if (!rule.byday) return null;
  const codes: string[] = [];
  for (const token of rule.byday) {
    if (!/^(SU|MO|TU|WE|TH|FR|SA)$/.test(token)) return null;
    codes.push(token);
  }
  return codes;
}

function isWorkdaySet(codes: string[]): boolean {
  if (codes.length !== WORKDAYS.size) return false;
  const set = new Set(codes);
  if (set.size !== WORKDAYS.size) return false;
  for (const day of WORKDAYS) {
    if (!set.has(day)) return false;
  }
  return true;
}

function weekdayName(code: string): string {
  return WEEKDAY_CN[code] ?? code;
}

/** YYYYMMDD[THHMMSS[Z]] 或 YYYY-MM-DD… → M/D（无法解析返回 null） */
function formatUntil(until: string): string | null {
  const compact = /^(\d{4})(\d{2})(\d{2})/.exec(until);
  if (compact) return `${Number(compact[2])}/${Number(compact[3])}`;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(until);
  if (iso) return `${Number(iso[2])}/${Number(iso[3])}`;
  return null;
}

function suffixFragments(rule: ParsedRule): string[] {
  const fragments: string[] = [];
  if (rule.count !== null) fragments.push(`共 ${rule.count} 次`);
  if (rule.until) {
    const until = formatUntil(rule.until);
    if (until) fragments.push(`直到 ${until}`);
  }
  return fragments;
}

/**
 * 频率核心描述。
 * @param start 事件开始时间（用于补全「每周三」的星期、「每月 15 日」的日）；
 *              为 null 时只输出能由规则本身确定的部分。
 */
function frequencyCore(
  rule: ParsedRule,
  start: Date | null,
  timeZone: string,
): string | null {
  const interval = rule.interval;
  const intervalPrefix = (unit: string): string => {
    if (interval === 1) return `每${unit}`;
    if (interval === 2) return `隔${unit}`;
    return `每 ${interval} ${unit}`;
  };

  switch (rule.freq) {
    case "DAILY": {
      if (interval === 1) return "每天";
      if (interval === 2) return "隔天";
      return `每 ${interval} 天`;
    }
    case "WEEKLY": {
      const codes = rule.byday ? bydayCodes(rule) : null;
      if (rule.byday && codes === null) return null;
      if (codes && isWorkdaySet(codes)) {
        if (interval === 1) return "每工作日";
        if (interval === 2) return "隔周工作日";
        return `每 ${interval} 周工作日`;
      }
      // weekdayName 已含「周」字：每周 + 周三 = 每周三；隔周 + 周三 = 隔周周三
      const prefix =
        interval === 1 ? "每" : interval === 2 ? "隔周" : `每 ${interval} 周`;
      if (codes && codes.length > 0) {
        return `${prefix}${codes.map(weekdayName).join("、")}`;
      }
      if (start) {
        const p = zonedParts(start, timeZone);
        const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
        return `${prefix}${weekdayName(WEEKDAY_CODES[weekday] ?? "SU")}`;
      }
      return interval === 1 ? "每周" : prefix;
    }
    case "MONTHLY": {
      const prefix = intervalPrefix("月");
      if (rule.bymonthday && rule.bymonthday.length > 0) {
        return `${prefix} ${rule.bymonthday.join("、")} 日`;
      }
      if (start) {
        const p = zonedParts(start, timeZone);
        return `${prefix} ${p.day} 日`;
      }
      return prefix;
    }
    case "YEARLY": {
      const prefix = intervalPrefix("年");
      if (rule.bymonth && rule.bymonth.length > 0) {
        const month = rule.bymonth[0];
        const day = rule.bymonthday && rule.bymonthday.length > 0 ? rule.bymonthday[0] : 1;
        return `${prefix} ${month}/${day}`;
      }
      if (start) {
        const p = zonedParts(start, timeZone);
        return `${prefix} ${p.month}/${p.day}`;
      }
      return prefix;
    }
    default:
      return null;
  }
}

/** RRULE → 人话，如「每周三」「隔周周三，共 16 次」「每周三，直到 12/20」；无法解析时返回原文 */
export function humanizeRrule(rrule: string | null | undefined): string {
  if (rrule === null || rrule === undefined) return "—";
  const trimmed = rrule.trim();
  if (!trimmed) return "—";
  const rule = parseRrule(trimmed);
  if (!rule) return trimmed;
  if (rule.byday && bydayCodes(rule) === null) return trimmed;
  const core = frequencyCore(rule, null, "Asia/Shanghai");
  if (!core) return trimmed;
  const suffix = suffixFragments(rule);
  return suffix.length > 0 ? `${core}，${suffix.join("，")}` : core;
}

/** 结合事件开始时间给出更完整的重复描述（表格「重复」列） */
export function describeRrule(event: ParsedEvent): string {
  const raw = event.rrule;
  if (raw === null || raw === undefined) return "—";
  const trimmed = raw.trim();
  if (!trimmed) return "—";
  const rule = parseRrule(trimmed);
  if (!rule) return trimmed;
  if (rule.byday && bydayCodes(rule) === null) return trimmed;

  const timeZone = event.timeZone || browserTimeZone();
  const start = toDate(event.startAt);
  const core = frequencyCore(rule, start, timeZone);
  if (!core) return trimmed;

  let text = core;
  if (start && !event.allDay && !isDateOnly(event.startAt)) {
    try {
      const p = zonedParts(start, timeZone);
      text += ` ${pad2(p.hour)}:${pad2(p.minute)}`;
    } catch {
      // 时区非法时不追加时间，保留核心描述
    }
  }
  const suffix = suffixFragments(rule);
  if (suffix.length > 0) text += `（${suffix.join("，")}）`;
  return text;
}

/** 基础 RFC 5545 RRULE 语法校验（FREQ 必填且合法；拒绝换行/控制字符） */
export function validateRrule(rrule: string): boolean {
  if (typeof rrule !== "string") return false;
  if (/[\r\n\x00-\x1f\x7f]/.test(rrule)) return false;
  const trimmed = rrule.trim();
  if (!trimmed) return false;
  return parseRrule(trimmed) !== null;
}