#!/usr/bin/env python3
"""急性通道（P2）：用「变化速度」类特征建独立的快速预警通道。

为什么单独做一条通道：
- 现有 overall/结构评分是「水平值」聚合，对慢累积型危机有效，对突发与政策转向型事件
  系统性滞后。2022 的 12 个月预备窗口里 Baa 3 月变化 ≤0bp、EFFR 3 月变化 ≤2bp、
  曲线在走陡 —— 融资与利差族全部「平静」；1990 窗口里则是 Baa +44bp、倒挂 16bp。
  两类事件需要的信息族不同，合成一个总分必然互相稀释。

口径（与 docs/roadmap/crisis-prediction-iteration-plan-20261213.md 第 P2 节一致）：
- 特征 = 速度/加速度，不是水平值（水平值已被 001/002 实验证伪）。
- 归一化 = 扩张窗口百分位（只用 t 及之前的数据，最少 36 个观测），杜绝前视。
- 合成 = 族内等权、族间等权；不足 4 个特征或不足 2 族 → 不可打分（不是 0 分）。
- 阈值 = 平静期噪声 ≤ 预算下最大化真预警（主指标），并同时报 walk-forward 与留一事件。

输出：data/acute-channel.json（只读展示 + 预警研究，不改 overall_score / posture）。
用法：python scripts/acute-channel.py [--db ...] [--out-json ...] [--report-dir ...]
"""

from __future__ import annotations

import argparse
import collections
import json
import sqlite3
import statistics
from datetime import datetime, timezone
from pathlib import Path

# 与 risk-curve.py 保持完全一致的事件窗口（改一处必须两处同改）。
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

DENSE_FROM = "1985-01"
MIN_OBS = 36  # 百分位归一化的最少历史观测
MIN_FEATURES = 4
MIN_FAMILIES = 2

# 预注册特征清单（#013），跑完不允许再加。
FEATURES: list[dict[str, object]] = [
    {
        "id": "effr_chg_3m",
        "label": "政策利率 3 月变化",
        "family": "funding",
        "family_label": "融资",
        "source": "us_liquidity_effr",
        "kind": "diff",
        "lag": 3,
        "scale": 100.0,
        "unit": "bp",
        "rationale": "紧缩速度而非利率水平：快加息压缩再融资空间",
    },
    {
        "id": "curve_inv",
        "label": "期限利差倒挂深度",
        "family": "funding",
        "family_label": "融资",
        "source": "us_rates_yield_curve_10y2y",
        "kind": "inversion",
        "scale": -1.0,
        "unit": "pp",
        "rationale": "倒挂本身是政策过紧的累积读数（取 -min(slope,0)）",
    },
    {
        "id": "nfci_chg_3m",
        "label": "金融条件 3 月收紧",
        "family": "funding",
        "family_label": "融资",
        "source": "us_liquidity_national_financial_conditions",
        "kind": "diff",
        "lag": 3,
        "scale": 1.0,
        "unit": "index",
        "rationale": "金融条件的收紧速度，快于水平值",
    },
    {
        "id": "baa_chg_3m",
        "label": "Baa 信用利差 3 月走阔",
        "family": "credit",
        "family_label": "信用",
        "source": "us_credit_baa_10y_spread",
        "kind": "diff",
        "lag": 3,
        "scale": 100.0,
        "unit": "bp",
        "rationale": "1986 起可用，是 1990 唯一在场的信用速度信号",
    },
    {
        "id": "hy_chg_3m",
        "label": "高收益 OAS 3 月走阔",
        "family": "credit",
        "family_label": "信用",
        "source": "us_credit_high_yield_oas",
        "kind": "diff",
        "lag": 3,
        "scale": 100.0,
        "unit": "bp",
        "rationale": "低评级融资管道压力，1996 起可用",
    },
    {
        "id": "vix_chg_1m",
        "label": "VIX 1 月跳升",
        "family": "market",
        "family_label": "市场",
        "source": "us_market_vix_close",
        "kind": "diff",
        "lag": 1,
        "scale": 1.0,
        "unit": "pt",
        "rationale": "波动的变化率，不是波动水平（水平已被 001 否证）",
    },
    {
        "id": "spy_dd",
        "label": "股指距 12 月高点回撤",
        "family": "market",
        "family_label": "市场",
        "source": "us_market_spy_close",
        "kind": "drawdown",
        "lookback": 12,
        "scale": 1.0,
        "unit": "%",
        "rationale": "趋势破坏的实时读数，1993 起可用",
    },
    {
        "id": "m2_yoy_decay",
        "label": "M2 增速距峰值回落",
        "family": "liquidity",
        "family_label": "流动性",
        "source": "us_liquidity_money_supply_m2",
        "kind": "decay",
        "lookback": 12,
        "scale": 1.0,
        "unit": "pp",
        "rationale": "流动性退潮速度：2022 预备窗口唯一极端量（回落 13.8pp）",
    },
]


