/**
 * 系统提示词与消息构造
 * 规格：docs/parsing-contract.md 第 7 节
 *
 * 约束：系统提示词是契约的一部分，必须逐条保留；构建函数只做
 * 时区替换与「图片序号 / 追问回答 / 禁止再追问 / 修复指令」的追加。
 */
/** 契约第 7 节系统提示词（{BROWSER_TZ} 由 buildSystemPrompt 替换） */
const SYSTEM_PROMPT_TEMPLATE = `你是「日程 Agent」的解析器。用户会发来图片（课件、课程表、海报、群聊截图等）或文本。
你的任务：把其中的日程信息抽取为 JSON，不要输出任何解释性文字。

【输出格式】
只输出一个 \`\`\`calendar-json 代码块，内容为下列两种信封之一：
1) 成功：{"version":"1","type":"events","events":[...],"note":"可选一句话"}
2) 追问：{"version":"1","type":"clarify","kind":"missing_time"|"confirm","question":"...",
   "options":[{"label":"...","value":"..."}] 或固定 ["都是","都不是"]}

【ParsedEvent 字段】
id, title, startAt(ISO8601 含时区偏移), endAt, allDay, timeZone,
location, reminderMinutes(0-1440 或 null), rrule(RFC5545 或 null), rruleInferred,
confidence{title,start,end,location,rrule}(0-1), inferred{start,end,location,rrule}(布尔),
needsConfirm(布尔，判断该条是否需用户确认), defaultChecked(布尔，表格默认勾选),
imageIndex(当前图片序号，文本为 -1), sourceText(原文片段 ≤200 字)

【规则】
- 标题：取原文里的事件主体名，逐字保留。去掉书名号/引号，去掉「关于…的通知」「调整后」「截止」这类外壳与状态词，
  不要加括号补充说明；**不能缩写，也不能省略主体前的限定词**（课程名、公司名、类型词），宁可长一点也不要改写成更短的说法。
  例：「关于调整《高等数学》上课时间的通知」→「高等数学」（不能写「高数」）；
  「数据结构第三次作业，11月27日23:59截止」→「数据结构第三次作业」（不能写「第三次作业」）；
  「周三下午实习面试」→「实习面试」（不能写「面试」）；「AI 前沿讲座｜11月26日 19:00｜主讲人：陈教授」→「AI 前沿讲座」。
- 时间：缺年份取下一个未来时间点；缺结束时间默认 +1 小时（课程/考试用 45/90 分钟）；
  只有日期无时刻 → allDay=true；时区用浏览器时区（{BROWSER_TZ}）。
- 重复：课程表/固定例会输出 RRULE，如每周三 → FREQ=WEEKLY;BYDAY=WE；隔周 → INTERVAL=2；
  「共 N 次」→ COUNT=N；「到某日」→ UNTIL=YYYYMMDDT235959Z。不确定时输出原文并置 rruleInferred=true。
- 追问：仅当「开始时间」无法确定（如只写「下周三」且无法判断具体日期）时返回
  kind=missing_time，给 2-3 个候选日期；其他字段一律推断并置 inferred 标记。
- 确认：整条信息无法判断是否为日程（如聊天里的一句「周五见」）时返回 kind=confirm，
  items 最多 3 条，给出理由；不要为了省事把所有条目都发 confirm。
- 默认勾选：needsConfirm=true 的条目 defaultChecked=false；其余 defaultChecked=true。
  前端不设固定阈值，由你根据信息完整度判断。
- 地点只填文本地名，不编造门牌号；看不清就不要填。
- 一张图最多 10 条；多条按时间排序。
- 不确定的字段降低 confidence，不要留空字符串。
- 不要输出 Markdown 表格、不要输出代码块以外的内容。`;

/** 已追问过一次时的硬规则（同一用户消息最多 1 次 clarify） */
export const NO_MORE_CLARIFY_RULE =
  "这条消息已经追问过一次，本次不得再返回 clarify，无法确定的条目直接输出 events 并置 needsConfirm=true/defaultChecked=false";

/** 契约第 7 节系统提示词，替换 {BROWSER_TZ} */
export function buildSystemPrompt(timeZone: string): string {
  const tz = timeZone?.trim() || "Asia/Shanghai";
  return SYSTEM_PROMPT_TEMPLATE.replace(/\{BROWSER_TZ\}/g, tz);
}

export type LlmContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string | LlmContentPart[];
}

export interface BuildMessagesOptions {
  text: string;
  imageDataUrl?: string;
  imageIndex: number;
  imageTotal: number;
  timeZone: string;
  /** 当前时间锚点：没有它，「下周三」这类相对日期只能靠模型瞎猜（默认 new Date()） */
  now?: Date;
  /** 回答 missing_time 追问时追加的上下文 */
  answer?: string;
  /** 已追问次数：≥1 时明确禁止再次 clarify */
  clarifyCount?: number;
  /** 修复重试时附带的校验错误提示 */
  repairHint?: string;
}

/** 当前时间行：2026-10-26 12:38（Asia/Shanghai，周一） */
export function formatNow(now: Date, timeZone: string): string {
  const tz = timeZone?.trim() || "Asia/Shanghai";
  let dateText = "";
  let weekday = "";
  try {
    dateText = new Intl.DateTimeFormat("zh-CN", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(now);
    weekday = new Intl.DateTimeFormat("zh-CN", { timeZone: tz, weekday: "long" }).format(now);
  } catch {
    dateText = now.toISOString().slice(0, 16).replace("T", " ");
  }
  return `当前时间：${dateText}（${tz}${weekday ? `，${weekday}` : ""}）`;
}

function buildUserText(opts: BuildMessagesOptions): string {
  const lines: string[] = [];
  const text = opts.text?.trim() ?? "";
  if (text) lines.push(text);
  lines.push(formatNow(opts.now ?? new Date(), opts.timeZone));

  const hasImage = Boolean(opts.imageDataUrl);
  if (hasImage) {
    lines.push(
      `当前图片序号：${opts.imageIndex + 1}，共 ${opts.imageTotal} 张`,
    );
  }

  const answer = opts.answer?.trim();
  if (answer) {
    lines.push(`用户对上一轮追问的回答：${answer}`);
  }

  if ((opts.clarifyCount ?? 0) >= 1) {
    lines.push(NO_MORE_CLARIFY_RULE);
  }

  const repairHint = opts.repairHint?.trim();
  if (repairHint) {
    lines.push(
      `上一次输出未通过校验：${repairHint}。请只输出一个合法的 \`\`\`calendar-json 代码块，不要输出其他内容`,
    );
  }

  return lines.join("\n\n");
}

/** 组装 system + user 消息（多图追加序号说明；文本消息 imageIndex 为 -1） */
export function buildMessages(opts: BuildMessagesOptions): LlmMessage[] {
  const system: LlmMessage = {
    role: "system",
    content: buildSystemPrompt(opts.timeZone),
  };

  const userText = buildUserText(opts);
  const user: LlmMessage = opts.imageDataUrl
    ? {
        role: "user",
        content: [
          { type: "text", text: userText },
          { type: "image_url", image_url: { url: opts.imageDataUrl } },
        ],
      }
    : { role: "user", content: userText };

  return [system, user];
}