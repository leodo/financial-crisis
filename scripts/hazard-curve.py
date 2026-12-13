#!/usr/bin/env python
"""P3：离散时间 hazard 重建。

把生产的「三个独立二分类概率」换成「一条月度 hazard 曲线」：
    logit h_t = a + Σ β_k x_{k,t}
    P(≤N 天) = 1 - (1 - h_t)^(N/30)

这样 P(≤5d) ≤ P(≤20d) ≤ P(≤60d) 由构造保证，不需要事后 max() 打补丁；
同时因为三个读数共享同一条曲线，Brier 有机会同时改善。

设计要点（与 reports/experiments/registry.md #016-#019 预注册一致）：
- 面板按 as_of_date 去重（同日取 generated_at 最新），只跑密集期 DENSE_FROM 之后。
- 事件级等权：hazard 形式的 y 每个事件只有 1 个月为 1，天然等权，
  不需要给「长危机」额外降权。
- lead-time 加权：危机前 12 个月按「提前 6 月最高」的梯形加权；
  危机进行中的月份（已爆发）权重置 0（删失），避免教模型「高分=没事」。
- 全部评估都给 walk-forward 样本外结果，全样本只作对照。
"""

from __future__ import annotations

import argparse
import collections
import json
import math
import sqlite3
import statistics
from pathlib import Path

import numpy as np

DENSE_FROM = "1985-01"
LEAD_PEAK_MONTHS = 6
LEAD_WINDOW_MONTHS = 12
DEFAULT_SCENARIOS = "config/research_crisis_scenarios.us.json"
DEFAULT_ACUTE = "data/acute-channel.json"

# 三期限（天）。最后一个也作为「12 个月」报告口径的对照。
HORIZONS = (5, 20, 60)


# ---------------------------------------------------------------- 工具


def month_index(month: str) -> int:
    year, mon = int(month[:4]), int(month[5:7])
    return year * 12 + mon - 1


def month_of(index: int) -> str:
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


def date_index(date: str) -> int:
    """把 YYYY-MM-DD 折算成「天序号」，用于 horizon 标签。"""
    year, mon, day = int(date[:4]), int(date[5:7]), int(date[8:10])
    return year * 372 + (mon - 1) * 31 + day


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


# ---------------------------------------------------------------- 数据


def load_events(path: str) -> list[dict[str, str]]:
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    out = []
    for scenario in payload["scenarios"]:
        start = scenario["crisis_start"][:7]
        out.append(
            {
                "id": scenario["scenario_id"],
                "label": scenario.get("display_name") or scenario["scenario_id"],
                "start": start,
                "end": scenario["crisis_end"][:7],
                "pre_warning_start": scenario.get("pre_warning_start", "")[:7],
            }
        )
    out.sort(key=lambda item: item["start"])
    return out


def load_panel(db_path: str) -> list[dict[str, float | str]]:
    """按 as_of_date 去重取最新 release 的一条。"""
    con = sqlite3.connect(db_path)
    try:
        rows = con.execute(
            """
            SELECT as_of_date, overall_score, structural_score, trigger_score,
                   external_shock_score, calibrated_p_5d, calibrated_p_20d,
                   calibrated_p_60d
            FROM (
                SELECT *, ROW_NUMBER() OVER (
                    PARTITION BY as_of_date
                    ORDER BY generated_at DESC, release_id DESC
                ) AS rn
                FROM analytics_historical_assessment_points
                WHERE as_of_date >= ?1
            )
            WHERE rn = 1
            ORDER BY as_of_date
            """,
            (f"{DENSE_FROM}-01",),
        ).fetchall()
    finally:
        con.close()
    return [
        {
            "date": row[0],
            "overall": row[1],
            "structural": row[2],
            "trigger": row[3],
            "external": row[4],
            "p_5d": row[5],
            "p_20d": row[6],
            "p_60d": row[7],
        }
        for row in rows
    ]


