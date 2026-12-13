#!/usr/bin/env python
"""#023 分数标准化 + 预算制阈值。

#021 与 #022 撞的是同一堵墙：报警读数取决于阈值怎么定。
- 原始分数上定分位阈值，会随分数水平漂移失准（#022 实测偏离目标 3–5 倍）；
- 于是同一个分数，换一种阈值口径就得到 5/9 与 0/9 两个互斥答案。

本脚本把阈值从「分数绝对水平」改成「历史分位」，用两种扩展窗口单调变换：
- **秩变换** r_t = 过去分数中小于当前值的比例（严格用 t 之前的数据）
- **z 变换** z_t = (s_t − 过去均值) / 过去标准差
秩/z 都跨期可比，阈值因此有了固定语义（「历史前 x%」而非「分数 0.62」）。

再叠一个**预算制状态机**：每月按目标费率累积额度，报警月消耗 1 个月额度。
额度是因果的（不含未来信息），且让「超预算」变成结构性不可能。

评估件全部复用 `probability-ladder.py` / `alarm-policy.py` / `lead-ladder.py`。
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import statistics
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
lead = _load("lead_ladder", ROOT / "lead-ladder.py")

HORIZONS = ladder.HORIZONS
RATES = (1 / 24, 1 / 16, 1 / 12, 1 / 8)  # 每月目标报警概率：0.5 / 0.75 / 1.0 / 1.5 月/年


# ---------------------------------------------------------------- 单调变换


def expanding_rank(score: np.ndarray, window: int | None, minimum: int) -> np.ndarray:
    """r_t = P(过去 < s_t)，只用 t 之前的数据。window=None 表示扩展窗口。"""
    out = np.full(score.size, np.nan)
    for position in range(1, score.size):
        history = score[:position] if window is None else score[max(0, position - window): position]
        if history.size < minimum:
            continue
        out[position] = float(np.mean(history <= score[position]))
    return out


def expanding_z(score: np.ndarray, minimum: int) -> np.ndarray:
    out = np.full(score.size, np.nan)
    for position in range(1, score.size):
        history = score[:position]
        if history.size < minimum:
            continue
        deviation = float(history.std())
        if deviation <= 1e-12:
            continue
        out[position] = (score[position] - float(history.mean())) / deviation
    return out


def entry_from_quantile(values: np.ndarray, rate: float, warmup: int) -> np.ndarray:
    """θ_t = 过去 values 的 1−rate 分位。"""
    entry = np.full(values.size, np.nan)
    for position in range(1, values.size):
        history = values[:position]
        history = history[~np.isnan(history)]
        if history.size >= warmup:
            entry[position] = alarm.quantile_threshold(history, rate)
    return entry


def run_with_entry(score: np.ndarray, entry: np.ndarray, gap: float,
                   dwell: int, confirm: int) -> np.ndarray:
    filled = np.where(np.isnan(entry), np.inf, entry)
    return alarm.run_alarm(score, filled, filled * (1.0 - gap), dwell, True, confirm=confirm)


def run_budget(rank: np.ndarray, rate: float, cap: float, gap: float,
               dwell: int, confirm: int, floor_mult: float = 1.0,
               mode: str = "credit") -> np.ndarray:
    """预算制状态机：额度每月 +rate（上限 cap），报警月 −1。

    进入门槛随额度自适应：
    - `credit` 模式：floor_t = 1 − rate·floor_mult·(1 + 额度)。额度攒得越多，门槛越松，
      于是「不花钱」会自己把门槛降下来——这是不调参也能花完预算的关键。
    - `fixed` 模式：floor_t = 1 − rate·floor_mult（固定门槛，仅作敏感性对照）。

    退出看「秩 < 1 − 2.5·rate」或「额度不足 1」。累计消耗因此被总累积额度锁死，
    超预算在结构上不可能发生。
    """
    alarms = np.zeros(rank.size, dtype=bool)
    allowance = float(cap)
    active = False
    remain = 0
    run_start: int | None = None
    continuation = 1.0 - 2.5 * rate
    for position in range(rank.size):
        allowance = min(cap, allowance + rate)
        if mode == "credit":
            floor = 1.0 - rate * floor_mult * (1.0 + allowance)
        else:
            floor = 1.0 - rate * floor_mult
        value = rank[position]
        usable = np.isfinite(value) and value >= floor
        if not active:
            if usable and allowance >= confirm:
                if run_start is None:
                    run_start = position
                if position - run_start + 1 >= confirm:
                    active = True
                    remain = max(0, dwell - 1)
                    alarms[run_start: position + 1] = True
                    allowance -= position - run_start + 1
                    run_start = None
            else:
                run_start = None
            continue
        if not np.isfinite(value) or value < continuation or allowance < 1.0:
            active = False
            continue
        alarms[position] = True
        allowance -= 1.0
        if remain > 0:
            remain -= 1
    return alarms


# ---------------------------------------------------------------- 评估


def volume_stats(per_year: list[dict[str, object]], rate: float) -> dict[str, object]:
    target = rate * 12.0
    alarms = [int(item["alarm_months"]) for item in per_year]
    deviations = [value - target for value in alarms]
    total = sum(alarms)
    target_total = target * len(per_year)
    return {
        "alarm_months": total,
        "target_months": round(target_total, 1),
        "deviation_ratio": round(total / target_total, 3) if target_total else None,
        "year_mad": round(statistics.mean(abs(value) for value in deviations), 3) if deviations else None,
        "years_zero": sum(1 for value in alarms if value == 0),
        "max_year": max(alarms, default=0),
        "per_year": per_year,
    }


def null_budget(months: list[str], events: list[dict[str, str]], rate: float, cap: float,
                dwell: int, confirm: int, mult: float, mode: str,
                reps: int = 200, seed: int = 20261213) -> dict[str, object]:
    """机制零假设：把秩换成 iid 均匀随机数，跑同一个预算状态机。

    为什么要它：预算制天然把报警月摊开成「每年一两个月」。摊开本身就提高覆盖率
    （比聚在一起更容易落在某个 12 个月预警窗里），所以「均匀随机撒 k 个月」的基线
    对预算制不公平。这里是「同样的机器、零信息的输入」，机制红利被扣掉。
    """
    rng = np.random.default_rng(seed)
    hits = []
    for _ in range(reps):
        rank = rng.random(len(months))
        alarms = run_budget(rank, rate, cap, 0.5, dwell, confirm, mult, mode)
        hits.append(alarm.pre_warning(months, alarms, events)["pre_warning_count"])
    values = np.array(hits, dtype=float)
    return {
        "reps": reps,
        "mean": round(float(values.mean()), 2),
        "p50": int(np.median(values)),
        "p95": int(np.quantile(values, 0.95)),
        "max": int(values.max()),
    }


def measure(months: list[str], alarms: np.ndarray, events: list[dict[str, str]],
            rate: float) -> dict[str, object]:
    quality = alarm.alarm_quality(months, alarms, events)
    recall = alarm.pre_warning(months, alarms, events)
    baseline = alarm.random_baseline_recall(
        months, events, int(alarms.sum()), np.ones(len(months), dtype=bool)
    )
    volume = volume_stats(quality["per_year"], rate)
    lift = (recall["pre_warning_count"] - baseline["expected_events"]) / recall["events_total"]
    # 精确率：报警月落在预警窗内的比例。召回在「一年一报」时会被覆盖率饱和
    # （报警摊到 12 个月/年，任何 12 个月窗都必被命中），精确率不会。
    index = np.array([ladder.date_index(month + "-28") for month in months])
    in_window = np.zeros(len(months), dtype=bool)
    for event in events:
        start = ladder.date_index(event["start"])
        in_window |= (index >= start - int(alarm.LEAD_WINDOW_MONTHS * 30.4)) & (index < start)
    precision = float(np.mean(in_window[alarms])) if alarms.any() else 0.0
    base_rate = float(np.mean(in_window))
    hits_in_window = int(np.sum(in_window[alarms]))
    alarm_total = int(alarms.sum())
    tail = sum(
        math.comb(alarm_total, i) * base_rate**i * (1 - base_rate) ** (alarm_total - i)
        for i in range(hits_in_window, alarm_total + 1)
    ) if alarm_total else 1.0
    return {
        "precision": round(precision, 3),
        "precision_hits": hits_in_window,
        "precision_ci": ladder.wilson(hits_in_window, alarm_total) if alarm_total else [0.0, 0.0],
        "precision_p": round(tail, 4),
        "precision_base": round(base_rate, 3),
        "precision_ratio": round(precision / base_rate, 2) if base_rate else None,
        "precision_lift": round(precision - base_rate, 3),
        "pre_warning": f"{recall['pre_warning_count']}/{recall['events_total']}",
        "pre_warning_count": recall["pre_warning_count"],
        "events_total": recall["events_total"],
        "pre_warning_ci": recall["pre_warning_ci"],
        "random_baseline": baseline["expected_events"],
        "lift": round(lift, 3),
        "alarm_months": volume["alarm_months"],
        "target_months": volume["target_months"],
        "deviation_ratio": volume["deviation_ratio"],
        "year_mad": volume["year_mad"],
        "years_zero": volume["years_zero"],
        "max_year": volume["max_year"],
        "calm_alarm_months_per_year": quality["calm_alarm_months_per_year"],
        "crisis_alarm_months": quality["crisis_alarm_months"],
        "segments": quality["segments"],
        "mean_duration_months": quality["mean_duration_months"],
        "revoke_rate": quality["revoke_rate"],
        "per_year": volume["per_year"],
        "episodes": recall["episodes"],
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--events", default="config/research_crisis_scenarios.us.json")
    parser.add_argument("--acute", default="data/acute-channel.json")
    parser.add_argument("--out-json", default="data/alarm-budget.json")
    parser.add_argument("--report-dir", default="reports/alarm-budget")
    parser.add_argument("--variant", default="level_delta")
    parser.add_argument("--window", type=int, default=60, help="滚动窗口（月）")
    parser.add_argument("--warmup", type=int, default=36)
    parser.add_argument("--first-eval-year", type=int, default=1995)
    parser.add_argument("--l2", type=float, default=1.0)
    parser.add_argument("--gap", type=float, default=0.5, help="退出阈值相对进入阈值的降幅")
    parser.add_argument("--dwell", type=int, default=2)
    parser.add_argument("--confirm", type=int, default=2)
    parser.add_argument("--cap", type=float, default=3.0, help="预算额度上限（月）")
    parser.add_argument("--budget-confirm", type=int, default=1,
                        help="预算制的进入确认月数（额度本身已防尖峰，默认 1）")
    parser.add_argument("--floor-mode", default="credit", choices=("credit", "fixed"))
    parser.add_argument("--floor-mult", type=float, default=1.0)
    args = parser.parse_args()

    events = ladder.load_events(args.events)
    panel = ladder.load_panel(args.db)
    acute_map = ladder.load_acute(args.acute)
    dates: list[str] = panel["dates"]
    features = lead.build_features(panel, acute_map)
    matrix, names = lead.variant_matrix(features, args.variant)
    labels = {days: ladder.horizon_labels(dates, events, days) for days in HORIZONS}
    weights, _ = ladder.build_weights(dates, events, event_equal=False, lead_time=False)
    years = sorted({int(date[:4]) for date in dates})

    usable = ~np.isnan(matrix).any(axis=1)
    oos = np.full(len(dates), np.nan)
    coefficients = []
    for year in years:
        if year < args.first_eval_year:
            continue
        train = usable & np.array([int(date[:4]) < year for date in dates])
        test = usable & np.array([int(date[:4]) == year for date in dates])
        if train.sum() < 500 or test.sum() == 0:
            continue
        beta = ladder.fit_ladder(
            matrix[train], {days: labels[days][train] for days in HORIZONS}, weights[train], args.l2
        )
        probabilities, _ = ladder.ladder_probability(matrix[test], beta)
        oos[test] = probabilities[60]
        coefficients.append({"year": year, **{name: round(float(value), 3)
                                              for name, value in zip(names, beta[1:])}})

    valid = ~np.isnan(oos)
    month_last: dict[str, int] = {}
    for position, date in enumerate(dates):
        if valid[position]:
            month_last[date[:7]] = position
    months = sorted(month_last)
    positions = [month_last[month] for month in months]
    score = oos[positions]
    monthly_dates = [dates[position] for position in positions]
    monthly_labels = labels[60][positions]
    calm = ladder.calm_mask(monthly_dates, events)

    rank_expanding = expanding_rank(score, None, args.warmup)
    rank_rolling = expanding_rank(score, args.window, args.warmup)
    zscore = expanding_z(score, args.warmup)

    policies: dict[str, dict[str, object]] = {}
    for rate in RATES:
        key = f"{rate:.5f}"
        entry = {
            "raw_expanding": score,
            "raw_rolling": None,
            "z_expanding": zscore,
            "rank_expanding_fixed": rank_expanding,
            "rank_rolling_fixed": rank_rolling,
        }
        for name, values in entry.items():
            if name == "raw_rolling":
                values = score
                threshold = np.full(score.size, np.nan)
                # 滚动窗口版本：只看最近 window 个月
                for position in range(1, score.size):
                    history = score[max(0, position - args.window): position]
                    if history.size >= args.warmup:
                        threshold[position] = alarm.quantile_threshold(history, rate)
            elif name.endswith("_fixed"):
                threshold = np.full(score.size, 1.0 - rate)
            else:
                threshold = entry_from_quantile(values, rate, args.warmup)
            alarms = run_with_entry(values, threshold, args.gap, args.dwell, args.confirm)
            policies.setdefault(name, {})[key] = measure(monthly_dates, alarms, events, rate)

        rate_alarms = run_budget(
            rank_rolling, rate, args.cap, args.gap, args.dwell,
            args.budget_confirm, args.floor_mult, args.floor_mode,
        )
        policies.setdefault("rank_budget", {})[key] = measure(monthly_dates, rate_alarms, events, rate)

    # 机制零假设：同一台预算机、零信息输入
    for rate in RATES:
        key = f"{rate:.5f}"
        entry = policies["rank_budget"][key]
        null = null_budget(monthly_dates, events, rate, args.cap, args.dwell,
                           args.budget_confirm, args.floor_mult, args.floor_mode)
        entry["null_budget"] = null
        entry["lift_vs_null"] = round(
            (entry["pre_warning_count"] - null["mean"]) / entry["events_total"], 3
        )

    # 控制器敏感性（只在中间费率上做，避免在每个费率上都挑最优）
    sensitivity = {}
    mid = f"{RATES[1]:.5f}"
    for mode in ("credit", "fixed"):
        for mult in (1.0, 1.5, 2.0):
            for confirm in (1, 2):
                alarms = run_budget(rank_rolling, RATES[1], args.cap, args.gap,
                                    args.dwell, confirm, mult, mode)
                entry = measure(monthly_dates, alarms, events, RATES[1])
                sensitivity[f"{mode}_{mult}_{confirm}"] = {
                    "pre_warning": entry["pre_warning"],
                    "lift": entry["lift"],
                    "precision": entry["precision"],
                    "precision_base": entry["precision_base"],
                    "alarm_months": entry["alarm_months"],
                    "target_months": entry["target_months"] if "target_months" in entry else None,
                    "deviation_ratio": entry["deviation_ratio"],
                    "year_mad": entry["year_mad"],
                    "calm_alarm_months_per_year": entry["calm_alarm_months_per_year"],
                    "crisis_alarm_months": entry["crisis_alarm_months"],
                }

    # 事后参照：若阈值能完美落在「分数最高的 K 个月」，同样报警量能捞到几个（含未来信息）
    reference = {}
    for k in (12, 24, 36, 48):
        cut = float(np.sort(score)[::-1][k - 1])
        top = score >= cut
        hits = alarm.pre_warning(monthly_dates, top, events)
        base = alarm.random_baseline_recall(
            monthly_dates, events, int(top.sum()), np.ones(len(monthly_dates), dtype=bool)
        )
        index = np.array([ladder.date_index(month + "-28") for month in months])
        in_window = np.zeros(len(months), dtype=bool)
        for event in events:
            start = ladder.date_index(event["start"])
            in_window |= (index >= start - int(alarm.LEAD_WINDOW_MONTHS * 30.4)) & (index < start)
        reference[str(k)] = {
            "pre_warning": f"{hits['pre_warning_count']}/{hits['events_total']}",
            "random_baseline": base["expected_events"],
            "lift": round((hits["pre_warning_count"] - base["expected_events"])
                          / hits["events_total"], 3),
            "precision": round(float(np.mean(in_window[top])), 3),
        }

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "config": {
            "variant": args.variant,
            "features": len(names),
            "window": args.window,
            "warmup": args.warmup,
            "first_eval_year": args.first_eval_year,
            "gap": args.gap,
            "dwell": args.dwell,
            "confirm": args.confirm,
            "cap": args.cap,
            "budget_confirm": args.budget_confirm,
            "floor_mode": args.floor_mode,
            "floor_mult": args.floor_mult,
            "months": len(months),
            "events": len(events),
            "rates": list(RATES),
        },
        "discrimination": {
            "auc": round(ladder.auc(score, monthly_labels) or 0.0, 3),
            "brier": round(ladder.brier(score, monthly_labels), 6),
            "brier_climatology": round(ladder.climatology(monthly_labels), 6),
            "skill": round(1 - ladder.brier(score, monthly_labels)
                           / ladder.climatology(monthly_labels), 4),
            "calm_share": round(float(1 - calm.mean()), 3),
        },
        "series": {
            "months": months,
            "score": [round(float(value), 6) for value in score],
            "rank_rolling": [None if not np.isfinite(value) else round(float(value), 4)
                             for value in rank_rolling],
            "z": [None if not np.isfinite(value) else round(float(value), 4) for value in zscore],
        },
        "policies": policies,
        "sensitivity": sensitivity,
        "reference_topk": reference,
        "coefficients_last": coefficients[-1] if coefficients else None,
    }
    out = Path(args.out_json)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.report_dir:
        render(payload, Path(args.report_dir))
    summary = {
        name: {rate: {"pre": entry["pre_warning"], "lift": entry["lift"],
                      "alarms": entry["alarm_months"], "dev": entry["deviation_ratio"],
                      "mad": entry["year_mad"]}
               for rate, entry in table.items()}
        for name, table in policies.items()
    }
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    print("reference:", json.dumps(reference, ensure_ascii=False))


def render(payload: dict[str, object], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    config = payload["config"]
    rates = config["rates"]
    labels = [f"{rate * 12:.1f}/年" for rate in rates]
    header = "| 策略 | " + " | ".join(f"{name} 预警 | 提升" for name in labels) + " |"
    divider = "|---" * (1 + 2 * len(labels)) + "|"
    short_divider = "|---" * (1 + len(labels)) + "|"
    rows = []
    for name, table in payload["policies"].items():
        cells = []
        for rate in rates:
            entry = table[f"{rate:.5f}"]
            cells.extend([entry["pre_warning"], f"{entry['lift']:+.2f}"])
        rows.append(f"| {name} | " + " | ".join(cells) + " |")

    volume_rows = []
    for name, table in payload["policies"].items():
        cells = []
        for rate in rates:
            entry = table[f"{rate:.5f}"]
            cells.append(f"{entry['alarm_months']} ({entry['deviation_ratio']}) / {entry['year_mad']}")
        volume_rows.append(f"| {name} | " + " | ".join(cells) + " |")

    precision_rows = []
    for name, table in payload["policies"].items():
        cells = []
        for rate in rates:
            entry = table[f"{rate:.5f}"]
            cells.append(
                f"{entry['precision'] * 100:.0f}% ({entry['precision_ratio']}x, "
                f"p={entry['precision_p']:.3f})"
            )
        precision_rows.append(f"| {name} | " + " | ".join(cells) + " |")

    budget = payload["policies"]["rank_budget"]
    detail_rows = [
        f"| {entry['pre_warning']} | {entry['random_baseline']} | {entry['lift']:+.2f} "
        f"| {entry['null_budget']['mean']} | {entry['lift_vs_null']:+.2f} "
        f"| {entry['precision'] * 100:.0f}% | {entry['alarm_months']} | {entry['deviation_ratio']} "
        f"| {entry['year_mad']} | {entry['calm_alarm_months_per_year']} "
        f"| {entry['segments']} | {entry['revoke_rate'] * 100:.0f}% |"
        for entry in (budget[f"{rate:.5f}"] for rate in rates)
    ]
    episodes = "\n".join(
        f"- {item['event']}：{item['status']}"
        + (f"（提前 {item['lead_days']} 天）" if item.get("lead_days") is not None else "")
        for item in budget[f"{rates[1]:.5f}"]["episodes"]
    )
    ref_rows = [
        f"| {k} | {entry['pre_warning']} | {entry['random_baseline']} | {entry['lift']:+.2f} "
        f"| {entry['precision'] * 100:.0f}% |"
        for k, entry in payload["reference_topk"].items()
    ]
    sensitivity_rows = [
        f"| {name} | {entry['pre_warning']} | {entry['lift']:+.2f} | {entry['precision'] * 100:.0f}% "
        f"| {entry['alarm_months']} | {entry['target_months']} | {entry['deviation_ratio']} "
        f"| {entry['year_mad']} | {entry['calm_alarm_months_per_year']} | {entry['crisis_alarm_months']} |"
        for name, entry in payload["sensitivity"].items()
    ]
    text = f"""# #023 分数标准化 + 预算制阈值

