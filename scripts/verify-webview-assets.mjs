#!/usr/bin/env node
/**
 * 校验 Android 壳用的静态产物（android/app/src/main/assets）能真正跑起来。
 *
 * 用法：node scripts/verify-webview-assets.mjs
 * 前提：先跑过 node scripts/build-webview.mjs
 *
 * 背景：build-webview.mjs 会把 `_next/` 改名 `web_next/` 并批量改写路径引用
 * （因为 AGP 会丢弃下划线开头的目录）。只要有一处引用没跟上，WebView 里就是白屏，
 * 而这个检查用本地静态服务器 + Chromium 把「加载 → 渲染 → 无 404」跑一遍，
 * 比装模拟器快得多。
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const assetsDir = path.join(root, "android", "app", "src", "main", "assets");
const artifactDir = path.join(root, "e2e", "artifacts");
const port = 3125;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

if (!fs.existsSync(path.join(assetsDir, "index.html"))) {
  console.error("[verify] 没找到 android/app/src/main/assets/index.html，先跑 build-webview.mjs");
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  // 静态导出里没有 favicon，Chrome 会自动请求一次；回 204 避免把「预期内的 404」算成失败
  if (rel === "favicon.ico") {
    res.writeHead(204);
    res.end();
    return;
  }
  const full = path.join(assetsDir, rel);
  if (!full.startsWith(assetsDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": MIME[path.extname(full).toLowerCase()] ?? "application/octet-stream" });
  fs.createReadStream(full).pipe(res);
});

const problems = [];

await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${port}`;

let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 420, height: 880 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => problems.push(`requestfailed: ${req.url()}`));
  page.on("response", (res) => {
    if (res.status() >= 400) problems.push(`http ${res.status()}: ${res.url()}`);
  });

  await page.goto(`${origin}/index.html`, { waitUntil: "load", timeout: 30_000 });
  await page.waitForSelector('[data-testid="composer-textarea"]', { timeout: 15_000 });
  await page.waitForSelector('[data-testid="open-snapshot"]', { timeout: 15_000 });

  const title = await page.title();
  const hasBrand = await page.locator("text=日程 Agent").first().isVisible();

  fs.mkdirSync(artifactDir, { recursive: true });
  const shotPath = path.join(artifactDir, "14-webview-assets.png");
  await page.screenshot({ path: shotPath, fullPage: false });
  console.log(`[verify] 页面标题：${title}`);
  console.log(`[verify] 品牌区可见：${hasBrand}`);
  console.log(`[verify] 截图：${path.relative(root, shotPath)}`);
} catch (error) {
  problems.push(`渲染失败：${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser?.close();
  server.close();
}

if (problems.length) {
  console.error(`[verify] 失败 ${problems.length} 项：`);
  for (const item of [...new Set(problems)].slice(0, 20)) console.error(`  - ${item}`);
  process.exit(1);
}
console.log("[verify] 通过：静态产物可直接加载，无 404 / 控制台错误");
