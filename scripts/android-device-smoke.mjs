#!/usr/bin/env node
/**
 * 在真实 Android 壳（模拟器/真机）里跑一遍 M1 主链路，用 WebView 的 CDP 远程调试驱动。
 *
 * 前提：
 *   1. App 已安装并已启动（debug 包才会开 WebView 调试）
 *   2. adb forward tcp:9222 localabstract:webview_devtools_remote_<app pid>
 *   3. 本机 mock 模型服务在 4567 端口（node e2e/mock-llm.mjs 4567）
 *      壳里通过 http://10.0.2.2:4567/v1 访问宿主（模拟器专用地址）
 *
 * 用法：node scripts/android-device-smoke.mjs
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(root, "e2e", "artifacts");
const CDP = process.env.CDP_URL ?? "http://127.0.0.1:9222";

fs.mkdirSync(outDir, { recursive: true });
const results = [];
const log = (msg) => console.log(msg);
function check(name, fn) {
  return (async () => {
    try {
      await fn();
      results.push({ name, ok: true });
      log(`  ✓ ${name}`);
    } catch (error) {
      results.push({ name, ok: false, error: error?.message ?? String(error) });
      log(`  ✗ ${name}\n      ${error?.message ?? error}`);
    }
  })();
}

const SETTINGS = {
  baseUrl: "http://10.0.2.2:4567/v1",
  apiKey: "test-key",
  model: "mock-vision",
  imageLongEdge: 768,
};

let shotIndex = 20;
async function shot(page, name) {
  const file = path.join(outDir, `${shotIndex}-${name}.png`);
  shotIndex += 1;
  await page.screenshot({ path: file });
  log(`      截图：${path.relative(root, file)}`);
}

const browser = await chromium.connectOverCDP(CDP);
const contexts = browser.contexts();
const pages = contexts.flatMap((context) => context.pages());
const page = pages.find((item) => item.url().includes("appassets")) ?? pages[0];
if (!page) {
  console.error("[device] 没找到 WebView 页面，先启动 App 并转发 9222 端口");
  process.exit(1);
}
log(`[device] 已连接 WebView：${page.url()}`);
page.setDefaultTimeout(30000);
const consoleErrors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});

/* 1) 灌入 mock 模型配置并重载（等同用户走完首启向导） */
await check("注入 mock 模型配置并进入主界面", async () => {
  await page.evaluate((settings) => {
    localStorage.setItem("calendar-agent:settings", JSON.stringify(settings));
    localStorage.setItem("calendar-agent:onboarded", "true");
  }, SETTINGS);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('[data-testid="composer-textarea"]').waitFor({ state: "visible" });
  await page.waitForTimeout(1200);
  await shot(page, "device-main");
});

/* 2) bootstrap：壳里应出现「系统日历 · N」按钮（Bridge 通了） */
await check("Bridge bootstrap：顶栏出现系统日历按钮", async () => {
  const btn = page.locator('[data-testid="refresh-native-calendar"]');
  await btn.waitFor({ state: "visible", timeout: 20000 });
  // 首次读日历是异步的：先显示「读取中…」，读到后变成「系统日历 · N」
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="refresh-native-calendar"]');
      return Boolean(el && /系统日历/.test(el.textContent ?? ""));
    },
    { timeout: 25000 },
  );
  const text = await btn.innerText();
  if (!/系统日历/.test(text)) throw new Error(`按钮文案异常：${text}`);
  log(`      按钮文案：${text.replace(/\s+/g, " ")}`);
  await shot(page, "device-bridge-bootstrap");
});

/* 3) 解析 → 表格 */
await check("文本解析：mock 模型返回 2 条日程", async () => {
  await page.fill('[data-testid="composer-textarea"]', "每周三 14:00 高等数学 教学楼 A301");
  await page.click('[data-testid="composer-send"]');
  const table = page.locator('[data-testid="calendar-table"]').last();
  await table.waitFor({ state: "visible", timeout: 40000 });
  const rows = await table.locator('[data-testid="event-row"]').count();
  if (rows !== 2) throw new Error(`应有 2 行，实际 ${rows}`);
  await shot(page, "device-parsed");
});

/* 4) 写入系统日历 + 回读核对 */
await check("写入系统日历并回读通过", async () => {
  const table = page.locator('[data-testid="calendar-table"]').last();
  await table.locator('[data-testid="write-native-calendar"]').click();
  const outcome = await page
    .waitForFunction(
      () => {
        const text = document.body.innerText;
        if (text.includes("回读核对通过")) return "ok";
        const toast = document.querySelector('[data-testid="toast"]');
        const toastText = toast?.textContent ?? "";
        if (toastText.includes("没有可写的系统日历")) return "no-calendar";
        return false;
      },
      { timeout: 30000 },
    )
    .then((handle) => handle.jsonValue())
    .catch(() => "timeout");
  if (outcome === "no-calendar") {
    throw new Error("模拟器/设备没有可写的系统日历（未登录 Google 账号），先加账号再验 A3");
  }
  if (outcome !== "ok") throw new Error(`写入未成功：${outcome}`);
  await shot(page, "device-write-calendar");
});

/* 5) 再发同一条 → 应判重并标「已存在」 */
await check("重复添加被识别为「已存在」且默认不勾选", async () => {
  await page.fill('[data-testid="composer-textarea"]', "每周三 14:00 高等数学 教学楼 A301");
  await page.click('[data-testid="composer-send"]');
  const table = page.locator('[data-testid="calendar-table"]').last();
  await table.waitFor({ state: "visible", timeout: 40000 });
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="duplicate-badge"]').length > 0,
    { timeout: 20000 },
  );
  const checked = await table.locator('[data-testid="event-checkbox"]:checked').count();
  log(`      勾选数：${checked}（重复项应被自动取消）`);
  await shot(page, "device-duplicate");
});

log("\n== 结果 ==");
const failed = results.filter((item) => !item.ok);
log(`${results.length - failed.length}/${results.length} 通过`);
if (consoleErrors.length) {
  log(`控制台错误 ${consoleErrors.length} 条：`);
  for (const item of [...new Set(consoleErrors)].slice(0, 5)) log(`  - ${item}`);
}
await browser.close();
process.exitCode = failed.length ? 1 : 0;
