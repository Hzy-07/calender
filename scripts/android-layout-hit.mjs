#!/usr/bin/env node
/** 量当前页面各层矩形 + 命中的元素，定位「输入框被内容盖住」 */
import { chromium } from "playwright";

const browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9222");
const page = browser.contexts()[0].pages()[0];
const out = await page.evaluate(() => {
  const pick = (pred) => [...document.querySelectorAll("div")].find(pred);
  const byCls = (name) => pick((d) => typeof d.className === "string" && d.className.includes(name));
  const rect = (el) => (el ? (({ top, bottom, height, left, width }) => ({ top: Math.round(top), bottom: Math.round(bottom), height: Math.round(height), left: Math.round(left), width: Math.round(width) }))(el.getBoundingClientRect()) : null);
  const scrollArea = byCls("scrollArea");
  const composerArea = byCls("composerArea");
  const button = document.querySelector('[data-testid="composer-send"]');
  const br = button?.getBoundingClientRect();
  const hit = br ? document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
  return {
    scrollArea: { rect: rect(scrollArea), position: scrollArea && getComputedStyle(scrollArea).position, zIndex: scrollArea && getComputedStyle(scrollArea).zIndex },
    composerArea: { rect: rect(composerArea), position: composerArea && getComputedStyle(composerArea).position },
    sendButton: rect(button),
    hitAtSend: hit ? { tag: hit.tagName.toLowerCase(), cls: typeof hit.className === "string" ? hit.className : "" } : null,
    elementAtSendPath: br
      ? document
          .elementsFromPoint(br.left + br.width / 2, br.top + br.height / 2)
          .slice(0, 5)
          .map((el) => `${el.tagName.toLowerCase()}.${typeof el.className === "string" ? el.className : ""}`)
      : [],
  };
});
console.log(JSON.stringify(out, null, 2));
await browser.close();
