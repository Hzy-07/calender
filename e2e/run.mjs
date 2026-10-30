/**
 * Web demo 端到端验证（Playwright + 系统 Chrome）
 *
 * 前置：依赖已安装（pnpm install），系统安装 Chrome。
 * 用法：pnpm e2e（会自动启动 mock 模型服务；若 3000 端口无 dev server，也会自动启动）
 *
 * 覆盖：首启向导 / 文本解析 / 表格编辑 / 导出 .ics / 复制 Markdown /
 *       追问与回答 / 多图合并 / 401 错误态 / JSON 修复重试 / 未配置示例 / 移动端布局
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { chromium } from "playwright";

const ROOT = process.cwd();
const APP_URL = process.env.E2E_URL || "http://127.0.0.1:3000";
const MOCK_PORT = Number(process.env.MOCK_PORT || 4567);
const ARTIFACTS = path.join(ROOT, "e2e", "artifacts");
fs.mkdirSync(ARTIFACTS, { recursive: true });

const results = [];
let currentStep = "";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function check(name, fn) {
  return async () => {
    currentStep = name;
    const started = Date.now();
    try {
      await fn();
      results.push({ name, ok: true, ms: Date.now() - started });
      console.log(`  ✓ ${name} (${Date.now() - started}ms)`);
    } catch (error) {
      results.push({ name, ok: false, ms: Date.now() - started, error: String(error?.message || error) });
      console.log(`  ✗ ${name}: ${error?.message || error}`);
      if (globalThis.__page) {
        const body = await globalThis.__page.locator("body").innerText().catch(() => "");
        fs.writeFileSync(
          path.join(ARTIFACTS, `failure-${results.length}.txt`),
          `${name}\n\n${error?.stack || error}\n\n--- body ---\n${body.slice(-4000)}`,
        );
      }
    }
  };
}

async function shot(page, name) {
  try {
    await page.screenshot({ path: path.join(ARTIFACTS, `${name}.png`), fullPage: false });
  } catch {
    /* ignore */
  }
}

function waitForHttp(url, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const request = http.get(url, (response) => {
        response.resume();
        if (response.statusCode && response.statusCode < 500) return resolve(true);
        retry();
      });
      request.on("error", retry);
      request.setTimeout(2000, () => {
        request.destroy();
        retry();
      });
      function retry() {
        if (Date.now() - started > timeoutMs) reject(new Error(`等待 ${url} 超时`));
        else setTimeout(tick, 400);
      }
    };
    tick();
  });
}

function killTree(pid) {
  if (!pid) return;
  try {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
  } catch {
    /* ignore */
  }
}

