import { describe, expect, it } from "vitest";

import {
  buildPredictionsCsv,
  buildSessionPredictionRows,
  csvField,
  downloadCsvFile,
  formatEvalDate,
  formatEvalDateTime,
  formatSampleId,
  nextSampleId,
  parseSampleId,
  predictionsFileName,
  toPredictionRows,
  toPredictionsCsv,
  validateSampleId,
} from "../lib/eval-export";
import type { ParsedEvent } from "../lib/types";

const TZ = "Asia/Shanghai";

function makeEvent(overrides: Partial<ParsedEvent> = {}): ParsedEvent {
  return {
    id: "e1",
    title: "高等数学",
    startAt: "2026-12-03T08:20:00+08:00",
    endAt: "2026-12-03T09:40:00+08:00",
    allDay: false,
    timeZone: TZ,
    location: "博学楼301",
    locationMapUrl: null,
    reminderMinutes: null,
    rrule: null,
    rruleInferred: false,
    confidence: { title: 0.9, start: 0.9, end: 0.9, location: 0.9, rrule: 0.5 },
    inferred: { start: false, end: false, location: false, rrule: false },
    imageIndex: 0,
    needsConfirm: false,
    defaultChecked: true,
    sourceText: null,
    ...overrides,
  };
}

/** CSV 去掉 BOM 后按行切 */
function lines(csv: string): string[] {
  return csv.replace(/^\uFEFF/, "").split("\r\n").filter((line) => line.length > 0);
}

describe("formatSampleId / parseSampleId", () => {
  it("按四位补零", () => {
    expect(formatSampleId(1)).toBe("S0001");
    expect(formatSampleId(15)).toBe("S0015");
    expect(formatSampleId(1234)).toBe("S1234");
  });

  it("非法序号退回 S0001，不产出 S0000", () => {
    expect(formatSampleId(0)).toBe("S0001");
    expect(formatSampleId(-3)).toBe("S0001");
    expect(formatSampleId(Number.NaN)).toBe("S0001");
    expect(formatSampleId(2.7)).toBe("S0002");
  });

  it("解析回序号，大小写都认", () => {
    expect(parseSampleId("S0007")).toBe(7);
    expect(parseSampleId(" s12 ")).toBe(12);
    expect(parseSampleId("sample-1")).toBeNull();
    expect(parseSampleId("S0000")).toBeNull();
    expect(parseSampleId("")).toBeNull();
  });

  it("nextSampleId 连续喂样本时递增，异形编号从头开始", () => {
    expect(nextSampleId("S0001")).toBe("S0002");
    expect(nextSampleId("S0099")).toBe("S0100");
    expect(nextSampleId("自定义")).toBe("S0001");
  });
});

describe("formatEvalDateTime", () => {
  it("ISO 带偏移 → 标注口径的墙钟时间", () => {
    expect(formatEvalDateTime("2026-12-03T08:20:00+08:00", TZ)).toBe("2026-12-03 08:20");
  });

  it("按事件自己的时区换算，而不是浏览器时区", () => {
    // 同一个时刻：纽约 19:20（前一天），上海 08:20
    expect(formatEvalDateTime("2026-12-02T19:20:00-05:00", "America/New_York")).toBe(
      "2026-12-02 19:20",
    );
    expect(formatEvalDateTime("2026-12-02T19:20:00-05:00", TZ)).toBe("2026-12-03 08:20");
  });

  it("UTC 零点附近不会写成 24 点", () => {
    expect(formatEvalDateTime("2026-12-02T16:00:00Z", TZ)).toBe("2026-12-03 00:00");
  });

  it("全天日期原样返回，空值返回空串", () => {
    expect(formatEvalDateTime("2026-11-28", TZ)).toBe("2026-11-28");
    expect(formatEvalDateTime(null, TZ)).toBe("");
    expect(formatEvalDateTime("", TZ)).toBe("");
    expect(formatEvalDateTime("还没定", TZ)).toBe("");
  });

  it("不认识的时区名退化为浏览器时区，不抛错", () => {
    expect(() => formatEvalDateTime("2026-12-03T08:20:00+08:00", "Mars/Olympus")).not.toThrow();
    expect(formatEvalDateTime("2026-12-03T08:20:00+08:00", "Mars/Olympus")).not.toBe("");
  });

  it("全天取日期部分", () => {
    expect(formatEvalDate("2026-11-28", TZ)).toBe("2026-11-28");
    expect(formatEvalDate("2026-11-27T16:00:00Z", TZ)).toBe("2026-11-28");
    expect(formatEvalDate(null, TZ)).toBe("");
  });
});

describe("toPredictionRows", () => {
  it("一行一条事件，六列对齐 evaluate.py", () => {
    const rows = toPredictionRows([makeEvent()], "S0001");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      sample_id: "S0001",
      title: "高等数学",
      start: "2026-12-03 08:20",
      end: "2026-12-03 09:40",
      all_day: "0",
      location: "博学楼301",
    });
  });

  it("空结束时间留空，空地点留空", () => {
    const rows = toPredictionRows([makeEvent({ endAt: null, location: null })], "S0002");
    expect(rows[0].end).toBe("");
    expect(rows[0].location).toBe("");
  });

  it("全天事件只写日期且 all_day=1", () => {
    const rows = toPredictionRows(
      [makeEvent({ allDay: true, startAt: "2026-11-28", endAt: null })],
      "S0009",
    );
    expect(rows[0].start).toBe("2026-11-28");
    expect(rows[0].end).toBe("");
    expect(rows[0].all_day).toBe("1");
  });

  it("同一次解析的多条事件共用一个 sample_id", () => {
    const rows = toPredictionRows(
      [makeEvent({ id: "e1" }), makeEvent({ id: "e2", title: "讲座" })],
      "S0003",
    );
    expect(rows.map((row) => row.sample_id)).toEqual(["S0003", "S0003"]);
  });

  it("空 sample_id 兜底成 S0001，不产出空列", () => {
    expect(toPredictionRows([makeEvent()], "  ")[0].sample_id).toBe("S0001");
  });

  it("不看勾选状态：取消勾选的重复项照样导出", () => {
    // 评测量的是模型抽出了什么；查重是后处理，算进来会让指标虚高
    const rows = toPredictionRows([makeEvent({ defaultChecked: false, duplicateOf: null })], "S0004");
    expect(rows).toHaveLength(1);
  });
});