def load_acute(path: str) -> dict[str, float]:
    candidate = Path(path)
    if not candidate.exists():
        return {}
    payload = json.loads(candidate.read_text(encoding="utf-8"))
    return {point["month"]: point["score"] / 100.0 for point in payload.get("series", [])}


# ---------------------------------------------------------------- 标签


def horizon_label(date: str, days: int, events: list[dict[str, str]]) -> int:
    """未来 days 天内是否有危机起点。"""
    here = date_index(date)
    for event in events:
        start = date_index(f"{event['start']}-01")
        if 0 < start - here <= days:
            return 1
    return 0


def month_label(month: str, events: list[dict[str, str]]) -> int:
    return 1 if any(event["start"] == month for event in events) else 0


def month_censored(month: str, events: list[dict[str, str]]) -> bool:
    """危机进行中的月份（不含起点当月）——已爆发，删失。"""
    index = month_index(month)
    for event in events:
        start = month_index(event["start"])
        end = month_index(event["end"])
        if start < index <= end:
            return True
    return False


def lead_weight(month: str, events: list[dict[str, str]]) -> float:
    """危机前 12 个月的 lead-time 权重，提前 6 月最高。"""
    index = month_index(month)
    best = 0.0
    for event in events:
        start = month_index(event["start"])
        distance = start - index
        if 1 <= distance <= LEAD_WINDOW_MONTHS:
            span = LEAD_WINDOW_MONTHS
            profile = 0.25 + 0.75 * max(0.0, 1.0 - abs(distance - LEAD_PEAK_MONTHS) / span)
            best = max(best, profile)
    return best if best > 0 else 1.0


# ---------------------------------------------------------------- 模型


def build_matrix(
    months: list[str],
    panel_by_month: dict[str, dict[str, float]],
    acute: dict[str, float],
) -> tuple[np.ndarray, list[str]]:
    names = ["overall", "structural", "trigger", "external", "acute"]
    matrix = np.zeros((len(months), len(names)), dtype=float)
    for row, month in enumerate(months):
        point = panel_by_month.get(month)
        for col, name in enumerate(names):
            if name == "acute":
                matrix[row, col] = acute.get(month, 0.0)
            elif point is not None:
                matrix[row, col] = float(point[name]) / 100.0
    return matrix, names


def fit_logistic(
    matrix: np.ndarray,
    y: np.ndarray,
    weights: np.ndarray,
    l2: float = 1.0,
    iterations: int = 60,
) -> np.ndarray:
    """加权 logistic 回归（Newton / IRLS），带 L2 防止小样本爆炸。"""
    n, k = matrix.shape
    design = np.hstack([np.ones((n, 1)), matrix])
    beta = np.zeros(k + 1, dtype=float)
    beta[0] = math.log(max(y.mean(), 1e-4) / max(1 - y.mean(), 1e-4))
    for _ in range(iterations):
        linear = design @ beta
        probability = 1.0 / (1.0 + np.exp(-np.clip(linear, -30, 30)))
        gradient = design.T @ (weights * (y - probability)) - l2 * beta
        hessian = (design.T * (weights * probability * (1 - probability))) @ design
        hessian += np.eye(k + 1) * l2
        try:
            step = np.linalg.solve(hessian, gradient)
        except np.linalg.LinAlgError:
            break
        beta += step
        if np.max(np.abs(step)) < 1e-8:
            break
    return beta


def predict(matrix: np.ndarray, beta: np.ndarray) -> np.ndarray:
    design = np.hstack([np.ones((matrix.shape[0], 1)), matrix])
    linear = np.clip(design @ beta, -30, 30)
    return 1.0 / (1.0 + np.exp(-linear))


def horizon_probability(hazard: np.ndarray, days: int) -> np.ndarray:
    """单月 hazard → 未来 N 天的累计风险（组内恒定风险近似）。"""
    return 1.0 - np.power(np.clip(1.0 - hazard, 1e-9, 1.0), days / 30.0)


