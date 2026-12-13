#!/usr/bin/env python
"""P4 报警机制：分层校准 + 迟滞去抖 + conformal 阈值。

P4 之前，报警 = `p >= θ` 逐月判定。三个病：

1. **全局校准压平高压段**。平静月占多数，isotonic 为了拟合多数样本会把高压区的
   斜率裁掉，导致「已经很紧张」和「极端紧张」拿同一个概率。
2. **阈值抖动**。单一阈值没有滞回，概率在 θ 附近震荡就进出报警，产生大量 1 个月
   假段（撤销率高、年报警月数虚高）。
3. **阈值靠手调网格**，没有统计保证。

第一版实现（isotonic + 分数分位阈值）在回放里直接暴露了第四个病，而且是最致命的：

> 月度样本只有 300 多个、正例月十几个，PAVA 输出只有 6–10 个台阶（0 / 0.0215 /
> 0.1667 / 0.25），阈值必然落在一个覆盖 40% 月份的并列值上。
> **噪声预算 2.5% 在「isotonic 输出 + 硬阈值」下不可实现**（实测噪声 44.6%）。

所以本版把两件事拆开：
- **报警判定在连续分数上做**（阶梯原始 p60 是连续的，无并列值），阈值用滚动窗口
  分位 / conformal 分位，噪声预算才可能成立。
- **概率校准单独做 Platt（logit 线性）**，分层（平静 / 高压）各拟合一组 2 参数，
  只用于面板显示概率与 posture 阈值换算，不参与报警判定。

评估口径与 P0/P3 一致：walk-forward，严格预警 = 危机起点前 12 个月内至少一次报警。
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
LEAD_WINDOW_MONTHS = 12
HORIZON = 60  # 报警只看 60 日概率：5/20 日是同步指标，做触发器噪声过高

_spec = importlib.util.spec_from_file_location("ladder", ROOT / "probability-ladder.py")
ladder = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
_spec.loader.exec_module(ladder)


# ---------------------------------------------------------------- 区制


def expanding_percentile(series: np.ndarray, minimum: int = 36) -> np.ndarray:
    """每个时点在过去（含当期）样本中的分位位置，杜绝未来信息。"""
    out = np.full(len(series), np.nan)
    for position, value in enumerate(series):
        history = series[: position + 1]
        if len(history) < minimum:
            continue
        out[position] = float((history <= value).sum()) / len(history)
    return out


def pressure_regime(structural: np.ndarray, acute: np.ndarray, cut: float) -> np.ndarray:
    """高压区制：结构分进入历史前 20% 分位，或急性通道已偏高。

    只用特征的历史分位定义，**不看危机标签**，避免「用标签定义区制、再用区制
    校准标签」的循环论证。
    """
    percentile = expanding_percentile(structural)
    high = np.zeros(len(structural), dtype=bool)
    for position in range(len(structural)):
        if np.isnan(percentile[position]):
            continue
        high[position] = percentile[position] >= cut or acute[position] >= 0.6
    return high


# ---------------------------------------------------------------- 校准（仅用于概率）


def _logit(x: np.ndarray) -> np.ndarray:
    clipped = np.clip(x, 1e-4, 1 - 1e-4)
    return np.log(clipped / (1 - clipped))


def fit_platt(
    score: np.ndarray, labels: np.ndarray, weight: np.ndarray, l2: float = 1e-2
) -> tuple[float, float]:
    """logit(p_cal) = a + b * z，z 为标准化后的 logit(score)；加权 logloss，IRLS + 线搜索。

    标准化是必要的：logit(0.02) ≈ −3.9，未标准化时截距与斜率的尺度差一个量级，
    牛顿步会直接跨过最优解（首版 a = −22、b = −5.9，AUC 0.34，就是这么坏的）。
    """
    x = _logit(score)
    mean, scale = float(np.mean(x)), float(np.std(x))
    if scale < 1e-9:
        scale = 1.0
    z = (x - mean) / scale
    design = np.column_stack([np.ones_like(z), z])
    beta = np.array([math.log(max(1e-3, float(np.mean(labels))) /
                             max(1e-3, 1 - float(np.mean(labels)))), 0.0])

    def loss(vector: np.ndarray) -> float:
        eta = np.clip(design @ vector, -30, 30)
        q = 1.0 / (1.0 + np.exp(-eta))
        eps = 1e-9
        value = float(np.sum(weight * (labels * np.log(q + eps) + (1 - labels) * np.log(1 - q + eps))))
        return -value + 0.5 * l2 * float(np.sum(vector[1:] ** 2))

    current = loss(beta)
    for _ in range(80):
        eta = np.clip(design @ beta, -30, 30)
        q = 1.0 / (1.0 + np.exp(-eta))
        gradient = design.T @ ((q - labels) * weight) + np.array([0.0, l2 * beta[1]])
        curvature = (q * (1 - q) * weight)[:, None] * design
        hessian = design.T @ curvature + np.diag([1e-9, l2])
        try:
            step = np.linalg.solve(hessian, gradient)
        except np.linalg.LinAlgError:
            break
        # 线搜索：保证目标函数单调下降，避免完全分离时系数跑飞
        factor = 1.0
        improved = False
        for _ in range(30):
            candidate = beta - factor * step
            proposal = loss(candidate)
            if proposal < current - 1e-12:
                beta, current = candidate, proposal
                improved = True
                break
            factor *= 0.5
        if not improved or float(np.max(np.abs(factor * step))) < 1e-9:
            break
        if abs(beta[1]) > 20:
            break
    return float(beta[0] - beta[1] * mean / scale), float(beta[1] / scale)


def apply_platt(score: np.ndarray, beta: tuple[float, float]) -> np.ndarray:
    z = beta[0] + beta[1] * _logit(score)
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30, 30)))


def fit_platt_model(
    score: np.ndarray, labels: np.ndarray, weight: np.ndarray, high: np.ndarray, mode: str
) -> dict[str, object]:
    if mode == "global":
        return {"mode": "global", "global": fit_platt(score, labels, weight)}
    model: dict[str, object] = {"mode": "layered"}
    for name, mask in (("calm", ~high), ("high", high)):
        if mask.sum() >= 60 and labels[mask].sum() >= 3:
            model[name] = fit_platt(score[mask], labels[mask], weight[mask])
        else:
            model[name] = fit_platt(score, labels, weight)
    return model


def apply_platt_model(
    model: dict[str, object], score: np.ndarray, high: np.ndarray
) -> np.ndarray:
    if model["mode"] == "global":
        return apply_platt(score, model["global"])  # type: ignore[arg-type]
    out = np.zeros(len(score))
    for name, mask in (("calm", ~high), ("high", high)):
        if mask.any():
            out[mask] = apply_platt(score[mask], model[name])  # type: ignore[arg-type]
    return np.clip(out, 1e-6, 1 - 1e-6)


# ---------------------------------------------------------------- isotonic（仅作对照）


def isotonic_fit(x: np.ndarray, y: np.ndarray, weight: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    order = np.argsort(x, kind="mergesort")
    xs, ys, ws = x[order].astype(float), y[order].astype(float), weight[order].astype(float)
    blocks: list[list[float]] = []
    for index in range(len(xs)):
        blocks.append([ys[index] * ws[index], ws[index], float(xs[index])])
        while len(blocks) > 1 and (blocks[-2][0] / blocks[-2][1] >= blocks[-1][0] / blocks[-1][1]):
            tail = blocks.pop()
            blocks[-1][0] += tail[0]
            blocks[-1][1] += tail[1]
    levels = [total_wy / total_w if total_w else 0.0 for total_wy, total_w, _ in blocks]
    # 台阶：把相邻重复值合并，输出每个台阶的代表分数与高度
    step_x = np.array([block[2] for block in blocks])
    order_idx = np.argsort(step_x)
    return step_x[order_idx], np.array(levels)[order_idx]


def isotonic_apply(knots_x: np.ndarray, knots_y: np.ndarray, x: np.ndarray) -> np.ndarray:
    return np.interp(x, knots_x, knots_y)


# ---------------------------------------------------------------- 阈值


def quantile_threshold(sample: np.ndarray, alpha: float) -> float:
    """手工分位口径：让样本中超过阈值的比例不超过 alpha。连续分数上无并列值问题。"""
    if sample.size == 0:
        return 1.0
    threshold = float(np.quantile(sample, 1.0 - alpha))
    if float(np.mean(sample >= threshold)) > alpha:
        ordered = np.sort(sample)[::-1]
        rank = max(1, int(math.floor(alpha * sample.size)))
        threshold = float(ordered[rank - 1])
    return threshold


def conformal_threshold(sample: np.ndarray, alpha: float) -> float:
    """split-conformal 分位阈值：升序第 k 小，k = ceil((n+1)(1-alpha))。

    含义：新点严格大于阈值的概率 ≤ alpha（有限样本界，前提：可交换）。
    区制聚集会破坏该前提，报告里单独说明经验噪声是否守约。
    """
    n = sample.size
    if n == 0:
        return 1.0
    rank = math.ceil((n + 1) * (1.0 - alpha))
    if rank > n:
        return float(np.max(sample))
    return float(np.sort(sample)[rank - 1])


# ---------------------------------------------------------------- 去抖


def run_alarm(score: np.ndarray, entry: np.ndarray, exit_threshold: np.ndarray,
              min_dwell: int, debounce: bool, confirm: int = 1) -> np.ndarray:
    """逐月推进报警状态。

    confirm：连续 confirm 个月越过进入阈值才正式报警（进入确认，防单月尖峰）。
    触发后回填确认期的那几个月，保证「提前期」按第一次越界月计。
    """
    alarms = np.zeros(len(score), dtype=bool)
    active = False
    remain = 0
    run_start: int | None = None
    for index in range(len(score)):
        value = score[index]
        if not active:
            if value >= entry[index]:
                if run_start is None:
                    run_start = index
                if index - run_start + 1 >= confirm:
                    active = True
                    remain = max(0, min_dwell - 1)
                    alarms[run_start: index + 1] = True
                    run_start = None
            else:
                run_start = None
            continue
        alarms[index] = True
        if not debounce:
            active = value >= entry[index]
            continue
        if remain > 0:
            remain -= 1
            continue
        if value < exit_threshold[index]:
            active = False
    return alarms


def segments_of(alarms: np.ndarray) -> list[dict[str, int]]:
    segments: list[dict[str, int]] = []
    start = None
    for index, flag in enumerate(alarms):
        if flag and start is None:
            start = index
        if not flag and start is not None:
            segments.append({"start": start, "end": index - 1})
            start = None
    if start is not None:
        segments.append({"start": start, "end": len(alarms) - 1})
    return segments


def alarm_quality(dates: list[str], alarms: np.ndarray,
                  events: list[dict[str, str]]) -> dict[str, object]:
    """撤销判定：报警段与任何事件的 [start-12月, end+6月] 窗口无交集，即为孤立误报。

    覆盖预警期、危机期、危机后延续压力，避免把「提前 8 个月报对」误判成撤销。
    """
    segments = segments_of(alarms)
    index = np.array([ladder.date_index(date) for date in dates])
    windows = [
        (ladder.date_index(event["start"]) - int(LEAD_WINDOW_MONTHS * 30.4),
         ladder.date_index(event["end"]) + 180)
        for event in events
    ]
    revoked = 0
    for segment in segments:
        begin, finish = index[segment["start"]], index[segment["end"]]
        if not any(begin <= window_end and finish >= window_start
                   for window_start, window_end in windows):
            revoked += 1
    durations = [segment["end"] - segment["start"] + 1 for segment in segments]
    per_year = []
    for year in sorted({date[:4] for date in dates}):
        months = sum(1 for position, date in enumerate(dates)
                     if date[:4] == year and alarms[position])
        per_year.append({"year": int(year), "alarm_months": months})
    alarm_months = int(alarms.sum())
    calm_mask = ladder.calm_mask(dates, events)
    calm_alarm = int(np.sum(alarms[calm_mask]))
    return {
        "alarm_months": alarm_months,
        "calm_alarm_months": calm_alarm,
        "crisis_alarm_months": alarm_months - calm_alarm,
        "calm_alarm_months_per_year": round(calm_alarm / len(per_year), 2) if per_year else None,
        "alarm_share": round(alarm_months / len(dates), 4) if len(dates) else 0.0,
        "segments": len(segments),
        "alarm_months_per_year": round(alarm_months / len(per_year), 2) if per_year else None,
        "max_alarm_months_in_year": max((item["alarm_months"] for item in per_year), default=0),
        "mean_duration_months": round(statistics.mean(durations), 2) if durations else 0.0,
        "single_month_segments": sum(1 for value in durations if value == 1),
        "revoked_segments": revoked,
        "revoke_rate": round(revoked / len(segments), 3) if segments else 0.0,
        "revoke_ci": ladder.wilson(revoked, len(segments)) if segments else [0.0, 0.0],
        "false_episodes_per_year": round(revoked / len(per_year), 3) if per_year else None,
        "per_year": per_year,
    }


def random_baseline_recall(
    months: list[str], events: list[dict[str, str]], alarm_count: int, evaluated: np.ndarray
) -> dict[str, object]:
    """零假设基线：同样多的报警月若随机撒在时间轴上，期望能捞到几个事件。

    对单个事件，窗口 w 个月、总月数 N、随机 k 个报警月，
    命中概率 = 1 - C(N-w, k) / C(N, k)。这是「报警量本身带来的召回」，
    观测召回必须显著高于它，才说明分数真的在选时点。
    """
    index = np.array([ladder.date_index(date) for date in months])
    total = int(evaluated.sum())
    if total == 0 or alarm_count == 0:
        return {"expected_events": 0.0, "expected_rate": 0.0, "window_share": 0.0}
    windows = []
    for event in events:
        start = ladder.date_index(event["start"])
        mask = (index >= start - int(LEAD_WINDOW_MONTHS * 30.4)) & (index < start) & evaluated
        windows.append(int(mask.sum()))
    rates = []
    for window in windows:
        if window <= 0:
            continue
        if total - window < alarm_count:
            rates.append(1.0)
            continue
        miss = math.exp(
            math.lgamma(total - window + 1) - math.lgamma(total - window - alarm_count + 1)
            - math.lgamma(total + 1) + math.lgamma(total - alarm_count + 1)
        )
        rates.append(1.0 - miss)
    expected = sum(rates) / len(rates) if rates else 0.0
    return {
        "expected_events": round(expected * len(rates), 2),
        "expected_rate": round(expected, 3),
        "window_share": round(float(np.mean([w / total for w in windows if w > 0])), 3) if windows else 0.0,
    }


def pre_warning(dates: list[str], alarms: np.ndarray,
                events: list[dict[str, str]]) -> dict[str, object]:
    index = np.array([ladder.date_index(date) for date in dates])
    details = []
    for event in events:
        start = ladder.date_index(event["start"])
        window = (index >= start - int(LEAD_WINDOW_MONTHS * 30.4)) & (index < start)
        hits = np.where(window & alarms)[0]
        if not window.any():
            details.append({"event": event["id"], "status": "out_of_range"})
        elif hits.size:
            details.append({"event": event["id"], "status": "pre",
                            "lead_days": int(start - index[hits[0]])})
        else:
            details.append({"event": event["id"], "status": "missed"})
    scored = [item for item in details if item["status"] != "out_of_range"]
    hits = [item for item in scored if item["status"] == "pre"]
    leads = [item["lead_days"] for item in hits if item.get("lead_days") is not None]
    return {
        "events_total": len(scored),
        "pre_warning_count": len(hits),
        "pre_warning_rate": round(len(hits) / len(scored), 3) if scored else 0.0,
        "pre_warning_ci": ladder.wilson(len(hits), len(scored)),
        "lead_days_median": statistics.median(leads) if leads else None,
        "episodes": details,
    }


# ---------------------------------------------------------------- 主流程


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--events", default="config/research_crisis_scenarios.us.json")
    parser.add_argument("--acute", default="data/acute-channel.json")
    parser.add_argument("--out-json", default="data/alarm-policy.json")
    parser.add_argument("--report-dir", default="reports/alarm-policy")
    parser.add_argument("--noise-budget", type=float, default=0.025)
    parser.add_argument("--regime-cut", type=float, default=0.8)
    parser.add_argument("--exit-gap", type=float, default=0.25)
    parser.add_argument("--min-dwell", type=int, default=2)
    parser.add_argument("--window", type=int, default=60, help="滚动标定窗口（月）")
    parser.add_argument("--warmup", type=int, default=60, help="最少标定月数，不足则不出报警")
    parser.add_argument("--first-eval-year", type=int, default=1995)
    parser.add_argument("--l2", type=float, default=1.0)
    args = parser.parse_args()

    events = ladder.load_events(args.events)
    panel = ladder.load_panel(args.db)
    acute_map = ladder.load_acute(args.acute)
    dates: list[str] = panel["dates"]
    features: np.ndarray = panel["features"]
    acute_vector = np.array([acute_map.get(month, 0.0) for month in panel["months"]], dtype=float)
    matrix = np.hstack([features, acute_vector.reshape(-1, 1)])

    labels = {days: ladder.horizon_labels(dates, events, days) for days in ladder.HORIZONS}
    weights, _ = ladder.build_weights(dates, events, event_equal=False, lead_time=False)

    # 1) walk-forward 概率（与 P3 同口径）
    years = sorted({int(date[:4]) for date in dates})
    oos = {days: np.full(len(dates), np.nan) for days in ladder.HORIZONS}
    for year in years:
        if year < args.first_eval_year:
            continue
        train = np.array([int(date[:4]) < year for date in dates])
        test = np.array([int(date[:4]) == year for date in dates])
        if train.sum() < 500 or test.sum() == 0:
            continue
        beta = ladder.fit_ladder(
            matrix[train], {d: labels[d][train] for d in ladder.HORIZONS}, weights[train], args.l2
        )
        probabilities, _ = ladder.ladder_probability(matrix[test], beta)
        for days in ladder.HORIZONS:
            oos[days][test] = probabilities[days]

    valid = ~np.isnan(oos[HORIZON])
    if not valid.any():
        raise SystemExit("no walk-forward observations")

    # 2) 月度化（每月最后一个观测日）
    month_last: dict[str, int] = {}
    for position, date in enumerate(dates):
        if valid[position]:
            month_last[date[:7]] = position
    months = sorted(month_last)
    idx = [month_last[month] for month in months]
    monthly_dates = [dates[position] for position in idx]
    score = oos[HORIZON][idx]
    monthly_labels = labels[HORIZON][idx]
    high = pressure_regime(
        np.array([features[position, 1] for position in idx]),
        np.array([acute_vector[position] for position in idx]),
        args.regime_cut,
    )
    calm = ladder.calm_mask(monthly_dates, events)
    monthly_weights = np.where(monthly_labels > 0, weights[idx], 1.0)

    # 3) 校准：walk-forward 拟合 Platt（全局 / 分层）与 isotonic（对照）
    platt_layered = np.full(len(months), np.nan)
    platt_global = np.full(len(months), np.nan)
    iso_global = np.full(len(months), np.nan)
    folds = []
    for year in years:
        if year < args.first_eval_year:
            continue
        train = np.array([int(month[:4]) < year for month in months])
        test = np.array([int(month[:4]) == year for month in months])
        if train.sum() < args.warmup or test.sum() == 0:
            continue
        model_layered = fit_platt_model(
            score[train], monthly_labels[train], monthly_weights[train], high[train], "layered"
        )
        model_global = fit_platt_model(
            score[train], monthly_labels[train], monthly_weights[train], high[train], "global"
        )
        platt_layered[test] = apply_platt_model(model_layered, score[test], high[test])
        platt_global[test] = apply_platt_model(model_global, score[test], high[test])
        knots_x, knots_y = isotonic_fit(score[train], monthly_labels[train], monthly_weights[train])
        iso_global[test] = isotonic_apply(knots_x, knots_y, score[test])
        folds.append({
            "year": year,
            "train_months": int(train.sum()),
            "high_share_test": round(float(high[test].mean()), 3),
            "platt_layered": [round(value, 3) for value in model_layered.get("calm", model_layered.get("global"))],  # type: ignore[arg-type]
            "knots": int(len(knots_x)),
        })

    evaluated = ~np.isnan(platt_layered)
    if not evaluated.any():
        raise SystemExit("no evaluated months")

    # 4) 阈值：滚动窗口分位 / conformal，只用当前月之前的数据。
    #    两个维度：是否分层（平静期低压区 / 平静期高压区各自标定）、窗口滚动或扩张。
    entry = {name: np.full(len(months), np.nan) for name in
             ("rolling_manual", "rolling_conformal", "expanding_manual",
              "rolling_manual_layered", "rolling_conformal_layered")}
    for position in range(len(months)):
        past = np.array([index for index in range(position) if evaluated[index]])
        if past.size == 0:
            continue
        calm_past = np.array([index for index in past if calm[index]])
        low = np.array([index for index in calm_past if not high[index]])
        high_past = np.array([index for index in calm_past if high[index]])
        rolling = calm_past[-args.window:]
        rolling_low = low[-args.window:]
        rolling_high = high_past[-args.window:]

        if rolling.size >= args.warmup:
            entry["rolling_manual"][position] = quantile_threshold(score[rolling], args.noise_budget)
            entry["rolling_conformal"][position] = conformal_threshold(score[rolling], args.noise_budget)
        if calm_past.size >= args.warmup:
            entry["expanding_manual"][position] = quantile_threshold(score[calm_past], args.noise_budget)
        # 分层阈值：当月是高压区就用高压平静月的历史分位，反之用低压区。
        # 区制判定只用当月特征，不用标签，因此不构成未来信息。
        layer_sample = rolling_high if high[position] else rolling_low
        if layer_sample.size < max(12, args.warmup // 2):
            layer_sample = rolling
        if layer_sample.size >= 12:
            values = score[layer_sample]  # layer_sample 存的是位置索引，取分数
            entry["rolling_manual_layered"][position] = quantile_threshold(values, args.noise_budget)
            entry["rolling_conformal_layered"][position] = conformal_threshold(values, args.noise_budget)

    # 5) 策略对比
    entry_diagnostics = {}
    for name, values in entry.items():
        per_year = []
        for year in sorted({month[:4] for month in months}):
            mask = np.array([month[:4] == year for month in months]) & ~np.isnan(values)
            per_year.append({
                "year": int(year),
                "n": int(mask.sum()),
                "median": round(float(np.median(values[mask])), 5) if mask.any() else None,
            })
        entry_diagnostics[name] = per_year

    def evaluate(name: str, entry: np.ndarray, debounce: bool,
                 confirm: int = 1, gap: float | None = None) -> dict[str, object]:
        gap = args.exit_gap if gap is None else gap
        filled = np.where(np.isnan(entry), np.inf, entry)
        exit_filled = filled * (1.0 - gap) if debounce else filled
        alarms = run_alarm(score, filled, exit_filled, args.min_dwell, debounce, confirm)
        alarms = alarms & evaluated
        quality = alarm_quality(monthly_dates, alarms, events)
        recall = pre_warning(monthly_dates, alarms, events)
        noise_mask = calm & evaluated
        baseline = random_baseline_recall(monthly_dates, events, int(alarms.sum()), evaluated)
        observed = recall["pre_warning_count"]
        return {
            "name": name,
            "debounce": debounce,
            "confirm": confirm,
            "exit_gap": gap,
            "noise": round(float(np.mean(alarms[noise_mask])), 4) if noise_mask.any() else 0.0,
            "threshold_median": round(float(np.nanmedian(filled[filled < np.inf])), 5)
            if (filled < np.inf).any() else None,
            "random_baseline": baseline,
            "recall_lift": round((observed - baseline["expected_events"]) / recall["events_total"], 3),
            "quality": quality,
            "recall": recall,
            "alarms": [int(value) for value in alarms],
        }

    def shifted(values: np.ndarray, months_shift: int = 1) -> np.ndarray:
        """把阈值序列前移，保证「当月阈值」只用当月之前的信息（严格无未来）。"""
        out = np.full(len(values), np.nan)
        out[months_shift:] = values[:-months_shift]
        return out

    layered_entry = shifted(entry["rolling_manual_layered"])
    strategies = [
        evaluate("rolling_manual_plain", shifted(entry["rolling_manual"]), False),
        evaluate("rolling_manual_debounced", shifted(entry["rolling_manual"]), True),
        evaluate("rolling_conformal_debounced", shifted(entry["rolling_conformal"]), True),
        evaluate("expanding_manual_debounced", shifted(entry["expanding_manual"]), True),
        evaluate("layered_manual_plain", layered_entry, False),
        evaluate("layered_manual_debounced", layered_entry, True),
        evaluate("layered_conformal_debounced", shifted(entry["rolling_conformal_layered"]), True),
    ]

    # 去抖网格：进入确认 1/2/3 个月 × 退出降幅 25%/50%，阈值来源固定为分层滚动
    grid = []
    for confirm in (1, 2, 3):
        for gap in (0.25, 0.5):
            grid.append(evaluate(f"layered_confirm{confirm}_gap{int(gap * 100)}",
                                 layered_entry, True, confirm, gap))

    def gate_pass(item: dict[str, object]) -> bool:
        quality = item["quality"]
        return (
            (quality["alarm_months_per_year"] or 0) <= 3
            and quality["revoke_rate"] < 0.2
        )

    eligible = [item for item in grid if gate_pass(item)]
    recommended = max(
        eligible, key=lambda item: item["recall"]["pre_warning_count"]
    )["name"] if eligible else None

    # 6) 概率校准质量（walk-forward OOS）
    calibration = {}
    for name, values in (("raw_ladder", score), ("platt_global", platt_global),
                         ("platt_layered", platt_layered), ("isotonic_global", iso_global)):
        mask = ~np.isnan(values)
        if not mask.any():
            continue
        y = monthly_labels[mask]
        base = ladder.climatology(y)
        calibration[name] = {
            "months": int(mask.sum()),
            "brier": round(ladder.brier(values[mask], y), 6),
            "brier_climatology": round(base, 6),
            "skill": round(1 - ladder.brier(values[mask], y) / base, 4) if base else None,
            "auc": round(ladder.auc(values[mask], y) or 0.0, 3),
            "mean_p": round(float(values[mask].mean()), 5),
            "positive_rate": round(float(y.mean()), 5),
        }

    posture = recalibrate_posture(panel, platt_layered, evaluated)

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "horizon": HORIZON,
        "config": {
            "noise_budget": args.noise_budget,
            "regime_cut": args.regime_cut,
            "exit_gap": args.exit_gap,
            "min_dwell": args.min_dwell,
            "window": args.window,
            "warmup": args.warmup,
            "first_eval_year": args.first_eval_year,
            "months_evaluated": int(evaluated.sum()),
            "high_regime_share": round(float(high[evaluated].mean()), 3),
            "events": len(events),
        },
        "thresholds": {
            "folds": folds,
            "current_entry_manual": _last_valid(entry["rolling_manual"]),
            "current_entry_conformal": _last_valid(entry["rolling_conformal"]),
            "current_entry_layered": _last_valid(entry["rolling_manual_layered"]),
            "current_exit_manual": round(_last_valid(entry["rolling_manual"]) * (1 - args.exit_gap), 5)
            if _last_valid(entry["rolling_manual"]) else None,
        },
        "calibration": calibration,
        "strategies": strategies,
        "grid": grid,
        "recommended": recommended,
        "entry_diagnostics": entry_diagnostics,
        "posture_recalibration": posture,
        "series": {
            "months": months,
            "score_raw": [round(float(value), 5) for value in score],
            "p60_layered": [None if np.isnan(value) else round(float(value), 5)
                            for value in platt_layered],
            "high_regime": [bool(value) for value in high],
            "calm": [bool(value) for value in calm],
        },
    }

    out = Path(args.out_json)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if args.report_dir:
        render_report(payload, Path(args.report_dir))
    print(json.dumps(_summary(payload), ensure_ascii=False, indent=2))


def _last_valid(values: np.ndarray) -> float | None:
    finite = values[~np.isnan(values)]
    return round(float(finite[-1]), 5) if finite.size else None


def recalibrate_posture(panel: dict[str, object], calibrated: np.ndarray,
                        evaluated: np.ndarray) -> dict[str, object]:
    """生产 p60 阈值 → 阶梯 p60 等分位点（保持触发频率，换量纲）。"""
    production: np.ndarray = panel["calibrated"][:, 2]
    production = np.array([float(value) for value in production if not math.isnan(float(value))])
    ladder_scores = calibrated[evaluated]
    legacy = {
        "prepare_p60d": 0.35,
        "carry_prepare_p60d": 0.28,
        "downgrade_prepare_p60d": 0.262,
        "hedge_p60d": 0.5,
    }
    mapped = {}
    for name, threshold in legacy.items():
        share = float(np.mean(production >= threshold))
        mapped[name] = {
            "legacy_threshold": threshold,
            "production_share_above": round(share, 4),
            "ladder_threshold_same_share": round(float(np.quantile(ladder_scores, 1.0 - share)), 5)
            if share < 1.0 else None,
        }
    return {
        "mapping": mapped,
        "current_ladder_p60": round(float(ladder_scores[-1]), 5),
        "note": "等分位换算只保证触发频率不变，不保证判别力等价；切换前需用回放核对档位轨迹。",
    }


def _summary(payload: dict[str, object]) -> dict[str, object]:
    return {
        "calibration": payload["calibration"],
        "headline": {
            item["name"]: {
                "pre_warning": f"{item['recall']['pre_warning_count']}/{item['recall']['events_total']}",
                "noise": item["noise"],
                "random_expected": item["random_baseline"]["expected_events"],
                "recall_lift": item["recall_lift"],
                "alarm_months_per_year": item["quality"]["alarm_months_per_year"],
                "revoke_rate": item["quality"]["revoke_rate"],
                "segments": item["quality"]["segments"],
                "mean_duration": item["quality"]["mean_duration_months"],
            }
            for item in payload["strategies"]
        },
        "posture": {name: item["ladder_threshold_same_share"]
                    for name, item in payload["posture_recalibration"]["mapping"].items()},
    }


def render_report(payload: dict[str, object], directory: Path) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    def table(items: list[dict[str, object]]) -> str:
        rows = []
        for item in items:
            quality, recall = item["quality"], item["recall"]
            rows.append(
                f"| {item['name']} | {recall['pre_warning_count']}/{recall['events_total']} "
                f"| {item['random_baseline']['expected_events']} | {item['recall_lift']} "
                f"| {item['noise'] * 100:.2f}% | {quality['calm_alarm_months_per_year']} "
                f"| {quality['crisis_alarm_months']} | {quality['alarm_months_per_year']} "
                f"| {quality['segments']} | {quality['mean_duration_months']} "
                f"| {quality['revoke_rate'] * 100:.1f}% |"
            )
        return chr(10).join(rows)

    header = (
        "| 策略 | 严格预警 | 随机基线 | 提升 | 噪声 | 平静期报警月/年 "
        "| 危机期报警月 | 年报警月数 | 报警段 | 平均持续 | 撤销率 |\n"
        "|---|---|---|---|---|---|---|---|---|---|"
    )
    cal_rows = [
        f"| {name} | {item['brier']} | {item['brier_climatology']} | {item['skill']} | {item['auc']} |"
        for name, item in payload["calibration"].items()
    ]
    posture_rows = [
        f"| {name} | {item['legacy_threshold']} | {item['production_share_above']} "
        f"| {item['ladder_threshold_same_share']} |"
        for name, item in payload["posture_recalibration"]["mapping"].items()
    ]
    config = payload["config"]
    text = f"""# P4 报警机制回放报告

