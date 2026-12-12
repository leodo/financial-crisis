# Retained Artifacts

This directory is outside `artifacts/` so broad cleanup of generated output does
not remove retained research evidence.

- `manifests/*.json` records why a set is retained, original paths, sizes, and
  SHA-256 checksums. Manifests are intended to be versioned.
- `objects/sha256/**` contains local content-addressed copies and is ignored by
  Git because model bundles and full-history slices can be large.
- `.tmp/**` is used only while a retained object is being copied.

Use `just artifact-retain`, `just artifact-retained-verify`, and
`just artifact-restore`. A local retained copy protects against cleanup inside
this workspace; it is not an off-machine backup.