def twelve_month_probability(hazard: np.ndarray) -> np.ndarray:
    return 1.0 - np.power(np.clip(1.0 - hazard, 1e-9, 1.0), 12.0)


# ---------------------------------------------------------------- 评估


def brier(probability: np.ndarray, y: np.ndarray) -> float:
    return float(np.mean((probability - y) ** 2))


def climatology_brier(y: np.ndarray) -> float:
    rate = float(np.mean(y))
    return rate * (1 - rate)


def wilson(successes: int, total: int, z: float = 1.96) -> list[float]:
    if total <= 0:
        return [0.0, 0.0]
    phat = successes / total
    denom = 1 + z * z / total
    centre = (phat + z * z / (2 * total)) / denom
    half = z * math.sqrt(phat * (1 - phat) / total + z * z / (4 * total * total)) / denom
    return [round(max(0.0, centre - half), 3), round(min(1.0, centre + half), 3)]


def threshold_for_budget(
    probability: np.ndarray, calm_mask: np.ndarray, budget: float
) -> float:
    """在平静期误报不超过预算的前提下，取最低阈值（即最灵敏）。"""
    candidates = np.unique(np.round(probability, 4))
    for threshold in candidates:
        if calm_mask.sum() == 0:
            break
        noise = float(np.mean(probability[calm_mask] >= threshold))
        if noise <= budget:
            return float(threshold)
    return float(np.max(probability))


def event_recall(
    months: list[str],
    probability: np.ndarray,
    threshold: float,
    events: list[dict[str, str]],
    horizon_days: int,
) -> dict[str, object]:
    """事件级召回：每个事件在其预备窗口内是否至少报警一次（等权）。"""
    index_of = {month: position for position, month in enumerate(months)}
    details = []
    for event in events:
        start = month_index(event["start"])
        window = [
            month_of(offset)
            for offset in range(start - LEAD_WINDOW_MONTHS, start)
            if month_of(offset) in index_of
        ]
        hits = [
            month
            for month in window
            if probability[index_of[month]] >= threshold
        ]
        if not window:
            details.append(
                {"event": event["id"], "status": "out_of_range", "lead_months": None}
            )
            continue
        if hits:
            lead = start - month_index(hits[0])
            details.append(
                {"event": event["id"], "status": "pre", "lead_months": lead}
            )
        else:
            details.append({"event": event["id"], "status": "missed", "lead_months": None})
    scored = [item for item in details if item["status"] != "out_of_range"]
    hits = sum(1 for item in scored if item["status"] == "pre")
    leads = [item["lead_months"] for item in scored if item["status"] == "pre"]
    return {
        "horizon_days": horizon_days,
        "events_total": len(scored),
        "pre_warning_count": hits,
        "pre_warning_recall": round(hits / len(scored), 3) if scored else 0.0,
        "pre_warning_ci": wilson(hits, len(scored)),
        "lead_months_median": statistics.median(leads) if leads else None,
        "lead_months_mean": round(statistics.mean(leads), 1) if leads else None,
        "episodes": details,
    }


def calm_mask_for(months: list[str], events: list[dict[str, str]]) -> np.ndarray:
    mask = np.ones(len(months), dtype=bool)
    for position, month in enumerate(months):
        index = month_index(month)
        for event in events:
            if month_index(event["start"]) <= index <= month_index(event["end"]):
                mask[position] = False
    return mask


# ---------------------------------------------------------------- 单调投影


def pava(values: list[float], weights: list[float] | None = None) -> list[float]:
    """保序回归（等价于 L2 投影到单调不减锥），三点情形即加权平均池化。"""
    if weights is None:
        weights = [1.0] * len(values)
    blocks = [[value, weight, 1] for value, weight in zip(values, weights)]
    merged: list[list[float]] = []
    for block in blocks:
        merged.append(block)
        while len(merged) >= 2 and merged[-2][0] > merged[-1][0]:
            right = merged.pop()
            left = merged.pop()
            total_weight = left[1] + right[1]
            merged.append(
                [
                    (left[0] * left[1] + right[0] * right[1]) / total_weight,
                    total_weight,
                    left[2] + right[2],
                ]
            )
    out: list[float] = []
    for value, _, count in merged:
        out.extend([value] * int(count))
    return out


