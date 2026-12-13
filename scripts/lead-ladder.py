#!/usr/bin/env python
"""#022 去同期化：把压力水平与压力增速分离。

P4 的诊断：60 日标签严格前瞻（危机期内 3070 行、正例 0），但阶梯给出的最高分
恰好落在危机期内这批**负例**上。原因不是标签，是特征——喂进去的全是「压力水平」，
而压力在危机爆发期最高。模型于是学成「同期确认器」。

本脚本做特征层消融：
- `level`：4 个水平分 + 急性综合分（= P3 现配置，基线）
- `level_delta`：在上述基础上加 3 月 / 6 月差分（增速）
- `delta_only`：只喂差分
若「水平系数为负、增速系数为正」，说明去同期化成立。

评估件全部复用 `probability-ladder.py` 与 `alarm-policy.py`，口径与 P3/P4 一致：
walk-forward 按年重拟合，月度报警，2.5% 滚动分位阈值，严格预警 = 起点前 12 月内报过。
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

HORIZONS = ladder.HORIZONS
LEVEL_NAMES = ["overall", "structural", "trigger", "external", "acute"]
DELTA_LAGS = (63, 126)  # 约 3 月 / 6 月交易日


def build_features(panel: dict[str, object], acute_map: dict[str, float]) -> dict[str, np.ndarray]:
    base = panel["features"]
    acute = np.array([acute_map.get(month, 0.0) for month in panel["months"]], dtype=float)
    levels = np.column_stack([base, acute])
    deltas = []
    for lag in DELTA_LAGS:
        shifted = np.vstack([np.full((lag, levels.shape[1]), np.nan), levels[:-lag]])
        deltas.append(levels - shifted)
    # 差分按 0.05（5 分）为一个单位缩放，避免量纲被 l2 压死
    delta_block = np.column_stack([block / 0.05 for block in deltas])
    return {
        "level": levels,
        "delta": delta_block,
        "names_level": LEVEL_NAMES,
        "names_delta": [
            f"{name}_d{lag}" for lag in DELTA_LAGS for name in LEVEL_NAMES
        ],
    }


def variant_matrix(features: dict[str, np.ndarray], variant: str) -> tuple[np.ndarray, list[str]]:
    if variant == "level":
        return features["level"], features["names_level"]
    if variant == "delta_only":
        return features["delta"], features["names_delta"]
    return (
        np.hstack([features["level"], features["delta"]]),
        [*features["names_level"], *features["names_delta"]],
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--events", default="config/research_crisis_scenarios.us.json")
    parser.add_argument("--acute", default="data/acute-channel.json")
    parser.add_argument("--out-json", default="data/lead-ladder.json")
    parser.add_argument("--report-dir", default="reports/lead-ladder")
    parser.add_argument("--noise-budget", type=float, default=0.025)
    parser.add_argument("--window", type=int, default=60)
    parser.add_argument("--warmup", type=int, default=60)
    parser.add_argument("--first-eval-year", type=int, default=1995)
    parser.add_argument("--l2", type=float, default=1.0)
    parser.add_argument("--variants", default="level,level_delta,delta_only")
    parser.add_argument("--alarm-rate", type=float, default=0.0625, help="目标报警月频率")
    args = parser.parse_args()

    events = ladder.load_events(args.events)
    panel = ladder.load_panel(args.db)
    acute_map = ladder.load_acute(args.acute)
    dates: list[str] = panel["dates"]
    features = build_features(panel, acute_map)
    labels = {days: ladder.horizon_labels(dates, events, days) for days in HORIZONS}
    weights, _ = ladder.build_weights(dates, events, event_equal=False, lead_time=False)
    years = sorted({int(date[:4]) for date in dates})

    results = {}
    for variant in [item.strip() for item in args.variants.split(",") if item.strip()]:
        matrix, names = variant_matrix(features, variant)
        # 差分前 126 个观测为 NaN，整行剔除避免污染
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
                matrix[train],
                {d: labels[d][train] for d in HORIZONS},
                weights[train],
                args.l2,
            )
            probabilities, _ = ladder.ladder_probability(matrix[test], beta)
            oos[test] = probabilities[60]
            coefficients.append(
                {
                    "year": year,
                    "intercept": round(float(beta[0]), 3),
                    **{name: round(float(value), 3) for name, value in zip(names, beta[1:])},
                }
            )

        valid = ~np.isnan(oos)
        month_last: dict[str, int] = {}
        for position, date in enumerate(dates):
            if valid[position]:
                month_last[date[:7]] = position
        months = sorted(month_last)
        positions = [month_last[month] for month in months]
        monthly_dates = [dates[position] for position in positions]
        score = oos[positions]
        calm = ladder.calm_mask(monthly_dates, events)
        monthly_labels = labels[60][positions]

        # 月度滚动分位阈值（无未来），进入确认 2 月 + 退出降幅 50% + 驻留 2 月
        entry = np.full(len(months), np.nan)
        for position in range(len(months)):
            history = [index for index in range(position) if calm[index]]
            sample = score[history[-args.window:]]
            if sample.size >= args.warmup:
                entry[position] = alarm.quantile_threshold(sample, args.noise_budget)
        shifted = np.full(len(months), np.nan)
        shifted[1:] = entry[:-1]
        filled = np.where(np.isnan(shifted), np.inf, shifted)
        alarms = alarm.run_alarm(score, filled, filled * 0.5, 2, True, confirm=2)

        # 按目标报警频率定阈值：θ_t = 过去全部月份分数的 1-rate 分位。
        # rate 是政策参数（默认 6.25%/月 ≈ 0.75 报警月/年），不含未来信息，
        # 也不会像「平静月分位」那样在分数分布变紧时把报警量压到 0。
        rate_entry = np.full(len(months), np.nan)
        for position in range(len(months)):
            history = score[:position]
            if history.size >= args.warmup:
                rate_entry[position] = float(np.quantile(history, 1.0 - args.alarm_rate))
        rate_shifted = np.full(len(months), np.nan)
        rate_shifted[1:] = rate_entry[:-1]
        rate_filled = np.where(np.isnan(rate_shifted), np.inf, rate_shifted)
        rate_alarms = alarm.run_alarm(score, rate_filled, rate_filled * 0.5, 2, True, confirm=2)

        quality = alarm.alarm_quality(monthly_dates, alarms, events)
        recall = alarm.pre_warning(monthly_dates, alarms, events)
        baseline = alarm.random_baseline_recall(
            monthly_dates, events, int(alarms.sum()), np.ones(len(months), dtype=bool)
        )
        positive = monthly_labels == 1

        rate_quality = alarm.alarm_quality(monthly_dates, rate_alarms, events)
        rate_recall = alarm.pre_warning(monthly_dates, rate_alarms, events)
        rate_base = alarm.random_baseline_recall(
            monthly_dates, events, int(rate_alarms.sum()), np.ones(len(months), dtype=bool)
        )
        rate_policy = {
            "pre_warning": f"{rate_recall['pre_warning_count']}/{rate_recall['events_total']}",
            "pre_warning_ci": rate_recall["pre_warning_ci"],
            "random_baseline": rate_base["expected_events"],
            "lift": round(
                (rate_recall["pre_warning_count"] - rate_base["expected_events"])
                / rate_recall["events_total"],
                3,
            ),
            "alarm_months_per_year": rate_quality["alarm_months_per_year"],
            "calm_alarm_months_per_year": rate_quality["calm_alarm_months_per_year"],
            "crisis_alarm_months": rate_quality["crisis_alarm_months"],
            "segments": rate_quality["segments"],
            "mean_duration_months": rate_quality["mean_duration_months"],
            "revoke_rate": rate_quality["revoke_rate"],
            "episodes": rate_recall["episodes"],
        }

        # 等预算比较：固定报警月数 k，直接取分数最高的 k 个月。
        # 这样把「阈值在该变体尺度上是否合适」的干扰拿掉，只比选点质量。
        matched = {}
        for k in (12, 24, 36):
            if k >= len(score):
                continue
            cut = float(np.sort(score)[::-1][k - 1])
            top = score >= cut
            hits = alarm.pre_warning(monthly_dates, top, events)
            base = alarm.random_baseline_recall(
                monthly_dates, events, int(top.sum()), np.ones(len(months), dtype=bool)
            )
            matched[str(k)] = {
                "alarms": int(top.sum()),
                "pre_warning": f"{hits['pre_warning_count']}/{hits['events_total']}",
                "random_baseline": base["expected_events"],
                "lift": round(
                    (hits["pre_warning_count"] - base["expected_events"]) / hits["events_total"], 3
                ),
                "crisis_share": round(float(np.mean((~calm)[top])), 3),
            }
        results[variant] = {
            "features": len(names),
            "auc": round(ladder.auc(score, monthly_labels) or 0.0, 3),
            "brier": round(ladder.brier(score, monthly_labels), 6),
            "brier_climatology": round(ladder.climatology(monthly_labels), 6),
            "skill": round(
                1 - ladder.brier(score, monthly_labels) / ladder.climatology(monthly_labels), 4
            ),
            "mean_score_pre_window": round(float(score[positive].mean()), 5) if positive.any() else None,
            "mean_score_elsewhere": round(float(score[~positive].mean()), 5),
            "score_top_decile_in_crisis": round(
                float(np.mean((~calm)[np.argsort(score)[-max(1, len(score) // 10):]])), 3
            ),
            "pre_warning": f"{recall['pre_warning_count']}/{recall['events_total']}",
            "pre_warning_ci": recall["pre_warning_ci"],
            "random_baseline": baseline["expected_events"],
            "lift": round(
                (recall["pre_warning_count"] - baseline["expected_events"]) / recall["events_total"], 3
            ),
            "alarm_months_per_year": quality["alarm_months_per_year"],
            "calm_alarm_months_per_year": quality["calm_alarm_months_per_year"],
            "crisis_alarm_months": quality["crisis_alarm_months"],
            "segments": quality["segments"],
            "revoke_rate": quality["revoke_rate"],
            "noise": round(float(np.mean(alarms[calm])), 4) if calm.any() else 0.0,
            "episodes": recall["episodes"],
            "coefficients_last": coefficients[-1] if coefficients else None,
            "coefficients_mean_structural": round(
                statistics.mean(
                    [item.get("structural", 0.0) for item in coefficients if "structural" in item]
                ),
                3,
            )
            if any("structural" in item for item in coefficients)
            else None,
            "coefficients_mean_structural_d126": round(
                statistics.mean(
                    [item.get("structural_d126", 0.0) for item in coefficients if "structural_d126" in item]
                ),
                3,
            )
            if any("structural_d126" in item for item in coefficients)
            else None,
            "alarm_series": [int(value) for value in alarms],
            "score_series": [round(float(value), 6) for value in score],
            "matched_budget": matched,
            "rate_policy": rate_policy,
        }

    best = max(results, key=lambda name: (results[name]["matched_budget"]["24"]["lift"], results[name]["auc"]))
    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "config": {
            "noise_budget": args.noise_budget,
            "window": args.window,
            "warmup": args.warmup,
            "first_eval_year": args.first_eval_year,
            "delta_lags": list(DELTA_LAGS),
            "alarm_rate": args.alarm_rate,
            "months": len(results[best]["alarm_series"]),
            "events": len(events),
        },
        "variants": results,
        "best": best,
    }
    out = Path(args.out_json)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.report_dir:
        render(payload, Path(args.report_dir))
    print(json.dumps(payload["variants"], ensure_ascii=False, indent=1))


def render(payload: dict[str, object], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    rows = [
        f"| {name} | {item['features']} | {item['auc']} | {item['skill']} | "
        f"{item['pre_warning']} | {item['random_baseline']} | {item['lift']} | "
        f"{item['calm_alarm_months_per_year']} | {item['crisis_alarm_months']} | "
        f"{item['revoke_rate'] * 100:.0f}% |"
        for name, item in payload["variants"].items()
    ]
    coef_rows = []
    for name, item in payload["variants"].items():
        last = item["coefficients_last"]
        if not last:
            continue
        picked = {key: last.get(key) for key in ("structural", "structural_d63", "structural_d126", "acute")}
        coef_rows.append(f"| {name} | " + " | ".join(str(value) for value in picked.values()) + " |")
    config = payload["config"]
    rate_rows = []
    for name, item in payload["variants"].items():
        entry = item["rate_policy"]
        rate_rows.append(
            f"| {name} | {entry['pre_warning']} | {entry['random_baseline']} | {entry['lift']:+.2f} "
            f"| {entry['alarm_months_per_year']} | {entry['calm_alarm_months_per_year']} "
            f"| {entry['crisis_alarm_months']} | {entry['segments']} "
            f"| {entry['mean_duration_months']} | {entry['revoke_rate'] * 100:.0f}% |"
        )
    matched_rows = []
    for name, item in payload["variants"].items():
        cells = []
        for k in ("12", "24", "36"):
            entry = item["matched_budget"].get(k)
            if not entry:
                cells.extend(["—", "—"])
                continue
            cells.extend([entry["pre_warning"], f"{entry['lift']:+.2f}"])
        matched_rows.append(f"| {name} | " + " | ".join(cells) + " |")
    text = f"""# #022 去同期化回放报告

