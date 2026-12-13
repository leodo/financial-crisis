#!/usr/bin/env python3
"""生成全历史风险曲线数据（1960 至今），供决策面板"历史风险定位"图表使用。

数据源：analytics_historical_assessment_points（历史回放评估点）。
口径：
- 每个 as_of_date 取 generated_at 最新的一条评估（同一天同一模型 overall_score 一致，
  重复行来自不同 replay run / runtime policy 版本）。
- 月度聚合：当月所有去重日期的均值；envelope 为当月最高值（不均值平滑）。

输出四类内容：
1. series    —— 原始评分月度均值（主口径，参与 posture / 动作预算）。
2. envelope  —— 月度极值包络（仅展示，让危机峰更尖）。
3. contrast  —— 对比度标定序列（仅展示，分位锚点 + 幂次拉伸）。
4. tracks    —— 结构压力 / 触发强度 双轨 + 共振检测（仅展示与预警研究，不改 overall）。
另附 backtest：各定义在"检测率 / 提前量 / 平静期噪声"上的实测表现。

输出：data/risk-curve.json
用法：python scripts/risk-curve.py [--db ...] [--out-json ...] [--contrast-k 2.2]
"""

from __future__ import annotations

import argparse
import collections
import json
import math
import sqlite3
import statistics
from datetime import datetime, timezone
from pathlib import Path

# 主要金融危机窗口（用于标注极点、计算区分度与回测）。用"月"精度，闭区间。
CRISIS_EPISODES: list[dict[str, str]] = [
    {"label": "1987 黑色星期一", "start": "1987-10", "end": "1988-01"},
    {"label": "1990 衰退", "start": "1990-07", "end": "1991-03"},
    {"label": "1998 LTCM", "start": "1998-07", "end": "1999-01"},
    {"label": "2000 互联网泡沫", "start": "2000-03", "end": "2002-09"},
    {"label": "2008 全球金融危机", "start": "2007-08", "end": "2009-06"},
    {"label": "2011 欧债危机", "start": "2011-07", "end": "2011-12"},
    {"label": "2020 COVID", "start": "2020-02", "end": "2020-05"},
    {"label": "2022 通胀熊市", "start": "2022-01", "end": "2022-10"},
    {"label": "2023 银行危机", "start": "2023-03", "end": "2023-05"},
]

# 双轨与回测只在密集样本期进行，避免 1960-1984 稀疏采样污染阈值。
DENSE_FROM = "1985-01"


def percentile(sorted_values: list[float], value: float) -> float:
    """value 在 sorted_values 中的百分位（0-100）。"""
    if not sorted_values:
        return 0.0
    below = sum(1 for v in sorted_values if v < value)
    return round(100.0 * below / len(sorted_values), 1)


def in_crisis(month: str) -> bool:
    return any(ep["start"] <= month <= ep["end"] for ep in CRISIS_EPISODES)


def month_shift(month: str, k: int) -> str:
    idx = int(month[:4]) * 12 + int(month[5:7]) - 1 + k
    return f"{idx // 12:04d}-{idx % 12 + 1:02d}"


def contrast_transform(score: float, anchor_low: float, anchor_high: float, exponent: float) -> float:
    """分位锚点 + 幂次拉伸：把平静期压到低位、危机期推到高位。"""
    span = anchor_high - anchor_low
    if span <= 0:
        return 0.0
    ratio = max(0.0, min(1.0, (score - anchor_low) / span))
    return round(100.0 * (ratio**exponent), 1)


def separation(monthly: dict[str, float]) -> dict[str, float] | None:
    """危机 vs 平静的区分度。d' 越大、峰/基越高，说明曲线越"尖"。"""
    crisis = [v for m, v in monthly.items() if in_crisis(m)]
    calm = [v for m, v in monthly.items() if not in_crisis(m)]
    if not crisis or not calm:
        return None
    calm_sd = statistics.pstdev(calm) or 1.0
    calm_mean = statistics.mean(calm)
    crisis_mean = statistics.mean(crisis)
    return {
        "crisis_mean": round(crisis_mean, 1),
        "calm_mean": round(calm_mean, 1),
        "d_prime": round((crisis_mean - calm_mean) / calm_sd, 2),
        "peak_to_calm": round(max(crisis) / max(calm_mean, 0.1), 1),
    }


def build_episodes(monthly: dict[str, float], months: list[str]) -> list[dict[str, object]]:
    episodes: list[dict[str, object]] = []
    for ep in CRISIS_EPISODES:
        window = [m for m in months if ep["start"] <= m <= ep["end"]]
        if not window:
            continue
        peak_month = max(window, key=lambda m: monthly[m])
        episodes.append(
            {
                "label": ep["label"],
                "start": ep["start"],
                "end": ep["end"],
                "peak_month": peak_month,
                "peak_score": round(monthly[peak_month], 1),
            }
        )
    return episodes


def month_index(month: str) -> int:
    return int(month[:4]) * 12 + int(month[5:7]) - 1


