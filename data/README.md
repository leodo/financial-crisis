# Local Data

`data/` contains local runtime and provenance state. It is ignored by Git
because it can be large, not because it is disposable.

- `raw/` contains source responses needed to reproduce parsed observations.
- `fc-local.sqlite` and its `-wal` / `-shm` sidecars contain the local
  normalized, feature, formal-dataset, release, and replay state.
- `fc-smoke*.sqlite*` files are disposable test databases only after no test
  process is using them.

Only `artifacts/tmp/` is a safe-clean directory. Do not bulk-delete anything
under `data/`. Run `just data-lifecycle-status` before any targeted cleanup and
consult `docs/data/data-lifecycle.md` for the retention rules.
