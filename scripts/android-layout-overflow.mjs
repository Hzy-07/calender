#!/usr/bin/env node
/** 找出把文档撑高的元素（排除 fixed/sticky 定位与内部滚动容器自身） */
import { chromium } from "playwright";

const browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9222");
const page = browser.contexts()[0].pages()[0];
const out = await page.evaluate(() => {
  const vh = window.innerHeight;
  const rows = [];
  const walk = (el, depth) => {
    for (const child of el.children) {
      const cs = getComputedStyle(child);
      if (cs.position === "fixed" || cs.position === "absolute") {
        // 绝对定位也可能撑高文档，但先记录不递归
      }
      const r = child.getBoundingClientRect();
      if (r.bottom > vh + 1) {
        rows.push({
          depth,
          tag: child.tagName.toLowerCase(),
          cls: typeof child.className === "string" ? child.className : "",
          pos: cs.position,
          overflowY: cs.overflowY,
          bottom: Math.round(r.bottom),
          height: Math.round(r.height),
        });
      }
      walk(child, depth + 1);
    }
  };
  walk(document.body, 0);
  return { vh, scrollH: document.documentElement.scrollHeight, rows: rows.slice(0, 25) };
});
console.log(JSON.stringify(out, null, 2));
await browser.close();
