/**
 * Windows 通知桥：本地 HTTP 服务，收集 PowerShell 采集到的通知，供网页端读取。
 *
 * - POST /ingest         采集器投递一条通知（按 id 去重）
 * - GET  /notifications  最近的通知列表（新的在前）
 * - GET  /health         健康检查
 *
 * 安全边界：
 * - 只监听 127.0.0.1，不对外网开放；
 * - 浏览器来源只放行 http://localhost[:端口] 与 http://127.0.0.1[:端口]，
 *   其它 Origin 一律 403 —— 否则任意网页都能读走通知全文、或伪造通知；
 * - 没有 Origin 的请求（curl / PowerShell 采集器）放行：那是本机进程之间的调用。
 */
import http from "node:http";

const PORT = Number(process.env.NOTIFY_BRIDGE_PORT ?? 3101);
const MAX_ITEMS = 200;

/** 只允许本机页面，端口不限（3000 被占时 Next 会换 3001） */
const ALLOWED_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

/** @type {Map<string, {id:string, app:string, appId:string, title:string, body:string, at:number}>} */
const items = new Map();

export function isAllowedOrigin(origin) {
  return typeof origin === "string" && ALLOWED_ORIGIN.test(origin);
}

function corsHeaders(origin) {
  if (!isAllowedOrigin(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function sendJson(response, status, payload, origin) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...corsHeaders(origin),
  });
  response.end(body);
}

function readBody(request, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("payload too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function normalize(raw) {
  const id = String(raw.id ?? "").trim();
  if (!id) return null;
  return {
    id,
    app: String(raw.app ?? "未知应用").slice(0, 80),
    appId: String(raw.appId ?? "").slice(0, 200),
    title: String(raw.title ?? "").slice(0, 300),
    body: String(raw.body ?? "").slice(0, 4000),
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : Date.now(),
  };
}

const server = http.createServer(async (request, response) => {
  const origin = request.headers.origin;

  // 带 Origin 的浏览器请求：不是本机页面就直接拒，连 CORS 头都不给
  if (origin !== undefined && !isAllowedOrigin(origin)) {
    sendJson(response, 403, { ok: false, error: "origin not allowed" }, undefined);
    return;
  }

  const url = new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`);

  if (request.method === "OPTIONS") {
    if (origin === undefined) {
      sendJson(response, 403, { ok: false, error: "origin required" }, undefined);
      return;
    }
    response.writeHead(204, corsHeaders(origin));
    response.end();
    return;
  }

  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, { ok: true, count: items.size, port: PORT }, origin);
    return;
  }

  if (request.method === "GET" && url.pathname === "/notifications") {
    const list = [...items.values()].sort((a, b) => b.at - a.at).slice(0, MAX_ITEMS);
    sendJson(response, 200, { items: list }, origin);
    return;
  }

  if (request.method === "POST" && url.pathname === "/ingest") {
    try {
      const text = await readBody(request);
      const parsed = JSON.parse(text);
      const item = normalize(parsed);
      if (!item) {
        sendJson(response, 400, { ok: false, error: "id required" }, origin);
        return;
      }
      items.set(item.id, item);
      if (items.size > MAX_ITEMS) {
        const oldest = [...items.values()].sort((a, b) => a.at - b.at)[0];
        if (oldest) items.delete(oldest.id);
      }
      sendJson(response, 200, { ok: true, count: items.size }, origin);
    } catch (error) {
      sendJson(response, 400, { ok: false, error: String(error?.message ?? error) }, origin);
    }
    return;
  }

  sendJson(response, 404, { ok: false, error: "not found" }, origin);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[notify-bridge] listening on http://127.0.0.1:${PORT}`);
});

process.on("SIGINT", () => server.close(() => process.exit(0)));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
