#!/usr/bin/env node
/**
 * 设备端 Bridge 诊断：连上 WebView 的 CDP 端点，直接向原生发一条请求并打印回包。
 *
 * 用法：
 *   1) adb -s <serial> forward tcp:9222 localabstract:webview_devtools_remote_<app pid>
 *   2) node scripts/android-diag-bridge.mjs [type] [json]
 *      例如 node scripts/android-diag-bridge.mjs calendar.ensure '{}'
 *   3) 或 node scripts/android-diag-bridge.mjs snapshot   # 一次打印权限/通知/日历查询
 */
import { chromium } from "playwright";

const CDP_URL = process.env.CDP_URL || "http://127.0.0.1:9222";
const type = process.argv[2] || "calendar.permissions";
const payloadArg = process.argv[3] || "{}";

const browser = await chromium.connectOverCDP(CDP_URL);
const context = browser.contexts()[0];
const page = context.pages()[0];
if (!page) throw new Error("WebView 页面没找到（确认 app 在前台、9222 已 forward）");

const snapshot = type === "snapshot";

const result = await page.evaluate(
  async ({ snapshot, type, payloadArg }) => {
    const wraps = [];
    const prev = window.__calendarBridge;
    window.__calendarBridge = (raw) => {
      wraps.push(raw);
      try {
        prev?.(raw);
      } catch {
        /* ignore */
      }
    };
    const send = (t, p = {}) => {
      const requestId = `${t}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      window.CalendarBridge.post(JSON.stringify({ v: 1, type: t, requestId, payload: p }));
      return requestId;
    };
    if (snapshot) {
      send("calendar.permissions");
      send("notification.status");
      await new Promise((r) => setTimeout(r, 1500));
      send("calendar.ensure");
      await new Promise((r) => setTimeout(r, 2500));
      send("calendar.query", { daysBack: 30, daysForward: 30 });
    } else {
      send(type, JSON.parse(payloadArg));
    }
    await new Promise((r) => setTimeout(r, 4000));
    window.__calendarBridge = prev;
    return {
      hasBridge: typeof window.CalendarBridge?.post === "function",
      topbar: document.body.innerText.split("\n").slice(0, 6),
      replies: wraps,
    };
  },
  { snapshot, type, payloadArg },
);

console.log(JSON.stringify(result, null, 2));
await browser.close();