def inversion_rate(panel: list[dict[str, object]]) -> float:
    valid = [row for row in panel if row["p_60d"] is not None and row["p_20d"] is not None]
    if not valid:
        return 0.0
    bad = sum(1 for row in valid if float(row["p_60d"]) < float(row["p_20d"]))
    return bad / len(valid)


# ---------------------------------------------------------------- 主流程


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--out-json", default="data/hazard-curve.json")
    parser.add_argument("--report-dir", default="")
    parser.add_argument("--scenarios", default=DEFAULT_SCENARIOS)
    parser.add_argument("--acute", default=DEFAULT_ACUTE)
    parser.add_argument("--noise-budget", type=float, default=0.025)
    parser.add_argument("--l2", type=float, default=1.0)
    parser.add_argument("--first-eval-year", type=int, default=1995)
    args = parser.parse_args()

    events = load_events(args.scenarios)
    panel = load_panel(args.db)
    acute = load_acute(args.acute)

    # 月度面板
    by_month: dict[str, list[dict[str, object]]] = collections.defaultdict(list)
    for row in panel:
        by_month[str(row["date"])[:7]].append(row)
    months = sorted(month for month in by_month if month >= DENSE_FROM)
    panel_by_month = {
        month: {
            key: statistics.mean(float(item[key]) for item in rows if item[key] is not None)
            for key in ("overall", "structural", "trigger", "external")
        }
        for month, rows in by_month.items()
        if month >= DENSE_FROM
    }

    matrix, feature_names = build_matrix(months, panel_by_month, acute)
    y_hazard = np.array([month_label(month, events) for month in months], dtype=float)
    # 月度标签的参考日：取该月内最后一个观测日，避免用「月初」作参考日
    # 导致 5d/20d 标签系统性为 0（危机起点多在月中）。
    month_reference = {
        month: max(str(row["date"]) for row in rows) for month, rows in by_month.items()
    }
    weights = np.array(
        [
            0.0 if month_censored(month, events) else lead_weight(month, events)
            for month in months
        ],
        dtype=float,
    )
    count_censored = int(np.sum(weights == 0.0))

    # 全样本拟合（对照，不作结论）
    beta_full = fit_logistic(matrix, y_hazard, weights, l2=args.l2)
    hazard_full = predict(matrix, beta_full)

    # walk-forward：每年只用该年之前的月份拟合
    years = sorted({int(month[:4]) for month in months})
    oos_hazard = np.full(len(months), np.nan)
    folds = []
    for year in years:
        if year < args.first_eval_year:
            continue
        train_mask = np.array([int(month[:4]) < year for month in months])
        test_mask = np.array([int(month[:4]) == year for month in months])
        if train_mask.sum() < 60 or test_mask.sum() == 0:
            continue
        beta = fit_logistic(
            matrix[train_mask], y_hazard[train_mask], weights[train_mask], l2=args.l2
        )
        oos_hazard[test_mask] = predict(matrix[test_mask], beta)
        folds.append(
            {
                "year": year,
                "train_months": int(train_mask.sum()),
                "intercept": round(float(beta[0]), 3),
                "coefficients": {
                    name: round(float(value), 3)
                    for name, value in zip(feature_names, beta[1:])
                },
            }
        )

    oos_mask = ~np.isnan(oos_hazard)

    # ---- 评估：月度口径（生产 vs hazard vs 气候基准）
    calm = calm_mask_for(months, events)
    evaluation = {"monthly": {}, "daily": {}}
    for days in HORIZONS:
        labels = np.array(
            [horizon_label(month_reference[month], days, events) for month in months],
            dtype=float,
        )
        production = np.array(
            [
                float(
                    statistics.mean(
                        [
                            float(item[f"p_{days}d"])
                            for item in by_month.get(month, [])
                            if item[f"p_{days}d"] is not None
                        ]
                        or [0.0]
                    )
                )
                for month in months
            ]
        )
        hazard_series = horizon_probability(hazard_full, days)
        oos_series = horizon_probability(np.nan_to_num(oos_hazard, nan=0.0), days)
        entry = {
            "positive_rate": round(float(labels.mean()), 4),
            "brier_production": round(brier(production, labels), 6),
            "brier_hazard_full": round(brier(hazard_series, labels), 6),
            "brier_climatology": round(climatology_brier(labels), 6),
        }
        entry["skill_production"] = round(
            1 - entry["brier_production"] / entry["brier_climatology"], 4
        ) if entry["brier_climatology"] else None
        entry["skill_hazard_full"] = round(
            1 - entry["brier_hazard_full"] / entry["brier_climatology"], 4
        ) if entry["brier_climatology"] else None
        if oos_mask.any():
            entry["brier_hazard_oos"] = round(
                brier(oos_series[oos_mask], labels[oos_mask]), 6
            )
            entry["brier_production_oos"] = round(
                brier(production[oos_mask], labels[oos_mask]), 6
            )
            entry["brier_climatology_oos"] = round(
                climatology_brier(labels[oos_mask]), 6
            )
            entry["skill_hazard_oos"] = round(
                1 - entry["brier_hazard_oos"] / entry["brier_climatology_oos"], 4
            ) if entry["brier_climatology_oos"] else None
            entry["skill_production_oos"] = round(
                1 - entry["brier_production_oos"] / entry["brier_climatology_oos"], 4
            ) if entry["brier_climatology_oos"] else None
            entry["oos_months"] = int(oos_mask.sum())
        evaluation["monthly"][f"{days}d"] = entry

    # ---- 评估：日度口径（与 bundle 的 evaluation 同规格，可对照公开数字）
    dates = [str(row["date"]) for row in panel]
    for days in HORIZONS:
        labels = np.array([horizon_label(date, days, events) for date, _ in zip(dates, panel)], dtype=float)
        production = np.array(
            [
                float(row[f"p_{days}d"])
                for row in panel
                if row[f"p_{days}d"] is not None
            ],
            dtype=float,
        )
        kept = [position for position, row in enumerate(panel) if row[f"p_{days}d"] is not None]
        kept_labels = labels[kept]
        evaluation["daily"][f"{days}d"] = {
            "rows": len(kept),
            "positive_rate": round(float(kept_labels.mean()), 5),
            "brier_production": round(brier(production, kept_labels), 6),
            "brier_climatology": round(climatology_brier(kept_labels), 6),
        }

    # ---- 单调投影（#019）：日度口径下比较投影前后的 Brier
    projection = {}
    for days in HORIZONS:
        before = []
        after = []
        for row in panel:
            triple = [row["p_5d"], row["p_20d"], row["p_60d"]]
            if any(value is None for value in triple):
                continue
            repaired = pava([float(value) for value in triple])
            index = {5: 0, 20: 1, 60: 2}[days]
            before.append(float(triple[index]))
            after.append(repaired[index])
        sub = [row for row in panel if all(row[f"p_{d}d"] is not None for d in HORIZONS)]
        labels = np.array(
            [horizon_label(str(row["date"]), days, events) for row in sub], dtype=float
        )
        projection[f"{days}d"] = {
            "brier_before": round(brier(np.array(before), labels), 6),
            "brier_after": round(brier(np.array(after), labels), 6),
        }

    # ---- 事件级召回（同噪声预算）
    recalls = {}
    budget = args.noise_budget
    for label, series in (("production", None), ("hazard_oos", oos_hazard)):
        if label == "production":
            series_probs = np.array(
                [
                    float(
                        np.mean(
                            [
                                float(item["p_20d"])
                                for item in by_month.get(month, [])
                                if item["p_20d"] is not None
                            ]
                            or [0.0]
                        )
                    )
                    for month in months
                ]
            )
        else:
            if not oos_mask.any():
                continue
            series_probs = horizon_probability(np.nan_to_num(oos_hazard, nan=0.0), 20)
        threshold = threshold_for_budget(series_probs, calm, budget)
        noise_value = float(np.mean(series_probs[calm] >= threshold)) if calm.any() else 0.0
        recall = event_recall(months, series_probs, threshold, events, 20)
        recall["threshold"] = round(threshold, 4)
        recall["noise"] = round(noise_value, 4)
        recalls[label] = recall

    # ---- 汇总
    payload = {
        "method": "discrete_time_hazard_monthly",
        "as_of_month": months[-1],
        "dense_from": DENSE_FROM,
        "event_source": args.scenarios,
        "events": events,
        "features": feature_names,
        "fit": {
            "l2": args.l2,
            "lead_peak_months": LEAD_PEAK_MONTHS,
            "lead_window_months": LEAD_WINDOW_MONTHS,
            "censored_months": count_censored,
            "positive_months": int(y_hazard.sum()),
            "full_sample_coefficients": {
                name: round(float(value), 3)
                for name, value in zip(["intercept", *feature_names], beta_full)
            },
            "walk_forward_folds": folds,
        },
        "evaluation": evaluation,
        "projection": projection,
        "inversion": {
            "production_inversion_rate": round(inversion_rate(panel), 4),
            "hazard_inversion_rate": 0.0,
            "note": "hazard 的三期限来自同一条曲线，倒挂率为 0 由构造保证",
        },
        "recall_at_budget": recalls,
        "series": [
            {
                "month": month,
                "hazard": round(float(hazard_full[position]), 6),
                "p_5d": round(float(horizon_probability(hazard_full, 5)[position]), 6),
                "p_20d": round(float(horizon_probability(hazard_full, 20)[position]), 6),
                "p_60d": round(float(horizon_probability(hazard_full, 60)[position]), 6),
                "p_12m": round(float(twelve_month_probability(hazard_full)[position]), 6),
                "oos_hazard": (
                    None
                    if math.isnan(oos_hazard[position])
                    else round(float(oos_hazard[position]), 6)
                ),
            }
            for position, month in enumerate(months)
        ],
    }

    Path(args.out_json).write_text(
        json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8"
    )

    # ---- 打印
    print(f"事件 {len(events)} 个 · 月份 {len(months)} 个 ({months[0]}..{months[-1]})")
    print(f"正例月 {int(y_hazard.sum())} · 删失月 {count_censored} · 特征 {feature_names}")
    print("系数（全样本）:", payload["fit"]["full_sample_coefficients"])
    print()
    print(f"{'期限':<6}{'正例率':>8}{'生产Brier':>12}{'hazard全样':>12}{'hazardOOS':>11}{'气候基准':>10}{'技能(OOS)':>11}")
    for days in HORIZONS:
        entry = evaluation["monthly"][f"{days}d"]
        print(
            f"{str(days)+'d':<6}{entry['positive_rate']:>8.4f}"
            f"{entry['brier_production']:>12.5f}{entry['brier_hazard_full']:>12.5f}"
            f"{entry.get('brier_hazard_oos', float('nan')):>11.5f}"
            f"{entry['brier_climatology']:>10.5f}"
            f"{entry.get('skill_hazard_oos', float('nan')):>11.3f}"
        )
    print("  （技能 = 1 - Brier/Brier_气候基准，>0 才优于「永远输出基准率」）")
    print()
    print("日度口径（与 bundle evaluation 同规格）:")
    for days in HORIZONS:
        entry = evaluation["daily"][f"{days}d"]
        ratio = entry["brier_production"] / entry["brier_climatology"]
        print(
            f"  {days}d 生产 {entry['brier_production']:.5f} vs 气候 {entry['brier_climatology']:.5f}"
            f"  → 生产是基准的 {ratio:.1f} 倍"
        )
    print()
    for days in HORIZONS:
        item = projection[f"{days}d"]
        print(
            f"单调投影 {days}d Brier: {item['brier_before']:.5f} → {item['brier_after']:.5f}"
        )
    print(f"生产倒挂率: {payload['inversion']['production_inversion_rate']*100:.1f}%")
    print()
    for label, recall in recalls.items():
        print(
            f"{label:<12} 阈值 {recall['threshold']:.3f} 噪声 {recall['noise']*100:.1f}% "
            f"事件召回 {recall['pre_warning_count']}/{recall['events_total']} "
            f"({recall['pre_warning_recall']*100:.0f}%) CI {recall['pre_warning_ci']} "
            f"提前中位数 {recall['lead_months_median']}"
        )

    if args.report_dir:
        render_report(payload, Path(args.report_dir))


