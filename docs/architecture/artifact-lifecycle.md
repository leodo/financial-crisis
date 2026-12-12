# Artifact Lifecycle

## Directory contract

| Directory | Meaning | Cleanup rule |
| --- | --- | --- |
| `artifacts/tmp/**` | Disposable smoke-test and scratch output | May be deleted without review. |
| `artifacts/research/**` | Reproducible working research output | Do not bulk-delete; retain dependencies before targeted cleanup. |
| `retained-artifacts/objects/**` | Immutable local content-addressed copies | Never clean as temporary output. |
| `retained-artifacts/manifests/**` | Versionable retention markers and checksums | Keep with the research decision. |
| `reports/**`, `config/**` | Curated small evidence and release baselines | Normal Git review applies. |

`artifacts/tmp/**` is the only directory whose name means "safe to clean".
Ignored by Git does not mean disposable.

For local raw, normalized and formal-dataset state, see
[`data-lifecycle.md`](../data/data-lifecycle.md). `data/**` is not an artifact
cleanup target.

## Retention gate

Before a release ID or research result is referenced by a design document,
adjudication batch, or Go/No-Go decision, retain every non-reconstructable
dependency. For a probability adjudication run this normally includes:

- probability bundle, release manifest, and evaluation JSON;
- full-history probability slice;
- rule-policy FP episode CSV;
- enriched manual-review CSV;
- AI proposal JSON and promoted/report outputs.

Example:

```powershell
node scripts/artifact-retention.mjs retain `
  --id us-formal-20260723-adjudication-v1 `
  --reason 'Inputs and outputs for AI adjudication v1' `
  --file artifacts/research/model-bundles/generated/RELEASE.json `
  --file artifacts/research/formal-dataset-slices/RELEASE-formal-probability-slice.csv `
  --file artifacts/research/leadtime-audit/episode-evidence/RELEASE-enriched-manual-review.csv
```

The command copies each file to content-addressed storage and writes a manifest.
Adding more files under the same retention ID is allowed only while an existing
original path still has the same checksum. Changed evidence requires a new ID.

Verify retained objects and see missing or changed working copies:

```powershell
just artifact-retained-verify
```

Restore missing originals without overwriting changed files:

```powershell
just artifact-restore us-formal-20260723-adjudication-v1
```

Use the script's explicit `--overwrite` only after separately reviewing a
changed working copy. The retained object directory is local; copy it to managed
backup storage when protection against disk or workspace loss is required.
