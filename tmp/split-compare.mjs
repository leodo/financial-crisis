import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
// Compare split boundaries + train row counts: v2 main vs v3 main.
const keys = {
  'v2 main': 'formal_v2_main_1990_daily:20261211T124358',
  'v3 main': 'formal_v3_main_1990_daily:20261211T155820',
};
for (const [label, key] of Object.entries(keys)) {
  console.log(`\n### ${label} (${key})`);
  const rows = db
    .prepare(
      `SELECT split_name, COUNT(*) n, MIN(as_of_date) min_d, MAX(as_of_date) max_d
       FROM analytics_formal_dataset_rows WHERE dataset_key = ?
       GROUP BY split_name ORDER BY split_name`
    )
    .all(key);
  for (const r of rows) {
    console.log(`  ${r.split_name}: ${r.n} rows, ${r.min_d} .. ${r.max_d}`);
  }
  // 20d positive_window by split (stored regime).
  const pw = db
    .prepare(
      `SELECT split_name, COUNT(*) n FROM analytics_formal_dataset_rows
       WHERE dataset_key = ? AND regime_20d = 'positive_window'
       GROUP BY split_name ORDER BY split_name`
    )
    .all(key);
  console.log(`  20d positive_window (stored) by split:`);
  for (const r of pw) console.log(`    ${r.split_name}: ${r.n}`);
}