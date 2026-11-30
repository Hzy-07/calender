/**
 * 用真模型跑一遍标注集，产出 predictions.csv（列与 eval/evaluate.py 对齐）。
 *
 * 和 App 走的是同一条链路：同一份系统提示词（lib/prompt.ts）、同一套信封校验
 * （lib/contract.ts）、同一个 CSV 生成器（lib/eval-export.ts），只是把浏览器换成 Node。
 *
 * 用法（PowerShell / cmd）：
 *   set DEEPSEEK_API_KEY=sk-...
 *   npx tsx eval/run-baseline.ts --labels eval/labels_dev.csv --out eval/runs/20261130/predictions.csv
 *
 * 可选参数：
 *   --base-url  https://api.deepseek.com/v1
 *   --model     deepseek-chat
 *   --timezone  Asia/Shanghai
 *   --limit     只跑前 N 条（调试用）
 *   --delay     每条之间的间隔毫秒（默认 300）
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { parseEnvelope } from "../lib/contract";
import { toPredictionRows, toPredictionsCsv } from "../lib/eval-export";
import { buildMessages, type LlmMessage } from "../lib/prompt";
import type { ParsedEvent } from "../lib/types";

interface Args {
  labels: string;
  out: string;
  baseUrl: string;
  model: string;
  timezone: string;
  limit: number;
  delay: number;
}

function parseArgs(argv: string[]): Args {
  const get = (flag: string, fallback: string): string => {
    const index = argv.indexOf(flag);
    return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
  };
  return {
    labels: get("--labels", "eval/labels_dev.csv"),
    out: get("--out", "eval/runs/predictions.csv"),
    baseUrl: get("--base-url", process.env.OPENAI_BASE_URL || "https://api.deepseek.com/v1"),
    model: get("--model", process.env.OPENAI_MODEL || "deepseek-chat"),
    timezone: get("--timezone", "Asia/Shanghai"),
    limit: Number(get("--limit", "0")) || 0,
    delay: Number(get("--delay", "300")) || 0,
  };
}

/** 极简 RFC4180 解析：支持引号、转义引号与字段内换行 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows;
}

function readLabels(file: string): Array<{ sampleId: string; text: string; collectedAt: string }> {
  const rows = parseCsv(readFileSync(file, "utf8"));
  const [header, ...body] = rows;
  const index = (name: string): number => header.indexOf(name);
  const idAt = index("sample_id");
  const textAt = index("raw_text");
  const atAt = index("collected_at");
  return body
    .filter((row) => (row[idAt] ?? "").trim() && (row[textAt] ?? "").trim())
    .map((row) => ({
      sampleId: row[idAt].trim(),
      text: row[textAt],
      collectedAt: (row[atAt] ?? "").trim(),
    }));
}

function anchorOf(collectedAt: string, timeZone: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(collectedAt);
  if (!match) return new Date();
  const [, y, mo, d, h, mi] = match;
  const offset = timeZone === "Asia/Shanghai" ? "+08:00" : "Z";
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:00${offset}`);
}

interface ChatResult {
  content: string;
  tokens: number;
}

async function chat(
  args: Args,
  key: string,
  messages: LlmMessage[],
): Promise<ChatResult> {
  const response = await fetch(`${args.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: args.model,
      messages,
      temperature: 0.1,
      max_tokens: 4096,
      stream: false,
    }),
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${raw.slice(0, 300)}`);
  }
  const data = JSON.parse(raw) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { total_tokens?: number };
  };
  const content = data.choices?.[0]?.message?.content ?? "";
  return { content, tokens: data.usage?.total_tokens ?? 0 };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const key = (process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || "").trim();
  if (!key) {
    console.error("缺少 API Key：请设置 DEEPSEEK_API_KEY 或 OPENAI_API_KEY");
    process.exit(1);
  }

  const samples = readLabels(args.labels);
  const chosen = args.limit > 0 ? samples.slice(0, args.limit) : samples;
  console.log(
    `[baseline] ${chosen.length} 条样本 | ${args.baseUrl} | ${args.model} | tz=${args.timezone}`,
  );

  const rows: ReturnType<typeof toPredictionRows> = [];
  let tokens = 0;
  let failed = 0;

  for (const [index, sample] of chosen.entries()) {
    const anchor = anchorOf(sample.collectedAt, args.timezone);
    const messages = buildMessages({
      text: sample.text,
      imageIndex: -1,
      imageTotal: 0,
      timeZone: args.timezone,
      now: anchor,
    });

    const started = Date.now();
    try {
      let result = await chat(args, key, messages);
      tokens += result.tokens;
      let parsed = parseEnvelope(result.content, {
        now: anchor,
        imageIndex: -1,
        timeZone: args.timezone,
      });

      // 和 App 一样：校验失败就带修复提示重试一次
      if (!parsed.ok) {
        const repair = buildMessages({
          text: sample.text,
          imageIndex: -1,
          imageTotal: 0,
          timeZone: args.timezone,
          now: anchor,
          repairHint: parsed.error,
        });
        result = await chat(args, key, repair);
        tokens += result.tokens;
        parsed = parseEnvelope(result.content, {
          now: anchor,
          imageIndex: -1,
          timeZone: args.timezone,
        });
      }

      if (!parsed.ok) {
        failed += 1;
        console.log(`  ✗ ${sample.sampleId} 校验失败：${parsed.error}`);
        continue;
      }

      if (parsed.envelope.type === "clarify") {
        console.log(`  ? ${sample.sampleId} 模型追问：${parsed.envelope.question.slice(0, 40)}`);
        continue;
      }

      const events: ParsedEvent[] = parsed.envelope.events;
      rows.push(...toPredictionRows(events, sample.sampleId));
      console.log(
        `  ✓ ${sample.sampleId} ${events.length} 条事件（${Date.now() - started}ms）` +
          (index < chosen.length - 1 ? "" : ""),
      );
    } catch (error) {
      failed += 1;
      console.log(`  ✗ ${sample.sampleId} 请求失败：${error instanceof Error ? error.message : error}`);
    }

    if (args.delay > 0 && index < chosen.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, args.delay));
    }
  }

  mkdirSync(path.dirname(args.out), { recursive: true });
  writeFileSync(args.out, toPredictionsCsv(rows), "utf8");
  console.log(
    `[baseline] 完成：${chosen.length - failed}/${chosen.length} 成功，${rows.length} 条预测事件，` +
      `${tokens} tokens → ${args.out}`,
  );
  if (failed > 0) process.exitCode = 2;
}

void main();
