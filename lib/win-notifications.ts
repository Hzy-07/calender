/**
 * Windows 通知桥客户端。
 *
 * 桌面端没有浏览器的通知读取权限，所以由本机一个小服务（scripts/win/notify-bridge.mjs）
 * 接收 PowerShell 采集到的系统通知，页面从这里取。桥只监听 127.0.0.1:3101。
 */

export const WIN_NOTIFY_BRIDGE = "http://127.0.0.1:3101";

export interface WinNotification {
  id: string;
  /** 应用显示名，如 QQ / 微信 */
  app: string;
  appId: string;
  title: string;
  body: string;
  /** 通知产生的时刻（毫秒），作为相对时间的锚点 */
  at: number;
}

/** 把桥返回的任意 JSON 归一化成安全的结构；坏数据直接丢掉 */
export function normalizeWinNotifications(payload: unknown): WinNotification[] {
  if (!payload || typeof payload !== "object") return [];
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      id: String(item.id ?? ""),
      app: String(item.app ?? "未知应用"),
      appId: String(item.appId ?? ""),
      title: String(item.title ?? ""),
      body: String(item.body ?? ""),
      at: Number.isFinite(Number(item.at)) ? Number(item.at) : 0,
    }))
    .filter((item) => item.id.length > 0)
    .sort((a, b) => b.at - a.at);
}

/** 通知的正文：标题 + 内容，供模型解析 */
export function notificationText(item: WinNotification): string {
  return [item.title, item.body].map((part) => part.trim()).filter(Boolean).join("\n");
}

/** 读桥；桥没启动 / 超时返回 null，调用方据此隐藏入口 */
export async function fetchWinNotifications(timeoutMs = 1500): Promise<WinNotification[] | null> {
  if (typeof fetch !== "function") return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(200, timeoutMs));
  try {
    const response = await fetch(`${WIN_NOTIFY_BRIDGE}/notifications`, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) return null;
    return normalizeWinNotifications(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 粗判一条通知像不像日程：命中时间线索才自动解析，避免 QQ 闲聊/系统通知也烧 token。
 * 只做本地正则，不上传、不调模型。
 */
const SCHEDULE_HINT =
  /(\d{1,2}\s*[:：]\s*\d{2})|(\d{1,2}\s*月\s*\d{1,2}\s*[日号])|(周[一二三四五六日天])|(星期[一二三四五六日天])|(明天|后天|今天|今晚|明晚)|(截止|截至|deadline)|(\d{1,2}\s*[点时])/i;

export function looksLikeSchedule(text: string): boolean {
  return SCHEDULE_HINT.test((text ?? "").trim());
}

/**
 * 订阅桥的 SSE 流。窗口切到后台/最小化时浏览器会节流定时器，但网络事件不受影响，
 * 所以「通知到了自动解析」不会因为切走窗口而延迟。
 * 浏览器不支持 EventSource 时返回空清理函数，由调用方降级成轮询。
 */
export function openWinNotificationStream(
  onItems: (items: WinNotification[]) => void,
  onStatus: (connected: boolean) => void,
): () => void {
  if (typeof EventSource === "undefined") return () => {};
  let source: EventSource;
  try {
    source = new EventSource(`${WIN_NOTIFY_BRIDGE}/events`);
  } catch {
    return () => {};
  }
  source.onopen = () => onStatus(true);
  source.onmessage = (event) => {
    try {
      onItems(normalizeWinNotifications(JSON.parse(event.data)));
    } catch {
      // 坏帧直接忽略，下一帧会带完整快照
    }
  };
  source.onerror = () => onStatus(false); // EventSource 自带重连（retry: 3000）
  return () => source.close();
}