# ---------------- 基础工具 ----------------


def month_shift(month: str, k: int) -> str:
    idx = int(month[:4]) * 12 + int(month[5:7]) - 1 + k
    return f"{idx // 12:04d}-{idx % 12 + 1:02d}"


def month_index(month: str) -> int:
    return int(month[:4]) * 12 + int(month[5:7]) - 1


def in_crisis(month: str) -> bool:
    return any(ep["start"] <= month <= ep["end"] for ep in CRISIS_EPISODES)


def load_monthly(conn: sqlite3.Connection, indicator_id: str) -> dict[str, float]:
    """日/周频 → 月度末值（月度序列直接取当月最后一个观测）。"""
    rows = conn.execute(
        "SELECT as_of_date, value FROM ts_indicator_observations "
        "WHERE indicator_id = ? AND value IS NOT NULL ORDER BY as_of_date",
        (indicator_id,),
    ).fetchall()
    bucket: dict[str, list[float]] = collections.defaultdict(list)
    for as_of_date, value in rows:
        bucket[as_of_date[:7]].append(float(value))
    return {month: values[-1] for month, values in bucket.items()}


def build_feature(monthly: dict[str, float], spec: dict[str, object]) -> dict[str, float]:
    """按预注册的变换生成"越高越紧张"的原始特征值。"""
    kind = str(spec["kind"])
    scale = float(spec.get("scale", 1.0))
    out: dict[str, float] = {}

    if kind in ("diff", "inversion"):
        lag = int(spec.get("lag", 0))
        for month in monthly:
            if kind == "inversion":
                out[month] = scale * min(monthly[month], 0.0)
                continue
            prev = month_shift(month, -lag)
            if prev in monthly:
                out[month] = (monthly[month] - monthly[prev]) * scale
        return out

    if kind == "drawdown":
        lookback = int(spec.get("lookback", 12))
        for month in monthly:
            hist = [monthly[month_shift(month, -k)] for k in range(0, lookback + 1) if month_shift(month, -k) in monthly]
            if len(hist) >= lookback // 2:
                peak = max(hist)
                if peak > 0:
                    out[month] = scale * 100.0 * (peak - monthly[month]) / peak
        return out

    if kind == "decay":
        # 同比增速距过去 lookback 月最高增速的下滑（pp）
        lookback = int(spec.get("lookback", 12))
        yoy: dict[str, float] = {}
        for month in monthly:
            prev = month_shift(month, -12)
            if prev in monthly and monthly[prev] > 0:
                yoy[month] = 100.0 * (monthly[month] / monthly[prev] - 1.0)
        for month in yoy:
            hist = [yoy[month_shift(month, -k)] for k in range(0, lookback + 1) if month_shift(month, -k) in yoy]
            if len(hist) >= lookback:
                out[month] = scale * (max(hist) - yoy[month])
        return out

    raise ValueError(f"未知特征变换: {kind}")


def expanding_percentile(series: dict[str, float], min_obs: int = MIN_OBS) -> dict[str, float]:
    """扩张窗口百分位（0-100）：t 月的排名只由 t 及之前的观测决定。"""
    months = sorted(series)
    past: list[float] = []
    ranks: dict[str, float] = {}
    for month in months:
        value = series[month]
        past.append(value)
        if len(past) >= min_obs:
            below = sum(1 for v in past if v < value)
            ranks[month] = round(100.0 * below / (len(past) - 1), 1) if len(past) > 1 else 0.0
    return ranks


