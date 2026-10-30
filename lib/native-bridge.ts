/**
 * Android 壳（WebView）的原生 Bridge 客户端
 *
 * 协议见 docs/android-m1-plan.md §4：统一信封
 *   { v: 1, type: string, requestId?: string, payload: object }
 *
 * 两个方向：
 *   Web → Native：window.CalendarBridge.post(JSON.stringify(envelope))（@JavascriptInterface）
 *   Native → Web：native 调 window.__calendarBridge(rawJson)（evaluateJavascript）
 *
 * 浏览器里没有 window.CalendarBridge，isNativeShell() 返回 false，所有调用都是安全的空操作。
 */

export interface NativeEnvelope {
  v: number;
  type: string;
  requestId?: string;
  payload?: unknown;
}

type NativeHandler = (envelope: NativeEnvelope) => void;

interface PendingRequest {
  resolve: (payload: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingRequest>();
const handlers = new Set<NativeHandler>();
let listenerInstalled = false;
let sequence = 0;

declare global {
  interface Window {
    CalendarBridge?: { post: (message: string) => void };
    __calendarBridge?: (raw: string) => void;
  }
}

/** 是否运行在 Android 壳里（浏览器返回 false） */
export function isNativeShell(): boolean {
  if (typeof window === "undefined") return false;
  return typeof window.CalendarBridge?.post === "function";
}

function makeRequestId(): string {
  sequence += 1;
  return `req-${Date.now().toString(36)}-${sequence}`;
}

function route(raw: string): void {
  let envelope: NativeEnvelope;
  try {
    envelope = JSON.parse(raw) as NativeEnvelope;
  } catch {
    return;
  }
  if (!envelope || typeof envelope.type !== "string") return;

  if (envelope.requestId) {
    const entry = pending.get(envelope.requestId);
    if (entry) {
      clearTimeout(entry.timer);
      pending.delete(envelope.requestId);
      if (envelope.type === "error") {
        const payload = envelope.payload as { message?: string } | undefined;
        entry.reject(new Error(payload?.message || "原生调用失败"));
      } else {
        entry.resolve(envelope.payload);
      }
      return;
    }
  }

  for (const handler of handlers) {
    try {
      handler(envelope);
    } catch {
      // 单个订阅者异常不影响其它订阅者
    }
  }
}

function installListener(): void {
  if (listenerInstalled || typeof window === "undefined") return;
  window.__calendarBridge = route;
  listenerInstalled = true;
}

/** 订阅原生主动推送（bootstrap / share.payload / notification.payload …）；返回取消函数 */
export function startNativeBridge(handler: NativeHandler): () => void {
  installListener();
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/** 发一条不需要回应的消息 */
export function postToNative(type: string, payload: Record<string, unknown> = {}): boolean {
  if (!isNativeShell()) return false;
  const message = JSON.stringify({ v: 1, type, payload });
  try {
    window.CalendarBridge?.post(message);
    return true;
  } catch {
    return false;
  }
}

/** 发一条需要回应的消息；浏览器里直接 reject（调用方先判 isNativeShell） */
export function requestNative<T = unknown>(
  type: string,
  payload: Record<string, unknown> = {},
  timeoutMs = 8000,
): Promise<T> {
  if (!isNativeShell()) {
    return Promise.reject(new Error("当前不在 Android 壳中"));
  }
  installListener();
  const requestId = makeRequestId();
  const message = JSON.stringify({ v: 1, type, requestId, payload });
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(`原生调用超时：${type}`));
    }, timeoutMs);
    pending.set(requestId, {
      resolve: (value) => resolve(value as T),
      reject,
      timer,
    });
    try {
      window.CalendarBridge?.post(message);
    } catch (error) {
      clearTimeout(timer);
      pending.delete(requestId);
      reject(error instanceof Error ? error : new Error("Bridge 调用失败"));
    }
  });
}

/* ---------- 语义化封装（A2 会接进 page.tsx 的读日历流程） ---------- */

export interface NativePermissions {
  read: boolean;
  write: boolean;
}

export function requestCalendarPermissions(): Promise<NativePermissions> {
  return requestNative<NativePermissions>("calendar.permissions");
}

export interface NativeRawRow {
  _ID?: string;
  TITLE?: string;
  DTSTART?: number;
  DTEND?: number;
  ALL_DAY?: number;
  EVENT_TIMEZONE?: string | null;
  RRULE?: string | null;
  EVENT_LOCATION?: string | null;
  CALENDAR_ID?: number;
}

export function queryCalendarNative(
  daysBack = 30,
  daysForward = 30,
): Promise<{ rows: NativeRawRow[] }> {
  return requestNative<{ rows: NativeRawRow[] }>("calendar.query", { daysBack, daysForward }, 15000);
}

export interface NativeInsertResult {
  inserted: Array<{ title: string; id: number }>;
  failed: Array<{ title: string; error: string }>;
}

export function insertCalendarNative(
  events: unknown[],
  calendarId?: number,
): Promise<NativeInsertResult> {
  return requestNative<NativeInsertResult>("calendar.insert", { events, calendarId }, 30000);
}

export interface NativeCalendarInfo {
  calendarId: number;
  /** true = 本次新建了本地日历（ACCOUNT_TYPE_LOCAL，不依赖任何账号） */
  created: boolean;
}

/**
 * 确保壳里有一个可写日历：没有就建「日程 Agent」本地日历。
 * 这样新装设备（无 Google 账号 / 无云同步）也能直接把日程写进系统日历。
 */
export function ensureWritableCalendarNative(): Promise<NativeCalendarInfo> {
  return requestNative<NativeCalendarInfo>("calendar.ensure", {}, 15000);
}

/** 壳里可选的可写日历（设置页「写入哪个日历」用） */
export interface NativeCalendarEntry {
  id: number;
  displayName: string;
  accountName: string;
  accountType: string;
  accessLevel: number;
  isPrimary: boolean;
  /** true = ACCOUNT_TYPE_LOCAL，不需要账号/云同步的本地日历 */
  isLocal: boolean;
}

/** 列出壳里可写日历；浏览器/无权限时返回空数组 */
export async function listNativeCalendars(): Promise<NativeCalendarEntry[]> {
  const result = await requestNative<{ calendars?: NativeCalendarEntry[] }>(
    "calendar.list",
    {},
    8000,
  );
  return Array.isArray(result?.calendars) ? result.calendars : [];
}

export function readClipboardNative(): Promise<{ text: string }> {
  return requestNative<{ text: string }>("clipboard.read", {}, 8000);
}

/** 路线②：系统「通知使用权」是否已授予（内测版能力） */
export function notificationStatus(): Promise<{ enabled: boolean }> {
  return requestNative<{ enabled: boolean }>("notification.status", {}, 5000);
}

/** 打开系统的「通知使用权」设置页，让用户手动勾选本应用 */
export function openNotificationSettings(): Promise<{ enabled: boolean }> {
  return requestNative<{ enabled: boolean }>("notification.openSettings", {}, 8000);
}
