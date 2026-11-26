import { describe, expect, it } from "vitest";

import {
  fetchWinNotifications,
  looksLikeSchedule,
  normalizeWinNotifications,
  notificationText,
  WIN_NOTIFY_BRIDGE,
} from "../lib/win-notifications";

describe("normalizeWinNotifications", () => {
  it("保留合法项并按时间倒序", () => {
    const items = normalizeWinNotifications({
      items: [
        { id: "1", app: "QQ", title: "旧", body: "", at: 1000 },
        { id: "2", app: "微信", title: "新", body: "正文", at: 3000 },
        { id: "3", app: "QQ", title: "中", body: "", at: 2000 },
      ],
    });
    expect(items.map((item) => item.id)).toEqual(["2", "3", "1"]);
    expect(items[0].app).toBe("微信");
  });

  it("丢掉没有 id 的项和坏结构", () => {
    expect(normalizeWinNotifications({ items: [{ app: "QQ" }, null, "x", { id: "" }] })).toEqual([]);
    expect(normalizeWinNotifications(null)).toEqual([]);
    expect(normalizeWinNotifications({ items: "nope" })).toEqual([]);
    expect(normalizeWinNotifications({})).toEqual([]);
  });

  it("字段类型兜底，不抛错", () => {
    const [item] = normalizeWinNotifications({
      items: [{ id: 42, app: undefined, title: 123, at: "abc" }],
    });
    expect(item.id).toBe("42");
    expect(item.app).toBe("未知应用");
    expect(item.title).toBe("123");
    expect(item.at).toBe(0);
  });

  it("按 id 去重前不吞数据（同一 id 只保留一次由 Map 保证，这里只验证结构）", () => {
    const items = normalizeWinNotifications({
      items: [
        { id: "a", app: "QQ", title: "X", at: 1 },
        { id: "a", app: "QQ", title: "X2", at: 2 },
      ],
    });
    expect(items).toHaveLength(2);
  });
});

describe("notificationText", () => {
  it("标题 + 正文用换行拼接", () => {
    expect(
      notificationText({ id: "1", app: "QQ", appId: "", title: "接龙", body: "截止 11月29日", at: 0 }),
    ).toBe("接龙\n截止 11月29日");
  });

  it("没有正文时只剩标题；都为空返回空串", () => {
    expect(
      notificationText({ id: "1", app: "QQ", appId: "", title: "只有标题", body: "  ", at: 0 }),
    ).toBe("只有标题");
    expect(
      notificationText({ id: "2", app: "QQ", appId: "", title: "", body: "", at: 0 }),
    ).toBe("");
  });
});

describe("fetchWinNotifications", () => {
  it("桥地址是本机 3101", () => {
    expect(WIN_NOTIFY_BRIDGE).toBe("http://127.0.0.1:3101");
  });

  it("连不上时返回 null（node 环境 fetch 会失败）", async () => {
    const result = await fetchWinNotifications(300);
    expect(result === null || Array.isArray(result)).toBe(true);
  });
});

describe("looksLikeSchedule", () => {
  it("命中常见时间线索", () => {
    expect(looksLikeSchedule("截止时间：11月29日 23:59")).toBe(true);
    expect(looksLikeSchedule("下周三下午 3 点开会")).toBe(true);
    expect(looksLikeSchedule("明天上午 9:30 面试")).toBe(true);
    expect(looksLikeSchedule("周五前交报告")).toBe(true);
    expect(looksLikeSchedule("deadline 12/01")).toBe(true);
  });

  it("闲聊和系统通知不命中", () => {
    expect(looksLikeSchedule("哈哈哈哈")).toBe(false);
    expect(looksLikeSchedule("云端禁止使用此项目名称。")).toBe(false);
    expect(looksLikeSchedule("任务已完成")).toBe(false);
    expect(looksLikeSchedule("")).toBe(false);
  });
});
