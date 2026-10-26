/* ------------------------------------------------------------------ *
 * 共享类型（唯一事实来源）
 * 契约依据：docs/parsing-contract.md contract-v1
 * 界面依据：docs/web-demo-spec.md
 * ------------------------------------------------------------------ */

/** 0–1 的置信度，逐字段 */
export interface Confidence {
  title: number;
  start: number;
  end: number;
  location: number;
  rrule: number;
}

/** 逐字段推断标记 */
export interface Inferred {
  start: boolean;
  end: boolean;
  location: boolean;
  rrule: boolean;
}

/** 解析出的单条日程（契约 v1） */
export interface ParsedEvent {
  /** 本次解析内唯一，e1…eN */
  id: string;
  title: string;
  /** ISO 8601 含偏移；全天事件为 YYYY-MM-DD */
  startAt: string;
  /** ISO 8601 含偏移 / YYYY-MM-DD；可空，前端补 */
  endAt: string | null;
  allDay: boolean;
  /** IANA 时区，默认取浏览器时区 */
  timeZone: string;
  location: string | null;
  /** 本期恒为 null（地图入口占位） */
  locationMapUrl: null;
  /** 0–1440 或 null */
  reminderMinutes: number | null;
  /** RFC 5545 RRULE */
  rrule: string | null;
  rruleInferred: boolean;
  confidence: Confidence;
  inferred: Inferred;
  /** 来源图序号（0 起）；纯文本为 -1 */
  imageIndex: number;
  needsConfirm: boolean;
  defaultChecked: boolean;
  /** 原文片段 ≤200 字 */
  sourceText: string | null;
}

export interface ClarifyOption {
  label: string;
  value: string;
}

export interface ConfirmItem {
  title: string;
  startAt: string;
  reason: string;
}

/** 成功信封 */
export interface EventsEnvelope {
  version: "1";
  type: "events";
  events: ParsedEvent[];
  note?: string;
}

/** missing_time 追问 */
export interface MissingTimeClarify {
  version: "1";
  type: "clarify";
  kind: "missing_time";
  question: string;
  options: ClarifyOption[];
  partial?: ParsedEvent | null;
}

/** confirm 追问 */
export interface ConfirmClarify {
  version: "1";
  type: "clarify";
  kind: "confirm";
  question: string;
  items: ConfirmItem[];
  options: ClarifyOption[];
}

export type ClarifyPayload = MissingTimeClarify | ConfirmClarify;
export type Envelope = EventsEnvelope | ClarifyPayload;

/* ------------------------------------------------------------------ *
 * 设置
 * ------------------------------------------------------------------ */

export type ImageLongEdge = 512 | 768 | 1024 | 0; // 0 = 原图

export interface Settings {
  /** OpenAI 兼容 Base URL，如 https://api.xxx.com/v1 */
  baseUrl: string;
  apiKey: string;
  model: string;
  imageLongEdge: ImageLongEdge;
}

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: "https://api.xiaomimimo.com/v1",
  apiKey: "",
  /** 不预制模型名：由 GET {baseUrl}/models 拉取后选择，也允许手动填写 */
  model: "",
  imageLongEdge: 768,
};

export function isSettingsComplete(s: Settings): boolean {
  return Boolean(s.baseUrl.trim() && s.apiKey.trim() && s.model.trim());
}

/* ------------------------------------------------------------------ *
 * 会话 / 消息
 * ------------------------------------------------------------------ */

export interface ImageAttachment {
  id: string;
  name: string;
  mime: string;
  /** data:image/jpeg;base64,... */
  dataUrl: string;
  width: number;
  height: number;
  /** 压缩前字节数 */
  originalBytes: number;
  /** 压缩后字节数 */
  compressedBytes: number;
  /** 压缩耗时（ms），调试面板用 */
  compressMs?: number;
}

export interface UserMessage {
  id: string;
  role: "user";
  createdAt: number;
  text: string;
  images: ImageAttachment[];
}

export interface ParseMeta {
  model: string;
  /** 整条消息解析总耗时 ms */
  ms: number;
  /** 逐图耗时 */
  perImageMs: number[];
  /** 请求次数（含修复重试） */
  attempts: number;
  /** 是否为未配置 Key 的示例结果 */
  sample?: boolean;
  debug?: {
    rawResponses: string[];
    imageIndex?: number;
  };
}

export type UiErrorKind =
  | "no_key"
  | "auth"
  | "rate_limit"
  | "network"
  | "timeout"
  | "vision_unsupported"
  | "invalid_json"
  | "image_invalid"
  | "export_failed"
  | "server"
  | "cancelled"
  | "unknown";

export type UiErrorAction =
  | "configure"
  | "retry"
  | "compress"
  | "settings"
  | "copy"
  | "text_only";

export interface UiError {
  kind: UiErrorKind;
  message: string;
  action?: UiErrorAction;
  /** 原始错误文本 / 原始响应，调试用 */
  raw?: string;
  status?: number;
}

export interface AssistantMessage {
  id: string;
  role: "assistant";
  createdAt: number;
  /** events = 表格；clarify = 追问；error = 错误提示 */
  kind: "events" | "clarify" | "error";
  pending?: boolean;
  /** 多图解析进度 */
  progress?: { done: number; total: number; label: string } | null;
  events?: ParsedEvent[];
  /** 表格首列勾选状态（默认来自 defaultChecked） */
  checkedIds?: string[];
  note?: string;
  clarify?: ClarifyPayload;
  /** 该追问对应的用户消息 id（回答后回到这条消息重新解析） */
  clarifyFor?: string;
  /** 用户已回答的选项文案 */
  answeredLabel?: string;
  error?: UiError;
  rawText?: string;
  meta?: ParseMeta;
  /** 待追问上下文（仅运行时内存，不持久化） */
  pendingContext?: PendingParseContext;
}

/** 追问后继续解析所需上下文（运行时） */
export interface PendingParseContext {
  userMessageId: string;
  /** 原始用户输入 */
  text: string;
  images: ImageAttachment[];
  /** 当前正在解析的图片序号；-1 表示纯文本 */
  imageIndex: number;
  /** 已完成解析的事件（跨图累计） */
  accumulated: ParsedEvent[];
  /** 逐图耗时 */
  perImageMs: number[];
  attempts: number;
  /** 已回答内容，用于重新解析当前图 */
  answer?: string;
  /** 该条用户消息已追问次数（最多 1 次） */
  clarifyCount: number;
}

export type Message = UserMessage | AssistantMessage;

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
}

/* ------------------------------------------------------------------ *
 * 调试信息（?debug=1）
 * ------------------------------------------------------------------ */

export interface DebugEntry {
  id: string;
  at: number;
  label: string;
  detail: string;
}

/* ------------------------------------------------------------------ *
 * 表格列定义（Markdown 表格与界面共用）
 * ------------------------------------------------------------------ */

export const TABLE_COLUMNS = [
  { key: "checked", label: "勾选" },
  { key: "title", label: "标题" },
  { key: "start", label: "开始" },
  { key: "end", label: "结束" },
  { key: "allDay", label: "全天" },
  { key: "location", label: "地点" },
  { key: "reminder", label: "提醒" },
  { key: "rrule", label: "重复" },
  { key: "confidence", label: "置信度" },
  { key: "actions", label: "操作" },
] as const;

export type TableColumnKey = (typeof TABLE_COLUMNS)[number]["key"];