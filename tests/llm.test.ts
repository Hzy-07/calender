import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Envelope, Settings } from "../lib/types";
import type { LlmMessage } from "../lib/prompt";

vi.mock("../lib/contract", () => ({
  parseEnvelope: vi.fn(),
}));

import { parseEnvelope } from "../lib/contract";
import { getErrorCopy } from "../lib/errors";
import { MAX_IMAGE_BYTES, filesToAttachments, validateImageFile } from "../lib/image";
import {
  parseOnce,
  requestChatCompletion,
  testConnection,
} from "../lib/llm";

const parseEnvelopeMock = vi.mocked(parseEnvelope);

const SETTINGS: Settings = {
  baseUrl: "https://api.example.com/v1/",
  apiKey: "sk-test-key",
  model: "mimo-v2.6-flash",
  imageLongEdge: 768,
};

const EVENTS_ENVELOPE: Envelope = {
  version: "1",
  type: "events",
  events: [],
  note: "ok",
};

type FetchArgs = [input: RequestInfo | URL, init?: RequestInit];

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function rawResponse(body: string, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  } as unknown as Response;
}

function completionBody(content: unknown, usage?: unknown): unknown {
  return {
    choices: [{ index: 0, message: { role: "assistant", content } }],
    ...(usage === undefined ? {} : { usage }),
  };
}

function makeFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return vi.fn(handler);
}

function lastCall(mock: ReturnType<typeof makeFetch>): { url: string; init: RequestInit } {
  const calls = mock.mock.calls as unknown as FetchArgs[];
  const [input, init] = calls[calls.length - 1];
  return { url: String(input), init: init ?? {} };
}