def build_composite(
    rank_series: dict[str, dict[str, float]],
    specs: list[dict[str, object]],
    aggregation: str = "equal",
) -> tuple[dict[str, float], dict[str, dict[str, float]]]:
    """族内等权 → 族间聚合合成；返回 (综合分, 每月各特征百分位)。

    aggregation:
    - equal：族间等权（#013 预注册口径，要求各族共同紧张）
    - top2 ：只取最强的两族均值（#014 口径，急性压力常常只经单一管道传导）
    """
    by_month: dict[str, dict[str, float]] = collections.defaultdict(dict)
    for spec in specs:
        fid = str(spec["id"])
        for month, rank in rank_series.get(fid, {}).items():
            by_month[month][fid] = rank

    fam_of = {str(spec["id"]): str(spec["family"]) for spec in specs}
    composite: dict[str, float] = {}
    contributions: dict[str, dict[str, float]] = {}
    for month, values in by_month.items():
        families: dict[str, list[float]] = collections.defaultdict(list)
        for fid, rank in values.items():
            families[fam_of[fid]].append(rank)
        if len(values) < MIN_FEATURES or len(families) < MIN_FAMILIES:
            continue
        fam_means = [statistics.mean(v) for v in families.values()]
        if aggregation == "top2":
            fam_means = sorted(fam_means, reverse=True)[:2]
        elif aggregation != "equal":
            raise ValueError(f"未知聚合方式: {aggregation}")
        composite[month] = round(statistics.mean(fam_means), 1)
        contributions[month] = {fid: round(r, 1) for fid, r in sorted(values.items())}
    return composite, contributions


# ---------------- 回测（与 risk-curve.py 同一口径） ----------------


def wilson_interval(successes: int, total: int, z: float = 1.96) -> dict[str, float]:
    if total <= 0:
        return {"low": 0.0, "high": 1.0}
    p = successes / total
    denom = 1 + z * z / total
    centre = (p + z * z / (2 * total)) / denom
    half = z * ((p * (1 - p) / total + z * z / (4 * total * total)) ** 0.5) / denom
    return {"low": round(max(0.0, centre - half), 3), "high": round(min(1.0, centre + half), 3)}


def episode_hits(
    months: list[str], flags: dict[str, bool], episodes: list[dict[str, str]] | None = None
) -> list[dict[str, object]]:
    """逐事件判定：预警命中（start 前 12 月）/ 事后命中（start 起至 end+3）/ 漏报。"""
    details: list[dict[str, object]] = []
    for ep in episodes if episodes is not None else CRISIS_EPISODES:
        start, end = ep["start"], ep["end"]
        pre_from, pre_to = month_shift(start, -12), month_shift(start, -1)
        post_to = month_shift(end, 3)
        pre_hits = [m for m in months if pre_from <= m <= pre_to and flags.get(m)]
        post_hits = [m for m in months if start <= m <= post_to and flags.get(m)]
        if pre_hits:
            status, first, offset = "pre", pre_hits[0], month_index(start) - month_index(pre_hits[0])
        elif post_hits:
            status, first, offset = "late", post_hits[0], month_index(start) - month_index(post_hits[0])
        else:
            status, first, offset = "none", None, None
        details.append(
            {
                "label": ep["label"],
                "start": start,
                "end": end,
                "status": status,
                "first_alarm_month": first,
                "offset_months": offset,
            }
        )
    return details


def summarize_hits(details: list[dict[str, object]]) -> dict[str, object]:
    total = len(details)
    pre = [d for d in details if d["status"] == "pre"]
    late = [d for d in details if d["status"] == "late"]
    missed = [d for d in details if d["status"] == "none"]
    leads = sorted(int(d["offset_months"]) for d in pre)
    positive = [v for v in leads if v > 0]
    ci = wilson_interval(len(pre), total)
    return {
        "episodes_total": total,
        "pre_warning_count": len(pre),
        "late_count": len(late),
        "missed_count": len(missed),
        "pre_warning_detection": round(len(pre) / total, 3) if total else 0.0,
        "any_detection": round((len(pre) + len(late)) / total, 3) if total else 0.0,
        "pre_warning_ci": ci,
        "lead_months": round(statistics.mean(positive), 1) if positive else None,
        "lead_months_median": round(statistics.median(positive), 1) if positive else None,
        "episodes_detail": details,
    }


