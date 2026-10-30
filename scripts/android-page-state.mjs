#!/usr/bin/env node
/** 抓当前页面状态：toast / 输入框 / 表格数量 / 末尾文本 */
import { chromium } from "playwright";

const browser = await chromium.connectOverCDP(process.env.CDP_URL || "http://127.0.0.1:9222");
const page = browser.contexts()[0].pages()[0];
const info = await page.evaluate(() => {
  const q = (sel) => document.querySelector(sel);
  return {
    toast: q('[data-testid="toast"]')?.textContent?.trim() ?? null,
    textarea: q('[data-testid="composer-textarea"]')?.value ?? null,
    tables: document.querySelectorAll('[data-testid="calendar-table"]').length,
    writeButtons: document.querySelectorAll('[data-testid="write-native-calendar"]').length,
    tail: document.body.innerText.slice(-500),
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