- 生成时间：{payload["generated_at"]}
- 口径：60 日阶梯、`{config["variant"]}` 变体（{config["features"]} 特征）、walk-forward {config["first_eval_year"]} 年起
- 月度决策 {config["months"]} 个月 / 事件 {config["events"]} 个 / 滚动窗口 {config["window"]} 月 / 预热 {config["warmup"]} 月
- 状态机：进入确认 {config["confirm"]} 月、退出降幅 {config["gap"] * 100:.0f}%、最短驻留 {config["dwell"]} 月；预算额度上限 {config["cap"]} 月

## 判别力（未受阈值影响）

AUC `{payload["discrimination"]["auc"]}` / Brier `{payload["discrimination"]["brier"]}` / 技能分 `{payload["discrimination"]["skill"]}` / 危机期占比 `{payload["discrimination"]["calm_share"]}`

## 严格预警（粗体为提升 ≥0）

{header}
{divider}
{chr(10).join(rows)}

## 报警量可控性：实得报警月（总量偏差比）/ 年 MAD

| 策略 | {" | ".join(labels)} |
{short_divider}
{chr(10).join(volume_rows)}

## 精确率：报警月落在预警窗内的比例（括号为相对基准的倍数）

预警窗月占比（基准）`{payload["policies"]["rank_budget"]["0.06250"]["precision_base"] * 100:.0f}%`；召回在「一年一报」时会被覆盖率饱和，精确率不会。

| 策略 | {" | ".join(labels)} |
{short_divider}
{chr(10).join(precision_rows)}

## 预算制状态机逐档

| 严格预警 | 撒点基线 | 提升 | 机制零假设 | 提升(扣机制) | 精确率 | 报警月 | 偏差比 | 年 MAD | 平静期/年 | 段数 | 撤销率 |
|---|---|---|---|---|---|---|---|---|---|---|---|
{chr(10).join(detail_rows)}

目标费率 {labels[1]} 的逐事件结果：
{episodes}

## 控制器敏感性（费率 {labels[1]}，模式_门槛倍率_进入确认）

| 配置 | 严格预警 | 提升 | 精确率 | 报警月 | 目标 | 偏差比 | 年 MAD | 平静期/年 | 危机期 |
|---|---|---|---|---|---|---|---|---|---|
{chr(10).join(sensitivity_rows)}

## 事后参照（含未来信息，仅作上限）

| 报警月数 K | 严格预警 | 撒点基线 | 提升 | 精确率 |
|---|---|---|---|---|
{chr(10).join(ref_rows)}
"""
    (directory / "report.md").write_text(text, encoding="utf-8")
    (directory / "report.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
