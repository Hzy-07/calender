/**
 * 改期识别（会话层、确定性规则，不依赖模型）。
 *
 * 规则：后一条消息的**用户原文**里出现「改到 / 改期 / 推迟 / 提前 / 调到…」这类改期词，
 * 并且其中某个事件的标题与更早消息里某条事件**归一化后相同**、开始时间不同，
 * 就把更早那条标记为「已被改期」——新版覆盖旧版，旧版默认不再勾选导出。
 *
 * 只做同标题匹配，避免把「两个都叫『会议』的不同日程」误判；改期词是必要条件。
 */
import type { ParsedEvent } from "./types";

export interface RescheduleMessage {
  id: string;
  role: string;
  text?: string;
  events?: ParsedEvent[];
}

export interface SupersededInfo {
  /** 新日程的标题 */
  title: string;
  /** 新日程的开始时间 */
  newStartAt: string;
}

/** 改期/取消类动词：出现才认为后一条是「对已有日程的修改」 */
export const RESCHEDULE_HINT = /(改到|改为|改期|推迟|延后|提前|调到|调整到|延期|取消)/;

function titleKey(title: string | undefined): string {
  return (title ?? "").trim().toLowerCase().replace(/\s+/g, "");
}

/**
 * 返回 `{ 消息id: { 事件id: 新日程信息 } }`。
 * 只标记更早消息里的事件；同一事件被多次改期时，保留最后一次的新日程信息。
 */
export function findSupersededByMessage(
  messages: readonly RescheduleMessage[],
): Record<string, Record<string, SupersededInfo>> {
  const result: Record<string, Record<string, SupersededInfo>> = {};
  /** 更早消息里的事件（按出现顺序） */
  const prior: Array<{ messageId: string; key: string; event: ParsedEvent }> = [];
  let lastUserText = "";

  for (const message of messages) {
    if (message.role === "user") {
      lastUserText = message.text ?? "";
      continue;
    }
    if (message.role !== "assistant" || !message.events || message.events.length === 0) continue;

    if (RESCHEDULE_HINT.test(lastUserText)) {
      for (const event of message.events) {
        const key = titleKey(event.title);
        if (!key) continue;
        for (const old of prior) {
          if (old.key !== key) continue;
          if (old.event.startAt === event.startAt) continue;
          const bucket = (result[old.messageId] ??= {});
          bucket[old.event.id] = {
            title: event.title || "未命名日程",
            newStartAt: event.startAt,
          };
        }
      }
    }

    for (const event of message.events) {
      prior.push({ messageId: message.id, key: titleKey(event.title), event });
    }
  }

  return result;
}
