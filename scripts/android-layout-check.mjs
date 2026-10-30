#!/usr/bin/env node
/** 设备/浏览器布局诊断：看输入框是否固定在底部、页面是否整体可滚动 */
import { chromium } from "playwright";

const browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9222");
const page = browser.contexts()[0].pages()[0];
const info = await page.evaluate(() => {
  const de = document.documentElement;
  const body = document.body;
  const composer = document.querySelector("textarea")?.closest("div[class*='composerArea'], div");
  const rect = composer?.getBoundingClientRect();
  return {
    viewport: { w: innerWidth, h: innerHeight, vv: window.visualViewport?.height },
    doc: { scrollH: de.scrollHeight, clientH: de.clientHeight, scrollY: window.scrollY },
    body: { scrollH: body.scrollHeight, clientH: body.clientHeight, overflow: getComputedStyle(body).overflow },
    htmlOverflow: getComputedStyle(de).overflow,
    app: (() => {
      const el = document.querySelector("main")?.parentElement;
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { cls: el.className, height: cs.height, overflow: cs.overflow, display: cs.display, rect: el.getBoundingClientRect().toJSON() };
    })(),
    mainHeight: document.querySelector("main") ? getComputedStyle(document.querySelector("main")).height : null,
    scrollArea: (() => {
      const el = [...document.querySelectorAll("div")].find((d) => d.className.includes("scrollArea"));
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { overflowY: cs.overflowY, height: cs.height, scrollH: el.scrollHeight, clientH: el.clientHeight };
    })(),
    composerRect: rect ? { top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: Math.round(rect.height) } : null,
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
