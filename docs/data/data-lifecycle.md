# Data Lifecycle And Cleanup Rules

## Decision

This repository separates data by role, not merely by whether Git ignores it.
Ignored data can be essential local evidence. `artifacts/tmp/**` is the only
safe-clean location.

## Layers

| Layer | Current location | Role | Cleanup rule |
| --- | --- | --- | --- |
| Source raw | `data/raw/<source>/**` and `raw_responses` | Immutable source responses plus request/hash index | Never bulk-delete. Back up with the SQLite state. |
| Normalized observations | `ts_indicator_observations` in `data/fc-local.sqlite` | Parsed, standardized and quality-scored observations | Do not delete directly. Rebuild only from complete raw inputs. |
| Point-in-time features | `analytics_feature_snapshots` | Visibility-filtered derived features | Do not delete while a formal dataset or release depends on them. |
| Formal dataset | `analytics_formal_datasets` and `analytics_formal_dataset_rows` | Versioned train/calibration/evaluation rows, labels and feature values | Do not delete while referenced by a candidate, review or retained decision. |
| Training and release evidence | `artifacts/research/**`, model bundle URI in release metadata, `retained-artifacts/**` | Candidate bundles, evaluation, review and adjudication inputs/outputs | Retain the dependency set before targeted cleanup. |
| Serving and replay cache | `analytics_prediction_snapshots`, `analytics_historical_replay_*`, risk snapshots | Rebuildable runtime history, but useful audit evidence | No manual SQL deletion. Add an explicit dependency-aware pruning command before any cleanup. |
| Curated specifications | `config/**`, curated `reports/**`, `docs/**` | Versioned source and decision evidence | Normal Git review; never bulk-delete. |
| Temporary output | `artifacts/tmp/**` | Scratch, smoke-test and disposable generated output | May be deleted without review. |

The train/calibration/evaluation split is persisted as `split_name` in formal
dataset rows. It is not a separate scratch export: it is training data and
inherits the formal-dataset retention rule.

## Current Local State

`data/fc-local.sqlite` is a single local state store, not a single data layer.
It presently contains raw-response metadata, normalized observations, feature
snapshots, formal datasets, model release metadata, prediction snapshots and
historical replay points. Treat the database and its `-wal` / `-shm` sidecars as
one unit. Do not copy, delete or compact an individual sidecar while the API or
worker can be running.

The raw response index can outlive a raw file. This records a provenance gap,
not permission to discard the index or the remaining raw files. A redownload
may reconstruct a usable input but cannot prove that it exactly matches a
historical response after a source revision.

Run:

```powershell
just data-lifecycle-status
```

to report raw-file references, missing source files, local database size,
legacy root `tmp/` contents, and disposable smoke databases. Use the strict
variant in a recovery or retention check:

```powershell
just data-lifecycle-status-strict
```

It exits nonzero if any raw-response reference is missing.

## Retention And Backup

Before a release, adjudication batch or Go/No-Go result is cited, retain its
generated research dependency set with `just artifact-retain`. This produces a
versioned manifest plus a local content-addressed copy; it is not an off-device
backup.

For local data, back up `data/fc-local.sqlite`, its sidecars and `data/raw/`
together. Take a SQLite-consistent backup rather than copying a live database
file while a writer is active. The remaining raw data, active bundle and a
release's formal dataset are the minimum evidence needed to reproduce a local
release decision.

## Permitted Cleanup

- Delete `artifacts/tmp/**` without review.
- Delete `data/fc-smoke*.sqlite*` only after confirming no test process uses
  them. These are test databases, never the default `fc-local.sqlite`.
- Do not use repository-root `tmp/` for new output. If it contains files, move
  each item to `artifacts/tmp/` or `artifacts/research/` based on whether it is
  disposable or research evidence; it is not a safe-clean zone.
- Do not manually delete SQLite rows or files from a release, formal dataset or
  replay cache. A future pruning command must first check references from active
  and retained releases.
