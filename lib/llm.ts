/**
 * OpenAI 兼容 Chat Completions 客户端（浏览器直连，BYO Key）
 * 规格：docs/web-demo-spec.md 第 5 节、docs/parsing-contract.md 第 8 节
 *
 * 行为约定：
 * - 非流式（stream:false），浏览器直连用户填写的 Base URL。
 * - 所有失败统一抛 UiError（见 lib/errors.ts），UI 只需按 kind/action 渲染。
 * - parseOnce 在 JSON / 契约校验失败时自动修复重试 1 次（契约第 8 节）。
 */
import type { Settings, UiError } from "./types";
import type { Envelope } from "./types";
import { buildMessages, type BuildMessagesOptions, type LlmMessage } from "./prompt";
import { parseEnvelope } from "./contract";
import {
  classifyFetchError,
  classifyHttpError,
  makeUiError,
} from "./errors";

const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_TEMPERATURE = 0.1;
const DEFAULT_MAX_TOKENS = 4096;
const TEST_CONNECTION_TIMEOUT_MS = 30_000;
const RAW_LIMIT = 2000;

export interface ChatCompletionResult {
  content: string;
  usage: { prompt: number; completion: number; total: number } | null;
  ms: number;
}

export interface RequestOptions {
  settings: Settings;
  messages: LlmMessage[];
  signal?: AbortSignal;
  /** 默认 90_000 */
  timeoutMs?: number;
  temperature?: number;
  maxTokens?: number;
}

function joinBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truncateRaw(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > RAW_LIMIT ? `${trimmed.slice(0, RAW_LIMIT)}…` : trimmed;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** choices[0].message.content → 文本（兼容分片数组，只拼接 text 部分） */
function extractContent(data: unknown, rawBody: string): string {
  const choices = isRecord(data) ? data.choices : undefined;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw makeUiError("unknown", "服务商响应缺少 choices", {
      raw: truncateRaw(rawBody),
    });
  }
  const first = choices[0];
  const message = isRecord(first) ? first.message : undefined;
  if (!isRecord(message)) {
    throw makeUiError("unknown", "服务商响应缺少 message", {
      raw: truncateRaw(rawBody),
    });
  }

  const content = message.content;
  if (typeof content === "string") return content;

  if (Array.isArray(content)) {
    const text = content
      .map((part) => {
        if (isRecord(part) && part.type === "text" && typeof part.text === "string") {
          return part.text;
        }
        return "";
      })
      .join("");
    if (text) return text;
  }

  throw makeUiError("unknown", "模型没有返回可用内容", {
    raw: truncateRaw(rawBody),
  });
}

function extractUsage(data: unknown): ChatCompletionResult["usage"] {
  if (!isRecord(data)) return null;
  const usage = data.usage;
  if (!isRecord(usage)) return null;
  const prompt = asFiniteNumber(usage.prompt_tokens);
  const completion = asFiniteNumber(usage.completion_tokens);
  const total =
    asFiniteNumber(usage.total_tokens) ??
    (prompt !== null && completion !== null ? prompt + completion : null);
  return {
    prompt: prompt ?? 0,
    completion: completion ?? 0,
    total: total ?? 0,
  };
}

async function readBodyText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

/**
 * 小米 MiMo 的 `thinking` 默认开启，且思考 token 与 `max_tokens` 共用一个预算
 * （官方文档：thinking 默认 enabled；该模式下 temperature/top_p 被强制为推荐值）。
 * 解析任务要的是确定性 JSON，思考既拖慢首包也可能把 4096 的预算吃掉导致截断，
 * 因此对 MiMo 端点显式关闭；其他服务商不追加该字段，避免个别网关拒收未知参数。
 */
function supportsThinkingToggle(baseUrl: string, model: string): boolean {
  return /xiaomimimo\.com/i.test(baseUrl) || /^mimo-/i.test(model.trim());
}

