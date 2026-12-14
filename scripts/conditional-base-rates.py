#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Conditional base-rate card: what historically followed similar states.

Phase 3 of docs/roadmap/monitor-value-plan-20261214.md. Conditions the
current state on (structural_score quartile x trigger_score quartile) and
reports the HISTORICAL DISTRIBUTION of what followed:

  - d20/d60: change in overall_score 20/60 trading days later
    (median, P10/P90, share worsening)
  - escalation60: share of episodes whose posture at +60d was
    prepare/hedge/defend

Discipline: this is a base-rate distribution under a fixed state taxonomy,
never a point forecast. The quartile taxonomy is computed from the full
sample on purpose (a fixed descriptive taxonomy, not a PIT model input);
this is documented in the artifact and in the plan.

Held-out calibration sanity: buckets are estimated on dates < 2015 and the
escalation share is compared on 2015-2019 (reported, not used in the card).

Zero external dependencies (stdlib + sqlite3). Reads the live DB read-only.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path
from typing import Any

ESCALATION_POSTURES = {"prepare", "hedge", "defend"}
HORIZON_1 = 20
HORIZON_2 = 60
HOLDOUT_TRAIN_END = "2015-01-01"
HOLDOUT_VALIDATE_END = "2019-12-31"


def percentile(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int(round(p * (len(sorted_vals) - 1)))))
    return sorted_vals[idx]


def load_points(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    # 每日多行（多次运行）：按 as_of_date 去重，保留最后出现的行（字典序即 rowid 序）。
    latest: dict[str, tuple] = {}
    for r in conn.execute(
        "SELECT as_of_date, overall_score, structural_score, trigger_score, posture "
        "FROM analytics_historical_assessment_points ORDER BY as_of_date, rowid"
    ):
        latest[r[0]] = r
    return [
        {
            "date": d,
            "overall": float(v[1]),
            "structural": float(v[2]),
            "trigger": float(v[3]),
            "posture": v[4],
        }
        for d, v in sorted(latest.items())
    ]


def quartile_edges(values: list[float]) -> list[float]:
    s = sorted(values)
    return [percentile(s, 0.25), percentile(s, 0.5), percentile(s, 0.75)]


def bucket_of(structural: float, trigger: float, edges: tuple[list[float], list[float]]) -> int:
    se, te = edges

    def q(v: float, edges_list: list[float]) -> int:
        for i, e in enumerate(edges_list):
            if v <= e:
                return i
        return 3

    return q(structural, se) * 4 + q(trigger, te)


def summarize(points: list[dict[str, Any]], edges: tuple[list[float], list[float]]) -> dict[str, Any]:
    n = len(points)
    if n == 0:
        return {"n": 0}
    d20: list[float] = []
    d60: list[float] = []
    escalations = 0
    escalations_d60 = 0
    for i, p in enumerate(points):
        if i + HORIZON_1 < len(points):
            d20.append(points[i + HORIZON_1]["overall"] - p["overall"])
        if i + HORIZON_2 < len(points):
            d60.append(points[i + HORIZON_2]["overall"] - p["overall"])
            if points[i + HORIZON_2]["posture"] in ESCALATION_POSTURES:
                escalations_d60 += 1
        if p["posture"] in ESCALATION_POSTURES:
            escalations += 1
    d20s, d60s = sorted(d20), sorted(d60)

    def dist(vals: list[float]) -> dict[str, float]:
        if not vals:
            return {}
        return {
            "median": round(percentile(vals, 0.5), 2),
            "p10": round(percentile(vals, 0.1), 2),
            "p90": round(percentile(vals, 0.9), 2),
            "share_worsening": round(sum(1 for v in vals if v > 0) / len(vals), 3),
        }

    return {
        "n": n,
        "d20": dist(d20s),
        "d60": dist(d60s),
        "escalation_share_now": round(escalations / n, 3),
        "escalation_share_60d": round(escalations_d60 / len(d60), 3) if d60 else None,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--out-json", default="data/conditional-base-rates.json")
    args = parser.parse_args()

    db_path = Path(args.db)
    if not db_path.exists():
        print(f"db not found: {db_path}", file=sys.stderr)
        return 1

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    points = load_points(conn)
    conn.close()
    if len(points) < HORIZON_2 + 10:
        print("not enough assessment points", file=sys.stderr)
        return 1

    edges = (
        quartile_edges([p["structural"] for p in points]),
        quartile_edges([p["trigger"] for p in points]),
    )

    buckets: dict[int, list[dict[str, Any]]] = {}
    for p in points:
        buckets.setdefault(bucket_of(p["structural"], p["trigger"], edges), []).append(p)

    bucket_stats = {str(b): summarize(pts, edges) for b, pts in sorted(buckets.items())}

    # Held-out calibration sanity: train < 2015, validate 2015-2019.
    train = [p for p in points if p["date"] < HOLDOUT_TRAIN_END]
    validate = [p for p in points if HOLDOUT_TRAIN_END <= p["date"] <= HOLDOUT_VALIDATE_END]
    train_buckets: dict[int, list[dict[str, Any]]] = {}
    for p in train:
        train_buckets.setdefault(bucket_of(p["structural"], p["trigger"], edges), []).append(p)
    val_buckets: dict[int, list[dict[str, Any]]] = {}
    for p in validate:
        val_buckets.setdefault(bucket_of(p["structural"], p["trigger"], edges), []).append(p)
    holdout_diffs: list[float] = []
    for b, val_pts in val_buckets.items():
        train_stats = summarize(train_buckets.get(b, []), edges)
        val_stats = summarize(val_pts, edges)
        if train_stats.get("escalation_share_now") is not None and val_stats.get("n", 0) >= 30:
            holdout_diffs.append(
                abs(val_stats["escalation_share_now"] - train_stats["escalation_share_now"])
            )
    holdout_max_diff = round(max(holdout_diffs), 3) if holdout_diffs else None

    latest = points[-1]
    current_bucket = bucket_of(latest["structural"], latest["trigger"], edges)
    out = {
        "as_of": latest["date"],
        "generated_by": "scripts/conditional-base-rates.py",
        "discipline": (
            "条件基率是历史状态下的结果分布，不是点预测；分位分类表按全样本固定"
            "（描述性分类，非 PIT 模型输入）。"
        ),
        "condition": "structural_score x trigger_score 四分位（16 桶）",
        "edges": {"structural": edges[0], "trigger": edges[1]},
        "current": {
            "date": latest["date"],
            "structural": latest["structural"],
            "trigger": latest["trigger"],
            "posture": latest["posture"],
            "bucket": current_bucket,
            "distribution": bucket_stats.get(str(current_bucket)),
        },
        "buckets": bucket_stats,
        "holdout_check": {
            "train_end": HOLDOUT_TRAIN_END,
            "validate_end": HOLDOUT_VALIDATE_END,
            "max_abs_escalation_share_diff": holdout_max_diff,
            "buckets_compared": len(holdout_diffs),
        },
    }
    Path(args.out_json).write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"as_of={latest['date']} bucket={current_bucket} -> {args.out_json}")
    cur = out["current"]["distribution"] or {}
    print(f"d20={cur.get('d20')} d60={cur.get('d60')} esc60={cur.get('escalation_share_60d')}")
    print(f"holdout max diff={holdout_max_diff} over {len(holdout_diffs)} buckets")
    return 0


if __name__ == "__main__":
    sys.exit(main())