def episode_hits(
    months: list[str],
    flags: dict[str, bool],
    episodes: list[dict[str, str]] | None = None,
) -> list[dict[str, object]]:
    """逐事件判定：预警命中（start 之前）/ 事后命中（start 起至 end+3）/ 漏报。

    预警窗口 = [start-12, start-1]；事后窗口 = [start, end+3]。
    这两个必须分开统计：合并统计会把"崩了几个月才发现"算成预警成功。
    """
    details: list[dict[str, object]] = []
    for ep in episodes if episodes is not None else CRISIS_EPISODES:
        start, end = ep["start"], ep["end"]
        pre_window = (month_shift(start, -12), month_shift(start, -1))
        post_window = (start, month_shift(end, 3))
        pre_hits = [m for m in months if pre_window[0] <= m <= pre_window[1] and flags.get(m)]
        post_hits = [m for m in months if post_window[0] <= m <= post_window[1] and flags.get(m)]
        if pre_hits:
            first, status = pre_hits[0], "pre"
        elif post_hits:
            first, status = post_hits[0], "late"
        else:
            first, status = None, "none"
        details.append(
            {
                "label": ep["label"],
                "start": start,
                "end": end,
                "status": status,
                "first_alarm_month": first,
                "offset_months": (month_index(start) - month_index(first)) if first else None,
            }
        )
    return details


def wilson_interval(successes: int, total: int, z: float = 1.96) -> dict[str, float]:
    """Wilson 置信区间：样本只有 9 个事件时，点估计必须配区间才可解读。"""
    if total <= 0:
        return {"low": 0.0, "high": 0.0}
    p = successes / total
    denom = 1 + z * z / total
    center = (p + z * z / (2 * total)) / denom
    margin = z * math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / denom
    return {
        "low": round(max(0.0, center - margin), 3),
        "high": round(min(1.0, center + margin), 3),
    }


def summarize_hits(details: list[dict[str, object]]) -> dict[str, object]:
    total = len(details) or 1
    pre = [d for d in details if d["status"] == "pre"]
    late = [d for d in details if d["status"] == "late"]
    none = [d for d in details if d["status"] == "none"]
    leads = [d["offset_months"] for d in pre if d["offset_months"] is not None]
    return {
        "episodes_total": len(details),
        "pre_warning_detection": round(len(pre) / total, 2),
        "any_detection": round((len(pre) + len(late)) / total, 2),
        "late_detection": round(len(late) / total, 2),
        "pre_warning_count": len(pre),
        "late_count": len(late),
        "missed_count": len(none),
        "lead_months": round(statistics.mean(leads), 1) if leads else None,
        "lead_months_max": max(leads) if leads else None,
        "pre_warning_ci": wilson_interval(len(pre), len(details)),
        "any_detection_ci": wilson_interval(len(pre) + len(late), len(details)),
        # 兼容旧字段：detection 语义 = 含危机期内命中（历史可比口径）
        "detection": round((len(pre) + len(late)) / total, 2),
    }


def build_backtest(
    months: list[str],
    envelope: dict[str, float],
    episodes: list[dict[str, str]] | None = None,
):
    """构造回测器：给定报警标志，返回预警/事后双指标 + 逐事件明细 + 噪声 + 峰值区间。"""

    scope = episodes if episodes is not None else CRISIS_EPISODES

    def evaluate(flags: dict[str, bool]) -> dict[str, object]:
        details = episode_hits(months, flags, scope)
        summary = summarize_hits(details)
        calm = [m for m in months if not in_crisis(m)]
        noise = sum(1 for m in calm if flags.get(m)) / len(calm) if calm else 0.0
        peaks = [
            max(envelope[m] for m in months if ep["start"] <= m <= ep["end"])
            for ep in scope
            if any(ep["start"] <= m <= ep["end"] for m in months)
        ]
        return {
            **summary,
            "noise": round(noise, 3),
            "crisis_peak_min": round(min(peaks), 1) if peaks else None,
            "crisis_peak_max": round(max(peaks), 1) if peaks else None,
            "episodes_detail": details,
        }

    return evaluate


def pick_threshold(
    series: dict[str, float],
    evaluate,
    noise_budget: float,
    objective: str = "any_detection",
):
    """在平静期噪声不超过预算的前提下，最大化指定检测口径的阈值。

    objective：
    - `any_detection`：含危机期内命中（历史可比口径，保持既有阈值不跳变）；
    - `pre_warning_detection`：仅统计危机起点之前的报警（真预警口径，用于 walk-forward）。
    """
    best: tuple[tuple[float, float], float, dict[str, object]] | None = None
    for thr in sorted(set(series.values())):
        result = evaluate({m: v >= thr for m, v in series.items()})
        if result["noise"] > noise_budget:
            continue
        key = (float(result.get(objective, 0.0)), -float(result["noise"]))
        if best is None or key > best[0]:
            best = (key, thr, result)
    if best is None:
        thr = max(series.values())
        return thr, evaluate({m: v >= thr for m, v in series.items()})
    return best[1], best[2]