function bodyOf(init: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

function messagesOf(init: RequestInit): LlmMessage[] {
  return bodyOf(init).messages as LlmMessage[];
}

function userContent(messages: LlmMessage[]): string {
  const user = messages.find((m) => m.role === "user");
  if (!user) throw new Error("缺少 user 消息");
  return typeof user.content === "string" ? user.content : JSON.stringify(user.content);
}

beforeEach(() => {
  parseEnvelopeMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("requestChatCompletion", () => {
  it("成功：请求 URL / headers / body 正确，解析 content 与 usage", async () => {
    const fetchMock = makeFetch(async () =>
      jsonResponse(
        completionBody("hello", {
          prompt_tokens: 11,
          completion_tokens: 7,
          total_tokens: 18,
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestChatCompletion({
      settings: SETTINGS,
      messages: [{ role: "user", content: "hi" }],
    });

    expect(result.content).toBe("hello");
    expect(result.usage).toEqual({ prompt: 11, completion: 7, total: 18 });
    expect(typeof result.ms).toBe("number");

    const { url, init } = lastCall(fetchMock);
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-test-key");
    expect(headers["Content-Type"]).toBe("application/json");

    const body = bodyOf(init);
    expect(body.model).toBe("mimo-v2.6-flash");
    expect(body.temperature).toBe(0.1);
    expect(body.max_tokens).toBe(4096);
    expect(body.stream).toBe(false);
    // MiMo 端点显式关闭深度思考，避免思考 token 吃掉 max_tokens
    expect(body.thinking).toEqual({ type: "disabled" });
  });

  it("非 MiMo 端点不追加 thinking 字段", async () => {
    const fetchMock = makeFetch(async () => jsonResponse(completionBody("hello")));
    vi.stubGlobal("fetch", fetchMock);

    await requestChatCompletion({
      settings: { ...SETTINGS, model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1" },
      messages: [{ role: "user", content: "hi" }],
    });

    const { init } = lastCall(fetchMock);
    expect(bodyOf(init).thinking).toBeUndefined();
  });

  it("content 为分片数组时只拼接 text 部分", async () => {
    const fetchMock = makeFetch(async () =>
      jsonResponse(
        completionBody([
          { type: "text", text: "前半" },
          { type: "image_url", image_url: { url: "ignored" } },
          { type: "text", text: "后半" },
        ]),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestChatCompletion({
      settings: SETTINGS,
      messages: [{ role: "user", content: "hi" }],
    });
    expect(result.content).toBe("前半后半");
    expect(result.usage).toBeNull();
  });

  it("401 → auth，且 action 指向设置", async () => {
    vi.stubGlobal(
      "fetch",
      makeFetch(async () => rawResponse('{"error":{"message":"Invalid API key"}}', 401)),
    );

    await expect(
      requestChatCompletion({ settings: SETTINGS, messages: [] }),
    ).rejects.toMatchObject({ kind: "auth", status: 401, action: "settings" });

    try {
      await requestChatCompletion({ settings: SETTINGS, messages: [] });
    } catch (err) {
      const copy = getErrorCopy(err as import("../lib/types").UiError);
      expect(copy.title).toContain("Key");
      expect(copy.actionLabel).toBe("检查 Key");
    }
  });

  it("429 → rate_limit", async () => {
    vi.stubGlobal("fetch", makeFetch(async () => rawResponse("rate limited", 429)));
    await expect(
      requestChatCompletion({ settings: SETTINGS, messages: [] }),
    ).rejects.toMatchObject({ kind: "rate_limit", status: 429 });
  });

  it("400 且提示不支持图片 → vision_unsupported", async () => {
    vi.stubGlobal(
      "fetch",
      makeFetch(async () =>
        rawResponse('{"error":{"message":"model does not support image input"}}', 400),
      ),
    );
    await expect(
      requestChatCompletion({ settings: SETTINGS, messages: [] }),
    ).rejects.toMatchObject({ kind: "vision_unsupported" });
  });

  it("5xx → server", async () => {
    vi.stubGlobal("fetch", makeFetch(async () => rawResponse("upstream error", 503)));
    await expect(
      requestChatCompletion({ settings: SETTINGS, messages: [] }),
    ).rejects.toMatchObject({ kind: "server", status: 503 });
  });

  it("超时（AbortError 由超时触发）→ timeout", async () => {
    const fetchMock = makeFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) return;
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestChatCompletion({
        settings: SETTINGS,
        messages: [{ role: "user", content: "hi" }],
        timeoutMs: 20,
      }),
    ).rejects.toMatchObject({ kind: "timeout" });
  });

  it("调用方主动取消 → cancelled", async () => {
    const fetchMock = makeFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) return;
          if (signal.aborted) {
            reject(signal.reason);
            return;
          }
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const controller = new AbortController();
    const pending = requestChatCompletion({
      settings: SETTINGS,
      messages: [{ role: "user", content: "hi" }],
      signal: controller.signal,
      timeoutMs: 60_000,
    });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ kind: "cancelled" });
  });

  it("网络 TypeError → network", async () => {
    vi.stubGlobal(
      "fetch",
      makeFetch(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(
      requestChatCompletion({ settings: SETTINGS, messages: [] }),
    ).rejects.toMatchObject({ kind: "network" });
  });
});

describe("parseOnce", () => {
  it("首轮即通过校验：attempts=1", async () => {
    parseEnvelopeMock.mockReturnValue({ ok: true, envelope: EVENTS_ENVELOPE });
    vi.stubGlobal(
      "fetch",
      makeFetch(async () =>
        jsonResponse(completionBody("```calendar-json\n{}\n```")),
      ),
    );

    const result = await parseOnce({
      settings: SETTINGS,
      text: "下周三 14:00 开会",
      imageIndex: -1,
      imageTotal: 0,
      timeZone: "Asia/Shanghai",
    });

    expect(result.attempts).toBe(1);
    expect(result.envelope).toEqual(EVENTS_ENVELOPE);
    expect(result.rawText).toContain("calendar-json");
    expect(result.ms).toBeGreaterThanOrEqual(0);
    expect(parseEnvelopeMock).toHaveBeenCalledTimes(1);
    expect(parseEnvelopeMock.mock.calls[0][1]).toMatchObject({
      imageIndex: -1,
      timeZone: "Asia/Shanghai",
    });
  });

  it("首轮校验失败 → 带修复指令重试，成功后 attempts=2", async () => {
    parseEnvelopeMock
      .mockReturnValueOnce({ ok: false, error: "events[0].startAt 不是合法时间" })
      .mockReturnValueOnce({ ok: true, envelope: EVENTS_ENVELOPE });

    const fetchMock = makeFetch(async () =>
      jsonResponse(completionBody("```calendar-json\n{}\n```")),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await parseOnce({
      settings: SETTINGS,
      text: "下周三 14:00 开会",
      imageIndex: -1,
      imageTotal: 0,
      timeZone: "Asia/Shanghai",
    });

    expect(result.attempts).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const calls = fetchMock.mock.calls as unknown as FetchArgs[];
    const secondInit = calls[1][1] ?? {};
    const secondMessages = messagesOf(secondInit);
    const secondUser = userContent(secondMessages);
    expect(secondUser).toContain("上一次输出未通过校验：");
    expect(secondUser).toContain("events[0].startAt 不是合法时间");
    expect(secondUser).toContain("```calendar-json");
    // 第一次请求不含修复指令
    const firstInit = calls[0][1] ?? {};
    expect(userContent(messagesOf(firstInit))).not.toContain("上一次输出未通过校验");
  });

  it("两轮都非法 → 抛 invalid_json 并携带 raw", async () => {
    parseEnvelopeMock.mockReturnValue({ ok: false, error: "缺少 events" });
    vi.stubGlobal(
      "fetch",
      makeFetch(async () => jsonResponse(completionBody("这不是 JSON"))),
    );

    await expect(
      parseOnce({
        settings: SETTINGS,
        text: "开会",
        imageIndex: 0,
        imageTotal: 1,
        timeZone: "Asia/Shanghai",
        imageDataUrl: "data:image/jpeg;base64,AAAA",
      }),
    ).rejects.toMatchObject({ kind: "invalid_json", raw: "这不是 JSON" });

    expect(parseEnvelopeMock).toHaveBeenCalledTimes(2);
  });
});

describe("testConnection", () => {
  it("成功：ok=true，max_tokens=8 / temperature=0 / ping", async () => {
    const fetchMock = makeFetch(async () => jsonResponse(completionBody("pong")));
    vi.stubGlobal("fetch", fetchMock);

    const result = await testConnection(SETTINGS);
    expect(result.ok).toBe(true);
    if (result.ok) expect(typeof result.ms).toBe("number");

    const { init } = lastCall(fetchMock);
    const body = bodyOf(init);
    expect(body.max_tokens).toBe(8);
    expect(body.temperature).toBe(0);
    expect(messagesOf(init)).toEqual([{ role: "user", content: "ping" }]);
  });

  it("失败：返回 ok=false 与分类后的 UiError，不抛异常", async () => {
    vi.stubGlobal(
      "fetch",
      makeFetch(async () => rawResponse('{"error":"unauthorized"}', 401)),
    );

    const result = await testConnection(SETTINGS);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("auth");
      expect(result.error.status).toBe(401);
    }
  });
});

describe("validateImageFile / filesToAttachments（node 可测的纯校验部分）", () => {
  it("合法 PNG 返回 null", () => {
    const file = new File([new Uint8Array([1, 2, 3])], "a.png", {
      type: "image/png",
    });
    expect(validateImageFile(file)).toBeNull();
  });

  it("不支持的格式 → image_invalid", () => {
    const file = new File(["x"], "a.gif", { type: "image/gif" });
    const error = validateImageFile(file);
    expect(error).toMatchObject({ kind: "image_invalid", action: "compress" });
    expect(error?.message).toContain("PNG / JPEG / WebP");
  });

  it("空文件 → image_invalid", () => {
    const file = new File([], "empty.png", { type: "image/png" });
    expect(validateImageFile(file)?.kind).toBe("image_invalid");
  });

  it("超过 10MB → image_invalid", () => {
    const file = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], "big.png", {
      type: "image/png",
    });
    expect(validateImageFile(file)?.kind).toBe("image_invalid");
  });

  it("超过 4 张的部分收集错误且不中断其余文件", async () => {
    const bad = (name: string) => new File(["x"], name, { type: "text/plain" });
    const { attachments, errors } = await filesToAttachments(
      [bad("1.txt"), bad("2.txt"), bad("3.txt"), bad("4.txt"), bad("5.txt")],
      768,
    );
    expect(attachments).toEqual([]);
    // 1 条「超过 4 张」+ 4 条格式错误
    expect(errors).toHaveLength(5);
    expect(errors.every((e) => e.kind === "image_invalid")).toBe(true);
  });
});