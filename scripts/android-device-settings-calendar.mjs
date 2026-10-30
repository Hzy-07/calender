#!/usr/bin/env node
/**
 * 设备端验证「设置 → 写入日历」选择器：
 *  1) 注入 mock 模型配置
 *  2) 打开设置 → 读取目标日历下拉的选项 → 截图
 *  3) 选中指定日历 → 保存
 *  4) 发一句话解析 → 点「写入系统日历」
 *  5) 断言 toast 通过；日历归属由外部 content query 核对
 *
 * 前置：adb forward tcp:9222 localabstract:webview_devtools_remote_<app pid>；
 *      本机 mock 模型在 4567，壳里 baseUrl = http://10.0.2.2:4567/v1
 */
import { chromium } from "playwright";

const CDP = process.env.CDP_URL ?? "http://127.0.0.1:9222";
const TARGET_CALENDAR_ID = Number(process.env.TARGET_CALENDAR_ID ?? "2");
const ARTIFACTS = "e2e/artifacts";

const browser = await chromium.connectOverCDP(CDP);
const context = browser.contexts()[0];
const page = context.pages()[0];
if (!page) throw new Error("WebView 页面没找到（确认 app 在前台、9222 已 forward）");

const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));

await page.evaluate(() => {
  localStorage.setItem(
    "calendar-agent:settings",
    JSON.stringify({
      baseUrl: "http://10.0.2.2:4567/v1",
      apiKey: "test-key",
      model: "mock-vision",
      imageLongEdge: 768,
      nativeCalendarId: null,
    }),
  );
  localStorage.setItem("calendar-agent:onboarded", "true");
  // 从干净会话开始，避免历史消息里的重复表干扰断言
  localStorage.removeItem("calendar-agent:sessions");
});
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForSelector('[data-testid="composer-textarea"]', { timeout: 20000 });

/**
 * reload 后 bridge 偶发「原生调用超时」（页面刚重建、首次 permissions 请求打空），
 * 这里点一下顶栏「读取系统日历」重试，等它真的读出来再继续。
 */
async function ensureNativeCalendarReady() {
  const refresh = page.locator('[data-testid="refresh-native-calendar"]');
  if ((await refresh.count()) === 0) {
    await page.waitForTimeout(2000);
    if ((await refresh.count()) === 0) throw new Error("壳内没有「读取系统日历」按钮，Bridge 未就绪");
  }
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const label = ((await refresh.textContent()) ?? "").trim();
    if (label.includes("系统日历 ·")) return;
    await refresh.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(2500);
  }
  throw new Error(`系统日历一直没读出来：${(await refresh.textContent()) ?? ""}`);
}

await page.waitForTimeout(2000);
await ensureNativeCalendarReady();
console.log("✓ 壳内系统日历已就绪");

async function shot(name) {
  // 收起软键盘、关掉临时 toast 再截图，避免可视区域被压缩/遮挡
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.waitForTimeout(300);
  await page
    .locator('[data-testid="toast"] button[aria-label="关闭提示"], [data-testid="toast"] button')
    .last()
    .click({ timeout: 1500 })
    .catch(() => {});
  await page.locator('[data-testid="toast"]').waitFor({ state: "hidden", timeout: 4000 }).catch(() => {});
  await page.screenshot({ path: `${ARTIFACTS}/${name}.png` });
  console.log(`      截图：${ARTIFACTS}/${name}.png`);
}

// 1) 打开设置，读下拉选项
await page.click('[data-testid="open-settings"]');
await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "visible" });
await page.locator('[data-testid="settings-calendar"]').waitFor({ state: "visible", timeout: 15000 });
// 日历列表是异步读的（ensure + list），等它真的填满再读选项
await page
  .waitForFunction(
    () => document.querySelectorAll('[data-testid="settings-calendar"] option').length > 1,
    undefined,
    { timeout: 20000 },
  )
  .catch(() => {});

const options = await page.locator('[data-testid="settings-calendar"] option').evaluateAll((els) =>
  els.map((el) => ({ value: el.value, label: el.textContent?.trim() ?? "" })),
);
console.log("日历下拉选项：", JSON.stringify(options, null, 2));
// 滚到「写入日历」区块、等 toast 消失后再截图
await page
  .locator('[data-testid="settings-calendar"]')
  .evaluate((el) => el.scrollIntoView({ block: "center" }));
await page.locator('[data-testid="toast"]').waitFor({ state: "hidden", timeout: 8000 }).catch(() => {});
await shot("25-device-settings-calendar");

const hasTarget = options.some((option) => option.value === String(TARGET_CALENDAR_ID));
if (!hasTarget) throw new Error(`下拉里没有 id=${TARGET_CALENDAR_ID} 的日历：${JSON.stringify(options)}`);

// 2) 选中目标日历并保存
await page.selectOption('[data-testid="settings-calendar"]', String(TARGET_CALENDAR_ID));
await page.click('[data-testid="settings-save"]');
await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "hidden", timeout: 15000 });

const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("calendar-agent:settings") ?? "{}"));
if (Number(saved.nativeCalendarId) !== TARGET_CALENDAR_ID) {
  throw new Error(`设置没存住目标日历：${JSON.stringify(saved)}`);
}
console.log(`✓ 设置已保存 nativeCalendarId=${saved.nativeCalendarId}`);

// 3) 解析一句话并写日历
// 注意：设备上软键盘弹出后 visualViewport 会缩小，Playwright 的坐标点击会打到别处，
// 这里用 Enter 发送（Composer 原生支持 Enter 发送），避免坐标点击。
await page.click('[data-testid="composer-textarea"]');
await page.fill('[data-testid="composer-textarea"]', "每周三 14:00 高等数学 教学楼 A301");
await page.keyboard.press("Enter");
await page.locator('[data-testid="write-native-calendar"]').first().waitFor({ state: "visible", timeout: 30000 });
// 这条消息可能被判重而默认不勾选；全选后写，正好验证「写进指定日历」
await page.locator('[data-testid="event-checkbox"]').first().waitFor({ state: "visible", timeout: 15000 });
// 可能被判重而默认不勾选：用 DOM click 逐个勾上（React 会收到 click）；
// 不用 Playwright 的 check()，它和设备端重渲染会抢状态。
await page.evaluate(() => {
  document
    .querySelectorAll('[data-testid="event-checkbox"]')
    .forEach((el) => {
      if (el instanceof HTMLInputElement && !el.checked) el.click();
    });
});
await page.waitForTimeout(600);
const writeButton = page.locator('[data-testid="write-native-calendar"]').last();
await writeButton.waitFor({ state: "visible", timeout: 15000 });
// 收起键盘后再点，避免 visualViewport 偏移导致坐标点击错位
await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
await page.waitForTimeout(400);
await writeButton.click();
// 上一个 toast 可能还挂着（「设置已保存到本机」），等写入结果的文案出现
await page
  .waitForFunction(
    () => {
      const text = document.querySelector('[data-testid="toast"]')?.textContent ?? "";
      return text.includes("已写入") || text.includes("失败");
    },
    undefined,
    { timeout: 30000 },
  )
  .catch(() => {});

const toast = (await page.locator('[data-testid="toast"]').textContent()) ?? "";
console.log(`toast: ${toast.trim()}`);
if (!toast.includes("回读核对通过") && !toast.includes("已写入系统日历")) {
  throw new Error(`写入没有成功：${toast}`);
}
await shot("26-device-write-target-calendar");

if (errors.length > 0) throw new Error(`页面运行时报错：${errors.join(" | ")}`);
console.log(`== 通过：写入目标日历 id=${TARGET_CALENDAR_ID} ==`);
await browser.close();