describe("csvField", () => {
  it("普通字段不加引号", () => {
    expect(csvField("高等数学")).toBe("高等数学");
    expect(csvField("")).toBe("");
  });

  it("逗号 / 引号 / 换行按 RFC 4180 转义", () => {
    expect(csvField("A,B")).toBe('"A,B"');
    expect(csvField('He said "hi"')).toBe('"He said ""hi"""');
    expect(csvField("第一行\n第二行")).toBe('"第一行\n第二行"');
    expect(csvField("回车\r")).toBe('"回车\r"');
  });

  it("null 当空串", () => {
    expect(csvField(null)).toBe("");
  });
});

describe("toPredictionsCsv", () => {
  it("表头固定，CRLF 换行，默认带 BOM 方便 Excel 吃中文", () => {
    const csv = toPredictionsCsv(toPredictionRows([makeEvent()], "S0001"));
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.slice(1).startsWith("sample_id,title,start,end,all_day,location\r\n")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(lines(csv)).toHaveLength(2);
  });

  it("BOM 可关（脚本侧对拍 / 单测用）", () => {
    const csv = toPredictionsCsv(toPredictionRows([makeEvent()], "S0001"), { bom: false });
    expect(csv.startsWith("sample_id")).toBe(true);
  });

  it("标题里的逗号和引号不会撑破列", () => {
    const csv = toPredictionsCsv(
      toPredictionRows([makeEvent({ title: '研讨, 议题 "A"' })], "S0005"),
      { bom: false },
    );
    expect(lines(csv)[1]).toBe(
      'S0005,"研讨, 议题 ""A""",2026-12-03 08:20,2026-12-03 09:40,0,博学楼301',
    );
  });

  it("没有事件时只输出表头", () => {
    expect(lines(toPredictionsCsv([], { bom: false }))).toEqual([
      "sample_id,title,start,end,all_day,location",
    ]);
  });

  it("buildPredictionsCsv 是 events → CSV 的快捷方式", () => {
    const csv = buildPredictionsCsv([makeEvent()], "S0001", { bom: false });
    expect(lines(csv)[1]).toBe("S0001,高等数学,2026-12-03 08:20,2026-12-03 09:40,0,博学楼301");
  });
});

describe("buildSessionPredictionRows", () => {
  it("按解析顺序编号，追问 / 报错消息不占号", () => {
    const { rows, sampleCount } = buildSessionPredictionRows(
      [
        { events: [makeEvent({ title: "A" })] },
        { events: [] },
        { events: null },
        { events: [makeEvent({ title: "B" }), makeEvent({ title: "C" })] },
      ],
      1,
    );
    expect(sampleCount).toBe(2);
    expect(rows.map((row) => row.sample_id)).toEqual(["S0001", "S0002", "S0002"]);
    expect(rows.map((row) => row.title)).toEqual(["A", "B", "C"]);
  });

  it("从指定序号起编（续着上一批喂样本）", () => {
    const { rows } = buildSessionPredictionRows([{ events: [makeEvent()] }], 16);
    expect(rows[0].sample_id).toBe("S0016");
  });

  it("全空会话导不出东西：0 行 0 样本", () => {
    const { rows, sampleCount } = buildSessionPredictionRows([{ events: [] }, {}], 1);
    expect(rows).toEqual([]);
    expect(sampleCount).toBe(0);
  });

  it("非法起始序号退回 1", () => {
    const { rows } = buildSessionPredictionRows([{ events: [makeEvent()] }], Number.NaN);
    expect(rows[0].sample_id).toBe("S0001");
  });
});

describe("predictionsFileName", () => {
  it("单样本用编号命名，多样本用区间命名", () => {
    expect(predictionsFileName(["S0001"])).toBe("S0001.csv");
    expect(predictionsFileName(["S0001", "S0002", "S0003"])).toBe("S0001-S0003.csv");
    expect(predictionsFileName([])).toBe("predictions.csv");
  });
});

describe("validateSampleId", () => {
  it("空值 / 会破坏列的字符要拦住", () => {
    expect(validateSampleId("")).toMatch(/请填/);
    expect(validateSampleId("S0001")).toBeNull();
    expect(validateSampleId("A,B")).toMatch(/逗号/);
    expect(validateSampleId('A"B')).toMatch(/逗号/);
    expect(validateSampleId("A\nB")).toMatch(/逗号/);
  });

  it("中文和空格是合法编号（不强制 Sxxxx 格式）", () => {
    expect(validateSampleId("第三组 01")).toBeNull();
  });
});

describe("downloadCsvFile", () => {
  it("没有 document 的 node 环境返回 false，交给上层兜底", () => {
    expect(downloadCsvFile("a,b\r\n", "x.csv")).toBe(false);
  });
});