def calm_noise(months: list[str], flags: dict[str, bool]) -> float:
    calm = [m for m in months if not in_crisis(m)]
    if not calm:
        return 0.0
    return round(sum(1 for m in calm if flags.get(m)) / len(calm), 4)


def pick_threshold(
    months: list[str],
    series: dict[str, float],
    noise_budget: float,
    objective: str = "pre",
) -> tuple[float, dict[str, object]]:
    """噪声 ≤ 预算下最大化真预警（主指标），平局取噪声更低、阈值更低者。"""
    best: tuple[tuple[float, float, float], float, dict[str, object]] | None = None
    candidates = sorted({round(v, 1) for v in series.values()})
    for thr in candidates:
        flags = {m: series.get(m, -1.0) >= thr for m in months}
        result = summarize_hits(episode_hits(months, flags))
        noise = calm_noise(months, flags)
        if noise > noise_budget:
            continue
        key = (
            float(result["pre_warning_count"] if objective == "pre" else result["any_detection"]),
            -noise,
            -thr,
        )
        result["noise"] = noise
        result["threshold"] = thr
        if best is None or key > best[0]:
            best = (key, thr, result)
    if best is None:
        fallback = max(series.values())
        flags = {m: series.get(m, -1.0) >= fallback for m in months}
        result = summarize_hits(episode_hits(months, flags))
        result["noise"] = calm_noise(months, flags)
        result["threshold"] = round(fallback, 1)
        return round(fallback, 1), result
    return round(best[1], 1), best[2]


def walk_forward(
    months: list[str], series: dict[str, float], noise_budget: float, first_year: int = 1995
) -> dict[str, object]:
    """每年只用该年之前的数据选阈值，再给当年打标。"""
    years = sorted({int(m[:4]) for m in months if int(m[:4]) >= first_year})
    flags: dict[str, bool] = {}
    trail: list[dict[str, object]] = []
    for year in years:
        train = [m for m in months if int(m[:4]) < year and m >= DENSE_FROM]
        if len(train) < 60:
            continue
        train_series = {m: series[m] for m in train if m in series}
        thr, _ = pick_threshold(train, train_series, noise_budget)
        for m in months:
            if int(m[:4]) == year and m in series:
                flags[m] = series[m] >= thr
        trail.append({"year": year, "threshold": thr})
    if not trail:
        return {"available": False, "reason": "样本不足"}
    scored = [m for m in months if m in flags]
    # 只评价"整个预备窗口都落在样本外评估期内"的事件，否则早期事件会被算成漏报
    first_scored = min(scored)
    episodes = [ep for ep in CRISIS_EPISODES if month_shift(ep["start"], -12) >= first_scored]
    result = summarize_hits(episode_hits(scored, flags, episodes))
    result["noise"] = calm_noise(scored, flags)
    thresholds = [t["threshold"] for t in trail]
    return {
        "available": True,
        "method": "expanding_window_threshold",
        "first_eval_year": first_year,
        "thresholds": trail,
        "stability": {
            "mean": round(statistics.mean(thresholds), 1),
            "stdev": round(statistics.pstdev(thresholds), 2),
            "min": min(thresholds),
            "max": max(thresholds),
        },
        "out_of_sample": result,
    }


def leave_one_out(months: list[str], series: dict[str, float], noise_budget: float) -> dict[str, object]:
    """每次剔除一个事件（含前 12 月 / 后 3 月）重选阈值，再看该事件能否被预警。"""
    rows: list[dict[str, object]] = []
    thresholds: list[float] = []
    for ep in CRISIS_EPISODES:
        pre_from, pre_to = month_shift(ep["start"], -12), month_shift(ep["start"], -1)
        post_to = month_shift(ep["end"], 3)
        train = [m for m in months if not (pre_from <= m <= post_to)]
        train_series = {m: series[m] for m in train if m in series}
        if len(train) < 60:
            continue
        thr, _ = pick_threshold(train, train_series, noise_budget)
        thresholds.append(thr)
        flags = {m: m in series and series[m] >= thr for m in months}
        detail = episode_hits(months, flags, [ep])[0]
        detail["threshold_from_rest"] = thr
        rows.append(detail)
    if not rows:
        return {"available": False, "reason": "样本不足"}
    summary = summarize_hits(rows)
    summary["available"] = True
    summary["threshold_range"] = {
        "min": min(thresholds),
        "max": max(thresholds),
        "stdev": round(statistics.pstdev(thresholds), 2),
    }
    summary["scored_episodes"] = len(rows)
    summary["episodes"] = rows
    return summary


