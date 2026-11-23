import type { CalendarSnapshot, ChatSession, Settings } from "./types";
import { DEFAULT_SETTINGS } from "./types";

/* ------------------------------------------------------------------ *
 * localStorage 安全封装（键名前缀 calendar-agent:，SSR 安全）
 * ------------------------------------------------------------------ */

const PREFIX = "calendar-agent:";
export const STORAGE_KEYS = {
  settings: `${PREFIX}settings`,
  sessions: `${PREFIX}sessions`,
  onboarded: `${PREFIX}onboarded`,
  activeSession: `${PREFIX}active-session`,
  /** 本机日历快照（导入的 .ics），用于「写之前先读日历」去重 */
  calendarSnapshot: `${PREFIX}calendar-snapshot`,
  /** 下次导出评测 CSV 时预填的 sample_id（导出后自动 +1） */
  evalNextSample: `${PREFIX}eval-next-sample`,
} as const;

function hasWindow(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function read<T>(key: string, fallback: T): T {
  if (!hasWindow()) return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  if (!hasWindow()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 配额满 / 隐私模式：静默降级为内存态 */
  }
}

export function loadSettings(): Settings {
  const saved = read<Partial<Settings> | null>(STORAGE_KEYS.settings, null);
  if (!saved) return { ...DEFAULT_SETTINGS };
  const longEdge = saved.imageLongEdge;
  return {
    baseUrl: typeof saved.baseUrl === "string" ? saved.baseUrl : DEFAULT_SETTINGS.baseUrl,
    apiKey: typeof saved.apiKey === "string" ? saved.apiKey : "",
    model: fixLegacyModel(typeof saved.model === "string" ? saved.model : DEFAULT_SETTINGS.model),
    imageLongEdge:
      longEdge === 512 || longEdge === 768 || longEdge === 1024 || longEdge === 0
        ? longEdge
        : DEFAULT_SETTINGS.imageLongEdge,
    nativeCalendarId:
      typeof saved.nativeCalendarId === "number" && saved.nativeCalendarId > 0
        ? saved.nativeCalendarId
        : null,
  };
}

/**
 * 旧版本把示例模型名写进了 localStorage（如 `mimo-2.6-flash`），
 * 服务商会回 400 Unsupported model。这里按官方 /models 的真实 id 纠正一次。
 */
const LEGACY_MODEL_IDS: Record<string, string> = {
  "mimo-2.6-flash": "mimo-v2.6-flash",
  "mimo-2.6-pro": "mimo-v2.6-pro",
};

function fixLegacyModel(model: string): string {
  return LEGACY_MODEL_IDS[model] ?? model;
}

export function saveSettings(settings: Settings): void {
  write(STORAGE_KEYS.settings, settings);
}

export function clearSettings(): void {
  if (!hasWindow()) return;
  window.localStorage.removeItem(STORAGE_KEYS.settings);
}

export function loadOnboarded(): boolean {
  return read<boolean>(STORAGE_KEYS.onboarded, false) === true;
}

export function saveOnboarded(): void {
  write(STORAGE_KEYS.onboarded, true);
}

const MAX_SESSIONS = 30;

/** 读取多会话历史，过滤掉运行时字段 */
export function loadSessions(): ChatSession[] {
  const sessions = read<ChatSession[]>(STORAGE_KEYS.sessions, []);
  if (!Array.isArray(sessions)) return [];
  return sessions
    .filter((s) => s && typeof s.id === "string" && Array.isArray(s.messages))
    .map((s) => sanitizeSession(s))
    .slice(0, MAX_SESSIONS);
}

export function saveSessions(sessions: ChatSession[]): void {
  write(STORAGE_KEYS.sessions, sessions.slice(0, MAX_SESSIONS).map(sanitizeSession));
}

/** 去掉 pending / pendingContext 等运行时字段，避免污损本地存储 */
export function sanitizeSession(session: ChatSession): ChatSession {
  return {
    ...session,
    messages: session.messages.map((m) => {
      if (m.role !== "assistant") return m;
      const {
        pending: _pending,
        progress: _progress,
        pendingContext: _ctx,
        ...rest
      } = m;
      return rest;
    }),
  };
}

export function loadActiveSessionId(): string | null {
  return read<string | null>(STORAGE_KEYS.activeSession, null);
}

export function saveActiveSessionId(id: string | null): void {
  write(STORAGE_KEYS.activeSession, id);
}

/* ------------------------------------------------------------------ *
 * 日历快照（读日历适配器的产物，仅存归一化事件，不存原 .ics 文本）
 * ------------------------------------------------------------------ */

/** 最多保留的快照事件条数，避免 localStorage 被超大日历撑爆 */
export const MAX_SNAPSHOT_EVENTS = 500;

export function loadCalendarSnapshot(): CalendarSnapshot | null {
  const saved = read<CalendarSnapshot | null>(STORAGE_KEYS.calendarSnapshot, null);
  if (!saved || !Array.isArray(saved.events)) return null;
  return {
    fileName: typeof saved.fileName === "string" ? saved.fileName : "calendar.ics",
    importedAt: typeof saved.importedAt === "number" ? saved.importedAt : 0,
    events: saved.events
      .filter((e) => e && typeof e.uid === "string" && typeof e.startAt === "string")
      .slice(0, MAX_SNAPSHOT_EVENTS),
  };
}

export function saveCalendarSnapshot(snapshot: CalendarSnapshot | null): void {
  if (!snapshot) {
    if (!hasWindow()) return;
    window.localStorage.removeItem(STORAGE_KEYS.calendarSnapshot);
    return;
  }
  write(STORAGE_KEYS.calendarSnapshot, {
    ...snapshot,
    events: snapshot.events.slice(0, MAX_SNAPSHOT_EVENTS),
  });
}

/** 生成短 id（浏览器 crypto，回退 Math.random） */
export function uid(prefix = ""): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${rand}`;
}
/** 评测导出的下一个 sample_id：连续喂样本时不用每次手改 */
export function loadEvalNextSampleId(): string {
  const saved = read<string | null>(STORAGE_KEYS.evalNextSample, null);
  return typeof saved === "string" && saved.trim() ? saved.trim() : "S0001";
}

export function saveEvalNextSampleId(sampleId: string): void {
  write(STORAGE_KEYS.evalNextSample, sampleId.trim());
}
