#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Stress breadth monitor: per-channel state + dwell + historical breadth distribution.

Phase 2 of docs/roadmap/monitor-value-plan-20261214.md. Reuses the six
resonance checks from scripts/daily-summary.py (same thresholds), adds:
  - per-channel historical percentile and consecutive dwell days in the
    absolute stress zone,
  - a monthly breadth count walk (1990-present, no lookahead: only
    observations with as_of_date <= month end are used),
  - current breadth vs the historical distribution (months at-or-above,
    peak episodes).

Discipline: breadth is a count of historical states, never a forecast.
Zero external dependencies (stdlib + sqlite3). Reads the live DB read-only.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import Any

# (indicator_id, rule) — thresholds mirror daily-summary.py resonance checks.
# kind="level": absolute stress zone, dwell days are meaningful.
# kind="marginal": 20d change rule, no dwell.
CHANNELS: list[dict[str, Any]] = [
    {
        "id": "vix",
        "label": "VIX",
        "indicator": "us_market_vix_close",
        "kind": "level",
        "rule": "value >= 25 or chg20 >= 3",
        "level_threshold": 25.0,
        "marginal_delta": 3.0,
    },
    {
        "id": "hy_oas",
        "label": "信用利差（HY OAS）",
        "indicator": "us_credit_high_yield_oas",
        "kind": "level",
        "rule": "value >= 5.0 or chg20 >= 0.5",
        "level_threshold": 5.0,
        "marginal_delta": 0.5,
    },
    {
        "id": "usdjpy",
        "label": "USDJPY",
        "indicator": "us_external_usdjpy_level",
        "kind": "level",
        "rule": "value >= 160",
        "level_threshold": 160.0,
        "marginal_delta": None,
    },
    {
        "id": "nfci",
        "label": "金融条件（NFCI 20d 变化）",
        "indicator": "us_liquidity_national_financial_conditions",
        "kind": "marginal",
        "rule": "chg20 >= 0.3",
        "level_threshold": None,
        "marginal_delta": 0.3,
    },
    {
        "id": "stlfsi",
        "label": "金融压力指数（STLFSI 20d 变化）",
        "indicator": "us_liquidity_financial_stress_stl",
        "kind": "marginal",
        "rule": "chg20 >= 0.3",
        "level_threshold": None,
        "marginal_delta": 0.3,
    },
    {
        "id": "kbe_spy",
        "label": "银行股相对收益（KBE−SPY 20d）",
        "indicator": "us_market_kbe_close",
        "kind": "marginal",
        "rule": "ret20(kbe) - ret20(spy) <= -8",
        "level_threshold": None,
        "marginal_delta": None,
        "pair_with": "us_market_spy_close",
    },
]

BREADTH_START = "1990-01-01"


def load_series(conn: sqlite3.Connection, indicator_id: str) -> list[tuple[str, float]]:
    rows = conn.execute(
        "SELECT as_of_date, value FROM ts_indicator_observations "
        "WHERE indicator_id=? AND value IS NOT NULL ORDER BY as_of_date",
        (indicator_id,),
    ).fetchall()
    return [(r[0], float(r[1])) for r in rows]


def chg_at(series: list[tuple[str, float]], idx: int, window: int = 20) -> float | None:
    if idx - window < 0:
        return None
    return series[idx][1] - series[idx - window][1]


def ret20_at(series: list[tuple[str, float]], idx: int, window: int = 20) -> float | None:
    if idx - window < 0:
        return None
    base = series[idx - window][1]
    if base == 0:
        return None
    return (series[idx][1] / base - 1.0) * 100.0


def percentile_rank(sorted_vals: list[float], value: float) -> float:
    if not sorted_vals:
        return 0.0
    lo = 0
    hi = len(sorted_vals)
    while lo < hi:
        mid = (lo + hi) // 2
        if sorted_vals[mid] < value:
            lo = mid + 1
        else:
            hi = mid
    return round(lo / len(sorted_vals) * 100.0, 1)


