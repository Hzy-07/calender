/**
 * 模型列表：GET {Base URL}/models（OpenAI 兼容）
 *
 * 口径照搬 NextChat v2.16.1 `app/client/platforms/*.ts` 的 `models()`：
 * - GET `${baseUrl}/models`，带正常鉴权头；
 * - 解析 `data[].id`，按返回顺序编号（sorted），全部标记 available；
 * - 取不到就返回空数组，不做猜测，交给上层提示「手动填写」。
 *
 * 差异：NextChat 走服务端代理（`this.path()`），本 demo 是纯前端 BYO Key，
 * 因此直接用浏览器 fetch 打用户填写的 Base URL。
 */
import { classifyFetchError, classifyHttpError, makeUiError } from "./errors";

export interface ModelInfo {
  name: string;
  available: boolean;
  /** 与 NextChat 一致：从 1000 起按接口返回顺序编号 */
  sorted: number;
}

export interface ListModelsOptions {
  baseUrl: string;
  apiKey: string;
  signal?: AbortSignal;
  /** 默认 15s */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function joinBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 兼容三种常见返回：
 * - OpenAI：{ object: "list", data: [{ id }] }
 * - 部分网关：{ models: [{ name | id }] }
 * - 裸数组：[{ id }] / ["model-id"]
 */
function extractModelNames(data: unknown): string[] {
  const rows: unknown[] = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.data)
      ? data.data
      : isRecord(data) && Array.isArray(data.models)
        ? data.models
        : [];

  const names: string[] = [];
  for (const row of rows) {
    if (typeof row === "string") {
      if (row.trim()) names.push(row.trim());
      continue;
    }
    if (!isRecord(row)) continue;
    const id = typeof row.id === "string" ? row.id : typeof row.name === "string" ? row.name : "";
    if (id.trim()) names.push(id.trim());
  }
  return Array.from(new Set(names));
}

/**
 * 拉取服务商支持的模型列表；失败抛 UiError（auth / network / timeout / unknown）。
 * 调用方可按 `error.status === 404 || 405` 判定「该服务商不支持 /models」。
 */
export async function listModels(opts: ListModelsOptions): Promise<ModelInfo[]> {
  const baseUrl = joinBaseUrl(opts.baseUrl);
  if (!baseUrl) throw makeUiError("unknown", "请先填写 Base URL");
  if (!opts.apiKey.trim()) throw makeUiError("auth", "请先填写 API Key");

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const callerSignal = opts.signal;
  const onCallerAbort = () => controller.abort(new DOMException("请求已取消", "AbortError"));
  if (callerSignal?.aborted) throw makeUiError("cancelled");
  callerSignal?.addEventListener("abort", onCallerAbort);

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("请求超时", "TimeoutError"));
  }, Math.max(1, timeoutMs));

  try {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${opts.apiKey.trim()}`,
          "Content-Type": "application/json",
        },
        signal: controller.signal,
      });
    } catch (err) {
      const timeoutError = new DOMException("请求超时", "TimeoutError");
      throw classifyFetchError(
        timedOut ? timeoutError : err,
        timedOut || controller.signal.aborted,
      );
    }

    let bodyText = "";
    try {
      bodyText = await response.text();
    } catch {
      bodyText = "";
    }

    if (!response.ok) throw classifyHttpError(response.status, bodyText);

    let data: unknown;
    try {
      data = JSON.parse(bodyText) as unknown;
    } catch {
      throw makeUiError("unknown", "模型列表返回的不是合法 JSON", {
        raw: bodyText.slice(0, 500),
      });
    }

    return extractModelNames(data).map((name, index) => ({
      name,
      available: true,
      sorted: 1000 + index,
    }));
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}
