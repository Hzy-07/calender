/**
 * 错误分类与文案（对应 web-demo-spec 2.4 的 8 类错误态）
 *
 * 设计：
 * - 所有对外错误都是 UiError（字段见 lib/types.ts），UI 只认 kind 与 action。
 * - 分类只在网络层做一次（classifyHttpError / classifyFetchError），
 *   文案集中在 ERROR_COPY，getErrorCopy 可被任意界面复用。
 * - 不抛异常、不依赖浏览器 API，可在 node 单测里直接跑。
 */
import type { UiError, UiErrorAction, UiErrorKind } from "./types";

interface ErrorCopy {
  title: string;
  message: string;
  actionLabel?: string;
  action?: UiErrorAction;
  technical?: string;
}

/** web-demo-spec 2.4：每类错误的中文文案与下一步动作 */
const ERROR_COPY: Record<UiErrorKind, ErrorCopy> = {
  no_key: {
    title: "尚未配置 API Key",
    message: "配置 Key 之后即可解析你的图片与文本；当前展示的是内置示例。",
    actionLabel: "去配置",
    action: "configure",
  },
  auth: {
    title: "API Key 无效",
    message: "服务商拒绝了这次请求。请检查设置里的 API Key 是否正确、是否已过期。",
    actionLabel: "检查 Key",
    action: "settings",
  },
  rate_limit: {
    title: "请求被限流",
    message: "服务商暂时限流，请不要连续重试；等待一会儿再试。",
    actionLabel: "稍后重试",
    action: "retry",
  },
  network: {
    title: "网络连接失败",
    message: "无法连接到服务地址。请检查网络，以及设置里的 Base URL 是否正确。",
    actionLabel: "重试",
    action: "retry",
  },
  timeout: {
    title: "请求超时",
    message: "模型响应时间过长，已保留原图与输入，可直接重试。",
    actionLabel: "重试",
    action: "retry",
  },
  vision_unsupported: {
    title: "当前模型不支持图片",
    message: "该模型没有视觉能力。请换用支持图片的模型，或改用纯文本输入。",
    actionLabel: "换模型",
    action: "settings",
  },
  invalid_json: {
    title: "模型输出格式不合法",
    message: "已自动重试 1 次仍无法解析。可查看原始文本后再试一次。",
    actionLabel: "重试",
    action: "retry",
  },
  image_invalid: {
    title: "图片无法使用",
    message: "仅支持 PNG / JPEG / WebP，单张不超过 10MB，请压缩或更换图片后重试。",
    actionLabel: "压缩后重试",
    action: "compress",
  },
  export_failed: {
    title: "导出失败",
    message: "当前浏览器不支持文件下载，可以复制表格内容后手动保存。",
    actionLabel: "复制到剪贴板",
    action: "copy",
  },
  server: {
    title: "服务商暂时不可用",
    message: "服务端返回了错误（5xx），请稍后重试。",
    actionLabel: "重试",
    action: "retry",
  },
  cancelled: {
    title: "已取消",
    message: "请求已取消，没有产生结果。",
  },
  unknown: {
    title: "发生未知错误",
    message: "请重试一次；若持续失败，请检查 Base URL 与模型名。",
    actionLabel: "重试",
    action: "retry",
  },
};

function isUiError(value: unknown): value is UiError {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { kind?: unknown }).kind === "string" &&
    typeof (value as { message?: unknown }).message === "string" &&
    (value as { kind: string }).kind in ERROR_COPY
  );
}

function errorText(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

function errorName(err: unknown): string {
  if (typeof err === "object" && err !== null) {
    const name = (err as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

function isTimeoutLike(err: unknown): boolean {
  if (errorName(err) === "TimeoutError") return true;
  return /timeout|timed out|超时/i.test(errorText(err));
}

function truncateRaw(text: string, max = 2000): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

export function makeUiError(
  kind: UiErrorKind,
  message?: string,
  extra?: { raw?: string; status?: number; action?: UiErrorAction },
): UiError {
  const copy = ERROR_COPY[kind];
  const error: UiError = {
    kind,
    message: message?.trim() || copy.message,
  };
  const action = extra?.action ?? copy.action;
  if (action) error.action = action;
  if (extra?.raw !== undefined && extra.raw !== "") error.raw = extra.raw;
  if (extra?.status !== undefined) error.status = extra.status;
  return error;
}

/**
 * HTTP 响应 → UiError。
 * - 401/403 → auth
 * - 429 → rate_limit
 * - 400 且 body 提到 image / vision / multimodal / 不支持图片 → vision_unsupported
 * - 5xx → server
 * - 其他 → unknown
 */
export function classifyHttpError(status: number, bodyText: string): UiError {
  const raw = truncateRaw(bodyText ?? "");
  if (status === 401 || status === 403) {
    return makeUiError("auth", undefined, { raw, status });
  }
  if (status === 429) {
    return makeUiError("rate_limit", undefined, { raw, status });
  }
  if (
    status === 400 &&
    /image|vision|multimodal|图片|多模态|不支持/i.test(bodyText ?? "")
  ) {
    return makeUiError("vision_unsupported", undefined, { raw, status });
  }
  if (status >= 500 && status <= 599) {
    return makeUiError("server", undefined, { raw, status });
  }
  return makeUiError("unknown", undefined, { raw, status });
}

/**
 * fetch / AbortController 抛出的异常 → UiError。
 * - aborted 且因超时 → timeout
 * - aborted 且是主动取消 → cancelled
 * - TypeError / 网络错误 → network
 * - 已是 UiError 时原样返回
 */
export function classifyFetchError(err: unknown, aborted: boolean): UiError {
  if (isUiError(err)) return err;
  const raw = truncateRaw(errorText(err));
  if (aborted) {
    if (isTimeoutLike(err)) return makeUiError("timeout", undefined, { raw });
    return makeUiError("cancelled", undefined, { raw });
  }
  if (
    err instanceof TypeError ||
    /failed to fetch|networkerror|network request failed|load failed|fetch failed|ENOTFOUND|ECONNREFUSED|ERR_NETWORK/i.test(
      errorText(err),
    )
  ) {
    return makeUiError("network", undefined, { raw });
  }
  return makeUiError("unknown", undefined, { raw });
}

export function getErrorCopy(error: UiError): {
  title: string;
  message: string;
  actionLabel?: string;
  action?: UiErrorAction;
  technical?: string;
} {
  const copy = ERROR_COPY[error.kind] ?? ERROR_COPY.unknown;
  const technical =
    error.raw?.trim() ||
    copy.technical ||
    (error.status !== undefined ? `HTTP ${error.status}` : undefined);
  return {
    title: copy.title,
    message: error.message?.trim() || copy.message,
    actionLabel: copy.actionLabel,
    action: error.action ?? copy.action,
    technical,
  };
}