def render_report(payload: dict[str, object], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    lines = [
        f"# P3 hazard 重建 · {payload['as_of_month']}",
        "",
        f"- 方法：`{payload['method']}`",
        f"- 区间：{payload['dense_from']} .. {payload['as_of_month']}",
        f"- 事件源：`{payload['event_source']}`（{len(payload['events'])} 个）",
        "",
        "## 三期限 Brier（月度口径）",
        "",
        "| 期限 | 正例率 | 生产读数 | hazard 全样本 | hazard OOS | 气候基准 |",
        "|---|---|---|---|---|---|",
    ]
    for days in HORIZONS:
        entry = payload["evaluation"]["monthly"][f"{days}d"]
        lines.append(
            f"| {days}d | {entry['positive_rate']:.4f} | {entry['brier_production']:.5f}"
            f" | {entry['brier_hazard_full']:.5f} | {entry.get('brier_hazard_oos', float('nan')):.5f}"
            f" | {entry['brier_climatology']:.5f} |"
        )
    lines += ["", "## 日度口径（与 bundle evaluation 同规格）", ""]
    lines += ["| 期限 | 行数 | 正例率 | 生产 Brier | 气候基准 | 倍数 |", "|---|---|---|---|---|---|"]
    for days in HORIZONS:
        entry = payload["evaluation"]["daily"][f"{days}d"]
        ratio = entry["brier_production"] / entry["brier_climatology"]
        lines.append(
            f"| {days}d | {entry['rows']} | {entry['positive_rate']:.5f}"
            f" | {entry['brier_production']:.5f} | {entry['brier_climatology']:.5f} | {ratio:.1f}× |"
        )
    lines += ["", "## 单调投影（PAVA）", "", "| 期限 | 投影前 | 投影后 |", "|---|---|---|"]
    for days in HORIZONS:
        item = payload["projection"][f"{days}d"]
        lines.append(f"| {days}d | {item['brier_before']:.5f} | {item['brier_after']:.5f} |")
    lines += [
        "",
        f"- 生产读数倒挂率（p_60d < p_20d 的日期占比）：**{payload['inversion']['production_inversion_rate']*100:.1f}%**",
        "",
        "## 同噪声预算下的事件召回（20d）",
        "",
        "| 口径 | 阈值 | 噪声 | 事件召回 | CI | 提前中位数 |",
        "|---|---|---|---|---|---|",
    ]
    for label, recall in payload["recall_at_budget"].items():
        lines.append(
            f"| {label} | {recall['threshold']:.3f} | {recall['noise']*100:.1f}%"
            f" | {recall['pre_warning_count']}/{recall['events_total']}"
            f" | {recall['pre_warning_ci']} | {recall['lead_months_median']} |"
        )
    lines += ["", "## 系数（全样本）", "", "| 变量 | 权重 |", "|---|---|"]
    for name, value in payload["fit"]["full_sample_coefficients"].items():
        lines.append(f"| {name} | {value} |")
    (directory / f"{payload['as_of_month']}.md").write_text(
        "\n".join(lines) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
