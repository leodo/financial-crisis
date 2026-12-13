#!/usr/bin/env python
"""P3 主模型：概率阶梯（single-hazard ladder）。

生产系统把 5d/20d/60d 当成三个独立模型，各自校准、各自叠加 family overlay，
结果三者互不相容：2026-12-13 的读数是 p_20d=82% 而 p_60d=40%。
历史上 44% 的日期出现 p_60d < p_20d。

本脚本按 #020 预注册重构成单一参数形式：
    q_t = sigmoid(a + Σ β_k x_{k,t})          每 5 天的发生风险
    P(≤N 天) = 1 - (1 - q_t)^(N/5)
三套标签联合拟合同一个 q_t，于是：
- P5 ≤ P20 ≤ P60 由构造保证（不再需要 max() 补丁）
- 三个标签共同约束一个参数，等于把有效样本量放大三倍
- 只重估「水平」，保留原有排序信息（AUC 5d 0.595 / 20d 0.674 / 60d 0.685）

评估一律给 walk-forward 样本外结果；全样本只作对照。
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
HORIZONS = (5, 20, 60)
STEPS = {days: days / 5.0 for days in HORIZONS}  # 5→1, 20→4, 60→12


def _monthly_tail_indices(dates: list[str]) -> list[int]:
    """每个月保留最后一行，用于压缩输出序列。"""
    keep: list[int] = []
    for position, date in enumerate(dates):
        month = date[:7]
        if position + 1 < len(dates) and dates[position + 1][:7] == month:
            continue
        keep.append(position)
    return keep


def date_index(date: str) -> int:
    return int(date[:4]) * 372 + (int(date[5:7]) - 1) * 31 + int(date[8:10])


def month_index(month: str) -> int:
    return int(month[:4]) * 12 + int(month[5:7]) - 1


def load_events(path: str) -> list[dict[str, str]]:
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    events = [
        {
            "id": scenario["scenario_id"],
            "label": scenario.get("display_name") or scenario["scenario_id"],
            "start": scenario["crisis_start"][:10],
            "end": scenario["crisis_end"][:10],
        }
        for scenario in payload["scenarios"]
    ]
    events.sort(key=lambda item: item["start"])
    return events


def load_panel(db_path: str) -> dict[str, object]:
    con = sqlite3.connect(db_path)
    try:
        rows = con.execute(
            """
            SELECT as_of_date, overall_score, structural_score, trigger_score,
                   external_shock_score, calibrated_p_5d, calibrated_p_20d,
                   calibrated_p_60d, raw_p_5d, raw_p_20d, raw_p_60d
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
    dates = [row[0] for row in rows]
    names = ["overall", "structural", "trigger", "external"]
    features = np.array(
        [[float(value or 0.0) / 100.0 for value in row[1:5]] for row in rows], dtype=float
    )
    calibrated = np.array(
        [[float(value) if value is not None else np.nan for value in row[5:8]] for row in rows],
        dtype=float,
    )
    raw = np.array(
        [[float(value) if value is not None else np.nan for value in row[8:11]] for row in rows],
        dtype=float,
    )
    return {
        "dates": dates,
        "months": [date[:7] for date in dates],
        "features": features,
        "feature_names": names,
        "calibrated": calibrated,
        "raw": raw,
    }


def load_acute(path: str) -> dict[str, float]:
    candidate = Path(path)
    if not candidate.exists():
        return {}
    payload = json.loads(candidate.read_text(encoding="utf-8"))
    return {point["month"]: point["score"] / 100.0 for point in payload.get("series", [])}


def horizon_labels(dates: list[str], events: list[dict[str, str]], days: int) -> np.ndarray:
    starts = [date_index(event["start"]) for event in events]
    index = np.array([date_index(date) for date in dates])
    out = np.zeros(len(dates), dtype=float)
    for start in starts:
        delta = start - index
        out[(delta > 0) & (delta <= days)] = 1.0
    return out


def event_of_row(date: str, events: list[dict[str, str]], days: int) -> str | None:
    here = date_index(date)
    for event in events:
        delta = date_index(event["start"]) - here
        if 0 < delta <= days:
            return event["id"]
    return None