def walk_forward_thresholds(
    series: dict[str, float],
    envelope: dict[str, float],
    dense_months: list[str],
    noise_budget: float,
    objective: str = "pre_warning_detection",
    start_year: int = 1995,
    min_train_months: int = 120,
) -> dict[str, object]:
    """滚动原点（expanding window）阈值：每年只用当年之前的月份定阈值，再看后续年份表现。

    这是对"阈值是否靠未来信息定出来"的直接检验：如果阈值轨迹剧烈漂移，
    说明全样本网格搜索出来的单一阈值不可实盘复现。
    """
    years = sorted({int(m[:4]) for m in dense_months if int(m[:4]) >= start_year})
    thresholds: list[dict[str, object]] = []
    thr_by_year: dict[int, float] = {}
    for year in years:
        train_months = [m for m in dense_months if m < f"{year}-01"]
        if len(train_months) < min_train_months:
            continue
        train_env = {m: envelope[m] for m in train_months}
        train_eval = build_backtest(train_months, train_env)
        thr, _ = pick_threshold(
            {m: series[m] for m in train_months}, train_eval, noise_budget, objective
        )
        thr_by_year[year] = round(thr, 1)
        thresholds.append({"year": year, "threshold": round(thr, 1)})

    if not thr_by_year:
        return {"available": False, "reason": "可用训练窗口不足，无法做 walk-forward"}

    # 用每年自己的阈值给该年份打标，再用全部评估月份统一计算指标
    first_year = min(thr_by_year)
    eval_months = [m for m in dense_months if int(m[:4]) >= first_year]
    flags = {
        m: series[m] >= thr_by_year[int(m[:4])]
        for m in eval_months
        if int(m[:4]) in thr_by_year
    }
    covered = [
        ep
        for ep in CRISIS_EPISODES
        if ep["start"] >= month_shift(f"{first_year}-01", -12)
    ]
    eval_bt = build_backtest(eval_months, {m: envelope[m] for m in eval_months}, covered)
    result = eval_bt(flags)

    values = list(thr_by_year.values())
    return {
        "available": True,
        "method": "expanding_window_threshold",
        "objective": objective,
        "window_months": 12,
        "noise_budget": noise_budget,
        "first_eval_year": first_year,
        "min_train_months": min_train_months,
        "thresholds": thresholds,
        "stability": {
            "mean": round(statistics.mean(values), 1),
            "stdev": round(statistics.pstdev(values), 2),
            "min": min(values),
            "max": max(values),
        },
        "out_of_sample": {
            key: result[key]
            for key in (
                "pre_warning_detection",
                "any_detection",
                "late_detection",
                "pre_warning_count",
                "late_count",
                "missed_count",
                "episodes_total",
                "lead_months",
                "noise",
                "episodes_detail",
            )
        },
        "episodes_covered": [ep["label"] for ep in covered],
        "note": (
            "每年阈值只用该年之前的月份定出（expanding window），再用该阈值给当年打标；"
            "评价口径为严格预警（危机起点前 12 个月内报警）。"
        ),
    }


def pick_resonance(
    months: list[str],
    structural: dict[str, float],
    trigger: dict[str, float],
    evaluate,
    noise_budget: float,
    objective: str = "any_detection",
):
    """网格搜索双轨阈值：结构 p55-p85 × 触发 p55-p80。

    在噪声不超过预算的组合里，优先检测率最高（objective 指定口径），其次噪声最低。
    """
    s_sorted = sorted(structural.values())
    t_sorted = sorted(trigger.values())
    best = None
    for s_pct in (0.55, 0.60, 0.65, 0.70, 0.75, 0.80, 0.85):
        s_thr = s_sorted[max(0, int(len(s_sorted) * s_pct) - 1)]
        for t_pct in (0.55, 0.60, 0.65, 0.70, 0.75, 0.80):
            t_thr = t_sorted[max(0, int(len(t_sorted) * t_pct) - 1)]
            result = evaluate(
                {m: structural[m] >= s_thr and trigger[m] >= t_thr for m in months}
            )
            if result["noise"] > noise_budget:
                continue
            if best is None or (
                float(result.get(objective, 0.0)),
                -float(result["noise"]),
            ) > (
                float(best["result"].get(objective, 0.0)),
                -float(best["result"]["noise"]),
            ):
                best = {
                    "result": result,
                    "structural_threshold": round(s_thr, 1),
                    "trigger_threshold": round(t_thr, 1),
                    "structural_percentile": s_pct,
                    "trigger_percentile": t_pct,
                }
    return best


