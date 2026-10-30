/**
 * 本地 mock 模型服务：模拟 OpenAI 兼容 /v1/chat/completions
 * 用法：node e2e/mock-llm.mjs [port]
 *
 * 通过用户消息文本触发不同场景：
 *  - 含「下周三」且未回答 → missing_time 追问；已回答 → events
 *  - 含 TRIGGER_CONFIRM 且未回答 → confirm 追问
 *  - 含 TRIGGER_INVALID_JSON → 首次返回非 JSON，第二次返回合法 JSON（验证修复重试）
 *  - 含 TRIGGER_429 或 key 含 rate-key → 429
 *  - Authorization 含 bad-key → 401
 *  - 其余 → 按图片序号返回 events（文本 2 条 / 图 0 3 条 / 图 1 1 条）
 */
import http from "node:http";

const PORT = Number(process.argv[2] || process.env.MOCK_PORT || 4567);
const attempts = new Map();

const pad = (n) => String(n).padStart(2, "0");
function iso(date, hour, minute) {
  return `${date}T${pad(hour)}:${pad(minute)}:00+08:00`;
}

function event(overrides) {
  return {
    id: "e1",
    title: "未命名日程",
    startAt: iso("2026-11-04", 14, 0),
    endAt: iso("2026-11-04", 15, 0),
    allDay: false,
    timeZone: "Asia/Shanghai",
    location: null,
    locationMapUrl: null,
    reminderMinutes: 15,
    rrule: null,
    rruleInferred: false,
    confidence: { title: 0.95, start: 0.95, end: 0.9, location: 0.5, rrule: 0.5 },
    inferred: { start: false, end: false, location: false, rrule: false },
    imageIndex: -1,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
    ...overrides,
  };
}

const TEXT_EVENTS = {
  version: "1",
  type: "events",
  note: "已整理 2 条日程，其中 1 条为每周重复。",
  events: [
    event({
      id: "e1",
      title: "高等数学（第 3–10 周）",
      startAt: iso("2026-11-04", 14, 0),
      endAt: iso("2026-11-04", 15, 40),
      location: "教学楼 A301",
      rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=8",
      confidence: { title: 0.97, start: 0.96, end: 0.9, location: 0.88, rrule: 0.93 },
      inferred: { start: false, end: true, location: false, rrule: false },
      imageIndex: -1,
      sourceText: "每周三 14:00 高等数学 教学楼 A301",
    }),
    event({
      id: "e2",
      title: "提交实验报告",
      startAt: iso("2026-11-06", 23, 59),
      endAt: iso("2026-11-07", 0, 59),
      location: null,
      reminderMinutes: 1440,
      confidence: { title: 0.95, start: 0.82, end: 0.5, location: 0.5, rrule: 0.5 },
      inferred: { start: true, end: true, location: false, rrule: false },
      imageIndex: -1,
      sourceText: "本周五前提交实验报告",
    }),
  ],
};

const IMAGE0_EVENTS = {
  version: "1",
  type: "events",
  note: "从课程表识别出 3 条日程。",
  events: [
    event({
      id: "e1",
      title: "高等数学",
      startAt: iso("2026-11-04", 8, 0),
      endAt: iso("2026-11-04", 9, 40),
      location: "A301",
      rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=16",
      confidence: { title: 0.96, start: 0.94, end: 0.88, location: 0.9, rrule: 0.85 },
      inferred: { start: false, end: true, location: false, rrule: false },
      imageIndex: 0,
      sourceText: "周一 8:00 高等数学 A301",
    }),
    event({
      id: "e2",
      title: "大学英语",
      startAt: iso("2026-11-05", 10, 0),
      endAt: iso("2026-11-05", 11, 40),
      location: "B204",
      rrule: "FREQ=WEEKLY;BYDAY=TH;COUNT=16",
      confidence: { title: 0.95, start: 0.93, end: 0.86, location: 0.88, rrule: 0.84 },
      inferred: { start: false, end: true, location: false, rrule: false },
      imageIndex: 0,
      sourceText: "周二 10:00 大学英语 B204",
    }),
    event({
      id: "e3",
      title: "物理实验",
      startAt: iso("2026-11-06", 14, 0),
      endAt: iso("2026-11-06", 16, 0),
      location: "实验楼 3F",
      rrule: null,
      confidence: { title: 0.9, start: 0.88, end: 0.6, location: 0.8, rrule: 0.5 },
      inferred: { start: false, end: true, location: false, rrule: false },
      imageIndex: 0,
      sourceText: "周三 14:00-16:00 物理实验 实验楼 3F",
    }),
  ],
};

const IMAGE1_EVENTS = {
  version: "1",
  type: "events",
  note: "识别到 1 条需确认的会议。",
  events: [
    event({
      id: "e1",
      title: "项目周会",
      startAt: iso("2026-11-05", 10, 0),
      endAt: iso("2026-11-05", 11, 0),
      location: "线上",
      reminderMinutes: 5,
      rrule: "FREQ=WEEKLY;BYDAY=TH;COUNT=4",
      rruleInferred: true,
      confidence: { title: 0.9, start: 0.84, end: 0.6, location: 0.8, rrule: 0.55 },
      inferred: { start: false, end: true, location: false, rrule: true },
      imageIndex: 1,
      needsConfirm: true,
      defaultChecked: false,
      sourceText: "每周四上午十点项目周会",
    }),
  ],
};