# ---------------- 输出 ----------------


def efficiency_frontier(
    months: list[str], series: dict[str, float], noise_budget: float
) -> list[dict[str, object]]:
    """误报预算 vs 真预警的效率前沿：每个可达预警数只保留噪声最低的阈值。

    目的：把「想多抓一个事件要付多少误报」量化出来，避免在阈值上反复试探。
    """
    best: dict[int, dict[str, object]] = {}
    for thr in sorted({round(v, 1) for v in series.values()}):
        flags = {m: series.get(m, -1.0) >= thr for m in months}
        detail = episode_hits(months, flags)
        pre = [d for d in detail if d["status"] == "pre"]
        if not pre:
            continue
        noise = calm_noise(months, flags)
        count = len(pre)
        if count not in best or noise < float(best[count]["noise"]):
            best[count] = {
                "pre_warning_count": count,
                "noise": noise,
                "threshold": thr,
                "within_budget": noise <= noise_budget,
                "events": [d["label"] for d in pre],
                "min_lead_months": min(int(d["offset_months"]) for d in pre),
            }
    return [best[k] for k in sorted(best)]


def dual_channel(
    months: list[str],
    acute: dict[str, float],
    acute_thr: float,
    structural: dict[str, float],
    structural_thr: float,
) -> dict[str, object]:
    """两条通道各自越阈 + 并集（任一越阈）的逐事件对比。"""
    common = [m for m in months if m in structural or m in acute]
    acute_flags = {m: acute.get(m, -1.0) >= acute_thr for m in common}
    struct_flags = {m: structural.get(m, -1.0) >= structural_thr for m in common}
    union_flags = {m: acute_flags[m] or struct_flags[m] for m in common}

    rows: list[dict[str, object]] = []
    acute_detail = {d["label"]: d for d in episode_hits(common, acute_flags)}
    struct_detail = {d["label"]: d for d in episode_hits(common, struct_flags)}
    union_detail = {d["label"]: d for d in episode_hits(common, union_flags)}
    for ep in CRISIS_EPISODES:
        label = ep["label"]
        rows.append(
            {
                "label": label,
                "structural": {
                    "status": struct_detail[label]["status"],
                    "first_alarm_month": struct_detail[label]["first_alarm_month"],
                    "offset_months": struct_detail[label]["offset_months"],
                },
                "acute": {
                    "status": acute_detail[label]["status"],
                    "first_alarm_month": acute_detail[label]["first_alarm_month"],
                    "offset_months": acute_detail[label]["offset_months"],
                },
                "union": {
                    "status": union_detail[label]["status"],
                    "first_alarm_month": union_detail[label]["first_alarm_month"],
                    "offset_months": union_detail[label]["offset_months"],
                },
            }
        )

    def pack(detail: list[dict[str, object]], flags: dict[str, bool]) -> dict[str, object]:
        summary = summarize_hits(detail)
        summary["noise"] = calm_noise(common, flags)
        return summary

    return {
        "criteria": {
            "union": "两条通道任一越阈即报警（取先到者）",
            "note": "并集噪声 = 两条通道错误月份的并集，通常高于单通道，必须单独核算预算",
        },
        "thresholds": {"structural": structural_thr, "acute": acute_thr},
        "structural": pack(list(struct_detail.values()), struct_flags),
        "acute": pack(list(acute_detail.values()), acute_flags),
        "union": pack(list(union_detail.values()), union_flags),
        "episodes": rows,
    }


