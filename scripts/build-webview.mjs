#!/usr/bin/env node
/**
 * 把 Web demo 打成纯静态产物，塞进 Android 壳的 assets。
 *
 * 用法：node scripts/build-webview.mjs
 * 产物：android/app/src/main/assets/（index.html + web_next/…，整体由 .gitignore 忽略）
 *
 * 说明：
 * - 用 NEXT_STATIC_EXPORT=1 触发 next.config.mjs 的 output:"export"
 * - 清空目标目录后再复制，避免旧 chunk 残留导致 WebView 加载到不存在的哈希
 * - **必须避开下划线开头的目录**：AGP 的 mergeDebugAssets 会静默丢掉这类目录，
 *   直接叫 `_next` 的话 APK 里只剩 index.html，WebView 白屏（2026-10-30 实测）。
 *   所以复制后：顶层 `_next/` 改名 `web_next/`，其余 `_xxx/` 改名 `xxx-dir/`，
 *   并把所有文本产物里的对应路径同步替换。
 * - assets 根目录放静态产物，WebViewAssetLoader 用 "/" 处理器，这样绝对路径能直接命中
 *   （见 android/.../MainActivity.kt 的 BASE_URL）
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const outDir = path.join(root, "out");
const assetsDir = path.join(root, "android", "app", "src", "main", "assets");

const TEXT_EXT = new Set([".html", ".js", ".css", ".txt", ".json", ".map", ".xml"]);

function run(command, args, env, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...env },
    shell: options.shell ?? process.platform === "win32",
  });
  if (result.status !== 0) {
    console.error(`[build-webview] 命令失败：${command} ${args.join(" ")}`);
    process.exit(result.status ?? 1);
  }
}

/** 把文本产物里的 `/<from>/` 全部替换成 `/<to>/`，返回改动的文件数 */
function rewriteRefs(dir, from, to) {
  let changed = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      changed += rewriteRefs(full, from, to);
      continue;
    }
    if (!TEXT_EXT.has(path.extname(entry.name).toLowerCase())) continue;
    const raw = fs.readFileSync(full, "utf8");
    if (!raw.includes(`/${from}/`)) continue;
    fs.writeFileSync(full, raw.split(`/${from}/`).join(`/${to}/`));
    changed += 1;
  }
  return changed;
}

/** 递归改名 `_xxx` 目录为 `xxx-dir`，返回改名后的新旧名对（用于同步路径引用） */
function renameUnderscoreDirs(dir, renames) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    renameUnderscoreDirs(full, renames);
    if (!entry.name.startsWith("_")) continue;
    const next = `${entry.name.slice(1)}-dir`;
    fs.renameSync(full, path.join(dir, next));
    renames.push([entry.name, next]);
  }
}

function countRefs(dir, from) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += countRefs(full, from);
      continue;
    }
    if (!TEXT_EXT.has(path.extname(entry.name).toLowerCase())) continue;
    total += fs.readFileSync(full, "utf8").split(`/${from}/`).length - 1;
  }
  return total;
}

function countUnderscoreDirs(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (entry.name.startsWith("_")) total += 1;
    total += countUnderscoreDirs(full);
  }
  return total;
}

console.log("[build-webview] 1/4 静态导出 Web demo …");
fs.rmSync(outDir, { recursive: true, force: true });
const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");
run(process.execPath, [nextBin, "build"], { NEXT_STATIC_EXPORT: "1" }, { shell: false });

if (!fs.existsSync(path.join(outDir, "index.html"))) {
  console.error("[build-webview] 没找到 out/index.html，静态导出可能失败");
  process.exit(1);
}

console.log("[build-webview] 2/4 复制到 Android assets …");
fs.rmSync(assetsDir, { recursive: true, force: true });
fs.mkdirSync(assetsDir, { recursive: true });
fs.cpSync(outDir, assetsDir, { recursive: true });

console.log("[build-webview] 3/4 规避 AGP「下划线目录被丢弃」规则 …");
let files = 0;
const nextDir = path.join(assetsDir, "_next");
if (!fs.existsSync(nextDir)) {
  console.error("[build-webview] 没找到 _next/ 目录，Next 产物结构可能变了");
  process.exit(1);
}
fs.renameSync(nextDir, path.join(assetsDir, "web_next"));
files += rewriteRefs(assetsDir, "_next", "web_next");

const renames = [];
renameUnderscoreDirs(assetsDir, renames);
for (const [from, to] of renames) files += rewriteRefs(assetsDir, from, to);

const leftovers = countUnderscoreDirs(assetsDir);
const danglingNext = countRefs(assetsDir, "_next");
if (leftovers > 0 || danglingNext > 0) {
  console.error(
    `[build-webview] 仍残留：下划线目录 ${leftovers} 个、/_next/ 引用 ${danglingNext} 处；WebView 会加载失败`,
  );
  process.exit(1);
}

const size = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .reduce((sum, entry) => {
      const full = path.join(dir, entry.name);
      return sum + (entry.isDirectory() ? size(full) : fs.statSync(full).size);
    }, 0);

const renamed = ["web_next", ...renames.map(([, to]) => to)].join(", ");
console.log(
  `[build-webview] 4/4 完成：assets=${(size(assetsDir) / 1024 / 1024).toFixed(1)} MB，` +
    `改写 ${files} 个文本文件，目录改名：${renamed}`,
);
