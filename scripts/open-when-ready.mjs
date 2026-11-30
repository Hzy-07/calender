/**
 * 启动器：等本地服务就绪后，用 Edge 的「应用模式」打开一个无地址栏窗口。
 * 由 启动.bat 在后台调用；服务没起来就持续等，最多 2 分钟。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";

// 端口由 启动.bat 探测后通过 AGENT_PORT 传入（3000 被占时会是 3001…），默认 3000
const PORT = Number(process.env.AGENT_PORT ?? 3000) || 3000;
const URL = `http://localhost:${PORT}`;
const EDGE_CANDIDATES = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

function portOpen() {
  return new Promise((resolve) => {
    const socket = net.connect({ port: PORT, host: "127.0.0.1" });
    socket.setTimeout(1500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const deadline = Date.now() + 120_000;
while (Date.now() < deadline) {
  if (await portOpen()) break;
  await sleep(400);
}

const edge = EDGE_CANDIDATES.find((candidate) => fs.existsSync(candidate));
const args = [`--app=${URL}`, "--window-size=1320,900", "--no-first-run"];
const child = edge
  ? spawn(edge, args, { detached: true, stdio: "ignore" })
  : spawn("cmd.exe", ["/c", "start", "", URL], { detached: true, stdio: "ignore" });
child.unref();