def walk_forward_resonance(
    structural: dict[str, float],
    trigger: dict[str, float],
    envelope: dict[str, float],
    dense_months: list[str],
    noise_budget: float,
    objective: str = "pre_warning_detection",
    start_year: int = 1995,
    min_train_months: int = 120,
) -> dict[str, object]:
    """双轨共振的滚动原点检验：结构/触发双阈值每年只用历史数据重选。"""
    years = sorted({int(m[:4]) for m in dense_months if int(m[:4]) >= start_year})
    thresholds: list[dict[str, object]] = []
    thr_by_year: dict[int, tuple[float, float]] = {}
    for year in years:
        train_months = [m for m in dense_months if m < f"{year}-01"]
        if len(train_months) < min_train_months:
            continue
        train_eval = build_backtest(train_months, {m: envelope[m] for m in train_months})
        picked = pick_resonance(
            train_months,
            {m: structural[m] for m in train_months},
            {m: trigger[m] for m in train_months},
            train_eval,
            noise_budget,
            objective,
        )
        if not picked:
            continue
        thr_by_year[year] = (
            picked["structural_threshold"],
            picked["trigger_threshold"],
        )
        thresholds.append(
            {
                "year": year,
                "structural_threshold": picked["structural_threshold"],
                "trigger_threshold": picked["trigger_threshold"],
            }
        )

    if not thr_by_year:
        return {"available": False, "reason": "可用训练窗口不足，无法做 walk-forward"}

    first_year = min(thr_by_year)
    eval_months = [m for m in dense_months if int(m[:4]) >= first_year]
    flags = {}
    for m in eval_months:
        year = int(m[:4])
        if year not in thr_by_year:
            continue
        s_thr, t_thr = thr_by_year[year]
        flags[m] = structural[m] >= s_thr and trigger[m] >= t_thr
    covered = [
        ep
        for ep in CRISIS_EPISODES
        if ep["start"] >= month_shift(f"{first_year}-01", -12)
    ]
    eval_bt = build_backtest(eval_months, {m: envelope[m] for m in eval_months}, covered)
    result = eval_bt(flags)

    s_values = [v[0] for v in thr_by_year.values()]
    t_values = [v[1] for v in thr_by_year.values()]
    return {
        "available": True,
        "method": "expanding_window_resonance",
        "objective": objective,
        "window_months": 12,
        "noise_budget": noise_budget,
        "first_eval_year": first_year,
        "min_train_months": min_train_months,
        "thresholds": thresholds,
        "stability": {
            "structural_mean": round(statistics.mean(s_values), 1),
            "structural_stdev": round(statistics.pstdev(s_values), 2),
            "structural_min": min(s_values),
            "structural_max": max(s_values),
            "trigger_mean": round(statistics.mean(t_values), 1),
            "trigger_stdev": round(statistics.pstdev(t_values), 2),
            "trigger_min": min(t_values),
            "trigger_max": max(t_values),
        },
        "out_of_sample": {
            key: result[key]
            for key in (
                "pre_warning_detection",
                "any_detection",
                "late_detection",
                "pre_warning_count",
                "late_count",
                "missed_count",
                "episodes_total",
                "lead_months",
                "noise",
                "episodes_detail",
            )
        },
        "episodes_covered": [ep["label"] for ep in covered],
        "note": (
            "结构与触发双阈值每年只用该年之前的数据重选（expanding window）；"
            "评价口径为严格预警（危机起点前 12 个月内报警）。"
        ),
    }


def render_report(payload: dict[str, object], args) -> str:
    """把一次回测结果写成 Markdown，便于每轮重算后留档比对。"""
    bt = payload["backtest"]
    lines: list[str] = []
    lines.append(f"# 风险曲线回测留档（{payload['as_of_date']}）")
    lines.append("")
    lines.append(f"- 生成时间：{payload['generated_at']}")
    lines.append(f"- 数据源：`{payload['source']}`（{payload['method']}）")
    lines.append(f"- 噪声预算：{args.noise_budget:.1%}；密集样本自 {DENSE_FROM} 起")
    lines.append(
        f"- 当前原始评分 {payload['current']['score']}（月度均值 "
        f"{payload['current']['month_score']}，历史分位 {payload['current']['percentile']}%）"
    )
    lines.append("")
    lines.append("## 三定义回测（全样本阈值）")
    lines.append("")
    lines.append("| 定义 | 阈值 | 预警命中 | 事后命中 | 漏报 | 含事后 | 提前期 | 噪声 |")
    lines.append("|---|---|---|---|---|---|---|---|")
    for key, label in (("raw", "原始月均"), ("envelope", "极值包络"), ("resonance", "双轨共振")):
        entry = bt[key]
        if key == "resonance":
            thr = f"{entry.get('threshold_structural')}/{entry.get('threshold_trigger')}"
        else:
            thr = entry.get("threshold")
        lead = entry.get("lead_months")
        lines.append(
            f"| {label} | {thr} | {entry['pre_warning_count']}/{entry['episodes_total']}"
            f"（{entry['pre_warning_detection']:.0%}） | {entry['late_count']} | "
            f"{entry['missed_count']} | {entry['any_detection']:.0%} | "
            f"{lead if lead is not None else '—'} | {entry['noise']:.1%} |"
        )
    lines.append("")
    lines.append("## 逐事件判定（原始月均口径）")
    lines.append("")
    lines.append("| 事件 | 起点 | 状态 | 首次报警 | 偏移（正=提前） |")
    lines.append("|---|---|---|---|---|")
    for item in bt["raw"]["episodes_detail"]:
        status = {"pre": "预警", "late": "事后", "none": "漏报"}[item["status"]]
        lines.append(
            f"| {item['label']} | {item['start']} | {status} | "
            f"{item['first_alarm_month'] or '—'} | {item['offset_months'] or '—'} |"
        )
    lines.append("")
    lines.append("## 滚动原点（walk-forward）")
    lines.append("")
    lines.append("| 定义 | 预警命中 | 事后 | 漏报 | 噪声 | 阈值轨迹 |")
    lines.append("|---|---|---|---|---|---|")
    for key, label in (("raw", "原始月均"), ("envelope", "极值包络"), ("resonance", "双轨共振")):
        wf = bt["walk_forward"][key]
        if not wf.get("available"):
            lines.append(f"| {label} | 不可用 | — | — | — | {wf.get('reason')} |")
            continue
        oos = wf["out_of_sample"]
        stability = wf["stability"]
        if key == "resonance":
            spread = (
                f"结构 {stability['structural_min']}–{stability['structural_max']} "
                f"(σ{stability['structural_stdev']}) / 触发 {stability['trigger_min']}–"
                f"{stability['trigger_max']} (σ{stability['trigger_stdev']})"
            )
        else:
            spread = f"{stability['min']}–{stability['max']} (σ{stability['stdev']})"
        lines.append(
            f"| {label} | {oos['pre_warning_count']}/{oos['episodes_total']}"
            f"（{oos['pre_warning_detection']:.0%}） | {oos['late_count']} | "
            f"{oos['missed_count']} | {oos['noise']:.1%} | {spread} |"
        )
    lines.append("")
    lines.append("## 留一事件交叉验证（原始月均）")
    lines.append("")
    loo = (bt.get("leave_one_out") or {}).get("raw")
    if loo and loo.get("scored_episodes"):
        ci = loo["pre_warning_ci"]
        tr = loo["threshold_range"]
        lines.append(
            f"- 泛化预警率 **{loo['pre_warning_detection']:.0%}**"
            f"（95% CI {ci['low']:.0%}–{ci['high']:.0%}，n={loo['scored_episodes']}）；"
            f"剔除单事件后的阈值范围 {tr['min']}–{tr['max']}（σ {tr['stdev']}）"
        )
        lines.append("")
        lines.append("| 事件 | 状态 | 首次报警 | 偏移 | 其余事件定出的阈值 |")
        lines.append("|---|---|---|---|---|")
        for item in loo["episodes"]:
            status = {"pre": "预警", "late": "事后", "none": "漏报", "skipped": "跳过"}[
                item["status"]
            ]
            lines.append(
                f"| {item['label']} | {status} | {item.get('first_alarm_month') or '—'} | "
                f"{item.get('offset_months') if item.get('offset_months') is not None else '—'} | "
                f"{item.get('threshold_from_rest') or '—'} |"
            )
    else:
        lines.append("留一事件交叉验证无可用结果。")
    lines.append("")
    lines.append("> 预警命中 = 危机起点前 12 个月内至少报警一次；事后命中 = 起点之后才首次报警。")
    lines.append("> 阈值选择沿用 any_detection 口径以保持历史可比，walk-forward 使用严格口径重选。")
    return "\n".join(lines) + "\n"


