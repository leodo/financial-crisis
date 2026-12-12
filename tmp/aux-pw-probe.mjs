import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
// Latest dataset keys per family.
const keys = {
  main: 'formal_v2_main_1990_daily:20261211T124358',
  ext_stress: 'formal_v1_ext_stress_1990_daily:20261211T124424',
  ext_acute: 'formal_v1_ext_acute_pre1990:20261211T124452',
};
for (const [label, key] of Object.entries(keys)) {
  console.log(`\n========== ${label}: ${key} ==========`);
  // Total rows by split.
  const totals = db
    .prepare(
      `SELECT split_name, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key = ? GROUP BY split_name`
    )
    .all(key);
  console.log('total by split:', totals.map((t) => `${t.split_name}=${t.n}`).join(' '));
  // positive_window rows by split (20d).
  const pw = db
    .prepare(
      `SELECT split_name, COUNT(*) n FROM analytics_formal_dataset_rows
       WHERE dataset_key = ? AND regime_20d = 'positive_window' GROUP BY split_name`
    )
    .all(key);
  console.log('positive_window(20d) by split:', pw.length ? pw.map((t) => `${t.split_name}=${t.n}`).join(' ') : '(none)');
  // positive_window scenarios (which scenarios contribute).
  const pwScen = db
    .prepare(
      `SELECT primary_scenario_id, split_name, COUNT(*) n FROM analytics_formal_dataset_rows
       WHERE dataset_key = ? AND regime_20d = 'positive_window'
       GROUP BY primary_scenario_id, split_name ORDER BY primary_scenario_id`
    )
    .all(key);
  console.log('positive_window by scenario/split:');
  for (const r of pwScen) console.log(`   ${r.primary_scenario_id} [${r.split_name}]: ${r.n}`);
  // regime_20d distribution overall (for context).
  const reg = db
    .prepare(
      `SELECT regime_20d, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key = ? GROUP BY regime_20d`
    )
    .all(key);
  console.log('regime_20d dist:', reg.map((r) => `${r.regime_20d}=${r.n}`).join(' '));
}