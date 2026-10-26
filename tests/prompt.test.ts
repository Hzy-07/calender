import { describe, expect, it } from "vitest";
import {
  buildMessages,
  buildSystemPrompt,
  formatNow,
  type LlmContentPart,
  type LlmMessage,
} from "../lib/prompt";

function userMessage(messages: LlmMessage[]): LlmMessage {
  const found = messages.find((m) => m.role === "user");
  expect(found).toBeDefined();
  return found as LlmMessage;
}

function textOf(message: LlmMessage): string {
  if (typeof message.content === "string") return message.content;
  return message.content
    .filter((part): part is Extract<LlmContentPart, { type: "text" }> => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

function imagePart(message: LlmMessage): Extract<LlmContentPart, { type: "image_url" }> {
  if (typeof message.content === "string") {
    throw new Error("expected content parts");
  }
  const part = message.content.find(
    (p): p is Extract<LlmContentPart, { type: "image_url" }> => p.type === "image_url",
  );
  if (!part) throw new Error("expected image_url part");
  return part;
}

describe("buildSystemPrompt", () => {
  it("保留契约第 7 节全部关键规则，并替换浏览器时区", () => {
    const prompt = buildSystemPrompt("Asia/Shanghai");

    // 角色与任务
    expect(prompt).toContain("你是「日程 Agent」的解析器");
    expect(prompt).toContain("不要输出任何解释性文字");
    // 输出格式：只认 calendar-json 代码块
    expect(prompt).toContain("只输出一个 ```calendar-json 代码块");
    expect(prompt).toContain('"type":"events"');
    expect(prompt).toContain('"type":"clarify"');
    expect(prompt).toContain("missing_time");
    // ParsedEvent 字段与置信度
    expect(prompt).toContain("ParsedEvent 字段");
    expect(prompt).toContain("confidence{title,start,end,location,rrule}(0-1)");
    expect(prompt).toContain("needsConfirm");
    expect(prompt).toContain("defaultChecked");
    // 规则条目
    expect(prompt).toContain("缺年份取下一个未来时间点");
    expect(prompt).toContain("缺结束时间默认 +1 小时");
    expect(prompt).toContain("allDay=true");
    expect(prompt).toContain("FREQ=WEEKLY;BYDAY=WE");
    expect(prompt).toContain("INTERVAL=2");
    expect(prompt).toContain("COUNT=N");
    expect(prompt).toContain("UNTIL=YYYYMMDDT235959Z");
    expect(prompt).toContain("kind=missing_time");
    expect(prompt).toContain("kind=confirm");
    expect(prompt).toContain("一张图最多 10 条");
    expect(prompt).toContain("不要输出 Markdown 表格");

    // 时区替换
    expect(prompt).toContain("时区用浏览器时区（Asia/Shanghai）");
    expect(prompt).not.toContain("{BROWSER_TZ}");
  });

  it("空时区回退到 Asia/Shanghai", () => {
    expect(buildSystemPrompt("")).toContain("时区用浏览器时区（Asia/Shanghai）");
  });
});

describe("buildMessages", () => {
  it("纯文本：system + user 两条，user 为字符串", () => {
    const messages = buildMessages({
      text: "下周三 14:00 开会",
      imageIndex: -1,
      imageTotal: 0,
      timeZone: "Asia/Shanghai",
    });

    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(typeof messages[0].content).toBe("string");
    expect(messages[0].content).toContain("你是「日程 Agent」的解析器");
    expect(messages[0].content).toContain("Asia/Shanghai");

    const user = userMessage(messages);
    expect(typeof user.content).toBe("string");
    expect(user.content).toContain("下周三 14:00 开会");
    expect(user.content).toContain("当前时间：");
  });

  it("带图：user content 为 text + image_url 分片，并带图片序号", () => {
    const dataUrl = "data:image/jpeg;base64,AAAA";
    const messages = buildMessages({
      text: "这是课程表",
      imageDataUrl: dataUrl,
      imageIndex: 1,
      imageTotal: 3,
      timeZone: "America/New_York",
    });

    const user = userMessage(messages);
    expect(Array.isArray(user.content)).toBe(true);
    if (!Array.isArray(user.content)) throw new Error("unreachable");
    expect(user.content).toHaveLength(2);
    expect(user.content[0].type).toBe("text");
    expect(user.content[1]).toEqual({
      type: "image_url",
      image_url: { url: dataUrl },
    });

    const text = textOf(user);
    expect(text).toContain("这是课程表");
    expect(text).toContain("当前图片序号：2，共 3 张");
    expect(textOf(messages[0])).toContain("America/New_York");
  });

  it("追问回答注入到用户文本", () => {
    const messages = buildMessages({
      text: "每周三 14:00 开会",
      imageIndex: -1,
      imageTotal: 0,
      timeZone: "Asia/Shanghai",
      answer: "2026-11-04",
    });
    expect(textOf(userMessage(messages))).toContain(
      "用户对上一轮追问的回答：2026-11-04",
    );
  });

  it("clarifyCount ≥ 1 时追加禁止再次追问的硬规则", () => {
    const messages = buildMessages({
      text: "下周三",
      imageIndex: -1,
      imageTotal: 0,
      timeZone: "Asia/Shanghai",
      clarifyCount: 1,
    });
    const text = textOf(userMessage(messages));
    expect(text).toContain("这条消息已经追问过一次");
    expect(text).toContain("本次不得再返回 clarify");
    expect(text).toContain("needsConfirm=true/defaultChecked=false");
  });

  it("clarifyCount 为 0 / 缺省时不追加硬规则", () => {
    const messages = buildMessages({
      text: "下周三",
      imageIndex: -1,
      imageTotal: 0,
      timeZone: "Asia/Shanghai",
      clarifyCount: 0,
    });
    expect(textOf(userMessage(messages))).not.toContain("本次不得再返回 clarify");
  });

  it("repairHint 追加修复指令", () => {
    const messages = buildMessages({
      text: "下周三",
      imageIndex: -1,
      imageTotal: 0,
      timeZone: "Asia/Shanghai",
      repairHint: "events[0].startAt 不是合法的 ISO 8601 时间",
    });
    const text = textOf(userMessage(messages));
    expect(text).toContain("上一次输出未通过校验：");
    expect(text).toContain("events[0].startAt 不是合法的 ISO 8601 时间");
    expect(text).toContain("请只输出一个合法的 ```calendar-json 代码块，不要输出其他内容");
  });

  it("图片场景下也可以同时带 repairHint 与 clarifyCount", () => {
    const messages = buildMessages({
      text: "课程表",
      imageDataUrl: "data:image/png;base64,BBBB",
      imageIndex: 0,
      imageTotal: 1,
      timeZone: "Asia/Shanghai",
      clarifyCount: 1,
      repairHint: "缺少 events",
    });
    const user = userMessage(messages);
    expect(Array.isArray(user.content)).toBe(true);
    expect(imagePart(user).image_url.url).toBe("data:image/png;base64,BBBB");
    const text = textOf(user);
    expect(text).toContain("当前图片序号：1，共 1 张");
    expect(text).toContain("本次不得再返回 clarify");
    expect(text).toContain("缺少 events");
  });
});
describe("当前时间锚点", () => {
  it("user 消息带上当前时间，供模型解析「下周三」这类相对日期", () => {
    const messages = buildMessages({
      text: "下周三下午 2 点和导师开会",
      imageIndex: -1,
      imageTotal: 0,
      timeZone: "Asia/Shanghai",
      now: new Date("2026-10-26T04:00:00+08:00"),
    });
    const text = textOf(userMessage(messages));
    expect(text).toContain("当前时间：");
    expect(text).toContain("Asia/Shanghai");
    expect(text).toContain("2026/10/26");
    expect(text).toContain("星期一");
  });

  it("formatNow 在非法时区时也能给出 ISO 兜底", () => {
    const line = formatNow(new Date("2026-10-26T04:00:00Z"), "Not/AZone");
    expect(line).toContain("当前时间：");
    expect(line).toMatch(/2026[/-]10[/-]26/);
  });
});
