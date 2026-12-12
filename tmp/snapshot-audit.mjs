import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const cols = db.prepare(`PRAGMA table_info(analytics_feature_snapshots)`).all().map((c) => c.name);
console.log('feature_snapshots columns:', cols.join(', '));
const rows = db.prepare(`
  SELECT feature_set_version, COUNT(*) AS n, MIN(as_of_date) AS first, MAX(as_of_date) AS last
  FROM analytics_feature_snapshots
  GROUP BY feature_set_version
`).all();
console.log(JSON.stringify(rows, null, 1));
const ds = db.prepare(`
  SELECT dataset_id, dataset_version, market_scope, feature_set_version, label_version, scenario_set_version, created_at
  FROM analytics_formal_datasets
  ORDER BY created_at DESC
  LIMIT 12
`).all();
console.log(JSON.stringify(ds, null, 1));