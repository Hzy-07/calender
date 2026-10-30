#!/usr/bin/env node
/** 键盘/布局诊断：填充输入框后量视口、各层矩形与命中元素 */
import { chromium } from "playwright";

const browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9222");
const page = browser.contexts()[0].pages()[0];
const snap = async (label) => {
  const data = await page.evaluate(() => {
    const byCls = (name) =>
      [...document.querySelectorAll("div")].find(
        (d) => typeof d.className === "string" && d.className.includes(name),
      );
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) };
    };
    const button = document.querySelector('[data-testid="composer-send"]');
    const br = button?.getBoundingClientRect();
    const hit = br ? document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
    return {
      innerHeight,
      visualViewport: window.visualViewport && {
        height: Math.round(window.visualViewport.height),
        offsetTop: Math.round(window.visualViewport.offsetTop),
      },
      docScroll: document.documentElement.scrollHeight,
      scrollY: Math.round(window.scrollY),
      active: document.activeElement?.tagName,
      scrollArea: rect(byCls("scrollArea")),
      composerArea: rect(byCls("composerArea")),
      sendButton: rect(button),
      hit: hit ? `${hit.tagName.toLowerCase()}.${typeof hit.className === "string" ? hit.className : ""}` : null,
    };
  });
  console.log(label, JSON.stringify(data));
};

await page.waitForSelector('[data-testid="composer-textarea"]', { timeout: 20000 });
await snap("before-fill:");
await page.click('[data-testid="composer-textarea"]');
await snap("after-focus:");
await page.fill('[data-testid="composer-textarea"]', "明天上午十点开会");
await page.waitForTimeout(800);
await snap("after-fill:");

await browser.close();