/** 请求一次 chat/completions（stream:false）；失败抛 UiError */
export async function requestChatCompletion(
  opts: RequestOptions,
): Promise<ChatCompletionResult> {
  const started = Date.now();
  const url = `${joinBaseUrl(opts.settings.baseUrl)}/chat/completions`;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  let timedOut = false;

  const callerSignal = opts.signal;
  const onCallerAbort = () => {
    controller.abort(new DOMException("请求已取消", "AbortError"));
  };

  if (callerSignal?.aborted) {
    throw makeUiError("cancelled");
  }
  callerSignal?.addEventListener("abort", onCallerAbort);

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("请求超时", "TimeoutError"));
  }, Math.max(1, timeoutMs));

  try {
    const payload: Record<string, unknown> = {
      model: opts.settings.model.trim(),
      messages: opts.messages,
      temperature: opts.temperature ?? DEFAULT_TEMPERATURE,
      max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
      stream: false,
    };
    if (supportsThinkingToggle(opts.settings.baseUrl, opts.settings.model)) {
      payload.thinking = { type: "disabled" };
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${opts.settings.apiKey.trim()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      const timeoutError = new DOMException("请求超时", "TimeoutError");
      throw classifyFetchError(
        timedOut ? timeoutError : err,
        timedOut || controller.signal.aborted,
      );
    }

    const bodyText = await readBodyText(response);

    if (!response.ok) {
      throw classifyHttpError(response.status, bodyText);
    }

    let data: unknown;
    try {
      data = JSON.parse(bodyText) as unknown;
    } catch {
      throw makeUiError("unknown", "服务商返回的不是合法 JSON", {
        raw: truncateRaw(bodyText),
      });
    }

    return {
      content: extractContent(data, bodyText),
      usage: extractUsage(data),
      ms: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

function toUiError(err: unknown): UiError {
  if (
    typeof err === "object" &&
    err !== null &&
    typeof (err as { kind?: unknown }).kind === "string"
  ) {
    return err as UiError;
  }
  return classifyFetchError(err, false);
}

/** 首启向导「测试连接」：发一个极小文本请求 */
export async function testConnection(
  settings: Settings,
  signal?: AbortSignal,
): Promise<{ ok: true; ms: number } | { ok: false; error: UiError }> {
  const started = Date.now();
  try {
    await requestChatCompletion({
      settings,
      messages: [{ role: "user", content: "ping" }],
      signal,
      timeoutMs: TEST_CONNECTION_TIMEOUT_MS,
      temperature: 0,
      maxTokens: 8,
    });
    return { ok: true, ms: Date.now() - started };
  } catch (err) {
    return { ok: false, error: toUiError(err) };
  }
}

export interface ParseOnceOptions {
  settings: Settings;
  text: string;
  imageDataUrl?: string;
  imageIndex: number;
  imageTotal: number;
  timeZone: string;
  answer?: string;
  clarifyCount?: number;
  signal?: AbortSignal;
  /**
   * 相对时间的基准时刻：默认取请求发起时刻。
   * 通知/剪贴板可能在采集后数小时才送到解析，必须传采集时刻（MessageSource.capturedAt），
   * 否则「下周三」会被算错一周。
   */
  now?: Date;
}

export interface ParseOnceResult {
  envelope: Envelope;
  rawText: string;
  attempts: number;
  ms: number;
}

/** 解析一次（含 JSON 不合法时修复重试 1 次）；失败抛 UiError */
export async function parseOnce(opts: ParseOnceOptions): Promise<ParseOnceResult> {
  const started = Date.now();
  const now = opts.now ?? new Date();

  const messageOptions: BuildMessagesOptions = {
    text: opts.text,
    imageDataUrl: opts.imageDataUrl,
    imageIndex: opts.imageIndex,
    imageTotal: opts.imageTotal,
    timeZone: opts.timeZone,
    now,
    answer: opts.answer,
    clarifyCount: opts.clarifyCount,
  };

  const first = await requestChatCompletion({
    settings: opts.settings,
    messages: buildMessages(messageOptions),
    signal: opts.signal,
  });
  const rawText = first.content;
  const firstParsed = parseEnvelope(rawText, {
    now,
    imageIndex: opts.imageIndex,
    timeZone: opts.timeZone,
  });
  if (firstParsed.ok) {
    return {
      envelope: firstParsed.envelope,
      rawText,
      attempts: 1,
      ms: Date.now() - started,
    };
  }

  // 契约第 8 节：校验失败 → 带具体提示修复重试 1 次
  const repaired = await requestChatCompletion({
    settings: opts.settings,
    messages: buildMessages({
      ...messageOptions,
      repairHint: firstParsed.error,
    }),
    signal: opts.signal,
  });
  const secondParsed = parseEnvelope(repaired.content, {
    now,
    imageIndex: opts.imageIndex,
    timeZone: opts.timeZone,
  });
  if (secondParsed.ok) {
    return {
      envelope: secondParsed.envelope,
      rawText: repaired.content,
      attempts: 2,
      ms: Date.now() - started,
    };
  }

  throw makeUiError("invalid_json", undefined, {
    raw: truncateRaw(repaired.content),
  });
}