async function main() {
  console.log("== 启动 mock 模型服务 ==");
  const mock = spawn(process.execPath, [path.join(ROOT, "e2e", "mock-llm.mjs"), String(MOCK_PORT)], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });
  mock.stdout.on("data", (chunk) => process.stdout.write(`  [mock] ${chunk}`));
  mock.stderr.on("data", (chunk) => process.stderr.write(`  [mock] ${chunk}`));
  await waitForHttp(`http://127.0.0.1:${MOCK_PORT}/health`, 15000);

  let devServer = null;
  try {
    await waitForHttp(APP_URL, 1500);
    console.log("== dev server 已运行 ==");
  } catch {
    console.log("== 启动 dev server（端口 3000，首次编译可能需要 30s+） ==");
    devServer = spawn("pnpm", ["exec", "next", "dev", "-p", "3000"], {
      cwd: ROOT,
      stdio: "ignore",
      shell: true,
    });
    await waitForHttp(APP_URL, 180000);
  }

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    locale: "zh-CN",
    permissions: ["clipboard-read", "clipboard-write"],
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  globalThis.__page = page;
  page.on("console", (message) => {
    if (message.type() === "error") {
      console.log(`  [console.error] ${message.text().slice(0, 500)}`);
    }
  });
  page.on("pageerror", (error) => {
    console.log(`  [pageerror] ${String(error).slice(0, 500)}`);
  });

  const qText = (text) => page.getByText(text, { exact: false }).first();

  await check("首启向导：配置 BYO Key 并测试连接", async () => {
    await page.goto(APP_URL, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="onboarding"]').waitFor({ state: "visible", timeout: 30000 });
    await page.fill('[data-testid="onboarding-base-url"]', `http://127.0.0.1:${MOCK_PORT}/v1`);
    await page.fill('[data-testid="onboarding-api-key"]', "test-key");
    await page.fill('[data-testid="onboarding-model"]', "mock-vision");
    await page.click('[data-testid="onboarding-test"]');
    await page.getByText("连接成功", { exact: false }).first().waitFor({ timeout: 30000 });
    await page.click('[data-testid="onboarding-save"]');
    await page.locator('[data-testid="onboarding"]').waitFor({ state: "hidden", timeout: 15000 });
    await shot(page, "01-after-onboarding");
  })();

  await check("文本解析：表格渲染 + 摘要 + 默认勾选", async () => {
    await page.fill(
      '[data-testid="composer-textarea"]',
      "每周三 14:00 高等数学（教学楼 A301），本周五前提交实验报告",
    );
    await page.click('[data-testid="composer-send"]');
    await page.locator('[data-testid="calendar-table"]').last().waitFor({ state: "visible", timeout: 40000 });
    await page.waitForFunction(
      () => {
        const tables = document.querySelectorAll('[data-testid="calendar-table"]');
        const last = tables[tables.length - 1];
        return last && last.querySelectorAll('[data-testid="event-row"]').length === 2;
      },
      { timeout: 20000 },
    );
    const summary = await page.locator('[data-testid="calendar-table"]').last().locator('[data-testid="table-summary"]').innerText();
    assert(summary.includes("2"), `摘要应包含 2 条，实际：${summary}`);
    const checked = await page
      .locator('[data-testid="calendar-table"]')
      .last()
      .locator('[data-testid="event-checkbox"]:checked')
      .count();
    assert(checked === 2, `默认应勾选 2 条，实际：${checked}`);
    const bodyText = await page.locator('[data-testid="calendar-table"]').last().innerText();
    assert(bodyText.includes("高等数学"), "表格应包含「高等数学」");
    assert(/每周|周三/.test(bodyText), "重复列应展示人话（每周/周三）");
    await shot(page, "02-desktop-table");
  })();

  await check("行编辑：打开编辑面板并改标题", async () => {
    const table = page.locator('[data-testid="calendar-table"]').last();
    await table.locator('[data-testid="event-row"]').first().locator("td").nth(1).click();
    await page.locator('[data-testid="event-edit-dialog"]').waitFor({ state: "visible", timeout: 15000 });
    await page.fill('[data-testid="edit-title"]', "高等数学（已编辑）");
    await page.waitForTimeout(400);
    await shot(page, "03-edit-dialog");
    await page.click('[data-testid="edit-save"]');
    await page.locator('[data-testid="event-edit-dialog"]').waitFor({ state: "hidden", timeout: 15000 });
    await page.waitForFunction(
      () => document.body.innerText.includes("高等数学（已编辑）"),
      { timeout: 15000 },
    );
  })();

  await check("复制 Markdown：得到纯 Markdown 表格", async () => {
    await page.locator('[data-testid="calendar-table"]').last().locator('[data-testid="copy-markdown"]').click();
    await page.waitForTimeout(400);
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    assert(clipboard.includes("|"), "剪贴板应包含 Markdown 表格分隔符");
    assert(clipboard.includes("高等数学（已编辑）"), "剪贴板应包含编辑后的标题");
    assert(!clipboard.includes("<button"), "复制内容不应包含按钮 HTML");
  })();

  await check("导出 .ics：下载文件 + 导入指引", async () => {
    const table = page.locator('[data-testid="calendar-table"]').last();
    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await table.locator('[data-testid="export-ics"]').click();
    const download = await downloadPromise;
    const fileName = download.suggestedFilename();
    const target = path.join(ARTIFACTS, fileName);
    await download.saveAs(target);
    const ics = fs.readFileSync(target, "utf8");
    assert(/^BEGIN:VCALENDAR/m.test(ics), "缺少 BEGIN:VCALENDAR");
    assert(ics.includes("VERSION:2.0"), "缺少 VERSION:2.0");
    assert(ics.includes("PRODID:-//Calendar Agent//Web Demo//CN"), "PRODID 不符合契约");
    assert(ics.includes("BEGIN:VTIMEZONE"), "缺少 VTIMEZONE");
    assert(ics.includes("BEGIN:VEVENT"), "缺少 VEVENT");
    assert(ics.includes("RRULE:FREQ=WEEKLY"), "缺少 RRULE 透传");
    assert(ics.includes("BEGIN:VALARM"), "缺少 VALARM");
    assert(ics.includes("DTSTART;TZID="), "DTSTART 应带 TZID");
    assert(ics.includes("\r\n"), "应使用 CRLF 换行");
    await page.locator('[data-testid="import-guide"]').waitFor({ state: "visible", timeout: 15000 });
    const guideText = await page.locator('[data-testid="import-guide"]').innerText();
    assert(guideText.includes("Google Calendar"), "导入指引应包含 Google Calendar");
    assert(guideText.includes("Outlook"), "导入指引应包含 Outlook");
    await shot(page, "04-import-guide");
    await page.click('[data-testid="import-guide-close"]');
    fs.writeFileSync(
      path.join(ARTIFACTS, "export-check.json"),
      JSON.stringify({ fileName, length: ics.length }, null, 2),
    );
  })();

  await check("读日历查重：导入 .ics 快照后标「已存在」、默认不勾选、导出跳过", async () => {
    const snapshotPath = path.join(ARTIFACTS, "snapshot-e2e.ics");
    fs.writeFileSync(
      snapshotPath,
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//E2E//Snapshot//CN",
        "BEGIN:VEVENT",
        "UID:e2e-existing-1",
        "DTSTAMP:20261030T000000Z",
        "DTSTART:20261104T140000",
        "DTEND:20261104T150000",
        "SUMMARY:高等数学（已编辑）",
        "END:VEVENT",
        "END:VCALENDAR",
        "",
      ].join("\r\n"),
    );

    await page.click('[data-testid="open-snapshot"]');
    const dialog = page.locator('[data-testid="calendar-snapshot-dialog"]');
    await dialog.waitFor({ state: "visible", timeout: 15000 });
    await page.setInputFiles('[data-testid="calendar-snapshot-input"]', snapshotPath);
    await page.waitForTimeout(1200);
    await shot(page, "10-snapshot-dialog");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden", timeout: 15000 });

    await page.locator('[data-testid="duplicate-badge"]').last().waitFor({ state: "visible", timeout: 20000 });
    await page.locator('[data-testid="table-duplicate-summary"]').last().waitFor({ state: "visible", timeout: 20000 });
    const row = page.locator('[data-testid="calendar-table"]').last().locator('[data-duplicate="1"]').first();
    const rowText = await row.innerText();
    assert(rowText.includes("高等数学（已编辑）"), `重复行标题异常：${rowText}`);
    const dupChecked = await row.locator('[data-testid="event-checkbox"]').first().isChecked();
    assert(!dupChecked, "日历中已存在的日程应默认不勾选");
    await shot(page, "11-duplicate-badge");

    const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
    await page.locator('[data-testid="calendar-table"]').last().locator('[data-testid="export-ics"]').click();
    const download = await downloadPromise;
    const target = path.join(ARTIFACTS, "snapshot-export.ics");
    await download.saveAs(target);
    const ics = fs.readFileSync(target, "utf8");
    const eventCount = (ics.match(/BEGIN:VEVENT/g) || []).length;
    assert(eventCount === 1, `重复项应被跳过，VEVENT 数应为 1，实际：${eventCount}`);
    assert(!ics.includes("高等数学（已编辑）"), "导出不应包含日历中已存在的日程");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // 清理快照，避免影响后续用例
    await page.click('[data-testid="open-snapshot"]');
    await dialog.waitFor({ state: "visible", timeout: 15000 });
    await page.click('[data-testid="calendar-snapshot-clear"]');
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden", timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="duplicate-badge"]').length === 0,
      { timeout: 15000 },
    );
  })();

  await check("追问：只写「下周三」触发 1 次 missing_time", async () => {
    await page.fill('[data-testid="composer-textarea"]', "下周三和导师开会");
    await page.click('[data-testid="composer-send"]');
    await page.locator('[data-testid="clarify-bubble"]').last().waitFor({ state: "visible", timeout: 40000 });
    const bubble = page.locator('[data-testid="clarify-bubble"]').last();
    const text = await bubble.innerText();
    assert(/下周三|哪一天|具体/.test(text), `追问文案异常：${text}`);
    const optionCount = await bubble.locator('[data-testid="clarify-option"]').count();
    assert(optionCount >= 2, `追问应有 2–3 个快捷选项，实际：${optionCount}`);
    await shot(page, "05-clarify");
    const tableCountBefore = await page.locator('[data-testid="calendar-table"]').count();
    await bubble.locator('[data-testid="clarify-option"]').first().click();
    await page.waitForFunction(
      (count) => document.querySelectorAll('[data-testid="calendar-table"]').length > count,
      tableCountBefore,
      { timeout: 40000 },
    );
    await page.waitForTimeout(500);
    const answered = await page.locator('[data-testid="clarify-option"][disabled]').count();
    assert(answered > 0, "追问回答后选项应禁用（不出现无限追问）");
  })();

  await check("多图：2 张图逐张解析、按图分组、needsConfirm", async () => {
    const pngs = await page.evaluate(() => {
      function make(text) {
        const canvas = document.createElement("canvas");
        canvas.width = 900;
        canvas.height = 1200;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#111111";
        ctx.font = "32px sans-serif";
        ctx.fillText(text, 48, 96);
        ctx.fillText("周一 8:00 高等数学 A301", 48, 180);
        ctx.fillText("周四 10:00 项目周会", 48, 260);
        return canvas.toDataURL("image/png").split(",")[1];
      }
      return [make("课程表截图"), make("会议通知截图")];
    });
    await page.setInputFiles(
      '[data-testid="composer-file-input"]',
      pngs.map((base64, index) => ({
        name: `shot${index}.png`,
        mimeType: "image/png",
        buffer: Buffer.from(base64, "base64"),
      })),
    );
    await page.waitForFunction(
      () => document.querySelectorAll('img[alt^="shot"]').length === 2,
      { timeout: 30000 },
    );
    const before = await page.locator('[data-testid="calendar-table"]').count();
    await page.fill('[data-testid="composer-textarea"]', "两张图一起看看");
    await page.click('[data-testid="composer-send"]');
    await page.waitForFunction(
      (count) => {
        const tables = document.querySelectorAll('[data-testid="calendar-table"]');
        if (tables.length <= count) return false;
        const last = tables[tables.length - 1];
        return last.querySelectorAll('[data-testid="event-row"]').length === 4;
      },
      before,
      { timeout: 60000 },
    );
    const lastTable = page.locator('[data-testid="calendar-table"]').last();
    const text = await lastTable.innerText();
    assert(text.includes("第 1 张图"), "多图表格应显示「第 1 张图」分组");
    assert(text.includes("第 2 张图"), "多图表格应显示「第 2 张图」分组");
    assert(text.includes("请确认"), "needsConfirm 行应显示「请确认」角标");
    const uncheckedImage1 = await lastTable
      .locator('[data-testid="event-row"][data-event-id] [data-testid="event-checkbox"]')
      .count();
    assert(uncheckedImage1 === 4, "应有 4 个复选框");
    const checkedCount = await lastTable.locator('[data-testid="event-checkbox"]:checked').count();
    assert(checkedCount === 3, `needsConfirm 条目不默认勾选，应勾选 3 条，实际：${checkedCount}`);
    await lastTable.scrollIntoViewIfNeeded();
    await page.locator('[data-testid="toast"]').waitFor({ state: "hidden", timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(250);
    await shot(page, "06-multi-image");
  })();

  await check("401：错误卡片 + 下一步动作", async () => {
    await page.click('[data-testid="open-settings"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "visible" });
    await page.fill('[data-testid="settings-api-key"]', "bad-key");
    await page.click('[data-testid="settings-save"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "hidden" });
    await page.fill('[data-testid="composer-textarea"]', "登记一条明天的会议");
    await page.click('[data-testid="composer-send"]');
    const errorCard = page.locator('[data-testid="error-card"]').last();
    await errorCard.waitFor({ state: "visible", timeout: 30000 });
    const errorText = await errorCard.innerText();
    await shot(page, "07-error-401");
    // 恢复 Key（放在断言前，避免失败中断后续步骤）
    await page.click('[data-testid="open-settings"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "visible" });
    await page.fill('[data-testid="settings-api-key"]', "test-key");
    await page.click('[data-testid="settings-save"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "hidden" });
    assert(/Key|鉴权|无效/.test(errorText), `401 错误提示应包含 Key/鉴权，实际：${errorText}`);
  })();

  await check("JSON 不合法：自动修复重试 1 次后成功", async () => {
    const before = await page.locator('[data-testid="calendar-table"]').count();
    await page.fill('[data-testid="composer-textarea"]', "TRIGGER_INVALID_JSON 记个日程");
    await page.click('[data-testid="composer-send"]');
    await page.waitForFunction(
      (count) => document.querySelectorAll('[data-testid="calendar-table"]').length > count,
      before,
      { timeout: 40000 },
    );
    const metaText = await page.locator('[data-testid="assistant-meta"]').last().innerText();
    assert(/2 次请求/.test(metaText), `修复重试后 meta 应显示 2 次请求，实际：${metaText}`);
  })();

  await check("confirm 追问：点「都是」后继续解析", async () => {
    const before = await page.locator('[data-testid="calendar-table"]').count();
    await page.fill('[data-testid="composer-textarea"]', "TRIGGER_CONFIRM 本周五前交作业");
    await page.click('[data-testid="composer-send"]');
    const bubble = page.locator('[data-testid="clarify-bubble"]').last();
    await bubble.waitFor({ state: "visible", timeout: 30000 });
    const bubbleText = await bubble.innerText();
    assert(/确认|都是|都不是/.test(bubbleText), `confirm 追问文案异常：${bubbleText}`);
    await bubble.locator('[data-testid="clarify-option"]', { hasText: "都是" }).first().click();
    await page.waitForFunction(
      (count) => {
        const tables = document.querySelectorAll('[data-testid="calendar-table"]');
        if (tables.length <= count) return false;
        const last = tables[tables.length - 1];
        return last.querySelectorAll('[data-testid="event-row"]').length >= 1;
      },
      before,
      { timeout: 40000 },
    );
  })();

  await check("429：限流错误卡片 + 稍后重试", async () => {
    await page.fill('[data-testid="composer-textarea"]', "TRIGGER_429 明天上午十点开会");
    await page.click('[data-testid="composer-send"]');
    const card = page.locator('[data-testid="error-card"]').last();
    await card.waitFor({ state: "visible", timeout: 30000 });
    const text = await card.innerText();
    assert(/限流|稍后|频繁/.test(text), `429 文案异常：${text}`);
    await page.getByRole("button", { name: /稍后重试|重试/ }).first().waitFor({ state: "visible", timeout: 5000 });
  })();

  await check("图片过大：11MB 被拦截并提示", async () => {
    await page.setInputFiles('[data-testid="composer-file-input"]', {
      name: "big.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(11 * 1024 * 1024, 1),
    });
    const toast = page.locator('[data-testid="toast"]');
    await toast.waitFor({ state: "visible", timeout: 15000 });
    const text = await toast.innerText();
    assert(/10MB|10 MB|超过|压缩/.test(text), `超大图片提示异常：${text}`);
    const attached = await page.locator('img[alt^="big"]').count();
    assert(attached === 0, "超大图片不应进入待发送附件");
  })();

  await check("断网：网络错误提示 + 可重试", async () => {
    // 触发一次失败，验证浏览器直连失败时的中文提示
    await context.setOffline(true);
    try {
      await page.fill('[data-testid="composer-textarea"]', "断网测试：明天上午十点开会");
      await page.waitForFunction(
        () => {
          const send = document.querySelector('[data-testid="composer-send"]');
          const textarea = document.querySelector('[data-testid="composer-textarea"]');
          return Boolean(send && !send.disabled && textarea && textarea.value.length > 0);
        },
        { timeout: 15000 },
      );
      await page.click('[data-testid="composer-send"]');
      const card = page.locator('[data-testid="error-card"]').last();
      await card.waitFor({ state: "visible", timeout: 30000 });
      const text = await card.innerText();
      assert(/网络|连接|离线/.test(text), `断网文案异常：${text}`);
    } finally {
      await context.setOffline(false);
    }
  })();

  await check("模型不支持图片：换模型引导", async () => {
    await page.click('[data-testid="open-settings"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "visible" });
    await page.fill('[data-testid="settings-api-key"]', "no-vision-key");
    await page.click('[data-testid="settings-save"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "hidden" });
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 240;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 320, 240);
      ctx.fillStyle = "#111111";
      ctx.font = "20px sans-serif";
      ctx.fillText("会议通知", 24, 60);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await page.setInputFiles('[data-testid="composer-file-input"]', {
      name: "note.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
    await page.waitForFunction(
      () => document.querySelectorAll('img[alt^="note"]').length === 1,
      { timeout: 20000 },
    );
    await page.fill('[data-testid="composer-textarea"]', "帮我看看这张图");
    await page.click('[data-testid="composer-send"]');
    const card = page.locator('[data-testid="error-card"]').last();
    await card.waitFor({ state: "visible", timeout: 30000 });
    const text = await card.innerText();
    assert(/不支持图片|视觉|换模型/.test(text), `图片能力错误文案异常：${text}`);
    // 恢复可用 Key，并刷新页面清掉 composer 里残留的附件
    await page.click('[data-testid="open-settings"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "visible" });
    await page.fill('[data-testid="settings-api-key"]', "test-key");
    await page.click('[data-testid="settings-save"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "hidden" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="composer"]').waitFor({ state: "visible", timeout: 30000 });
  })();

  await check("?debug=1：调试面板可展开显示请求记录", async () => {
    // 未带 ?debug=1 时不允许出现调试面板
    await page.goto(APP_URL, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="composer"]').waitFor({ state: "visible", timeout: 30000 });
    assert(
      (await page.locator('[data-testid="debug-panel"]').count()) === 0,
      "未加 ?debug=1 时不应渲染调试面板",
    );
    await page.goto(`${APP_URL}/?debug=1`, { waitUntil: "domcontentloaded" });
    const toggle = page.locator('[data-testid="debug-panel"]');
    await toggle.waitFor({ state: "visible", timeout: 30000 });
    await page.fill('[data-testid="composer-textarea"]', "每周三 14:00 高数课");
    await page.click('[data-testid="composer-send"]');
    await page.locator('[data-testid="calendar-table"]').last().waitFor({ state: "visible", timeout: 40000 });
    await toggle.click();
    const log = page.locator('[role="log"]');
    await log.waitFor({ state: "visible", timeout: 15000 });
    const entryCount = await log.locator("div").count();
    assert(entryCount > 0, "调试面板应记录至少 1 条请求日志");
    const panelText = await page.locator('[data-testid="debug-panel"]').innerText();
    assert(/调试面板|parse|parseOnce|请求/.test(panelText), `调试面板内容异常：${panelText.slice(0, 200)}`);
    // 回到普通页面，避免调试面板污染后续步骤与截图
    await page.goto(APP_URL, { waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="composer"]').waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(800);
  })();

  await check("未配置 Key：示例表格可走通、不白屏", async () => {
    await page.click('[data-testid="open-settings"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "visible" });
    await page.click('[data-testid="settings-clear-key"]');
    await page.click('[data-testid="settings-save"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "hidden" });
    const before = await page.locator('[data-testid="calendar-table"]').count();
    await page.fill('[data-testid="composer-textarea"]', "帮我看看这张课程表");
    await page.click('[data-testid="composer-send"]');
    await page.waitForFunction(
      (count) => document.querySelectorAll('[data-testid="calendar-table"]').length > count,
      before,
      { timeout: 30000 },
    );
    const table = page.locator('[data-testid="calendar-table"]').last();
    assert((await table.locator('[data-testid="event-row"]').count()) === 2, "示例应展示 2 条");
    const sampleBanner = await page.getByText("示例结果", { exact: false }).count();
    assert(sampleBanner > 0, "应显示示例结果提示");
    await table.scrollIntoViewIfNeeded();
    await page.locator('[data-testid="toast"]').waitFor({ state: "hidden", timeout: 7000 }).catch(() => {});
    await page.waitForTimeout(250);
    await shot(page, "08-sample-mode");
  })();

  await check("移动端布局：窄屏可读、次要列折叠、可操作", async () => {
    const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: "zh-CN",
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const mobilePage = await mobile.newPage();
    mobilePage.setDefaultTimeout(30000);
    await mobilePage.goto(APP_URL, { waitUntil: "domcontentloaded" });
    await mobilePage.locator('[data-testid="onboarding"]').waitFor({ state: "visible", timeout: 30000 });
    await mobilePage.click('[data-testid="onboarding-skip"]');
    await mobilePage.fill('[data-testid="composer-textarea"]', "下周三下午两点和导师开会");
    await mobilePage.click('[data-testid="composer-send"]');
    await mobilePage.locator('[data-testid="calendar-table"]').last().waitFor({ state: "visible", timeout: 30000 });
    const display = await mobilePage.evaluate(() => {
      const headers = [...document.querySelectorAll('[data-testid="calendar-table"] th')];
      const target = headers.find((th) => th.textContent?.trim() === "全天");
      return target ? getComputedStyle(target).display : "missing";
    });
    assert(display === "none", `窄屏应折叠「全天」列，实际 display=${display}`);
    const horizontal = await mobilePage.evaluate(() => {
      const table = document.querySelector('[data-testid="calendar-table"]');
      const scroller = table?.querySelector("div");
      return scroller ? scroller.scrollWidth >= scroller.clientWidth : false;
    });
    assert(horizontal, "表格容器应可横向滚动");
    await shot(mobilePage, "09-mobile-table");
    await mobilePage.click('[data-testid="open-settings"]');
    await mobilePage.locator('[data-testid="settings-dialog"]').waitFor({ state: "visible" });
    await mobilePage.click('[data-testid="settings-close"]');
    await mobile.close();
  })();

  await check("内部冲突：两条重叠日程标「时间重叠」但不阻止导出", async () => {
    // 上一个用例清空过 Key，这里重新配好 mock 模型，否则会走示例模式、不触发 mock 场景
    await page.click('[data-testid="open-settings"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "visible" });
    await page.fill('[data-testid="settings-base-url"]', `http://127.0.0.1:${MOCK_PORT}/v1`);
    await page.fill('[data-testid="settings-api-key"]', "test-key");
    await page.fill('[data-testid="settings-model"]', "mock-vision");
    await page.click('[data-testid="settings-save"]');
    await page.locator('[data-testid="settings-dialog"]').waitFor({ state: "hidden", timeout: 15000 });

    await page.fill(
      '[data-testid="composer-textarea"]',
      "TRIGGER_CONFLICT 周四上午十点项目周会，十一点方案评审会",
    );
    await page.click('[data-testid="composer-send"]');
    const table = page.locator('[data-testid="calendar-table"]').last();
    await table.waitFor({ state: "visible", timeout: 40000 });
    await page.waitForFunction(
      () => {
        const tables = document.querySelectorAll('[data-testid="calendar-table"]');
        const last = tables[tables.length - 1];
        return last && last.querySelectorAll('[data-testid="event-row"]').length === 2;
      },
      { timeout: 20000 },
    );
    await page
      .locator('[data-testid="conflict-badge"]')
      .last()
      .waitFor({ state: "visible", timeout: 15000 });
    const badgeCount = await table.locator('[data-testid="conflict-badge"]').count();
    assert(badgeCount === 2, `两条重叠日程都应标「时间重叠」，实际：${badgeCount}`);
    const summary = await table.locator('[data-testid="table-conflict-summary"]').innerText();
    assert(summary.includes("时间重叠"), `汇总应提示时间重叠，实际：${summary}`);
    const checkedCount = await table.locator('[data-testid="event-checkbox"]:checked').count();
    assert(checkedCount === 2, `冲突不等于重复，仍应默认勾选 2 条，实际：${checkedCount}`);
    await table.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shot(page, "12-conflict-badge");
  })();

  await check("剪贴板入口：读前台剪贴板并把来源标为剪贴板", async () => {
    await page.evaluate(() => navigator.clipboard.writeText("下周二下午三点图书馆还书"));
    await page.click('[data-testid="composer-read-clipboard"]');
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="composer-textarea"]');
        return el && el.value.includes("图书馆还书");
      },
      { timeout: 10000 },
    );
    await page.click('[data-testid="composer-send"]');
    await page.locator('[data-testid="calendar-table"]').last().waitFor({ state: "visible", timeout: 40000 });
    await page.waitForFunction(() => document.body.innerText.includes("来源：剪贴板"), {
      timeout: 15000,
    });
    await shot(page, "13-clipboard-source");
  })();

  await check("日历预览：月 / 3 日 / 日三视图可切换且有日程方块", async () => {
    await page.click('[data-testid="open-preview"]');
    await page.locator('[data-testid="calendar-preview"]').waitFor({ state: "visible", timeout: 10000 });

    // 月视图：6 周 × 7 天 = 42 格，且至少有一个日程 chip
    const dayCells = await page.locator('[data-testid="preview-day"]').count();
    assert(dayCells === 42, `月视图应有 42 个日期格，实际：${dayCells}`);
    const chips = await page.locator('[data-testid="preview-chip"]').count();
    assert(chips > 0, "月视图没有渲染出任何日程 chip");
    const monthTitle = (await page.locator('[data-testid="preview-title"]').textContent())?.trim() ?? "";
    assert(/年.*月/.test(monthTitle), `月视图标题不对：${monthTitle}`);
    await shot(page, "30-preview-month");

    // 3 日视图：3 列时间轴
    await page.click('[data-testid="preview-view-3day"]');
    await page.locator('[data-testid="preview-time"]').waitFor({ state: "visible", timeout: 10000 });
    const columns = await page.locator('[data-testid="preview-day-column"]').count();
    assert(columns === 3, `3 日视图应有 3 列，实际：${columns}`);
    await shot(page, "31-preview-3day");

    // 日视图：1 列，标题带星期
    await page.click('[data-testid="preview-view-day"]');
    const dayColumns = await page.locator('[data-testid="preview-day-column"]').count();
    assert(dayColumns === 1, `日视图应有 1 列，实际：${dayColumns}`);
    const dayTitle = (await page.locator('[data-testid="preview-title"]').textContent())?.trim() ?? "";
    assert(/周[日一二三四五六]/.test(dayTitle), `日视图标题应带星期：${dayTitle}`);
    await shot(page, "32-preview-day");

    // 回到月视图再关闭，确认能退回对话
    await page.click('[data-testid="preview-view-month"]');
    await page.click('[data-testid="preview-close"]');
    await page.locator('[data-testid="calendar-preview"]').waitFor({ state: "hidden", timeout: 10000 });
    await page.locator('[data-testid="composer-textarea"]').waitFor({ state: "visible", timeout: 10000 });
  })();

  await check("事件详情 + 上半日历 / 下半对话分屏编辑", async () => {
    await page.click('[data-testid="open-preview"]');
    await page.locator('[data-testid="calendar-preview"]').waitFor({ state: "visible", timeout: 10000 });

    // 点第一个日程 chip → 详情卡片
    const chip = page.locator('[data-testid="preview-chip"]').first();
    await chip.waitFor({ state: "visible", timeout: 10000 });
    const chipText = (await chip.textContent())?.trim() ?? "";
    await chip.click();
    await page.locator('[data-testid="event-detail"]').waitFor({ state: "visible", timeout: 10000 });
    const detailTitle = (await page.locator('[data-testid="event-detail-title"]').textContent())?.trim() ?? "";
    assert(detailTitle.length > 0, "详情卡片标题为空");
    assert(chipText.includes(detailTitle.slice(0, 4)), `详情标题与 chip 不一致：${chipText} vs ${detailTitle}`);
    await shot(page, "36-event-detail");

    // 在对话中编辑 → 分屏：上半日历、下半对话，输入框预填编辑指令
    await page.click('[data-testid="event-detail-edit"]');
    await page.locator('[data-testid="event-reference"]').waitFor({ state: "visible", timeout: 10000 });
    const refTitle = (await page.locator('[data-testid="reference-title"]').textContent())?.trim() ?? "";
    assert(refTitle === detailTitle, `引用条标题不对：${refTitle}`);
    const textarea = page.locator('[data-testid="composer-textarea"]');
    await textarea.waitFor({ state: "visible", timeout: 10000 });
    const seeded = await textarea.inputValue();
    assert(seeded.startsWith("修改这个事件："), `输入框没有预填编辑指令：${seeded}`);
    assert(seeded.includes(detailTitle), `预填文案里没有事件标题：${seeded}`);

    // 上半日历确实只占一部分高度，下半是对话
    const boxes = await page.evaluate(() => {
      const cal = document.querySelector('[data-testid="split-calendar"]')?.getBoundingClientRect();
      const composer = document.querySelector('[data-testid="composer-textarea"]')?.getBoundingClientRect();
      return {
        calTop: cal?.top ?? -1,
        calHeight: cal?.height ?? -1,
        composerTop: composer?.top ?? -1,
        viewport: window.innerHeight,
      };
    });
    assert(boxes.calHeight > 0 && boxes.calHeight <= boxes.viewport * 0.6, `日历面板高度异常：${JSON.stringify(boxes)}`);
    assert(boxes.composerTop > boxes.calTop + boxes.calHeight / 2, `输入框不在日历面板下方：${JSON.stringify(boxes)}`);
    await shot(page, "37-event-split-edit");

    // 取消引用 → 回到纯日历预览
    await page.click('[data-testid="clear-reference"]');
    await page.locator('[data-testid="event-reference"]').waitFor({ state: "hidden", timeout: 10000 });
    await page.locator('[data-testid="calendar-preview"]').waitFor({ state: "visible", timeout: 10000 });
    await page.click('[data-testid="preview-close"]');
    await page.locator('[data-testid="composer-textarea"]').waitFor({ state: "visible", timeout: 10000 });
  })();

  await check("Android 壳：Bridge 读系统日历后查重并标「已存在」", async () => {
    // 用 addInitScript 假装成 WebView 壳：暴露 window.CalendarBridge，并在页面就绪后下发 bootstrap
    await context.addInitScript(() => {
      const rows = [
        {
          _ID: "101",
          TITLE: "高等数学（第 3–10 周）",
          DTSTART: Date.UTC(2026, 10, 4, 6, 0, 0),
          DTEND: Date.UTC(2026, 10, 4, 7, 40, 0),
          ALL_DAY: 0,
          EVENT_TIMEZONE: "Asia/Shanghai",
          RRULE: "FREQ=WEEKLY;BYDAY=WE;COUNT=8",
          EVENT_LOCATION: "教学楼 A301",
          CALENDAR_ID: 1,
        },
      ];
      window.CalendarBridge = {
        post: (message) => {
          let envelope;
          try {
            envelope = JSON.parse(message);
          } catch {
            return;
          }
          const reply = (type, payload) =>
            window.__calendarBridge?.(
              JSON.stringify({ v: 1, type, requestId: envelope.requestId, payload }),
            );
          if (envelope.type === "calendar.permissions") {
            setTimeout(() => reply("calendar.permissions", { read: true, write: true }), 10);
          } else if (envelope.type === "calendar.query") {
            setTimeout(() => reply("calendar.query", { rows }), 10);
          } else if (envelope.type === "clipboard.read") {
            setTimeout(() => reply("clipboard.read", { text: "下周二下午三点图书馆还书" }), 10);
          } else if (envelope.type === "notification.status") {
            setTimeout(() => reply("notification.status", { enabled: false }), 10);
          } else if (envelope.type === "notification.openSettings") {
            setTimeout(() => reply("notification.openSettings", { enabled: true }), 10);
          } else if (envelope.type === "calendar.insert") {
            const events = envelope.payload?.events ?? [];
            const inserted = events.map((item, index) => {
              const start = Date.parse(item.startAt);
              rows.push({
                _ID: `cc:${900 + index}@${start}`,
                TITLE: item.title,
                DTSTART: start,
                DTEND: item.endAt ? Date.parse(item.endAt) : start + 60 * 60 * 1000,
                ALL_DAY: item.allDay ? 1 : 0,
                EVENT_TIMEZONE: item.timeZone ?? "Asia/Shanghai",
                RRULE: item.rrule ?? null,
                EVENT_LOCATION: item.location ?? null,
                CALENDAR_ID: 1,
              });
              return { title: item.title, id: 900 + index };
            });
            setTimeout(() => reply("calendar.insert", { inserted, failed: [] }), 10);
          }
        },
      };
      let sent = false;
      const timer = setInterval(() => {
        if (sent || !window.__calendarBridge) return;
        sent = true;
        clearInterval(timer);
        window.__calendarBridge(
          JSON.stringify({
            v: 1,
            type: "bootstrap",
            payload: { permissions: { read: true, write: true } },
          }),
        );
      }, 100);
    });

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator('[data-testid="composer"]').waitFor({ state: "visible", timeout: 30000 });
    await page.locator('[data-testid="refresh-native-calendar"]').waitFor({
      state: "visible",
      timeout: 20000,
    });
    await page.waitForFunction(
      () => {
        const btn = document.querySelector('[data-testid="refresh-native-calendar"]');
        return Boolean(btn && btn.textContent && btn.textContent.includes("系统日历 · 1"));
      },
      { timeout: 20000 },
    );

    await page.fill('[data-testid="composer-textarea"]', "每周三 14:00 高等数学 教学楼 A301");
    await page.click('[data-testid="composer-send"]');
    const table = page.locator('[data-testid="calendar-table"]').last();
    await table.waitFor({ state: "visible", timeout: 40000 });
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="duplicate-badge"]').length > 0,
      { timeout: 20000 },
    );
    const duplicateText = await table.locator('[data-testid="duplicate-badge"]').first().innerText();
    assert(duplicateText.includes("已存在"), `应标「已存在」，实际：${duplicateText}`);
    const checkedCount = await table.locator('[data-testid="event-checkbox"]:checked').count();
    assert(checkedCount === 1, `重复项应自动取消勾选，只留 1 条勾选，实际：${checkedCount}`);
    await table.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot(page, "15-native-calendar-dedupe");

    // 写系统日历：只写勾选且未判重的 1 条，写后回读核对
    const writeBtn = table.locator('[data-testid="write-native-calendar"]');
    await writeBtn.waitFor({ state: "visible", timeout: 10000 });
    await writeBtn.click();
    await page.waitForFunction(() => document.body.innerText.includes("回读核对通过"), {
      timeout: 20000,
    });
    await page.waitForFunction(
      () => {
        const btn = document.querySelector('[data-testid="refresh-native-calendar"]');
        return Boolean(btn && btn.textContent && btn.textContent.includes("系统日历 · 2"));
      },
      { timeout: 20000 },
    );
    const toastText = await page.locator('[data-testid="toast"]').innerText();
    assert(
      toastText.includes("已写入系统日历 1 条"),
      `写入提示应说明写入 1 条，实际：${toastText}`,
    );
    await shot(page, "16-native-write-verify");

    // 剪贴板：壳里走原生 clipboard.read（浏览器 API 在 WebView 里不可靠）
    await page.click('[data-testid="composer-read-clipboard"]');
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="composer-textarea"]');
        return el && el.value.includes("图书馆还书");
      },
      { timeout: 10000 },
    );
    await page.fill('[data-testid="composer-textarea"]', "");

    // 通知监听：原生主动推 notification.payload，Web 侧注入输入框并标记来源
    await page.evaluate(() => {
      window.__calendarBridge?.(
        JSON.stringify({
          v: 1,
          type: "notification.payload",
          payload: {
            text: "明天上午十点在会议室开组会",
            originApp: "com.tencent.mm",
            capturedAt: Date.now(),
          },
        }),
      );
    });
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="composer-textarea"]');
        return el && el.value.includes("会议室开组会");
      },
      { timeout: 10000 },
    );
    await page.click('[data-testid="composer-send"]');
    await page.waitForFunction(() => document.body.innerText.includes("来源：通知 · com.tencent.mm"), {
      timeout: 20000,
    });
    await shot(page, "17-native-notification");
  })();

  console.log("\n== 截图与产物 ==");
  for (const file of fs.readdirSync(ARTIFACTS)) {
    console.log(`  e2e/artifacts/${file}`);
  }

  const failed = results.filter((result) => !result.ok);
  fs.writeFileSync(
    path.join(ARTIFACTS, "report.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2),
  );

  await browser.close();
  killTree(mock.pid);
  if (devServer) killTree(devServer.pid);

  console.log(`\n== 结果：${results.length - failed.length}/${results.length} 通过 ==`);
  if (failed.length > 0) {
    console.log("失败项：");
    for (const item of failed) console.log(`  - ${item.name}: ${item.error}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("E2E 执行失败：", error);
  process.exitCode = 1;
});