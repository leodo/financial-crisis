import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const KEY = 'formal_v2_main_1990_daily:20261211T124358';
// Regime distribution per split for 20d.
console.log('=== 20d regime distribution by split ===');
const rows = db
  .prepare(
    `SELECT split_name, regime_20d, COUNT(*) n
     FROM analytics_formal_dataset_rows
     WHERE dataset_key = ?
     GROUP BY split_name, regime_20d ORDER BY split_name, regime_20d`
  )
  .all(KEY);
const bySplit = {};
for (const r of rows) {
  bySplit[r.split_name] ??= {};
  bySplit[r.split_name][r.regime_20d] = r.n;
}
for (const [split, regimes] of Object.entries(bySplit)) {
  const total = Object.values(regimes).reduce((s, v) => s + v, 0);
  console.log(`\n${split} (total=${total}):`);
  for (const [regime, n] of Object.entries(regimes)) {
    console.log(`  ${regime}: ${n} (${((n / total) * 100).toFixed(1)}%)`);
  }
}
// Compare 60d positive_window size vs 20d (to confirm 20d scarcity).
console.log('\n=== positive_window size: 5d vs 20d vs 60d (all splits) ===');
for (const hz of ['regime_5d', 'regime_20d', 'regime_60d']) {
  const r = db
    .prepare(
      `SELECT COUNT(*) n FROM analytics_formal_dataset_rows
       WHERE dataset_key = ? AND ${hz} = 'positive_window'`
    )
    .get(KEY);
  console.log(`  ${hz}: ${r.n}`);
}