- 生成时间：{payload["generated_at"]}
- 口径：60 日阶梯、月度报警、walk-forward（{config["first_eval_year"]} 年起）
- 噪声预算 {config["noise_budget"] * 100:.2f}% / 滚动窗口 {config["window"]} 月 / 差分滞后 {config["delta_lags"]} / 月数 {config["months"]}

## 变体对比

| 变体 | 特征数 | AUC | 技能分 | 严格预警 | 随机基线 | 提升 | 平静期报警/年 | 危机期报警月 | 撤销率 |
|---|---|---|---|---|---|---|---|---|---|
{chr(10).join(rows)}

## 最后一折系数（去同期化看符号）

| 变体 | structural | structural_d63 | structural_d126 | acute |
|---|---|---|---|---|
{chr(10).join(coef_rows)}

## 等预算比较（固定报警月数，去掉阈值尺度差异）

| 变体 | k=12 | k=12 提升 | k=24 | k=24 提升 | k=36 | k=36 提升 |
|---|---|---|---|---|---|---|
{chr(10).join(matched_rows)}

## 按目标报警频率定阈值（walk-forward，θ_t = 过去月份的 1−rate 分位）

| 变体 | 严格预警 | 随机基线 | 提升 | 报警月/年 | 平静期/年 | 危机期报警月 | 段数 | 平均持续 | 撤销率 |
|---|---|---|---|---|---|---|---|---|---|
{chr(10).join(rate_rows)}

目标频率 {config["alarm_rate"] * 100:.2f}%/月；实际报警量普遍偏离目标 3–5 倍，说明阈值层对分数分布漂移仍不稳健。

最佳变体：**{payload["best"]}**（按「k=24 时提升 > AUC」的字典序取最大）。
"""
    (directory / "report.md").write_text(text, encoding="utf-8")
    (directory / "report.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
