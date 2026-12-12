import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const keys = {
  main: 'formal_v2_main_1990_daily:20261211T124358',
  ext_stress: 'formal_v1_ext_stress_1990_daily:20261211T124424',
  ext_acute: 'formal_v1_ext_acute_pre1990:20261211T124452',
};
// 1. Dataset manifests (compatibility for joint training).
console.log('=== dataset manifests ===');
for (const [label, key] of Object.entries(keys)) {
  const datasetId = key.split(':')[0];
  const m = db
    .prepare(
      `SELECT dataset_id, dataset_version, market_scope, point_in_time_mode, feature_set_version, label_version, scenario_set_version
       FROM analytics_formal_datasets WHERE dataset_id = ? ORDER BY dataset_version DESC LIMIT 1`
    )
    .get(datasetId);
  if (m) console.log(`${label}: ${JSON.stringify(m)}`);
}
// 2. Positive_window rows by dataset + scenario_training_role + split.
console.log('\n=== positive_window(20d) by scenario_training_role + split ===');
for (const [label, key] of Object.entries(keys)) {
  const rows = db
    .prepare(
      `SELECT scenario_training_role, split_name, COUNT(*) n
       FROM analytics_formal_dataset_rows
       WHERE dataset_key = ? AND regime_20d = 'positive_window'
       GROUP BY scenario_training_role, split_name ORDER BY scenario_training_role, split_name`
    )
    .all(key);
  console.log(`\n${label}:`);
  for (const r of rows) console.log(`   role=${r.scenario_training_role} [${r.split_name}]: ${r.n}`);
}
// 3. What scenarios exist in the config (label sets). Check the scenario table if any.
console.log('\n=== distinct scenario_training_role across all datasets ===');
const roles = db
  .prepare(
    `SELECT scenario_training_role, COUNT(*) n FROM analytics_formal_dataset_rows GROUP BY scenario_training_role`
  )
  .all();
for (const r of roles) console.log(`   ${r.scenario_training_role}: ${r.n}`);