def leave_one_episode_out(
    series: dict[str, float],
    envelope: dict[str, float],
    dense_months: list[str],
    noise_budget: float,
    objective: str = "pre_warning_detection",
) -> dict[str, object]:
    """留一事件交叉验证：每次剔除一个危机事件（含其预警窗口）后重定阈值，再看它能否被预警。

    这是对「9 个事件反复调阈值」最直接的反制：被验证的事件从未参与阈值选择。
    """
    rows: list[dict[str, object]] = []
    for ep in CRISIS_EPISODES:
        excl_lo = month_shift(ep["start"], -12)
        excl_hi = month_shift(ep["end"], 3)
        train_months = [m for m in dense_months if not (excl_lo <= m <= excl_hi)]
        others = [e for e in CRISIS_EPISODES if e["label"] != ep["label"]]
        if len(train_months) < 120:
            rows.append(
                {
                    "label": ep["label"],
                    "start": ep["start"],
                    "status": "skipped",
                    "reason": "剩余训练月份不足 120",
                }
            )
            continue
        train_eval = build_backtest(
            train_months, {m: envelope[m] for m in train_months}, others
        )
        thr, train_bt = pick_threshold(
            {m: series[m] for m in train_months}, train_eval, noise_budget, objective
        )
        # 阈值只用"其余事件"定；但打标是分数的确定性函数，必须覆盖全部月份，
        # 否则剔除窗口会把被验证事件自己的预警期一起删掉，导致恒判漏报。
        flags = {m: series[m] >= thr for m in dense_months}
        detail = episode_hits(dense_months, flags, [ep])[0]
        rows.append(
            {
                "label": ep["label"],
                "start": ep["start"],
                "status": detail["status"],
                "first_alarm_month": detail["first_alarm_month"],
                "offset_months": detail["offset_months"],
                "threshold_from_rest": round(thr, 1),
                "train_noise": train_bt["noise"],
                "train_pre_warning_detection": train_bt["pre_warning_detection"],
            }
        )

    scored = [r for r in rows if r["status"] != "skipped"]
    detected = sum(1 for r in scored if r["status"] == "pre")
    thresholds = [r["threshold_from_rest"] for r in scored if "threshold_from_rest" in r]
    total = len(scored)
    return {
        "method": "leave_one_episode_out",
        "objective": objective,
        "noise_budget": noise_budget,
        "episodes": rows,
        "scored_episodes": total,
        "pre_warning_detection": round(detected / total, 2) if total else 0.0,
        "pre_warning_ci": wilson_interval(detected, total),
        "threshold_range": {
            "min": min(thresholds) if thresholds else None,
            "max": max(thresholds) if thresholds else None,
            "stdev": round(statistics.pstdev(thresholds), 2) if len(thresholds) > 1 else None,
        },
        "note": (
            "每次剔除一个事件（连同其前 12 个月与后 3 个月）后重选阈值，再判断该事件能否被预警；"
            "被验证事件从未参与阈值选择，可用来估计泛化能力。"
        ),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--out-json", default="data/risk-curve.json")
    parser.add_argument("--contrast-k", type=float, default=2.2, help="对比度拉伸幂次，越大危机越尖")
    parser.add_argument(
        "--contrast-anchor-pct",
        type=float,
        default=0.20,
        help="低端锚点分位（默认 p20，作为平静期基准）",
    )
    parser.add_argument(
        "--contrast-anchor-from",
        default="1985-01",
        help="计算锚点使用的起始月份（默认 1985-01，避开早期稀疏采样）",
    )
    parser.add_argument(
        "--noise-budget",
        type=float,
        default=0.025,
        help="平静期噪声预算（被标记月份占比上限），用于在同等误报下比较检测率",
    )
    parser.add_argument(
        "--report-dir",
        default="",
        help="可选：把本次回测写成 Markdown 留档（目录下 YYYY-MM-DD.md）；留空则不写",
    )
    args = parser.parse_args()

    conn = sqlite3.connect(args.db)
    rows = conn.execute(
        """
        SELECT as_of_date, overall_score, structural_score, trigger_score, generated_at
        FROM analytics_historical_assessment_points
        WHERE market_scope = 'financial_system'
        ORDER BY as_of_date, generated_at DESC
        """
    ).fetchall()

    if not rows:
        raise SystemExit("analytics_historical_assessment_points 无数据，请先回填历史。")

    # 每个日期只保留最新生成的一条
    latest_by_date: dict[str, tuple[float, float, float]] = {}
    for as_of_date, score, structural, trigger, _generated_at in rows:
        if as_of_date not in latest_by_date:
            latest_by_date[as_of_date] = (
                float(score),
                float(structural or 0.0),
                float(trigger or 0.0),
            )

    # 月度聚合（均值 + 极值）
    bucket: dict[str, list[tuple[float, float, float]]] = collections.defaultdict(list)
    for as_of_date, values in latest_by_date.items():
        bucket[as_of_date[:7]].append(values)

    months = sorted(bucket)
    monthly = {m: statistics.mean(v[0] for v in bucket[m]) for m in months}
    envelope = {m: max(v[0] for v in bucket[m]) for m in months}
    structural = {m: statistics.mean(v[1] for v in bucket[m]) for m in months}
    trigger = {m: statistics.mean(v[2] for v in bucket[m]) for m in months}

    series = [{"month": m, "score": round(monthly[m], 1)} for m in months]
    envelope_series = [{"month": m, "score": round(envelope[m], 1)} for m in months]
    all_scores = sorted(monthly.values())

    # ---- 对比度标定：锚点取密集样本期（默认 1985 起） ----
    anchor_months = [m for m in months if m >= args.contrast_anchor_from]
    anchor_values = sorted(monthly[m] for m in anchor_months) or all_scores
    anchor_low = anchor_values[int(len(anchor_values) * args.contrast_anchor_pct)]
    anchor_high = anchor_values[-1]

    contrast_monthly = {
        m: contrast_transform(monthly[m], anchor_low, anchor_high, args.contrast_k) for m in months
    }
    contrast_series = [{"month": m, "score": contrast_monthly[m]} for m in months]

    episodes = build_episodes(monthly, months)
    contrast_episodes = [
        {
            "label": ep["label"],
            "peak_month": ep["peak_month"],
            "peak_score": contrast_monthly[str(ep["peak_month"])],
        }
        for ep in episodes
    ]
    contrast_stats_values = sorted(contrast_monthly.values())

    # ---- 双轨与共振（仅展示 / 预警研究，不参与 posture） ----
    dense_months = [m for m in months if m >= DENSE_FROM]
    dense_struct = {m: structural[m] for m in dense_months}
    dense_trigger = {m: trigger[m] for m in dense_months}
    dense_envelope = {m: envelope[m] for m in dense_months}

    evaluate = build_backtest(dense_months, dense_envelope)
    raw_thr, raw_bt = pick_threshold(
        {m: monthly[m] for m in dense_months}, evaluate, args.noise_budget
    )
    env_thr, env_bt = pick_threshold(dense_envelope, evaluate, args.noise_budget)
    resonance = pick_resonance(
        dense_months, dense_struct, dense_trigger, evaluate, args.noise_budget
    )

    # ---- 滚动原点检验：阈值是否靠未来信息定出来 ----
    raw_wf = walk_forward_thresholds(
        {m: monthly[m] for m in dense_months},
        dense_envelope,
        dense_months,
        args.noise_budget,
    )
    env_wf = walk_forward_thresholds(
        dense_envelope, dense_envelope, dense_months, args.noise_budget
    )
    res_wf = walk_forward_resonance(
        dense_struct, dense_trigger, dense_envelope, dense_months, args.noise_budget
    )
    loo_raw = leave_one_episode_out(
        {m: monthly[m] for m in dense_months}, dense_envelope, dense_months, args.noise_budget
    )

    resonance_months: list[str] = []
    if resonance:
        resonance_months = [
            m
            for m in dense_months
            if structural[m] >= resonance["structural_threshold"]
            and trigger[m] >= resonance["trigger_threshold"]
        ]

    tracks = {
        "label": "双轨共振",
        "decision_role": "display_only",
        "note": (
            "结构压力 = 系统有多脆（杠杆/估值/赤字/金融条件水平）；触发强度 = 有没有东西点火"
            "（波动率/信用利差/融资利差/银行股）。两条同时越阈 = 共振。"
            "阈值由历史回测自动选取，仅用于可视化与预警研究，不参与 posture 判定。"
        ),
        "calibration": {
            "method": "grid_search_max_detection_under_noise_budget",
            "window": f"{DENSE_FROM}..{months[-1]}",
            "noise_budget": args.noise_budget,
            "detect_window": "[start-12, end+3]",
            "pre_warning_window": "[start-12, start-1]",
            "threshold_objective": "any_detection",
            "noise_definition": "平静期月份被标记的比例",
        },
        "structural": {
            "label": "结构压力",
            "current": round(structural[months[-1]], 1),
            "threshold": resonance["structural_threshold"] if resonance else None,
            "percentile": resonance["structural_percentile"] if resonance else None,
            "series": [{"month": m, "score": round(structural[m], 1)} for m in months],
        },
        "trigger": {
            "label": "触发强度",
            "current": round(trigger[months[-1]], 1),
            "threshold": resonance["trigger_threshold"] if resonance else None,
            "percentile": resonance["trigger_percentile"] if resonance else None,
            "series": [{"month": m, "score": round(trigger[m], 1)} for m in months],
        },
        "resonance": {
            "months": resonance_months,
            "current": bool(
                resonance
                and structural[months[-1]] >= resonance["structural_threshold"]
                and trigger[months[-1]] >= resonance["trigger_threshold"]
            ),
            "share_of_history": round(len(resonance_months) / len(dense_months), 3)
            if dense_months
            else 0.0,
        },
    }

    backtest = {
        "criteria": {
            "pre_warning_detection": "危机起点前 12 个月内（[start-12, start-1]）至少报警一次 = 真预警",
            "any_detection": "危机窗口 [start-12, end+3] 内至少报警一次 = 含爆发后确认",
            "late_detection": "仅统计危机起点之后（[start, end+3]）才首次报警的比例",
            "lead_months": "仅统计预警命中的首次报警距起点月数（正为提前，负为滞后）",
            "noise": "平静期月份被标记的比例（越低越干净）",
            "threshold_objective": (
                "阈值在 any_detection 口径下选取（保持与历史报告可比）；"
                "pre_warning_detection 仅用于评估，不参与阈值选择"
            ),
        },
        "raw": {
            "definition": "原始评分月度均值 ≥ 阈值",
            "threshold": round(raw_thr, 1),
            **raw_bt,
        },
        "envelope": {
            "definition": "月度极值包络 ≥ 阈值",
            "threshold": round(env_thr, 1),
            **env_bt,
        },
        "resonance": {
            "definition": "结构压力与触发强度同时越阈",
            "threshold_structural": resonance["structural_threshold"] if resonance else None,
            "threshold_trigger": resonance["trigger_threshold"] if resonance else None,
            **(
                resonance["result"]
                if resonance
                else {
                    "episodes_total": len(CRISIS_EPISODES),
                    "pre_warning_detection": 0.0,
                    "any_detection": 0.0,
                    "late_detection": 0.0,
                    "pre_warning_count": 0,
                    "late_count": 0,
                    "missed_count": len(CRISIS_EPISODES),
                    "detection": 0.0,
                    "lead_months": None,
                    "noise": 1.0,
                    "crisis_peak_min": None,
                    "crisis_peak_max": None,
                    "episodes_detail": [],
                }
            ),
        },
        "walk_forward": {
            "raw": raw_wf,
            "envelope": env_wf,
            "resonance": res_wf,
        },
        "leave_one_out": {
            "raw": loo_raw,
        },
    }

    # ---- 原始口径汇总 ----
    current_date = max(latest_by_date)
    current_score = round(latest_by_date[current_date][0], 1)
    current_month_score = round(monthly[months[-1]], 1)

    payload = {
        "available": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "analytics_historical_assessment_points",
        "method": "latest_release_per_date_then_monthly_mean",
        "as_of_date": current_date,
        "current": {
            "as_of_date": current_date,
            "score": current_score,
            "month_score": current_month_score,
            "envelope": round(envelope[months[-1]], 1),
            "percentile": percentile(all_scores, current_month_score),
        },
        "stats": {
            "months": len(months),
            "first_month": months[0],
            "last_month": months[-1],
            "min": round(min(all_scores), 1),
            "max": round(max(all_scores), 1),
            "mean": round(sum(all_scores) / len(all_scores), 1),
            "median": round(all_scores[len(all_scores) // 2], 1),
            "p95": round(all_scores[int(len(all_scores) * 0.95)], 1),
        },
        "separation": {
            "raw": separation(monthly),
            "contrast": separation(contrast_monthly),
        },
        "coverage_note": "1960-1984 年数据源稀疏（每年少量采样），1985 年起为密集月度序列；跨年比较时需注意。",
        "episodes": episodes,
        "series": series,
        "envelope": {
            "label": "月度极值包络",
            "decision_role": "display_only",
            "note": "每月取当月最高单日评分，用于展示峰值强度；不参与 posture 判定。",
            "series": envelope_series,
        },
        "contrast": {
            "label": "对比度标定",
            "method": "percentile_anchor_power",
            "params": {
                "anchor_low": round(anchor_low, 1),
                "anchor_high": round(anchor_high, 1),
                "exponent": args.contrast_k,
                "anchor_percentile": args.contrast_anchor_pct,
                "anchor_window": f"{args.contrast_anchor_from}..{months[-1]}",
                "anchor_basis": "ex_post_full_sample",
            },
            "note": (
                "对比度曲线由原始评分经分位锚点 + 幂次拉伸得到，仅用于让历史危机更易辨识，"
                "不参与 posture / 动作预算判定；锚点取自全样本，属事后标定，不可用于实盘阈值。"
            ),
            "decision_role": "display_only",
            "current_score": contrast_monthly[months[-1]],
            "stats": {
                "min": round(contrast_stats_values[0], 1),
                "max": round(contrast_stats_values[-1], 1),
                "mean": round(sum(contrast_stats_values) / len(contrast_stats_values), 1),
                "median": round(contrast_stats_values[len(contrast_stats_values) // 2], 1),
            },
            "episodes": contrast_episodes,
            "series": contrast_series,
        },
        "tracks": tracks,
        "backtest": backtest,
    }

    out_path = Path(args.out_json)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    print(
        f"已生成 {out_path}：{len(months)} 个月度点 "
        f"({months[0]} → {months[-1]})，{len(episodes)} 个危机极点，"
        f"当前原始 {current_score}（分位 {payload['current']['percentile']}%）"
    )
    print(
        f"对比度锚点 p{int(args.contrast_anchor_pct * 100)}={anchor_low:.1f} "
        f"最高={anchor_high:.1f} k={args.contrast_k}，当前 {contrast_monthly[months[-1]]}"
    )
    print(
        f"回测 raw       预警={raw_bt['pre_warning_count']}/{raw_bt['episodes_total']} "
        f"({raw_bt['pre_warning_detection']*100:.0f}%, CI [{raw_bt['pre_warning_ci']['low']*100:.0f}%,"
        f"{raw_bt['pre_warning_ci']['high']*100:.0f}%]) 事后={raw_bt['late_count']} "
        f"漏报={raw_bt['missed_count']} 含事后={raw_bt['any_detection']*100:.0f}% "
        f"提前={raw_bt['lead_months']} 噪声={raw_bt['noise']*100:.1f}% 阈值={raw_thr:.1f}"
    )
    print(
        f"回测 envelope  预警={env_bt['pre_warning_count']}/{env_bt['episodes_total']} "
        f"({env_bt['pre_warning_detection']*100:.0f}%) 事后={env_bt['late_count']} "
        f"漏报={env_bt['missed_count']} 含事后={env_bt['any_detection']*100:.0f}% "
        f"提前={env_bt['lead_months']} 噪声={env_bt['noise']*100:.1f}% 阈值={env_thr:.1f}"
    )
    if resonance:
        r = resonance["result"]
        print(
            f"回测 resonance 预警={r['pre_warning_count']}/{r['episodes_total']} "
            f"({r['pre_warning_detection']*100:.0f}%) 事后={r['late_count']} "
            f"漏报={r['missed_count']} 含事后={r['any_detection']*100:.0f}% "
            f"提前={r['lead_months']} 噪声={r['noise']*100:.1f}% 阈值 结构"
            f"{resonance['structural_threshold']}/触发{resonance['trigger_threshold']}"
        )
        print(
            f"当前双轨：结构 {structural[months[-1]]:.1f} / 触发 {trigger[months[-1]]:.1f} "
            f"→ 共振 {'YES' if tracks['resonance']['current'] else 'NO'}"
        )

    for name, wf in (("raw", raw_wf), ("envelope", env_wf), ("resonance", res_wf)):
        if not wf.get("available"):
            print(f"walk-forward {name:<9} 不可用：{wf.get('reason')}")
            continue
        oos = wf["out_of_sample"]
        stability = wf["stability"]
        if name == "resonance":
            spread = (
                f"结构 {stability['structural_min']}–{stability['structural_max']}"
                f"(σ{stability['structural_stdev']}) / 触发 {stability['trigger_min']}–"
                f"{stability['trigger_max']}(σ{stability['trigger_stdev']})"
            )
        else:
            spread = (
                f"阈值 {stability['min']}–{stability['max']}(σ{stability['stdev']}, "
                f"均值 {stability['mean']})"
            )
        print(
            f"walk-forward {name:<9} 预警={oos['pre_warning_count']}/{oos['episodes_total']} "
            f"({oos['pre_warning_detection']*100:.0f}%) 滞后={oos['late_count']} "
            f"漏报={oos['missed_count']} 噪声={oos['noise']*100:.1f}% {spread}"
        )

    if loo_raw["scored_episodes"]:
        ci = loo_raw["pre_warning_ci"]
        tr = loo_raw["threshold_range"]
        print(
            f"留一事件 CV    预警={loo_raw['pre_warning_detection']*100:.0f}% "
            f"CI [{ci['low']*100:.0f}%,{ci['high']*100:.0f}%] n={loo_raw['scored_episodes']} "
            f"阈值 {tr['min']}–{tr['max']}(σ{tr['stdev']})"
        )

    if args.report_dir:
        report_dir = Path(args.report_dir)
        report_dir.mkdir(parents=True, exist_ok=True)
        report_path = report_dir / f"{payload['as_of_date']}.md"
        report_path.write_text(
            render_report(payload, args), encoding="utf-8"
        )
        print(f"已写入报告 {report_path}")


if __name__ == "__main__":
    main()
