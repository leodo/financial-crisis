import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const KEY = 'formal_v1_ext_acute_pre1990:20261211T124452';
const rows = db
  .prepare(
    `SELECT as_of_date, split_name, label_5d, label_20d, label_60d, scenario_training_role,
            primary_action_level, action_episode_phase, protected_action_window
     FROM analytics_formal_dataset_rows
     WHERE dataset_key = ? AND primary_scenario_id = 'us_nov_2026_risk_off'
     ORDER BY as_of_date`
  )
  .all(KEY);
console.log('nov2026 rows in ext_acute:', rows.length);
const pos5 = rows.filter((r) => r.label_5d > 0);
const pos20 = rows.filter((r) => r.label_20d > 0);
console.log('  label_5d>0:', pos5.length, ' label_20d>0:', pos20.length);
if (rows.length) {
  console.log('  date range:', rows[0].as_of_date, '->', rows[rows.length - 1].as_of_date);
  console.log('  training_role:', rows[0].scenario_training_role);
  console.log('  splits:', [...new Set(rows.map((r) => r.split_name))].join(', '));
  console.log('  sample positive rows:');
  for (const r of pos20.slice(0, 6)) {
    console.log(
      `    ${r.as_of_date} ${r.split_name} l5=${r.label_5d} l20=${r.label_20d} lvl=${r.primary_action_level} phase=${r.action_episode_phase} prot=${r.protected_action_window}`
    );
  }
}
// Also confirm nov2026 is NOT in v2 main (should be absent).
const mainKey = 'formal_v2_main_1990_daily:20261211T124358';
const inMain = db
  .prepare(
    `SELECT COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key = ? AND primary_scenario_id = 'us_nov_2026_risk_off'`
  )
  .get(mainKey);
console.log('nov2026 rows in v2 main (expect 0):', inMain.n);
// Extension scenario positives sanity: black_monday + ltcm still present in ext_acute.
for (const sid of ['us_black_monday_1987', 'us_ltcm_1998', 'us_repo_crisis_2019']) {
  const c = db
    .prepare(
      `SELECT COUNT(*) n, SUM(CASE WHEN label_20d>0 THEN 1 ELSE 0 END) pos FROM analytics_formal_dataset_rows WHERE dataset_key = ? AND primary_scenario_id = ?`
    )
    .get(KEY, sid);
  console.log(`  ${sid}: rows=${c.n} pos20=${c.pos}`);
}