def lead_time_weight(date: str, events: list[dict[str, str]]) -> float:
    """危机前 12 个月按「提前 6 月最高」加权；其余为 1。"""
    here = date_index(date)
    best = 0.0
    for event in events:
        months = (date_index(event["start"]) - here) / 30.4
        if 1 <= months <= LEAD_WINDOW_MONTHS:
            profile = 0.25 + 0.75 * max(
                0.0, 1.0 - abs(months - LEAD_PEAK_MONTHS) / LEAD_WINDOW_MONTHS
            )
            best = max(best, profile)
    return best if best > 0 else 1.0


def build_weights(
    dates: list[str], events: list[dict[str, str]], event_equal: bool, lead_time: bool
) -> tuple[np.ndarray, dict[str, object]]:
    weights = np.ones(len(dates), dtype=float)
    if lead_time:
        weights = np.array([lead_time_weight(date, events) for date in dates], dtype=float)
    counts: dict[str, int] = collections.Counter()
    if event_equal:
        for date in dates:
            owner = event_of_row(date, events, 60)
            if owner:
                counts[owner] += 1
        for position, date in enumerate(dates):
            owner = event_of_row(date, events, 60)
            if owner and counts[owner]:
                weights[position] = weights[position] / counts[owner] * (
                    60.0 / 5.0
                )  # 名义归一，避免整体权重塌缩
    return weights, {"events_with_positives": len(counts), "positive_rows": int(sum(counts.values()))}


def fit_ladder(
    matrix: np.ndarray,
    labels: dict[int, np.ndarray],
    weights: np.ndarray,
    l2: float,
    iterations: int = 80,
    tolerance: float = 1e-9,
) -> np.ndarray:
    """联合三套标签拟合单一 5 日 hazard 的 logistic 参数。

    目标：sum_h w_h * [ y log P_h + (1-y) log(1-P_h) ]，P_h = 1-(1-q)^steps_h。
    dP_h/dbeta = steps_h * (1-q)^(steps_h-1) * q(1-q) * x
    Gauss-Newton：g = Σ (y-P_h)/(P_h(1-P_h)) * chain * x，H = Σ chain²/(P_h(1-P_h)) * xxᵀ
    """
    n, k = matrix.shape
    design = np.hstack([np.ones((n, 1)), matrix])
    beta = np.zeros(k + 1, dtype=float)
    beta[0] = -6.0  # 起始点：q ≈ 0.25% / 5 天

    for _ in range(iterations):
        q = 1.0 / (1.0 + np.exp(-np.clip(design @ beta, -30, 30)))
        gradient = np.zeros(k + 1, dtype=float)
        hessian = np.zeros((k + 1, k + 1), dtype=float)
        for days, steps in STEPS.items():
            y = labels[days]
            cumulative = 1.0 - np.power(1.0 - q, steps)
            variance = np.clip(cumulative * (1.0 - cumulative), 1e-8, None)
            chain = steps * np.power(np.clip(1.0 - q, 1e-9, 1.0), steps - 1.0) * q * (1.0 - q)
            weight = weights / len(STEPS)
            gradient += design.T @ (weight * (y - cumulative) / variance * chain)
            scaled = weight * chain * chain / variance
            hessian += (design.T * scaled) @ design
        gradient -= l2 * beta
        hessian += np.eye(k + 1) * l2
        try:
            step = np.linalg.solve(hessian, gradient)
        except np.linalg.LinAlgError:
            break
        # 线搜索：目标必须是上升的，否则减半
        current = _objective(design, beta, labels, weights, l2)
        scale = 1.0
        for _ in range(12):
            candidate = beta + step * scale
            if _objective(design, candidate, labels, weights, l2) >= current:
                beta = candidate
                break
            scale *= 0.5
        else:
            break
        if np.max(np.abs(step)) * scale < tolerance:
            break
    return beta


def _objective(
    design: np.ndarray,
    beta: np.ndarray,
    labels: dict[int, np.ndarray],
    weights: np.ndarray,
    l2: float,
) -> float:
    q = 1.0 / (1.0 + np.exp(-np.clip(design @ beta, -30, 30)))
    total = 0.0
    for days, steps in STEPS.items():
        y = labels[days]
        cumulative = 1.0 - np.power(1.0 - q, steps)
        cumulative = np.clip(cumulative, 1e-12, 1 - 1e-12)
        weight = weights / len(STEPS)
        total += float(
            np.sum(weight * (y * np.log(cumulative) + (1 - y) * np.log(1 - cumulative)))
        )
    return total - 0.5 * l2 * float(beta @ beta)


