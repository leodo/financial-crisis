#!/usr/bin/env python3
"""Export SEC/GDELT event evidence for FP episode adjudication windows.

This is a read-only research utility. It queries local SQLite observations and
alerts for episode evidence windows and writes generic event CSVs that can be
passed to formal-fp-episode-evidence-pack.mjs via --event-csv.
"""

from __future__ import annotations

import argparse
import csv
import json
import sqlite3
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Iterable


DEFAULT_SQLITE_PATH = "data/fc-local.sqlite"
DEFAULT_OUTPUT_DIR = "artifacts/research/leadtime-audit/episode-events"
DEFAULT_INDICATORS = [
    "us_event_bank_8k_count",
    "us_event_risk_keyword_count",
    "us_banking_filing_stress_count",
    "us_event_official_filing_severity",
    "global_news_financial_stress_count",
]

EVENT_FIELDNAMES = [
    "as_of_date",
    "indicator_id",
    "value",
    "source_id",
    "dataset_id",
    "event_kind",
    "unit",
    "quality_score",
    "scope",
    "event_type",
    "level",
    "score",
    "trigger_reason",
    "related_indicators_json",
    "window_cluster_ids",
]

WINDOW_FIELDNAMES = [
    "cluster_id",
    "start_date",
    "end_date",
    "evidence_window_start",
    "evidence_window_end",
    "observation_event_rows",
    "alert_event_rows",
    "total_event_rows",
    "event_indicators",
]


