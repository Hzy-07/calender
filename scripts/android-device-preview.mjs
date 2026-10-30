#!/usr/bin/env node
/**
 * 设备端验证日历预览（月 / 3 日 / 日）：
 *  打开「日历」→ 月视图应有 42 格 + 日程 chip → 切 3 日（3 列）→ 切日（1 列）→ 截图
 * 前置：adb forward tcp:9222 localabstract:webview_devtools_remote_<app pid>
 */
import { chromium } from "playwright";

const CDP = process.env.CDP_URL ?? "http://127.0.0.1:9222";
const ARTIFACTS = "e2e/artifacts";

const browser = await chromium.connectOverCDP(CDP);
const page = browser.contexts()[0].pages()[0];
if (!page) throw new Error("WebView 页面没找到（确认 app 在前台、9222 已 forward）");

const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));

async function shot(name) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${ARTIFACTS}/${name}.png` });
  console.log(`      截图：${ARTIFACTS}/${name}.png`);
}

// 用 DOM click，避免移动端坐标点击受 visualViewport 影响
async function tap(selector) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`找不到 ${sel}`);
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  }, selector);
}

await page.locator('[data-testid="open-preview"]').waitFor({ state: "visible", timeout: 20000 });
await tap('[data-testid="open-preview"]');
await page.locator('[data-testid="calendar-preview"]').waitFor({ state: "visible", timeout: 10000 });

const cells = await page.locator('[data-testid="preview-day"]').count();
if (cells !== 42) throw new Error(`月视图应有 42 格，实际 ${cells}`);
const chips = await page.locator('[data-testid="preview-chip"]').count();
if (chips === 0) throw new Error("月视图没有日程 chip（系统日历里应有事件）");
const monthTitle = (await page.locator('[data-testid="preview-title"]').textContent())?.trim() ?? "";
console.log(`✓ 月视图：42 格 / ${chips} 个 chip / 标题「${monthTitle}」`);
await shot("33-device-preview-month");

await tap('[data-testid="preview-view-3day"]');
await page.locator('[data-testid="preview-time"]').waitFor({ state: "visible", timeout: 10000 });
const columns = await page.locator('[data-testid="preview-day-column"]').count();
if (columns !== 3) throw new Error(`3 日视图应有 3 列，实际 ${columns}`);
const timeEvents = await page.locator('[data-testid="preview-time-event"]').count();
console.log(`✓ 3 日视图：3 列 / ${timeEvents} 个时间块`);
await shot("34-device-preview-3day");

await tap('[data-testid="preview-view-day"]');
const dayColumns = await page.locator('[data-testid="preview-day-column"]').count();
if (dayColumns !== 1) throw new Error(`日视图应有 1 列，实际 ${dayColumns}`);
console.log(`✓ 日视图：1 列`);
await shot("35-device-preview-day");

await tap('[data-testid="preview-view-month"]');

// 点 chip → 详情卡片 → 上半日历 / 下半对话分屏
await tap('[data-testid="preview-chip"]');
await page.locator('[data-testid="event-detail"]').waitFor({ state: "visible", timeout: 10000 });
const detailTitle = (await page.locator('[data-testid="event-detail-title"]').textContent())?.trim() ?? "";
if (!detailTitle) throw new Error("详情卡片标题为空");
console.log(`✓ 事件详情卡片：「${detailTitle}」`);
await shot("38-device-event-detail");

await tap('[data-testid="event-detail-edit"]');
await page.locator('[data-testid="event-reference"]').waitFor({ state: "visible", timeout: 10000 });
const seeded = await page.locator('[data-testid="composer-textarea"]').inputValue();
if (!seeded.startsWith("修改这个事件：")) throw new Error(`输入框没有预填编辑指令：${seeded}`);
const splitBoxes = await page.evaluate(() => {
  const cal = document.querySelector('[data-testid="split-calendar"]')?.getBoundingClientRect();
  const composer = document.querySelector('[data-testid="composer-textarea"]')?.getBoundingClientRect();
  return {
    calHeight: cal?.height ?? -1,
    calTop: cal?.top ?? -1,
    composerTop: composer?.top ?? -1,
    viewport: window.innerHeight,
  };
});
if (splitBoxes.calHeight <= 0 || splitBoxes.calHeight > splitBoxes.viewport * 0.65) {
  throw new Error(`分屏日历年占比异常：${JSON.stringify(splitBoxes)}`);
}
if (splitBoxes.composerTop < splitBoxes.calTop + splitBoxes.calHeight) {
  throw new Error(`输入框不在日历下方：${JSON.stringify(splitBoxes)}`);
}
console.log(`✓ 分屏：日历 ${Math.round(splitBoxes.calHeight)}px / 视口 ${splitBoxes.viewport}px`);
await shot("39-device-event-split");

await tap('[data-testid="clear-reference"]');
await page.locator('[data-testid="event-reference"]').waitFor({ state: "hidden", timeout: 10000 });
console.log("✓ 取消引用后回到整页日历");

await tap('[data-testid="preview-close"]');
await page.locator('[data-testid="composer-textarea"]').waitFor({ state: "visible", timeout: 10000 });
console.log("✓ 关闭预览后回到对话");

if (errors.length > 0) throw new Error(`页面运行时报错：${errors.join(" | ")}`);
console.log("== 通过：设备端日历预览三视图 + 详情 + 分屏编辑 ==");
await browser.close();