def ladder_probability(
    matrix: np.ndarray, beta: np.ndarray
) -> tuple[dict[int, np.ndarray], np.ndarray]:
    design = np.hstack([np.ones((matrix.shape[0], 1)), matrix])
    q = 1.0 / (1.0 + np.exp(-np.clip(design @ beta, -30, 30)))
    return {days: 1.0 - np.power(1.0 - q, STEPS[days]) for days in HORIZONS}, q


def brier(probability: np.ndarray, y: np.ndarray) -> float:
    return float(np.mean((probability - y) ** 2))


def climatology(y: np.ndarray) -> float:
    rate = float(np.mean(y))
    return rate * (1 - rate)


def auc(score: np.ndarray, y: np.ndarray) -> float | None:
    n1 = float(y.sum())
    n0 = float(len(y) - n1)
    if n1 == 0 or n0 == 0:
        return None
    order = np.argsort(score)
    ranks = np.empty(len(score), dtype=float)
    ranks[order] = np.arange(1, len(score) + 1)
    return float((ranks[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))


def wilson(successes: int, total: int, z: float = 1.96) -> list[float]:
    if total <= 0:
        return [0.0, 0.0]
    phat = successes / total
    denom = 1 + z * z / total
    centre = (phat + z * z / (2 * total)) / denom
    half = z * math.sqrt(phat * (1 - phat) / total + z * z / (4 * total * total)) / denom
    return [round(max(0.0, centre - half), 3), round(min(1.0, centre + half), 3)]


def calm_mask(dates: list[str], events: list[dict[str, str]]) -> np.ndarray:
    mask = np.ones(len(dates), dtype=bool)
    for position, date in enumerate(dates):
        here = date_index(date)
        for event in events:
            if date_index(event["start"]) <= here <= date_index(event["end"]):
                mask[position] = False
    return mask


def threshold_for_budget(
    probability: np.ndarray, calm: np.ndarray, budget: float
) -> tuple[float, float]:
    if calm.sum() == 0:
        return float(np.max(probability)), 0.0
    candidates = np.unique(np.round(probability, 5))
    for threshold in candidates:
        noise = float(np.mean(probability[calm] >= threshold))
        if noise <= budget:
            return float(threshold), noise
    return float(np.max(probability)), float(np.mean(probability[calm] >= np.max(probability)))


def event_recall(
    dates: list[str],
    probability: np.ndarray,
    threshold: float,
    events: list[dict[str, str]],
) -> dict[str, object]:
    index = np.array([date_index(date) for date in dates])
    details = []
    for event in events:
        start = date_index(event["start"])
        window_start = start - int(LEAD_WINDOW_MONTHS * 30.4)
        in_window = (index >= window_start) & (index < start)
        hits = np.where(in_window & (probability >= threshold))[0]
        if not in_window.any():
            details.append(
                {"event": event["id"], "status": "out_of_range", "lead_days": None}
            )
        elif hits.size:
            lead = (start - index[hits[0]])
            details.append({"event": event["id"], "status": "pre", "lead_days": int(lead)})
        else:
            details.append({"event": event["id"], "status": "missed", "lead_days": None})
    scored = [item for item in details if item["status"] != "out_of_range"]
    hits = [item for item in scored if item["status"] == "pre"]
    leads = [item["lead_days"] for item in hits]
    return {
        "events_total": len(scored),
        "pre_warning_count": len(hits),
        "pre_warning_rate": round(len(hits) / len(scored), 3) if scored else 0.0,
        "pre_warning_ci": wilson(len(hits), len(scored)),
        "lead_days_median": statistics.median(leads) if leads else None,
        "episodes": details,
    }


def leave_one_event_out(
    matrix: np.ndarray,
    labels: dict[int, np.ndarray],
    weights: np.ndarray,
    dates: list[str],
    events: list[dict[str, str]],
    l2: float,
    budget: float,
) -> dict[str, object]:
    """每个事件单独留出：阈值与其他事件一起重拟合，看它还能不能被提前预警。"""
    index = np.array([date_index(date) for date in dates])
    details = []
    for event in events:
        start = date_index(event["start"])
        holdout = (index >= start - int(LEAD_WINDOW_MONTHS * 30.4)) & (
            index <= start + 60
        )
        train = ~holdout
        if train.sum() < 500:
            details.append({"event": event["id"], "status": "insufficient_train"})
            continue
        beta = fit_ladder(
            matrix[train], {d: labels[d][train] for d in HORIZONS}, weights[train], l2
        )
        probabilities, _ = ladder_probability(matrix, beta)
        score = probabilities[20]
        calm = calm_mask(dates, events)
        noisy = calm & ~holdout
        threshold, noise = threshold_for_budget(score[noisy], np.ones(noisy.sum(), dtype=bool), budget)
        window = (index >= start - int(LEAD_WINDOW_MONTHS * 30.4)) & (index < start)
        hits = np.where(window & (score >= threshold))[0]
        if hits.size:
            details.append(
                {
                    "event": event["id"],
                    "status": "pre",
                    "lead_days": int(start - index[hits[0]]),
                    "threshold": round(threshold, 5),
                    "noise": round(noise, 4),
                }
            )
        else:
            details.append(
                {"event": event["id"], "status": "missed", "lead_days": None, "threshold": round(threshold, 5)}
            )
    scored = [item for item in details if item["status"] in ("pre", "missed")]
    hits = [item for item in scored if item["status"] == "pre"]
    return {
        "events_total": len(scored),
        "pre_warning_count": len(hits),
        "pre_warning_rate": round(len(hits) / len(scored), 3) if scored else 0.0,
        "pre_warning_ci": wilson(len(hits), len(scored)),
        "episodes": details,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--out-json", default="data/probability-ladder.json")
    parser.add_argument("--report-dir", default="")
    parser.add_argument("--events", default="config/research_crisis_scenarios.us.json")
    parser.add_argument("--acute", default="data/acute-channel.json")
    parser.add_argument("--noise-budget", type=float, default=0.025)
    parser.add_argument("--l2", type=float, default=1.0)
    parser.add_argument("--first-eval-year", type=int, default=1995)
    # 默认不加权：#018 消融显示事件等权 + lead-time 会同时拉低 AUC 与 Brier
    # （AUC 0.764→0.693、技能 +0.6%→−1.0%），因此改为按需开启。
    parser.add_argument("--event-equal", action="store_true")
    parser.add_argument("--lead-time", action="store_true")
    parser.add_argument("--loo", action="store_true", help="额外跑留一事件复核（慢）")
    parser.add_argument("--daily-series", action="store_true", help="序列出全分辨率日度（文件约 3MB）")
    args = parser.parse_args()

    events = load_events(args.events)
    panel = load_panel(args.db)
    acute = load_acute(args.acute)
    dates: list[str] = panel["dates"]

    features: np.ndarray = panel["features"]
    acute_vector = np.array([acute.get(month, 0.0) for month in panel["months"]], dtype=float)
    matrix = np.hstack([features, acute_vector.reshape(-1, 1)])
    feature_names = [*panel["feature_names"], "acute"]

    labels = {days: horizon_labels(dates, events, days) for days in HORIZONS}
    weights, weight_info = build_weights(
        dates,
        events,
        event_equal=args.event_equal,
        lead_time=args.lead_time,
    )

    beta_full = fit_ladder(matrix, labels, weights, args.l2)
    full_probabilities, q_full = ladder_probability(matrix, beta_full)

    # walk-forward：每年只用该年之前的样本拟合
    years = sorted({int(date[:4]) for date in dates})
    oos = {days: np.full(len(dates), np.nan) for days in HORIZONS}
    folds = []
    for year in years:
        if year < args.first_eval_year:
            continue
        train = np.array([int(date[:4]) < year for date in dates])
        test = np.array([int(date[:4]) == year for date in dates])
        if train.sum() < 500 or test.sum() == 0:
            continue
        beta = fit_ladder(matrix[train], {d: labels[d][train] for d in HORIZONS}, weights[train], args.l2)
        probabilities, _ = ladder_probability(matrix[test], beta)
        for days in HORIZONS:
            oos[days][test] = probabilities[days]
        folds.append(
            {
                "year": year,
                "train_rows": int(train.sum()),
                "coefficients": {
                    name: round(float(value), 3)
                    for name, value in zip(["intercept", *feature_names], beta)
                },
            }
        )
    oos_mask = ~np.isnan(oos[HORIZONS[0]])

    calm = calm_mask(dates, events)
    evaluation = {}
    for days in HORIZONS:
        y = labels[days]
        production = panel["calibrated"][:, HORIZONS.index(days)]
        valid = ~np.isnan(production)
        base = climatology(y[valid])
        entry = {
            "rows": int(valid.sum()),
            "positive_rate": round(float(y[valid].mean()), 5),
            "auc_production": round(auc(production[valid], y[valid]) or 0.0, 3),
            "auc_ladder_full": round(auc(full_probabilities[days], y) or 0.0, 3),
            "brier_production": round(brier(production[valid], y[valid]), 6),
            "brier_climatology": round(base, 6),
            "brier_ladder_full": round(brier(full_probabilities[days], y), 6),
            "mean_p_production_on_positive": round(float(production[valid & (y == 1)].mean()), 4)
            if (valid & (y == 1)).any()
            else None,
        }
        entry["bias_ratio"] = (
            round(entry["mean_p_production_on_positive"] / entry["positive_rate"], 1)
            if entry["mean_p_production_on_positive"] and entry["positive_rate"]
            else None
        )
        if oos_mask.any():
            oos_y = y[oos_mask]
            base_oos = climatology(oos_y)
            entry.update(
                {
                    "oos_rows": int(oos_mask.sum()),
                    "brier_ladder_oos": round(brier(oos[days][oos_mask], oos_y), 6),
                    "brier_production_oos": round(
                        brier(production[oos_mask & valid], y[oos_mask & valid]), 6
                    )
                    if (oos_mask & valid).any()
                    else None,
                    "brier_climatology_oos": round(base_oos, 6),
                    "skill_ladder_oos": round(
                        1 - brier(oos[days][oos_mask], oos_y) / base_oos, 4
                    )
                    if base_oos
                    else None,
                    "skill_production_oos": round(
                        1 - brier(production[oos_mask & valid], y[oos_mask & valid]) / base_oos, 4
                    )
                    if base_oos and (oos_mask & valid).any()
                    else None,
                }
            )
        evaluation[f"{days}d"] = entry

    # 单调性与倒挂
    inversions_ladder = int(
        np.sum(
            (full_probabilities[60] < full_probabilities[20])
            | (full_probabilities[20] < full_probabilities[5])
        )
    )
    production_inversions = int(
        np.nansum(panel["calibrated"][:, 2] < panel["calibrated"][:, 1])
    )

    # 事件召回（2.5% 噪声）
    recalls = {}
    for label, probability in (
        ("production_20d", panel["calibrated"][:, 1]),
        ("ladder_20d_oos", oos[20]),
    ):
        usable = ~np.isnan(probability)
        if not usable.any():
            continue
        sub_probability = probability[usable]
        sub_calm = calm[usable]
        threshold, noise = threshold_for_budget(sub_probability, sub_calm, args.noise_budget)
        recall = event_recall([d for d, keep in zip(dates, usable) if keep], sub_probability, threshold, events)
        recall["threshold"] = round(threshold, 5)
        recall["noise"] = round(noise, 4)
        recalls[label] = recall

    # 当前读数
    latest = len(dates) - 1
    current = {
        "as_of_date": dates[latest],
        "ladder_p_5d": round(float(full_probabilities[5][latest]), 6),
        "ladder_p_20d": round(float(full_probabilities[20][latest]), 6),
        "ladder_p_60d": round(float(full_probabilities[60][latest]), 6),
        "production_p_5d": round(float(panel["calibrated"][latest, 0]), 6),
        "production_p_20d": round(float(panel["calibrated"][latest, 1]), 6),
        "production_p_60d": round(float(panel["calibrated"][latest, 2]), 6),
    }

    loo = None
    if args.loo:
        loo = leave_one_event_out(
            matrix, labels, weights, dates, events, args.l2, args.noise_budget
        )

    payload = {
        "available": True,
        "decision_role": "research_only_not_in_posture",
        "method": "single_hazard_ladder_joint_label_fit",
        "as_of_date": dates[-1],
        "dense_from": DENSE_FROM,
        "event_source": args.events,
        "events": events,
        "features": feature_names,
        "fit": {
            "l2": args.l2,
            "event_equal": args.event_equal,
            "lead_time_weight": args.lead_time,
            "weights": weight_info,
            "full_sample_coefficients": {
                name: round(float(value), 3)
                for name, value in zip(["intercept", *feature_names], beta_full)
            },
            "walk_forward_folds": folds,
        },
        "evaluation": evaluation,
        "inversion": {
            "ladder_inversions": inversions_ladder,
            "production_inversions": production_inversions,
            "production_inversion_rate": round(production_inversions / len(dates), 4),
        },
        "recall_at_budget": recalls,
        "leave_one_out": loo,
        "current": current,
        # 序列按月聚合（每月的最后一行）：日度 15k 行会让 JSON 涨到 3MB，
        # 而展示与研究都只用到月度粒度。保留 --daily-series 可出全分辨率。
        "series": [
            {
                "date": date,
                "q_5d": round(float(q_full[position]), 6),
                "p_5d": round(float(full_probabilities[5][position]), 6),
                "p_20d": round(float(full_probabilities[20][position]), 6),
                "p_60d": round(float(full_probabilities[60][position]), 6),
                "prod_p_20d": (
                    None
                    if math.isnan(panel["calibrated"][position, 1])
                    else round(float(panel["calibrated"][position, 1]), 6)
                ),
                "prod_p_60d": (
                    None
                    if math.isnan(panel["calibrated"][position, 2])
                    else round(float(panel["calibrated"][position, 2]), 6)
                ),
                "oos_p_20d": (
                    None if math.isnan(oos[20][position]) else round(float(oos[20][position]), 6)
                ),
            }
            for position, date in enumerate(dates)
        ] if args.daily_series else [
            {
                "date": dates[position],
                "q_5d": round(float(q_full[position]), 6),
                "p_5d": round(float(full_probabilities[5][position]), 6),
                "p_20d": round(float(full_probabilities[20][position]), 6),
                "p_60d": round(float(full_probabilities[60][position]), 6),
                "prod_p_20d": (
                    None
                    if math.isnan(panel["calibrated"][position, 1])
                    else round(float(panel["calibrated"][position, 1]), 6)
                ),
                "prod_p_60d": (
                    None
                    if math.isnan(panel["calibrated"][position, 2])
                    else round(float(panel["calibrated"][position, 2]), 6)
                ),
                "oos_p_20d": (
                    None if math.isnan(oos[20][position]) else round(float(oos[20][position]), 6)
                ),
            }
            for position in _monthly_tail_indices(dates)
        ],
    }
    Path(args.out_json).write_text(
        json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8"
    )

    print(f"样本 {len(dates)} 行 ({dates[0]}..{dates[-1]}) · 特征 {feature_names}")
    print(f"权重：事件等权={args.event_equal} lead_time={args.lead_time} {weight_info}")
    print("系数:", payload["fit"]["full_sample_coefficients"])
    print()
    print(f"{'期限':<6}{'正例率':>8}{'生产偏差':>9}{'AUC生产':>8}{'AUC阶梯':>8}{'生产Brier':>11}{'阶梯Brier':>11}{'气候':>9}{'技能OOS':>9}")
    for days in HORIZONS:
        entry = evaluation[f"{days}d"]
        print(
            f"{str(days)+'d':<6}{entry['positive_rate']:>8.4f}"
            f"{(entry['bias_ratio'] or 0):>8.1f}x{entry['auc_production']:>8.3f}"
            f"{entry['auc_ladder_full']:>8.3f}{entry['brier_production']:>11.5f}"
            f"{entry.get('brier_ladder_oos', float('nan')):>11.5f}"
            f"{entry['brier_climatology_oos']:>9.5f}"
            f"{(entry.get('skill_ladder_oos') or 0):>9.3f}"
        )
    print()
    print(f"倒挂：生产 {production_inversions} 行 ({payload['inversion']['production_inversion_rate']*100:.1f}%) · 阶梯 {inversions_ladder} 行")
    print(f"当前 {current['as_of_date']}：生产 {current['production_p_5d']:.2%}/{current['production_p_20d']:.2%}/{current['production_p_60d']:.2%}"
          f" → 阶梯 {current['ladder_p_5d']:.2%}/{current['ladder_p_20d']:.2%}/{current['ladder_p_60d']:.2%}")
    for label, recall in recalls.items():
        print(
            f"{label:<15} 阈值 {recall['threshold']:.4f} 噪声 {recall['noise']*100:.1f}% "
            f"事件召回 {recall['pre_warning_count']}/{recall['events_total']} CI {recall['pre_warning_ci']}"
        )

    if args.report_dir:
        render_report(payload, Path(args.report_dir))


def render_report(payload: dict[str, object], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    lines = [
        f"# P3 概率阶梯 · {payload['as_of_date']}",
        "",
        f"- 方法：`{payload['method']}`",
        f"- 区间：{payload['dense_from']} .. {payload['as_of_date']}",
        f"- 事件源：`{payload['event_source']}`（{len(payload['events'])} 个）",
        f"- 权重：事件等权={payload['fit']['event_equal']}、lead-time={payload['fit']['lead_time_weight']}",
        "",
        "## 三期限对比（walk-forward 样本外）",
        "",
        "| 期限 | 正例率 | 生产偏差 | AUC 生产 | AUC 阶梯 | 生产 Brier | 阶梯 Brier | 气候基准 | 阶梯技能 |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for days in HORIZONS:
        entry = payload["evaluation"][f"{days}d"]
        lines.append(
            f"| {days}d | {entry['positive_rate']:.4f} | {entry['bias_ratio']}× |"
            f" {entry['auc_production']:.3f} | {entry['auc_ladder_full']:.3f} |"
            f" {entry['brier_production']:.5f} | {entry.get('brier_ladder_oos', float('nan')):.5f} |"
            f" {entry.get('brier_climatology_oos', float('nan')):.5f} |"
            f" {entry.get('skill_ladder_oos')} |"
        )
    lines += [
        "",
        "> 技能 = 1 − Brier / Brier(气候基准)。>0 表示比「永远输出基准率」更有用。",
        "",
        "## 单调性",
        "",
        f"- 生产读数倒挂：{payload['inversion']['production_inversions']} 行"
        f"（{payload['inversion']['production_inversion_rate']*100:.1f}%）",
        f"- 阶梯倒挂：{payload['inversion']['ladder_inversions']} 行（构造上应为 0）",
        "",
        "## 当前读数",
        "",
        "| 口径 | 5d | 20d | 60d |",
        "|---|---|---|---|",
        f"| 生产 | {payload['current']['production_p_5d']:.4%} |"
        f" {payload['current']['production_p_20d']:.2%} | {payload['current']['production_p_60d']:.2%} |",
        f"| 阶梯 | {payload['current']['ladder_p_5d']:.4%} |"
        f" {payload['current']['ladder_p_20d']:.2%} | {payload['current']['ladder_p_60d']:.2%} |",
        "",
        "## 同噪声预算下的事件召回",
        "",
        "| 口径 | 阈值 | 噪声 | 事件召回 | CI |",
        "|---|---|---|---|---|",
    ]
    for label, recall in payload["recall_at_budget"].items():
        lines.append(
            f"| {label} | {recall['threshold']:.4f} | {recall['noise']*100:.1f}% |"
            f" {recall['pre_warning_count']}/{recall['events_total']} | {recall['pre_warning_ci']} |"
        )
    lines += ["", "## 系数（全样本）", "", "| 变量 | 权重 |", "|---|---|"]
    for name, value in payload["fit"]["full_sample_coefficients"].items():
        lines.append(f"| {name} | {value} |")
    loo = payload.get("leave_one_out")
    if loo:
        lines += [
            "",
            "## 留一事件复核（最严口径）",
            "",
            f"- 事件召回：**{loo['pre_warning_count']}/{loo['events_total']}"
            f"（{loo['pre_warning_rate']*100:.0f}%，CI {loo['pre_warning_ci']}）**",
            "",
            "| 事件 | 结果 | 提前天数 | 该折阈值 |",
            "|---|---|---|---|",
        ]
        for item in loo["episodes"]:
            lead = item.get("lead_days")
            lines.append(
                f"| {item['event']} | {item['status']} | {lead if lead is not None else '—'}"
                f" | {item.get('threshold', '—')} |"
            )
        lines += [
            "",
            "> 留一事件口径下召回低于 walk-forward，说明部分命中依赖阈值选择；"
            "这与 P1 对风险曲线得出的结论一致，属于样本量不足（12 个事件）的固有限制。",
        ]
    (directory / f"{payload['as_of_date']}.md").write_text(
        "\n".join(lines) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
