#!/usr/bin/env python
"""#024 指标口径迁移：把所有历史召回换成「精确率 + 双零假设」。

#023 的发现：12 个月窗 + 「一年报一两次」的召回会被**覆盖率饱和**——报警摊到
每月一次就已覆盖全年，任何 12 个月窗几乎必被命中。于是「3/9、5/9、8/9」这类
数字的大半来自「报警摊开」，而不是「选对时点」。

本脚本不重训任何模型，只把已有产物（risk-curve / acute-channel / lead-ladder /
alarm-policy / alarm-budget 的报警序列）按新口径重算：

- **精确率**（主指标）：报警月落在 `[start-12月, start)` 内的比例。基准 = 窗内月占比。
  它的零假设恒等于基准，**不受覆盖率饱和影响，也不受报警是否聚簇影响**。
- **撒点零假设**（辅助）：同样月数均匀随机撒。
- **机制零假设**（辅助）：同一台预算状态机喂 iid 均匀随机秩，对齐「报警摊开」的结构红利。

结论口径：精确率低于基准 = 覆盖率假象；高于基准 1.3 倍且 p<0.10 = 有先兆信息（弱）。
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


ladder = _load("ladder", ROOT / "probability-ladder.py")
alarm = _load("alarm_policy", ROOT / "alarm-policy.py")
budget = _load("alarm_budget", ROOT / "alarm-budget.py")

LEAD_DAYS = int(alarm.LEAD_WINDOW_MONTHS * 30.4)


def months_from(start_year: int, count: int) -> list[str]:
    months = []
    year, month = start_year, 1
    for _ in range(count):
        months.append(f"{year:04d}-{month:02d}")
        month += 1
        if month > 12:
            year, month = year + 1, 1
    return months


def in_window_mask(months: list[str], events: list[dict[str, str]]) -> np.ndarray:
    index = np.array([ladder.date_index(month + "-28") for month in months])
    mask = np.zeros(len(months), dtype=bool)
    for event in events:
        start = ladder.date_index(event["start"])
        mask |= (index >= start - LEAD_DAYS) & (index < start)
    return mask


def tail_probability(hits: int, total: int, base: float) -> float:
    if total == 0:
        return 1.0
    return sum(
        math.comb(total, i) * base**i * (1 - base) ** (total - i)
        for i in range(hits, total + 1)
    )


def audit(name: str, months: list[str], alarms: np.ndarray,
          events: list[dict[str, str]], reps: int) -> dict[str, object]:
    alarms = np.asarray(alarms, dtype=bool)
    dated = [month + "-28" for month in months]
    window = in_window_mask(months, events)
    total = int(alarms.sum())
    hits_window = int(np.sum(window[alarms]))
    base = float(np.mean(window))
    precision = hits_window / total if total else 0.0

    recall = alarm.pre_warning(dated, alarms, events)
    plain = alarm.random_baseline_recall(
        dated, events, total, np.ones(len(months), dtype=bool)
    )
    spread = budget.null_budget(
        dated, events, total / len(months) if len(months) else 0.0,
        cap=3.0, dwell=2, confirm=1, mult=1.0, mode="credit", reps=reps,
    )
    # 精确率可能被少数窗口垄断：统计有多少个窗口被报警命中、最大单窗占比
    index = np.array([ladder.date_index(month + "-28") for month in months])
    window_hits = []
    for event in events:
        start = ladder.date_index(event["start"])
        inside = (index >= start - LEAD_DAYS) & (index < start)
        window_hits.append(int(np.sum(alarms[inside])))
    touched = sum(1 for value in window_hits if value > 0)
    max_share = max(window_hits) / total if total else 0.0
    ratio = precision / base if base else None
    p_value = tail_probability(hits_window, total, base)
    if total == 0:
        verdict = "无报警"
    elif precision < base:
        verdict = "覆盖率假象（精确率低于基准）"
    elif touched <= 1 or max_share > 0.35:
        verdict = "单窗垄断（精确率不可引用）"
    elif ratio is not None and ratio >= 1.3 and p_value < 0.10:
        verdict = "有先兆信息（弱，p<0.10）"
    elif ratio is not None and ratio >= 1.3:
        verdict = "方向对但统计不足"
    else:
        verdict = "与随机无差别"
    return {
        "name": name,
        "months": len(months),
        "alarm_months": total,
        "recall": f"{recall['pre_warning_count']}/{recall['events_total']}",
        "recall_count": recall["pre_warning_count"],
        "recall_plain_null": plain["expected_events"],
        "recall_spread_null": spread["mean"],
        "recall_spread_p95": spread["p95"],
        "precision": round(precision, 3),
        "precision_hits": hits_window,
        "precision_ci": alarm.ladder.wilson(hits_window, total) if total else [0.0, 0.0],
        "precision_base": round(base, 3),
        "precision_ratio": round(ratio, 2) if ratio is not None else None,
        "precision_p": round(p_value, 4),
        "windows_touched": touched,
        "max_window_share": round(max_share, 3),
        "verdict": verdict,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--events", default="config/research_crisis_scenarios.us.json")
    parser.add_argument("--risk-curve", default="data/risk-curve.json")
    parser.add_argument("--acute", default="data/acute-channel.json")
    parser.add_argument("--lead", default="data/lead-ladder.json")
    parser.add_argument("--policy", default="data/alarm-policy.json")
    parser.add_argument("--budget", default="data/alarm-budget.json")
    parser.add_argument("--out-json", default="data/metric-audit.json")
    parser.add_argument("--report-dir", default="reports/metric-audit")
    parser.add_argument("--reps", type=int, default=150)
    args = parser.parse_args()

    events = ladder.load_events(args.events)
    results: dict[str, dict[str, object]] = {}

    # 1) 慢通道（结构分月度均值）
    curve = json.loads(Path(args.risk_curve).read_text(encoding="utf-8"))
    curve_months = [item["month"] for item in curve["series"]]
    curve_score = np.array([item["score"] for item in curve["series"]], dtype=float)
    wf = curve["backtest"]["walk_forward"]["raw"]
    fold_threshold = {int(item["year"]): float(item["threshold"]) for item in wf["thresholds"]}
    fixed = float(curve["backtest"]["raw"]["threshold"])
    curve_threshold = np.array(
        [fold_threshold.get(int(month[:4]), fixed) for month in curve_months]
    )
    results["slow_structural"] = audit(
        "slow_structural", curve_months, curve_score >= curve_threshold, events, args.reps
    )

    # 2) 急性通道
    acute = json.loads(Path(args.acute).read_text(encoding="utf-8"))
    acute_months = [item["month"] for item in acute["series"]]
    acute_score = np.array([item["score"] for item in acute["series"]], dtype=float)
    acute_fold = {
        int(item["year"]): float(item["threshold"])
        for item in acute["backtest"]["walk_forward"]["thresholds"]
    }
    acute_fixed = float(acute["backtest"]["acute"]["threshold"])
    acute_threshold = np.array(
        [acute_fold.get(int(month[:4]), acute_fixed) for month in acute_months]
    )
    results["acute_channel"] = audit(
        "acute_channel", acute_months, acute_score >= acute_threshold, events, args.reps
    )

    # 3) 阶梯变体（lead-ladder 已存的月度报警序列）
    lead = json.loads(Path(args.lead).read_text(encoding="utf-8"))
    lead_months = months_from(int(lead["config"]["first_eval_year"]), int(lead["config"]["months"]))
    for variant, item in lead["variants"].items():
        series = item.get("alarm_series")
        if series and len(series) == len(lead_months):
            results[f"ladder_{variant}"] = audit(
                f"ladder_{variant}", lead_months, np.array(series, dtype=bool), events, args.reps
            )

    # 3b) 阶梯变体的等预算 top-K：同一 K 上比较排序质量（去同期化的核心检验）
    for variant, item in lead["variants"].items():
        series = item.get("score_series")
        if not series or len(series) != len(lead_months):
            continue
        values = np.array(series, dtype=float)
        for k in (12, 24, 36):
            if k >= len(values):
                continue
            cut = float(np.sort(values)[::-1][k - 1])
            results[f"topk_{variant}_{k}"] = audit(
                f"topk_{variant}_{k}", lead_months, values >= cut, events, args.reps
            )

    # 4) 报警机制（#021 的策略与网格）
    policy = json.loads(Path(args.policy).read_text(encoding="utf-8"))
    policy_months = policy["series"]["months"]
    for family in ("strategies", "grid"):
        for item in policy[family]:
            series = item.get("alarms")
            if series and len(series) == len(policy_months):
                key = f"policy_{item['name']}"
                if family == "grid":
                    key = f"policy_grid_{item['name']}"
                results[key] = audit(
                    key, policy_months, np.array(series, dtype=bool), events, args.reps
                )

    # 5) 预算制（#023，从存储的滚动秩重算报警序列）
    budget_payload = json.loads(Path(args.budget).read_text(encoding="utf-8"))
    bmonths = budget_payload["series"]["months"]
    bscore = np.array(budget_payload["series"]["score"], dtype=float)
    brank = budget_payload["series"]["rank_rolling"]
    rank_values = np.array([np.nan if value is None else value for value in brank], dtype=float)
    for rate in (1 / 24, 1 / 16, 1 / 12, 1 / 8):
        if not np.isfinite(rank_values).any():
            continue
        alarms = budget.run_budget(rank_values, rate, 3.0, 0.5, 2, 1, 1.0, "credit")
        results[f"budget_{rate * 12:.1f}"] = audit(
            f"budget_{rate * 12:.1f}", bmonths, alarms, events, args.reps
        )
    # 事后 top-K 参照
    for k in (12, 24, 36, 48):
        if k >= len(bscore):
            continue
        cut = float(np.sort(bscore)[::-1][k - 1])
        results[f"topk_{k}"] = audit(
            f"topk_{k}", bmonths, bscore >= cut, events, args.reps
        )

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "config": {
            "lead_window_months": alarm.LEAD_WINDOW_MONTHS,
            "reps": args.reps,
            "events": len(events),
        },
        "results": results,
    }
    out = Path(args.out_json)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.report_dir:
        render(payload, Path(args.report_dir))
    for name, item in results.items():
        print(
            f"{name:32s} K={item['alarm_months']:3d} recall={item['recall']:>4s} "
            f"prec={item['precision']:.2f} ({item['precision_ratio']}x, p={item['precision_p']:.3f}) "
            f"| 撒点={item['recall_plain_null']} 摊开={item['recall_spread_null']} | {item['verdict']}"
        )


def render(payload: dict[str, object], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    rows = []
    for name, item in payload["results"].items():
        rows.append(
            f"| {name} | {item['alarm_months']} | {item['recall']} "
            f"| {item['recall_plain_null']} | {item['recall_spread_null']} "
            f"| {item['precision'] * 100:.0f}% | {item['precision_ratio']}x "
            f"| {item['precision_base'] * 100:.0f}% | {item['precision_p']:.3f} "
            f"| {item['verdict']} |"
        )
    winners = [name for name, item in payload["results"].items()
               if item["verdict"].startswith("有先兆信息")]
    heaps = [name for name, item in payload["results"].items()
             if item["verdict"].startswith("覆盖率假象")]
    text = f"""# #024 指标口径迁移报告

- 生成时间：{payload["generated_at"]}
- 预警窗：起点前 {payload["config"]["lead_window_months"]} 个月；机制零假设 {payload["config"]["reps"]} 次重采
- 精确率基准随样本区间变化（慢通道从 1960 起算，覆盖更多窗外月份）

## 全表

| 策略 | 报警月 | 召回 | 撒点零假设 | 摊开零假设 | 精确率 | 倍数 | 基准 | p | 判定 |
|---|---|---|---|---|---|---|---|---|---|
{chr(10).join(rows)}

## 判定汇总

- 有先兆信息（弱）：{("、".join(winners) if winners else "无")}
- 覆盖率假象（精确率低于基准）：{("、".join(heaps) if heaps else "无")}

精确率的零假设恒等于基准，既不受覆盖率饱和影响，也不受报警聚簇影响——所以它是唯一能横比不同报警机制的口径。召回列只作对照，**不得单独引用**。
"""
    (directory / "report.md").write_text(text, encoding="utf-8")
    (directory / "report.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
