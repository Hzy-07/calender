/**
 * Windows 通知桥：本地 HTTP 服务，收集 PowerShell 采集到的通知，供网页端读取。
 *
 * - POST /ingest         采集器投递一条通知（按 id 去重）
 * - GET  /notifications  最近的通知列表（新的在前）
 * - GET  /health         健康检查
 *
 * 只监听 127.0.0.1，不对外网开放；网页端用 CORS 白名单放行任意 localhost。
 */
import http from "node:http";

const PORT = Number(process.env.NOTIFY_BRIDGE_PORT ?? 3101);
const MAX_ITEMS = 200;

/** @type {Map<string, {id:string, app:string, appId:string, title:string, body:string, at:number}>} */
const items = new Map();

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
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
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`);

  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "content-type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Max-Age": "600",
    });
    response.end();
    return;
  }

  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, { ok: true, count: items.size, port: PORT });
    return;
  }

  if (request.method === "GET" && url.pathname === "/notifications") {
    const list = [...items.values()].sort((a, b) => b.at - a.at).slice(0, MAX_ITEMS);
    sendJson(response, 200, { items: list });
    return;
  }

  if (request.method === "POST" && url.pathname === "/ingest") {
    try {
      const text = await readBody(request);
      const parsed = JSON.parse(text);
      const item = normalize(parsed);
      if (!item) {
        sendJson(response, 400, { ok: false, error: "id required" });
        return;
      }
      items.set(item.id, item);
      if (items.size > MAX_ITEMS) {
        const oldest = [...items.values()].sort((a, b) => a.at - b.at)[0];
        if (oldest) items.delete(oldest.id);
      }
      sendJson(response, 200, { ok: true, count: items.size });
    } catch (error) {
      sendJson(response, 400, { ok: false, error: String(error?.message ?? error) });
    }
    return;
  }

  sendJson(response, 404, { ok: false, error: "not found" });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[notify-bridge] listening on http://127.0.0.1:${PORT}`);
});

process.on("SIGINT", () => server.close(() => process.exit(0)));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
