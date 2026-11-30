/**
 * 统一的 next 命令入口：把构建产物目录隔离开，避免 `next build` 覆盖 `next dev` 的 .next。
 *
 *   dev         → .next-dev      （热更新状态，单独一份）
 *   build/start → .next          （生产构建，不碰 dev 的缓存）
 *
 * 这样 `next build` 只会覆盖生产目录，不会把正在运行的 dev 打崩。
 * 需要自定义时设 NEXT_DIST_DIR 覆盖。
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const [, , command, ...rest] = process.argv;

const ALLOWED = new Set(["dev", "build", "start"]);
if (!ALLOWED.has(command)) {
  console.error("用法: node scripts/next-runner.mjs <dev|build|start> [...next 参数]");
  process.exit(1);
}

const distDir = process.env.NEXT_DIST_DIR || (command === "dev" ? ".next-dev" : ".next");
const nextBin = require.resolve("next/dist/bin/next");

const child = spawn(process.execPath, [nextBin, command, ...rest], {
  stdio: "inherit",
  env: { ...process.env, NEXT_DIST_DIR: distDir },
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