def channel_state(
    channel: dict[str, Any],
    series_map: dict[str, list[tuple[str, float]]],
    idx: int,
) -> dict[str, Any]:
    series = series_map[channel["indicator"]]
    if idx < 0 or idx >= len(series):
        return {"id": channel["id"], "label": channel["label"], "available": False}
    value = series[idx][1]
    chg20 = chg_at(series, idx)
    in_zone = False
    detail: dict[str, Any] = {"value": round(value, 4), "chg20": chg20}

    if channel.get("pair_with"):
        pair_series = series_map[channel["pair_with"]]
        if idx < len(pair_series):
            spread = None
            r1, r2 = ret20_at(series, idx), ret20_at(pair_series, idx)
            if r1 is not None and r2 is not None:
                spread = r1 - r2
            detail["ret20_spread"] = round(spread, 2) if spread is not None else None
            in_zone = spread is not None and spread <= -8.0
    else:
        if channel.get("level_threshold") is not None and value >= channel["level_threshold"]:
            in_zone = True
        if channel.get("marginal_delta") is not None and chg20 is not None:
            in_zone = in_zone or chg20 >= channel["marginal_delta"]

    hist = sorted(v for _, v in series[: idx + 1])
    detail["pct_rank"] = percentile_rank(hist[:-1], value) if len(hist) > 1 else None
    detail["in_stress_zone"] = in_zone

    # Dwell: consecutive observations in the absolute level zone up to idx.
    dwell = 0
    if channel.get("level_threshold") is not None:
        thr = channel["level_threshold"]
        for j in range(idx, -1, -1):
            if series[j][1] >= thr:
                dwell += 1
            else:
                break
    detail["dwell_days"] = dwell
    return {"id": channel["id"], "label": channel["label"], "available": True, **detail}


def breadth_at_date(
    series_map: dict[str, list[tuple[str, float]]], as_of: str
) -> tuple[int, list[str]]:
    """Breadth at a date: count channels whose rule holds using data <= as_of."""
    idx_map = {
        iid: max((i for i, (d, _) in enumerate(s) if d <= as_of), default=-1)
        for iid, s in series_map.items()
    }
    count = 0
    labels: list[str] = []
    for channel in CHANNELS:
        idx = idx_map.get(channel["indicator"], -1)
        state = channel_state(channel, series_map, idx)
        if state.get("in_stress_zone"):
            count += 1
            labels.append(channel["label"])
    return count, labels


def month_ends(start: str, end: str) -> list[str]:
    out: list[str] = []
    y, m = int(start[:4]), int(start[5:7])
    ey, em = int(end[:4]), int(end[5:7])
    while (y, m) <= (ey, em):
        nm_y, nm_m = (y + 1, 1) if m == 12 else (y, m + 1)
        # last day of month
        if m == 12:
            last = f"{y}-12-31"
        else:
            nxt = date(nm_y, nm_m, 1)
            last = (nxt - timedelta(days=1)).isoformat()
        out.append(min(last, end))
        y, m = nm_y, nm_m
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--out-json", default="data/stress-breadth.json")
    args = parser.parse_args()

    db_path = Path(args.db)
    if not db_path.exists():
        print(f"db not found: {db_path}", file=sys.stderr)
        return 1

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    series_map = {c["indicator"]: load_series(conn, c["indicator"]) for c in CHANNELS}
    for c in CHANNELS:
        if c.get("pair_with"):
            series_map.setdefault(c["pair_with"], load_series(conn, c["pair_with"]))
    latest_date = conn.execute("SELECT MAX(as_of_date) FROM ts_indicator_observations").fetchone()[0]
    conn.close()

    channels_now = []
    for c in CHANNELS:
        series = series_map[c["indicator"]]
        idx = max((i for i, (d, _) in enumerate(series) if d <= latest_date), default=-1)
        channels_now.append(channel_state(c, series_map, idx))
    breadth_now = sum(1 for c in channels_now if c.get("in_stress_zone"))

    months = month_ends(BREADTH_START, latest_date)
    history: list[dict[str, Any]] = []
    for m in months:
        count, labels = breadth_at_date(series_map, m)
        history.append({"month": m[:7], "breadth": count, "labels": labels})

    counts = [h["breadth"] for h in history]
    mean = sum(counts) / len(counts) if counts else 0.0
    months_at_or_above = sum(1 for c in counts if c >= breadth_now)
    peak_months = sorted(history, key=lambda h: (-h["breadth"], h["month"]))[:12]

    out = {
        "as_of": latest_date,
        "generated_by": "scripts/stress-breadth.py",
        "discipline": "广度是历史状态计数，不是预测；不承诺任何时点。",
        "channels": channels_now,
        "breadth_now": breadth_now,
        "breadth_total": len(CHANNELS),
        "history": {
            "method": "monthly month-end snapshot, no lookahead (as_of_date <= month end)",
            "start": BREADTH_START,
            "months": len(history),
            "mean": round(mean, 3),
            "months_at_or_above_current": months_at_or_above,
            "share_at_or_above_current": round(months_at_or_above / len(counts), 4) if counts else None,
            "peak_episodes": peak_months,
            "series": history,
        },
    }
    Path(args.out_json).write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"as_of={latest_date} breadth={breadth_now}/{len(CHANNELS)} -> {args.out_json}")
    print(f"months={len(history)} mean={mean:.2f} share_at_or_above={months_at_or_above}/{len(counts)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())