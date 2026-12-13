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


def build_backtest(months: list[str], envelope: dict[str, float]):
    """构造回测器：给定报警标志，返回检测率 / 提前量 / 平静期噪声 / 峰值区间。"""

    def evaluate(flags: dict[str, bool]) -> dict[str, object]:
        detected = 0
        leads: list[int] = []
        for ep in CRISIS_EPISODES:
            start, end = ep["start"], ep["end"]
            window = [m for m in months if month_shift(start, -12) <= m <= month_shift(end, 3)]
            hit = [m for m in window if flags.get(m)]
            if hit:
                detected += 1
                start_idx = int(start[:4]) * 12 + int(start[5:7]) - 1
                hit_idx = int(hit[0][:4]) * 12 + int(hit[0][5:7]) - 1
                leads.append(start_idx - hit_idx)
        calm = [m for m in months if not in_crisis(m)]
        noise = sum(1 for m in calm if flags.get(m)) / len(calm) if calm else 0.0
        peaks = [
            max(envelope[m] for m in months if ep["start"] <= m <= ep["end"])
            for ep in CRISIS_EPISODES
            if any(ep["start"] <= m <= ep["end"] for m in months)
        ]
        return {
            "detection": round(detected / len(CRISIS_EPISODES), 2),
            "lead_months": round(statistics.mean(leads), 1) if leads else None,
            "noise": round(noise, 3),
            "crisis_peak_min": round(min(peaks), 1) if peaks else None,
            "crisis_peak_max": round(max(peaks), 1) if peaks else None,
        }

    return evaluate


def pick_threshold(series: dict[str, float], evaluate, noise_budget: float):
    """在平静期噪声不超过预算的前提下，取检测率最高的阈值（即满足预算的最低阈值）。"""
    for thr in sorted(set(series.values())):
        result = evaluate({m: v >= thr for m, v in series.items()})
        if result["noise"] <= noise_budget:
            return thr, result
    thr = max(series.values())
    return thr, evaluate({m: v >= thr for m, v in series.items()})


def pick_resonance(
    months: list[str],
    structural: dict[str, float],
    trigger: dict[str, float],
    evaluate,
    noise_budget: float,
):
    """网格搜索双轨阈值：结构 p55-p85 × 触发 p55-p80。

    在噪声不超过预算的组合里，优先检测率最高，其次噪声最低。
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
            if best is None or (result["detection"], -result["noise"]) > (
                best["result"]["detection"],
                -best["result"]["noise"],
            ):
                best = {
                    "result": result,
                    "structural_threshold": round(s_thr, 1),
                    "trigger_threshold": round(t_thr, 1),
                    "structural_percentile": s_pct,
                    "trigger_percentile": t_pct,
                }
    return best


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
            "detect_window_months": [-12, 3],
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
            "detection": "危机窗口 [start-12, start+3] 内至少报警一次",
            "lead_months": "首次报警距危机窗口起点的月数（正为提前）",
            "noise": "平静期月份被标记的比例（越低越干净）",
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
                    "detection": 0.0,
                    "lead_months": None,
                    "noise": 1.0,
                    "crisis_peak_min": None,
                    "crisis_peak_max": None,
                }
            ),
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
        f"回测 raw       检测={raw_bt['detection']*100:.0f}% 提前={raw_bt['lead_months']} "
        f"噪声={raw_bt['noise']*100:.1f}% 阈值={raw_thr:.1f}"
    )
    print(
        f"回测 envelope  检测={env_bt['detection']*100:.0f}% 提前={env_bt['lead_months']} "
        f"噪声={env_bt['noise']*100:.1f}% 阈值={env_thr:.1f}"
    )
    if resonance:
        r = resonance["result"]
        print(
            f"回测 resonance 检测={r['detection']*100:.0f}% 提前={r['lead_months']} "
            f"噪声={r['noise']*100:.1f}% 阈值 结构{resonance['structural_threshold']}"
            f"/触发{resonance['trigger_threshold']}"
        )
        print(
            f"当前双轨：结构 {structural[months[-1]]:.1f} / 触发 {trigger[months[-1]]:.1f} "
            f"→ 共振 {'YES' if tracks['resonance']['current'] else 'NO'}"
        )


if __name__ == "__main__":
    main()