- 生成时间：{payload["generated_at"]}
- 口径：{payload["horizon"]} 日概率、月度决策、walk-forward（{config["first_eval_year"]} 年起）
- 噪声预算 {config["noise_budget"] * 100:.2f}% / 区制分位 {config["regime_cut"]} / 最短驻留 {config["min_dwell"]} 月
- 滚动窗口 {config["window"]} 月 / 预热 {config["warmup"]} 月 / 评估 {config["months_evaluated"]} 月 / 高压区占比 {config["high_regime_share"]} / 事件 {config["events"]}

「随机基线」= 同样多的报警月若随机撒在时间轴上，按超几何近似期望能覆盖的事件数。
观测召回必须**显著高于**该基线，才说明分数在选时点；低于基线说明报警月被危机期本身占满。

## 概率校准（walk-forward 样本外，仅用于概率输出）

| 校准器 | Brier | 气候基准 | 技能分 | AUC |
|---|---|---|---|---|
{chr(10).join(cal_rows)}

## 报警策略对比

{header}
{table(payload["strategies"])}

## 去抖网格（阈值固定为分层滚动，进入确认 × 退出降幅）

{header}
{table(payload["grid"])}

推荐配置：**{payload["recommended"]}**（在「年报警月数 ≤3 且撤销率 <20%」的可行集里取召回最高者）。

## posture 阈值重标定（等分位换算）

| 触发码 | 生产阈值 | 历史达标占比 | 阶梯等分位阈值 |
|---|---|---|---|
{chr(10).join(posture_rows)}

当前阶梯 p60 读数：{payload["posture_recalibration"]["current_ladder_p60"]}

{payload["posture_recalibration"]["note"]}
"""
    (directory / "report.md").write_text(text, encoding="utf-8")
    (directory / "report.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
