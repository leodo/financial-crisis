#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Weekly vintage freeze: export the indicator input layer as a dated archive.

Freezes ts_indicator_observations (+ indicator metadata, external mappings,
ingest watermarks) into data/vintages/<freeze-id>/ as CSV + manifest.json.
Analytics tables are deliberately NOT frozen: they are re-derivable from the
frozen inputs plus the pipeline version recorded in the manifest.

Known limitation: only the latest revision per observation exists in the live
DB; superseded revisions are not recoverable here. True per-revision PIT would
require append-only ingestion (schema columns already exist). See
docs/roadmap/monitor-value-plan-20261214.md.
"""

from __future__ import annotations

import argparse
import csv
import json
import sqlite3
import subprocess
import sys
from datetime import date, datetime, timezone
from pathlib import Path

OBSERVATIONS = "ts_indicator_observations"
TABLES = [
    OBSERVATIONS,
    "metadata_indicators",
    "metadata_external_indicator_mappings",
    "ingest_watermarks",
]


def git_commit() -> str | None:
    try:
        out = subprocess.run(
            ["git", "rev-parse", "HEAD"], capture_output=True, text=True, timeout=10
        )
        return out.stdout.strip() if out.returncode == 0 else None
    except Exception:
        return None


def freeze(db_path: Path, out_root: Path, as_of: str | None) -> Path:
    as_of = as_of or date.today().isoformat()
    dt = datetime.fromisoformat(as_of)
    iso = dt.isocalendar()
    freeze_id = f"{iso.year}-W{iso.week:02d}-{as_of}"
    out_dir = out_root / freeze_id
    out_dir.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row

    counts: dict[str, int] = {}
    for table in TABLES:
        rows = conn.execute(f"SELECT * FROM {table}").fetchall()
        counts[table] = len(rows)
        if not rows:
            continue
        fields = list(rows[0].keys())
        order = {"indicator_id": 0, "as_of_date": 1}
        if table == OBSERVATIONS:
            order = {name: i for i, name in enumerate(fields)}
        sorted_rows = sorted(
            rows,
            key=lambda r: tuple(
                (r[fields[i]] is None, r[fields[i]])
                for i in range(len(fields))
                if fields[i] in order
            ),
        )
        path = out_dir / f"{table}.csv"
        with path.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=fields)
            writer.writeheader()
            for row in sorted_rows:
                writer.writerow({k: row[k] for k in fields})

    per_indicator = [
        dict(r)
        for r in conn.execute(
            f"SELECT indicator_id, COUNT(*) AS n, MIN(as_of_date) AS min_date, "
            f"MAX(as_of_date) AS max_date FROM {OBSERVATIONS} "
            f"GROUP BY indicator_id ORDER BY indicator_id"
        )
    ]
    vintage_range = conn.execute(
        f"SELECT MIN(vintage_date), MAX(vintage_date), MIN(publication_time), "
        f"MAX(publication_time) FROM {OBSERVATIONS}"
    ).fetchone()
    conn.close()

    manifest = {
        "freeze_id": freeze_id,
        "as_of": as_of,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "git_commit": git_commit(),
        "db_path": str(db_path),
        "db_size_bytes": db_path.stat().st_size,
        "table_row_counts": counts,
        "per_indicator_coverage": per_indicator,
        "vintage_date_range": [vintage_range[0], vintage_range[1]],
        "publication_time_range": [vintage_range[2], vintage_range[3]],
        "note": (
            "Input-layer freeze only; analytics tables are re-derivable. "
            "Superseded revisions are not archived (latest revision per observation)."
        ),
    }
    (out_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return out_dir


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", default="data/fc-local.sqlite")
    parser.add_argument("--out-root", default="data/vintages")
    parser.add_argument("--as-of", default=None, help="ISO date; defaults to today")
    args = parser.parse_args()

    db_path = Path(args.db)
    if not db_path.exists():
        print(f"db not found: {db_path}", file=sys.stderr)
        return 1
    out_dir = freeze(db_path, Path(args.out_root), args.as_of)
    manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
    print(f"frozen -> {out_dir}")
    print(f"rows: {manifest['table_row_counts']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())