@dataclass(frozen=True)
class Window:
    cluster_id: str
    start_date: date
    end_date: date
    evidence_start: date
    evidence_end: date


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Export read-only SEC/GDELT event evidence for FP episode review windows."
    )
    parser.add_argument("--adjudication-csv", required=True)
    parser.add_argument("--sqlite-path", default=DEFAULT_SQLITE_PATH)
    parser.add_argument("--output-dir", default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--lookback-days", type=int, default=30)
    parser.add_argument("--lookforward-days", type=int, default=30)
    parser.add_argument(
        "--indicator-ids",
        default=",".join(DEFAULT_INDICATORS),
        help="Comma-separated indicator ids to export from ts_indicator_observations.",
    )
    parser.add_argument(
        "--include-zero-observations",
        action="store_true",
        help="Include zero-valued observation rows. Default exports only non-zero event observations.",
    )
    parser.add_argument("--no-alerts", action="store_true", help="Do not export alerts_events rows.")
    return parser.parse_args()


def parse_date(value: str) -> date:
    return date.fromisoformat(value)


def load_windows(path: Path, lookback_days: int, lookforward_days: int) -> list[Window]:
    windows: list[Window] = []
    with path.open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            start = parse_date(row["start_date"])
            end = parse_date(row["end_date"])
            windows.append(
                Window(
                    cluster_id=row["cluster_id"],
                    start_date=start,
                    end_date=end,
                    evidence_start=start - timedelta(days=lookback_days),
                    evidence_end=end + timedelta(days=lookforward_days),
                )
            )
    if not windows:
        raise ValueError(f"{path} has no adjudication rows")
    return windows


def clusters_for_day(windows: Iterable[Window], as_of_date: date) -> list[str]:
    return [
        window.cluster_id
        for window in windows
        if window.evidence_start <= as_of_date <= window.evidence_end
    ]


def query_observations(
    connection: sqlite3.Connection,
    windows: list[Window],
    indicator_ids: list[str],
    include_zero_observations: bool,
) -> list[dict[str, str]]:
    if not indicator_ids:
        return []
    min_date = min(window.evidence_start for window in windows).isoformat()
    max_date = max(window.evidence_end for window in windows).isoformat()
    placeholders = ",".join("?" for _ in indicator_ids)
    query = f"""
        SELECT
            observation.as_of_date,
            observation.indicator_id,
            observation.value,
            observation.source_id,
            observation.dataset_id,
            indicator.unit,
            observation.quality_score
        FROM ts_indicator_observations observation
        LEFT JOIN metadata_indicators indicator
          ON indicator.indicator_id = observation.indicator_id
        WHERE observation.entity_id = 'us'
          AND observation.indicator_id IN ({placeholders})
          AND observation.as_of_date >= ?
          AND observation.as_of_date <= ?
        ORDER BY observation.as_of_date, observation.indicator_id
    """
    rows = connection.execute(query, [*indicator_ids, min_date, max_date]).fetchall()
    output: list[dict[str, str]] = []
    for row in rows:
        value = float(row["value"])
        if not include_zero_observations and value == 0.0:
            continue
        as_of = parse_date(row["as_of_date"])
        cluster_ids = clusters_for_day(windows, as_of)
        if not cluster_ids:
            continue
        output.append(
            {
                "as_of_date": row["as_of_date"],
                "indicator_id": row["indicator_id"],
                "value": str(value),
                "source_id": row["source_id"],
                "dataset_id": row["dataset_id"],
                "event_kind": "observation",
                "unit": row["unit"] or "",
                "quality_score": str(row["quality_score"]),
                "scope": "",
                "event_type": "",
                "level": "",
                "score": "",
                "trigger_reason": "",
                "related_indicators_json": "",
                "window_cluster_ids": "|".join(cluster_ids),
            }
        )
    return output


def query_alerts(connection: sqlite3.Connection, windows: list[Window]) -> list[dict[str, str]]:
    min_date = min(window.evidence_start for window in windows).isoformat()
    max_date = max(window.evidence_end for window in windows).isoformat()
    query = """
        SELECT
            triggered_as_of_date,
            scope,
            event_type,
            level,
            score,
            trigger_reason,
            related_indicators_json,
            method_version
        FROM alerts_events
        WHERE triggered_as_of_date >= ?
          AND triggered_as_of_date <= ?
          AND (
            scope IN ('sec_edgar_daily', 'gdelt_daily')
            OR related_indicators_json LIKE '%us_event_%'
            OR related_indicators_json LIKE '%global_news_financial_stress_count%'
          )
        ORDER BY triggered_as_of_date, scope, score DESC
    """
    rows = connection.execute(query, [min_date, max_date]).fetchall()
    output: list[dict[str, str]] = []
    for row in rows:
        as_of = parse_date(row["triggered_as_of_date"])
        cluster_ids = clusters_for_day(windows, as_of)
        if not cluster_ids:
            continue
        indicator_id = f"alert__{row['scope']}__{row['event_type']}"
        output.append(
            {
                "as_of_date": row["triggered_as_of_date"],
                "indicator_id": indicator_id,
                "value": str(row["score"]),
                "source_id": row["scope"].split("_daily")[0],
                "dataset_id": f"{row['scope']}_alerts",
                "event_kind": "alert",
                "unit": "score",
                "quality_score": "",
                "scope": row["scope"],
                "event_type": row["event_type"],
                "level": row["level"],
                "score": str(row["score"]),
                "trigger_reason": row["trigger_reason"],
                "related_indicators_json": row["related_indicators_json"],
                "window_cluster_ids": "|".join(cluster_ids),
            }
        )
    return output


def event_indicator(row: dict[str, str]) -> str:
    return row["indicator_id"]


def build_window_summary(windows: list[Window], events: list[dict[str, str]]) -> list[dict[str, str]]:
    by_cluster: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in events:
        for cluster_id in row["window_cluster_ids"].split("|"):
            if cluster_id:
                by_cluster[cluster_id].append(row)

    summary: list[dict[str, str]] = []
    for window in windows:
        rows = by_cluster.get(window.cluster_id, [])
        observation_count = sum(1 for row in rows if row["event_kind"] == "observation")
        alert_count = sum(1 for row in rows if row["event_kind"] == "alert")
        indicator_counts: dict[str, int] = defaultdict(int)
        for row in rows:
            indicator_counts[event_indicator(row)] += 1
        indicators = "|".join(
            f"{indicator}:count={count}"
            for indicator, count in sorted(
                indicator_counts.items(), key=lambda item: (-item[1], item[0])
            )
        )
        summary.append(
            {
                "cluster_id": window.cluster_id,
                "start_date": window.start_date.isoformat(),
                "end_date": window.end_date.isoformat(),
                "evidence_window_start": window.evidence_start.isoformat(),
                "evidence_window_end": window.evidence_end.isoformat(),
                "observation_event_rows": str(observation_count),
                "alert_event_rows": str(alert_count),
                "total_event_rows": str(len(rows)),
                "event_indicators": indicators,
            }
        )
    return summary


def write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    args = parse_args()
    adjudication_csv = Path(args.adjudication_csv)
    sqlite_path = Path(args.sqlite_path)
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    if not sqlite_path.exists():
        raise FileNotFoundError(f"SQLite database not found: {sqlite_path}")

    indicator_ids = [value.strip() for value in args.indicator_ids.split(",") if value.strip()]
    windows = load_windows(adjudication_csv, args.lookback_days, args.lookforward_days)

    connection = sqlite3.connect(f"file:{sqlite_path}?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    try:
        events = query_observations(
            connection, windows, indicator_ids, args.include_zero_observations
        )
        if not args.no_alerts:
            events.extend(query_alerts(connection, windows))
    finally:
        connection.close()

    events.sort(key=lambda row: (row["as_of_date"], row["event_kind"], row["indicator_id"]))
    summary = build_window_summary(windows, events)

    stem = adjudication_csv.stem.replace("-manual-review", "")
    event_csv = output_dir / f"{stem}-event-evidence.csv"
    window_summary_csv = output_dir / f"{stem}-event-window-summary.csv"
    json_path = output_dir / f"{stem}-event-evidence.json"

    write_csv(event_csv, EVENT_FIELDNAMES, events)
    write_csv(window_summary_csv, WINDOW_FIELDNAMES, summary)
    payload = {
        "adjudication_csv": str(adjudication_csv.resolve()),
        "sqlite_path": str(sqlite_path.resolve()),
        "indicator_ids": indicator_ids,
        "include_zero_observations": args.include_zero_observations,
        "windows": len(windows),
        "event_rows": len(events),
        "windows_with_events": sum(1 for row in summary if int(row["total_event_rows"]) > 0),
        "output_csv": str(event_csv.resolve()),
        "output_window_summary_csv": str(window_summary_csv.resolve()),
        "note": "read-only event evidence export; does not infer adjudicated_class or update labels",
    }
    json_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(json.dumps({**payload, "output_json": str(json_path.resolve())}, indent=2))


if __name__ == "__main__":
    main()
