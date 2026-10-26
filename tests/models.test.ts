import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listModels } from "../lib/models";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function makeFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return vi.fn(handler);
}

const OPTS = { baseUrl: "https://api.example.com/v1/", apiKey: "sk-test" };

describe("listModels", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", makeFetch(async () => jsonResponse({ object: "list", data: [] })));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("请求 {baseUrl}/models 并带上 Bearer 鉴权", async () => {
    const fetchMock = makeFetch(async () =>
      jsonResponse({
        object: "list",
        data: [{ id: "mimo-v2.6-flash" }, { id: "mimo-v2.6-pro" }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const models = await listModels(OPTS);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.com/v1/models");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    expect(models.map((m) => m.name)).toEqual(["mimo-v2.6-flash", "mimo-v2.6-pro"]);
    expect(models[0]).toMatchObject({ available: true, sorted: 1000 });
  });

  it("去重并保持服务商返回顺序", async () => {
    vi.stubGlobal(
      "fetch",
      makeFetch(async () =>
        jsonResponse({
          data: [{ id: "b" }, { id: "a" }, { id: "b" }],
        }),
      ),
    );

    const models = await listModels(OPTS);
    expect(models.map((m) => m.name)).toEqual(["b", "a"]);
  });

  it("兼容 {models:[{name}]} 与裸数组", async () => {
    vi.stubGlobal("fetch", makeFetch(async () => jsonResponse({ models: [{ name: "x" }] })));
    expect((await listModels(OPTS)).map((m) => m.name)).toEqual(["x"]);

    vi.stubGlobal("fetch", makeFetch(async () => jsonResponse(["y", "z"])));
    expect((await listModels(OPTS)).map((m) => m.name)).toEqual(["y", "z"]);
  });

  it("401 归类为 auth 并保留 status", async () => {
    vi.stubGlobal(
      "fetch",
      makeFetch(async () => jsonResponse({ error: { message: "Invalid API Key" } }, 401)),
    );
    await expect(listModels(OPTS)).rejects.toMatchObject({ kind: "auth", status: 401 });
  });

  it("404 交给上层判定「不支持 /models」", async () => {
    vi.stubGlobal("fetch", makeFetch(async () => jsonResponse({}, 404)));
    await expect(listModels(OPTS)).rejects.toMatchObject({ status: 404 });
  });

  it("非法 JSON 抛 unknown", async () => {
    vi.stubGlobal(
      "fetch",
      makeFetch(
        async () =>
          ({
            ok: true,
            status: 200,
            text: async () => "<html>not json</html>",
          }) as unknown as Response,
      ),
    );
    await expect(listModels(OPTS)).rejects.toMatchObject({ kind: "unknown" });
  });

  it("缺少 Base URL 或 Key 时不发请求", async () => {
    const fetchMock = makeFetch(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels({ ...OPTS, baseUrl: "" })).rejects.toBeTruthy();
    await expect(listModels({ ...OPTS, apiKey: "  " })).rejects.toMatchObject({ kind: "auth" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
