import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const v3 = 'formal_v3_main_1990_daily:20261211T155820';
const v2 = 'formal_v2_main_1990_daily:20261211T124358';
// Date range per split for v3 and v2.
for (const [label, key] of [['v3', v3], ['v2', v2]]) {
  console.log(`\n===== ${label} split date ranges =====`);
  const r = db.prepare(`SELECT split_name, MIN(as_of_date) mn, MAX(as_of_date) mx, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? GROUP BY split_name`).all(key);
  for (const x of r) console.log(`  ${x.split_name}: ${x.mn} .. ${x.mx}  (${x.n})`);
}
// What scenarios dominate each split in v3?
console.log('\n===== v3 top scenarios per split =====');
const r = db.prepare(`SELECT split_name, primary_scenario_id, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? AND split_name IN ('train','calibration') GROUP BY split_name, primary_scenario_id ORDER BY split_name, n DESC`).all(v3);
let cur = '';
for (const x of r) {
  if (x.split_name !== cur) { cur = x.split_name; console.log(`  [${cur}]`); }
  console.log(`    ${x.primary_scenario_id}: ${x.n}`);
}