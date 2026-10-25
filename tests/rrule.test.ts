import { describe, expect, it } from "vitest";
import { describeRrule, humanizeRrule, validateRrule } from "../lib/rrule";
import type { ParsedEvent } from "../lib/types";

const TZ = "Asia/Shanghai";

function makeEvent(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "高等数学",
    startAt: "2026-11-04T14:00:00+08:00",
    endAt: "2026-11-04T15:40:00+08:00",
    allDay: false,
    timeZone: TZ,
    location: null,
    locationMapUrl: null,
    reminderMinutes: 15,
    rrule: "FREQ=WEEKLY;BYDAY=WE;COUNT=16",
    rruleInferred: false,
    confidence: { title: 0.9, start: 0.9, end: 0.9, location: 0.5, rrule: 0.9 },
    inferred: { start: false, end: false, location: false, rrule: false },
    imageIndex: 0,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
    ...overrides,
  };
}

describe("humanizeRrule", () => {
  it("空值与无法解析时回退", () => {
    expect(humanizeRrule(null)).toBe("—");
    expect(humanizeRrule(undefined)).toBe("—");
    expect(humanizeRrule("")).toBe("—");
    expect(humanizeRrule("   ")).toBe("—");
    expect(humanizeRrule("随便写写的重复")).toBe("随便写写的重复");
    expect(humanizeRrule("FREQ=NOT_A_FREQ")).toBe("FREQ=NOT_A_FREQ");
  });

  it("每周 / 隔周 / 多 BYDAY / 每工作日", () => {
    expect(humanizeRrule("FREQ=WEEKLY;BYDAY=WE")).toBe("每周三");
    expect(humanizeRrule("FREQ=WEEKLY;INTERVAL=2;BYDAY=WE")).toBe("隔周周三");
    expect(humanizeRrule("FREQ=WEEKLY;BYDAY=MO,WE")).toBe("每周一、周三");
    expect(humanizeRrule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).toBe("每工作日");
    expect(humanizeRrule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR")).toBe(
      "隔周工作日",
    );
  });

  it("COUNT / UNTIL 后缀", () => {
    expect(humanizeRrule("FREQ=WEEKLY;BYDAY=WE;COUNT=16")).toBe("每周三，共 16 次");
    expect(humanizeRrule("FREQ=WEEKLY;BYDAY=WE;UNTIL=20261220T235959Z")).toBe(
      "每周三，直到 12/20",
    );
  });

  it("DAILY / MONTHLY / YEARLY", () => {
    expect(humanizeRrule("FREQ=DAILY")).toBe("每天");
    expect(humanizeRrule("FREQ=DAILY;INTERVAL=2")).toBe("隔天");
    expect(humanizeRrule("FREQ=MONTHLY;BYMONTHDAY=15")).toBe("每月 15 日");
    expect(humanizeRrule("FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=4")).toBe("每年 11/4");
  });

  it("接受小写 key 与额外属性（原样兼容）", () => {
    expect(humanizeRrule("freq=weekly;byday=we")).toBe("每周三");
    expect(humanizeRrule("FREQ=WEEKLY;BYDAY=WE;WKST=MO")).toBe("每周三");
  });
});

describe("describeRrule", () => {
  it("结合事件开始时间给出完整描述", () => {
    expect(describeRrule(makeEvent())).toBe("每周三 14:00（共 16 次）");
  });

  it("UNTIL 后缀使用括号", () => {
    expect(
      describeRrule(
        makeEvent({ rrule: "FREQ=WEEKLY;BYDAY=WE;UNTIL=20261220T235959Z" }),
      ),
    ).toBe("每周三 14:00（直到 12/20）");
  });

  it("无 BYDAY 的 WEEKLY 用事件开始日补星期", () => {
    expect(describeRrule(makeEvent({ rrule: "FREQ=WEEKLY" }))).toBe("每周三 14:00");
  });

  it("MONTHLY / YEARLY 缺 BYMONTHDAY/BYMONTH 时用事件开始日", () => {
    expect(describeRrule(makeEvent({ rrule: "FREQ=MONTHLY" }))).toBe("每月 4 日 14:00");
    expect(describeRrule(makeEvent({ rrule: "FREQ=YEARLY" }))).toBe("每年 11/4 14:00");
  });

  it("空 rrule 返回「—」，非法回退原文", () => {
    expect(describeRrule(makeEvent({ rrule: null }))).toBe("—");
    expect(describeRrule(makeEvent({ rrule: "" }))).toBe("—");
    expect(describeRrule(makeEvent({ rrule: "不是RRULE" }))).toBe("不是RRULE");
  });
});

describe("validateRrule", () => {
  it("接受合法规则", () => {
    expect(validateRrule("FREQ=WEEKLY;BYDAY=WE")).toBe(true);
    expect(validateRrule("FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;COUNT=16")).toBe(true);
    expect(validateRrule("FREQ=MONTHLY;BYMONTHDAY=15")).toBe(true);
    expect(validateRrule("FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=4")).toBe(true);
  });

  it("拒绝 FREQ 缺失 / 非法 / 语法错误 / 控制字符", () => {
    expect(validateRrule("")).toBe(false);
    expect(validateRrule("BYDAY=WE")).toBe(false);
    expect(validateRrule("FREQ=NOT_A_FREQ")).toBe(false);
    expect(validateRrule("FREQ=WEEKLY;BYDAY")).toBe(false);
    expect(validateRrule("FREQ=WEEKLY\nX=1")).toBe(false);
    expect(validateRrule("FREQ=WEEKLY;BYDAY=WE\r\n")).toBe(false);
    expect(validateRrule("FREQ=WEEKLY;INTERVAL=0")).toBe(false);
  });
});