def render_report(payload: dict[str, object]) -> str:
    bt = payload["backtest"]["acute"]
    wf = payload["backtest"]["walk_forward"]
    loo = payload["backtest"]["leave_one_out"]
    lines = [
        f"# 急性通道回测 — {payload['as_of_date']}",
        "",
        f"- 样本窗口：{payload['stats']['first_month']} → {payload['stats']['last_month']}"
        f"（{payload['stats']['scored_months']} 个可打分月）",
        f"- 噪声预算：{payload['calibration']['noise_budget']:.1%}",
        f"- 阈值：{bt['threshold']}（扩张窗口百分位合成的综合分，0-100）",
        "",
        "## 主指标",
        "",
        "| 口径 | 真预警 | 事后 | 漏报 | 噪声 | 提前期中位数 |",
        "|---|---|---|---|---|---|",
        f"| 急性通道 | {bt['pre_warning_count']}/{bt['episodes_total']}"
        f"（CI {bt['pre_warning_ci']['low']:.0%}–{bt['pre_warning_ci']['high']:.0%}）"
        f" | {bt['late_count']} | {bt['missed_count']} | {bt['noise']:.1%}"
        f" | {bt['lead_months_median']} |",
    ]
    if wf.get("available"):
        oos = wf["out_of_sample"]
        lines.append(
            f"| walk-forward（{wf['first_eval_year']} 起） | {oos['pre_warning_count']}/{oos['episodes_total']}"
            f" | {oos['late_count']} | {oos['missed_count']} | {oos['noise']:.1%}"
            f" | {oos['lead_months_median']} |"
        )
    if loo.get("available"):
        lines.append(
            f"| 留一事件 | {loo['pre_warning_count']}/{loo['scored_episodes']}"
            f"（CI {loo['pre_warning_ci']['low']:.0%}–{loo['pre_warning_ci']['high']:.0%}）"
            f" | {loo['late_count']} | {loo['missed_count']} | — | {loo['lead_months_median']} |"
        )
    lines += ["", "## 逐事件", "", "| 事件 | 状态 | 首次报警 | 距起点(月) |", "|---|---|---|---|"]
    status_cn = {"pre": "预警", "late": "事后", "none": "漏报"}
    for d in bt["episodes_detail"]:
        lines.append(
            f"| {d['label']} | {status_cn[d['status']]} | {d['first_alarm_month'] or '—'}"
            f" | {d['offset_months'] if d['offset_months'] is not None else '—'} |"
        )
    lines += [
        "",
        "## 效率前沿（多抓一个事件要付多少误报）",
        "",
        "| 真预警 | 所需噪声 | 阈值 | 预算 | 覆盖事件 |",
        "|---|---|---|---|---|",
    ]
    for point in payload["backtest"]["efficiency_frontier"]:
        lines.append(
            f"| {point['pre_warning_count']}/9 | {point['noise']:.1%} | {point['threshold']}"
            f" | {'预算内' if point['within_budget'] else '超预算'} | {'、'.join(point['events'])} |"
        )
    dual = payload.get("dual")
    if dual:
        lines += [
            "",
            "## 双通道对比",
            "",
            f"- 慢通道：{dual['slow_channel']['label']}（阈值 {dual['slow_channel']['threshold']}）",
            f"- 快通道：急性通道（阈值 {dual['thresholds']['acute']}）",
            "",
            "| 通道 | 真预警 | 事后 | 漏报 | 噪声 |",
            "|---|---|---|---|---|",
        ]
        for key, label in (("structural", "结构（慢）"), ("acute", "急性（快）"), ("union", "并集")):
            row = dual[key]
            lines.append(
                f"| {label} | {row['pre_warning_count']}/{row['episodes_total']}"
                f" | {row['late_count']} | {row['missed_count']} | {row['noise']:.1%} |"
            )
        lines += ["", "| 事件 | 结构（慢） | 急性（快） | 并集 |", "|---|---|---|---|"]
        for row in dual["episodes"]:
            cells = []
            for key in ("structural", "acute", "union"):
                side = row[key]
                if side["status"] == "none" or side["offset_months"] is None:
                    cells.append("漏报")
                elif side["offset_months"] > 0:
                    cells.append(f"提前 {side['offset_months']} 月")
                else:
                    cells.append(f"滞后 {abs(side['offset_months'])} 月")
            lines.append(f"| {row['label']} | {cells[0]} | {cells[1]} | {cells[2]} |")
    lines += [
        "",
        "## 特征与当前读数",
        "",
        "| 特征 | 族 | 当前百分位 | 最后有值月 | 说明 |",
        "|---|---|---|---|---|",
    ]
    for f in payload["features"]:
        percentile = "—" if f["current_percentile"] is None else f["current_percentile"]
        lines.append(
            f"| {f['label']} | {f['family_label']} | {percentile} | {f['last_value_month']}"
            f" | {f['rationale']} |"
        )
    lines.append("")
    lines.append(
        "> 当前百分位为「—」表示该指标最新值滞后于评估月（如 M2 月度值滞后两个月），"
        "合成时按可用特征做掩码均值，不以 0 代替。"
    )
    lines += [
        "",
        "> 口径：真预警 = 危机起点前 12 个月内至少报警一次；事后命中不计入预警能力。",
        "> 本通道只读展示，不参与 overall_score / posture 判定。",
    ]
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--out-json", default="data/acute-channel.json")
    parser.add_argument("--noise-budget", type=float, default=0.025)
    parser.add_argument(
        "--aggregation",
        choices=["equal", "top2"],
        default="equal",
        help="族间聚合方式：equal=等权（#013 预注册口径），top2=只取最强的两族（#014）",
    )
    parser.add_argument(
        "--structural-from",
        default="data/risk-curve.json",
        help="可选：从 risk-curve.json 读取慢通道序列做并集对比；留空则跳过",
    )
    parser.add_argument("--report-dir", default="")
    args = parser.parse_args()

    conn = sqlite3.connect(args.db)

    raw_series: dict[str, dict[str, float]] = {}
    rank_series: dict[str, dict[str, float]] = {}
    feature_meta: list[dict[str, object]] = []
    for spec in FEATURES:
        monthly = load_monthly(conn, str(spec["source"]))
        if not monthly:
            raise SystemExit(f"指标无观测：{spec['source']}（{spec['id']}）")
        raw = build_feature(monthly, spec)
        raw_series[str(spec["id"])] = raw
        rank_series[str(spec["id"])] = expanding_percentile(raw)
        months = sorted(rank_series[str(spec["id"])])
        feature_meta.append(
            {
                "id": spec["id"],
                "label": spec["label"],
                "family": spec["family"],
                "family_label": spec["family_label"],
                "unit": spec["unit"],
                "source": spec["source"],
                "rationale": spec["rationale"],
                "first_rank_month": months[0] if months else None,
                "last_value_month": sorted(raw)[-1] if raw else None,
                "observations": len(raw),
            }
        )

    composite, contributions = build_composite(rank_series, FEATURES, args.aggregation)
    months = sorted(m for m in composite if m >= DENSE_FROM)
    series = {m: composite[m] for m in months}

    bt_thr, bt = pick_threshold(months, series, args.noise_budget)
    wf = walk_forward(months, series, args.noise_budget)
    loo = leave_one_out(months, series, args.noise_budget)
    frontier = efficiency_frontier(months, series, args.noise_budget)

    dual = None
    if args.structural_from:
        slow_path = Path(args.structural_from)
        if slow_path.exists():
            slow_payload = json.loads(slow_path.read_text(encoding="utf-8"))
            slow_series = {x["month"]: x["score"] for x in slow_payload["series"]}
            slow_thr = slow_payload["backtest"]["raw"]["threshold"]
            dual = dual_channel(months, series, bt_thr, slow_series, slow_thr)
            dual["slow_channel"] = {
                "label": "结构 / 慢通道（overall 月均分）",
                "source": str(slow_path),
                "threshold": slow_thr,
            }

    last_month = months[-1]
    for meta in feature_meta:
        ranks = rank_series[str(meta["id"])]
        meta["current_percentile"] = ranks.get(last_month)
        meta["current_value"] = round(raw_series[str(meta["id"])].get(last_month, 0.0), 2)

    families: dict[str, list[float]] = collections.defaultdict(list)
    for meta in feature_meta:
        fam = str(meta["family"])
        value = meta["current_percentile"]
        if value is not None:
            families[fam].append(float(value))
    family_now = {f: round(statistics.mean(v), 1) for f, v in families.items()}

    payload = {
        "available": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "as_of_date": last_month,
        "source": "ts_indicator_observations",
        "method": f"expanding_percentile_of_velocity_features_then_family_{args.aggregation}",
        "decision_role": "display_only",
        "note": (
            "急性通道用速度/加速度类特征（不是水平值）追踪突发与政策转向型压力，"
            "与结构通道互补；只用于展示与预警研究，不参与 overall_score / posture 判定。"
        ),
        "calibration": {
            "noise_budget": args.noise_budget,
            "threshold_objective": "pre_warning_detection",
            "normalization": "expanding_percentile_min_obs_36",
            "min_features": MIN_FEATURES,
            "min_families": MIN_FAMILIES,
            "aggregation": args.aggregation,
            "window": f"{DENSE_FROM}..{last_month}",
            "noise_definition": "平静期月份被标记的比例",
        },
        "stats": {
            "scored_months": len(months),
            "first_month": months[0],
            "last_month": last_month,
            "min": round(min(series.values()), 1),
            "max": round(max(series.values()), 1),
            "median": round(statistics.median(list(series.values())), 1),
        },
        "current": {
            "as_of_date": last_month,
            "score": series[last_month],
            "threshold": bt_thr,
            "triggered": series[last_month] >= bt_thr,
            "family_percentiles": family_now,
            "contributions": contributions.get(last_month, {}),
        },
        "features": feature_meta,
        "series": [{"month": m, "score": series[m]} for m in months],
        "backtest": {
            "criteria": {
                "pre_warning_detection": "危机起点前 12 个月内（[start-12, start-1]）至少报警一次 = 真预警",
                "late_detection": "仅危机起点之后（[start, end+3]）才首次报警 = 事后确认",
                "noise": "平静期月份被标记的比例，预算 2.5%",
                "threshold_objective": "噪声 ≤ 预算下最大化真预警（与结构通道的 any_detection 口径不同，故两者不可直接横比）",
            },
            "acute": {"definition": "急性综合分 ≥ 阈值", "threshold": bt_thr, **bt},
            "efficiency_frontier": frontier,
            "walk_forward": wf,
            "leave_one_out": loo,
        },
        "dual": dual,
    }

    out_path = Path(args.out_json)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    print(
        f"急性通道：{len(months)} 个月（{months[0]} → {last_month}）阈值 {bt_thr} 当前 {series[last_month]}"
    )
    print(
        f"  全样本 真预警={bt['pre_warning_count']}/{bt['episodes_total']}"
        f"（{bt['pre_warning_detection']*100:.0f}%, CI {bt['pre_warning_ci']['low']*100:.0f}-"
        f"{bt['pre_warning_ci']['high']*100:.0f}%） 事后={bt['late_count']} 漏报={bt['missed_count']}"
        f" 噪声={bt['noise']*100:.1f}% 提前中位数={bt['lead_months_median']}"
    )
    for d in bt["episodes_detail"]:
        print(f"    {d['label']:<16} {d['status']:<5} first={d['first_alarm_month']} offset={d['offset_months']}")
    if wf.get("available"):
        oos = wf["out_of_sample"]
        print(
            f"  walk-forward 真预警={oos['pre_warning_count']}/{oos['episodes_total']}"
            f" 噪声={oos['noise']*100:.1f}% 阈值 {wf['stability']['min']}-{wf['stability']['max']}"
            f"(σ{wf['stability']['stdev']})"
        )
    if loo.get("available"):
        print(
            f"  留一事件 真预警={loo['pre_warning_count']}/{loo['scored_episodes']}"
            f"（CI {loo['pre_warning_ci']['low']*100:.0f}-{loo['pre_warning_ci']['high']*100:.0f}%）"
        )

    print("  效率前沿（真预警数 → 所需噪声）：")
    for point in frontier:
        flag = "预算内" if point["within_budget"] else "超预算"
        print(
            f"    {point['pre_warning_count']}/9  噪声 {point['noise']*100:.1f}%  "
            f"阈值 {point['threshold']}  {flag}  {len(point['events'])} 个事件"
        )
    if dual:
        print(
            f"  并集：真预警={dual['union']['pre_warning_count']}/9 "
            f"噪声={dual['union']['noise']*100:.1f}%"
        )

    if args.report_dir:
        report_dir = Path(args.report_dir)
        report_dir.mkdir(parents=True, exist_ok=True)
        (report_dir / f"{last_month}.md").write_text(render_report(payload), encoding="utf-8")
        print(f"已写入报告 {report_dir / (last_month + '.md')}")


if __name__ == "__main__":
    main()
