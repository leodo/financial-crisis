import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const v3 = 'formal_v3_main_1990_daily:20261211T155820';
const v2 = 'formal_v2_main_1990_daily:20261211T124358';
for (const [label, key] of [['v3_main', v3], ['v2_main', v2]]) {
  console.log(`\n===== ${label}: ${key} =====`);
  const totals = db.prepare(`SELECT split_name, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? GROUP BY split_name`).all(key);
  console.log('total by split:', totals.map((t) => `${t.split_name}=${t.n}`).join(' '));
  const pw = db.prepare(`SELECT split_name, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? AND regime_20d='positive_window' GROUP BY split_name`).all(key);
  console.log('positive_window(20d) by split:', pw.length ? pw.map((t) => `${t.split_name}=${t.n}`).join(' ') : '(none)');
  const pwScen = db.prepare(`SELECT primary_scenario_id, split_name, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? AND regime_20d='positive_window' GROUP BY primary_scenario_id, split_name ORDER BY primary_scenario_id`).all(key);
  console.log('positive_window by scenario/split:');
  for (const r of pwScen) console.log(`   ${r.primary_scenario_id} [${r.split_name}]: ${r.n}`);
  const roles = db.prepare(`SELECT scenario_training_role, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? AND regime_20d='positive_window' GROUP BY scenario_training_role`).all(key);
  console.log('positive_window by role:', roles.map((r) => `${r.scenario_training_role}=${r.n}`).join(' '));
}