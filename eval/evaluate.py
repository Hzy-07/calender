#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
事件抽取评测脚本（零依赖，Python 3.8+）

用法：
  # 1) 自检：用 gold 生成"完美预测"，确认标注表没写错
  python eval/evaluate.py --labels eval/labels_dev.csv --from-gold

  # 2) 正式评测：把系统输出整理成 predictions.csv 后对拍
  python eval/evaluate.py --labels eval/labels_dev.csv --pred eval/predictions.csv

predictions.csv 列（一行一条预测事件）：
  sample_id,title,start,end,all_day,location
  start/end 用 "YYYY-MM-DD HH:MM"（全天写 "YYYY-MM-DD"），无结束时间留空。
"""
import argparse, csv, json, re, sys
from datetime import datetime

# 标注口径是 "YYYY-MM-DD HH:MM"；后面三种是 App 导出的 JSON 里的 ISO 8601，
# 带偏移也照收——只取字符串里的墙钟时间，和 gold 的口径保持一致。
DATE_FMTS = [
    "%Y-%m-%d %H:%M",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d",
    "%Y-%m-%dT%H:%M:%S%z",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%dT%H:%M",
]


def parse_dt(s):
    s = (s or "").strip()
    if not s:
        return None
    for f in DATE_FMTS:
        try:
            d = datetime.strptime(s, f)
        except ValueError:
            continue
        # 带时区的 ISO：丢掉 tzinfo，保留墙钟时间（"08:20+08:00" → 08:20）
        return d.replace(tzinfo=None)
    return None


def norm_title(s):
    s = (s or "").strip().lower()
    s = re.sub(r"[《》【】\[\]（）()「」“”\"'·、,，。.:：;；!！?？\s\-—_]", "", s)
    for w in ("关于", "的通知", "通知", "转发", "改期", "取消"):
        s = s.replace(w, "")
    return s


def title_sim(a, b):
    """归一化后的字符级相似度（Jaccard on bigrams），足够用于匹配。"""
    a, b = norm_title(a), norm_title(b)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    A = {a[i:i + 2] for i in range(len(a) - 1)} or {a}
    B = {b[i:i + 2] for i in range(len(b) - 1)} or {b}
    return len(A & B) / len(A | B)


def time_score(g, p, tol_min):
    if g is None or p is None:
        return 0.0
    d = abs((g - p).total_seconds()) / 60
    if d == 0:
        return 1.0
    if d <= tol_min:
        return 0.7
    if d <= 1440:
        return 0.4
    return 0.0


def load_labels(path):
    rows = []
    with open(path, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            sid = (r.get("sample_id") or "").strip()
            if not sid:
                continue
            rows.append({
                "sample_id": sid,
                "scene": (r.get("scene") or "unknown").strip(),
                "source_type": (r.get("source_type") or "").strip(),
                "origin": (r.get("origin") or "").strip(),
                "gold_action": (r.get("gold_action") or "").strip(),
                "title": (r.get("gold_title") or "").strip(),
                "start": parse_dt(r.get("gold_start")),
                "end": parse_dt(r.get("gold_end")),
                "all_day": (r.get("gold_all_day") or "0").strip() == "1",
                "location": (r.get("gold_location") or "").strip(),
                "rrule": (r.get("gold_rrule") or "").strip(),
                "note": (r.get("note") or "").strip(),
            })
    return rows


def load_preds(path):
    preds = {}
    if path.endswith(".json"):
        data = json.load(open(path, encoding="utf-8"))
        items = data if isinstance(data, list) else data.get("predictions", [])
        for it in items:
            preds.setdefault(str(it.get("sample_id") or it.get("id")), []).append({
                "title": (it.get("title") or "").strip(),
                "start": parse_dt(it.get("start") or it.get("startAt")),
                "end": parse_dt(it.get("end") or it.get("endAt")),
                "all_day": bool(it.get("all_day") or it.get("allDay")),
                "location": (it.get("location") or "").strip(),
            })
        return preds
    with open(path, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            sid = (r.get("sample_id") or "").strip()
            if not sid:
                continue
            preds.setdefault(sid, []).append({
                "title": (r.get("title") or "").strip(),
                "start": parse_dt(r.get("start")),
                "end": parse_dt(r.get("end")),
                "all_day": (r.get("all_day") or "0").strip() == "1",
                "location": (r.get("location") or "").strip(),
            })
    return preds


def preds_from_gold(labels):
    p = {}
    for g in labels:
        if g["gold_action"] == "create" and g["title"]:
            p.setdefault(g["sample_id"], []).append({
                "title": g["title"], "start": g["start"], "end": g["end"],
                "all_day": g["all_day"], "location": g["location"],
            })
    return p


def evaluate(labels, preds, tol_min=120):
    stat = {}
    details = []

    def bucket(key):
        return stat.setdefault(key, {
            "samples": 0, "gold_events": 0, "pred_events": 0,
            "matched": 0, "title_ok": 0, "start_ok": 0, "end_ok": 0,
            "loc_ok": 0, "time_shift": 0,
            "ignore_samples": 0, "ignore_with_pred": 0,
            "clarify_samples": 0, "clarify_with_pred": 0, "fp_events": 0,
        })

    for g in labels:
        b_all = bucket("全部")
        b_sc = bucket(g["scene"])
        for b in (b_all, b_sc):
            b["samples"] += 1

        gold = []
        if g["gold_action"] == "create" and g["title"]:
            gold = [g]
        pred = preds.get(g["sample_id"], [])

        for b in (b_all, b_sc):
            b["gold_events"] += len(gold)
            b["pred_events"] += len(pred)
            if g["gold_action"] == "ignore":
                b["ignore_samples"] += 1
                if pred:
                    b["ignore_with_pred"] += 1
            if g["gold_action"] == "clarify":
                b["clarify_samples"] += 1
                if pred:
                    b["clarify_with_pred"] += 1

        used = set()
        for ge in gold:
            best, bi = 0.0, None
            for i, pe in enumerate(pred):
                if i in used:
                    continue
                s = 0.6 * title_sim(ge["title"], pe["title"]) + 0.4 * time_score(ge["start"], pe["start"], tol_min)
                if s > best:
                    best, bi = s, i
            if bi is not None and best >= 0.45:
                used.add(bi)
                pe = pred[bi]
                for b in (b_all, b_sc):
                    b["matched"] += 1
                if norm_title(ge["title"]) == norm_title(pe["title"]):
                    for b in (b_all, b_sc):
                        b["title_ok"] += 1
                if ge["start"] and pe["start"] and ge["start"] == pe["start"]:
                    for b in (b_all, b_sc):
                        b["start_ok"] += 1
                elif ge["start"] and pe["start"]:
                    for b in (b_all, b_sc):
                        b["time_shift"] += 1
                if ge["end"] and pe["end"] and ge["end"] == pe["end"]:
                    for b in (b_all, b_sc):
                        b["end_ok"] += 1
                if norm_title(ge["location"]) == norm_title(pe["location"]):
                    for b in (b_all, b_sc):
                        b["loc_ok"] += 1
            else:
                details.append(("漏提取", g["sample_id"], ge["title"],
                                ge["start"].strftime("%Y-%m-%d %H:%M") if ge["start"] else ""))

        for i, pe in enumerate(pred):
            if i in used:
                continue
            kind = "误添加" if g["gold_action"] in ("ignore", "clarify") else "多余事件"
            if kind == "误添加":
                for b in (b_all, b_sc):
                    b["fp_events"] += 1
            details.append((kind, g["sample_id"], pe["title"],
                            pe["start"].strftime("%Y-%m-%d %H:%M") if pe["start"] else ""))
    return stat, details


def pct(a, b):
    return f"{a / b * 100:.1f}%" if b else "—"


def report(stat, details, tol_min):
    print("# 事件抽取评测报告\n")
    print(f"匹配容差：开始时间相差 ≤{tol_min} 分钟视为可匹配\n")
    print("| 分组 | 样本 | gold事件 | 预测事件 | 召回率 | 精确率 | 误添加率 | 标题正确 | 开始正确 | 时间错位 | 地点正确 |")
    print("|---|---|---|---|---|---|---|---|---|---|---|")
    for key in ["全部"] + [k for k in stat if k != "全部"]:
        b = stat[key]
        recall = pct(b["matched"], b["gold_events"])
        prec = pct(b["matched"], b["pred_events"])
        fp_rate = pct(b["fp_events"], b["pred_events"])
        print(f"| {key} | {b['samples']} | {b['gold_events']} | {b['pred_events']} | {recall} | {prec} | {fp_rate} | "
              f"{pct(b['title_ok'], b['matched'])} | {pct(b['start_ok'], b['matched'])} | {b['time_shift']} | "
              f"{pct(b['loc_ok'], b['matched'])} |")
    b = stat["全部"]
    print("\n## 关键指标（结项对照）")
    print(f"- 漏提取率：{pct(b['gold_events'] - b['matched'], b['gold_events'])}（目标 ≤10%）")
    print(f"- 误添加率：{pct(b['fp_events'], b['pred_events'])}（误添加 {b['fp_events']} 条 / 预测 {b['pred_events']} 条，目标 ≤5%）")
    print(f"- 忽略类样本误建：{b['ignore_with_pred']}/{b['ignore_samples']}")
    print(f"- 标题正确率：{pct(b['title_ok'], b['matched'])}（目标 ≥90%）")
    print(f"- 开始时间正确率：{pct(b['start_ok'], b['matched'])}（目标 ≥85%）")
    print(f"- 澄清样本误建事件：{b['clarify_with_pred']}/{b['clarify_samples']}")
    if details:
        print("\n## 逐条差异（用于错误分类）\n")
        print("| 类型 | 样本 | 标题 | 时间 |")
        print("|---|---|---|---|")
        for k, sid, t, tm in details[:40]:
            print(f"| {k} | {sid} | {t} | {tm} |")
        if len(details) > 40:
            print(f"\n（另有 {len(details) - 40} 条未显示）")
    else:
        print("\n## 逐条差异\n无差异。")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--labels", required=True)
    ap.add_argument("--pred")
    ap.add_argument("--from-gold", action="store_true", help="用 gold 生成完美预测，自检用")
    ap.add_argument("--tol", type=int, default=120, help="匹配容差（分钟），默认 120")
    ap.add_argument("--out", help="把报告写入文件")
    a = ap.parse_args()

    labels = load_labels(a.labels)
    if not labels:
        sys.exit("标注表为空，检查 sample_id 列")
    if a.from_gold:
        preds = preds_from_gold(labels)
    elif a.pred:
        preds = load_preds(a.pred)
    else:
        sys.exit("需要 --pred 或 --from-gold")

    stat, details = evaluate(labels, preds, a.tol)
    if a.out:
        import io, contextlib
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            report(stat, details, a.tol)
        open(a.out, "w", encoding="utf-8").write(buf.getvalue())
        print(f"报告已写入 {a.out}")
    else:
        report(stat, details, a.tol)


if __name__ == "__main__":
    main()