const CONFLICT_EVENTS = {
  version: "1",
  type: "events",
  note: "2 条日程时间重叠，请确认是否都要保留。",
  events: [
    event({
      id: "e1",
      title: "项目周会",
      startAt: iso("2026-11-05", 10, 0),
      endAt: iso("2026-11-05", 11, 30),
      location: "线上",
      sourceText: "周四 10:00-11:30 项目周会",
    }),
    event({
      id: "e2",
      title: "方案评审会",
      startAt: iso("2026-11-05", 11, 0),
      endAt: iso("2026-11-05", 12, 30),
      location: "会议室 B",
      sourceText: "周四 11:00-12:30 方案评审会",
    }),
  ],
};

function eventsFor(imageIndex) {
  if (imageIndex === 0) return IMAGE0_EVENTS;
  if (imageIndex === 1) return IMAGE1_EVENTS;
  return TEXT_EVENTS;
}

function clarifyMissingTime() {
  return {
    version: "1",
    type: "clarify",
    kind: "missing_time",
    question: "图片里只写了「下周三」，具体是哪一天？",
    options: [
      { label: "11/4 周三", value: "2026-11-04" },
      { label: "11/11 周三", value: "2026-11-11" },
    ],
  };
}

function clarifyConfirm() {
  return {
    version: "1",
    type: "clarify",
    kind: "confirm",
    question: "这 2 条我拿不准，是否按下面理解？",
    items: [
      {
        title: "交作业",
        startAt: "2026-10-30T23:59:00+08:00",
        reason: "只写了「本周五前」，无法确认具体时间",
      },
    ],
    options: [
      { label: "都是", value: "yes" },
      { label: "都不是", value: "no" },
    ],
  };
}

function lastUserText(body) {
  const messages = body?.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== "user") continue;
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
    }
  }
  return "";
}

function imageIndexOf(text) {
  const match = text.match(/当前图片序号[：:]\s*(\d+)/);
  if (!match) return -1;
  return Number(match[1]) - 1;
}

function hasAnswer(text) {
  return text.includes("用户对上一轮追问的回答");
}

const server = http.createServer((req, res) => {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type",
    "Access-Control-Max-Age": "86400",
  };
  if (req.method === "OPTIONS") {
    res.writeHead(204, headers);
    res.end();
    return;
  }
  if (req.url === "/health") {
    res.writeHead(200, { ...headers, "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (!req.url?.endsWith("/chat/completions") || req.method !== "POST") {
    res.writeHead(404, { ...headers, "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found" } }));
    return;
  }

  let raw = "";
  req.on("data", (chunk) => {
    raw += chunk;
  });
  req.on("end", () => {
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {
      /* ignore */
    }
    const text = lastUserText(body);
    const auth = req.headers.authorization || "";
    const imageIndex = imageIndexOf(text);
    const answer = hasAnswer(text);
    // 修复重试时文本会被追加校验提示，因此 invalid-json 场景用固定 key 计数
    const key = `${
      text.includes("TRIGGER_INVALID_JSON") ? "invalid-json" : text.slice(0, 40)
    }|${imageIndex}|${answer}`;
    const attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, attempt);

    const send = (status, payload) => {
      res.writeHead(status, { ...headers, "Content-Type": "application/json" });
      res.end(typeof payload === "string" ? payload : JSON.stringify(payload));
    };
    const completion = (content) =>
      send(200, {
        id: "mock-1",
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: body.model || "mock-vision",
        choices: [
          { index: 0, message: { role: "assistant", content }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 260, total_tokens: 380 },
      });

    if (auth.includes("bad-key")) {
      send(401, { error: { message: "Invalid API key", type: "invalid_request_error" } });
      return;
    }
    if (text.includes("TRIGGER_429") || auth.includes("rate-key")) {
      send(429, { error: { message: "rate limit exceeded" } });
      return;
    }
    // 模拟「模型不支持图片」：key 含 no-vision 且请求里带图片时返回 400
    const hasImage = raw.includes('"image_url"') || raw.includes('"type":"image_url"');
    if (auth.includes("no-vision") && hasImage) {
      send(400, {
        error: {
          message: "This model does not support image input. Please use a vision model.",
          type: "invalid_request_error",
        },
      });
      return;
    }
    if (text.includes("TRIGGER_CONFLICT")) {
      completion(wrap(CONFLICT_EVENTS));
      return;
    }
    if (text.includes("TRIGGER_INVALID_JSON") && attempt === 1) {
      completion("抱歉，我无法整理成 JSON。");
      return;
    }
    if (text.includes("TRIGGER_CONFIRM") && !answer) {
      completion(wrap(clarifyConfirm()));
      return;
    }
    if (text.includes("下周三") && !answer) {
      completion(wrap(clarifyMissingTime()));
      return;
    }
    completion(wrap(eventsFor(imageIndex)));
  });
});

function wrap(payload) {
  return "```calendar-json\n" + JSON.stringify(payload, null, 2) + "\n```";
}

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[mock-llm] listening on http://127.0.0.1:${PORT}/v1`);
});