import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const r = db
  .prepare(
    `SELECT dataset_id, dataset_version, feature_set_version, point_in_time_mode, from_date, to_date, label_version, scenario_set_version
     FROM analytics_formal_datasets
     WHERE dataset_id IN ('formal_v2_main_1990_daily','formal_v1_ext_stress_1990_daily','formal_v1_ext_acute_pre1990')
     ORDER BY dataset_id, dataset_version DESC`
  )
  .all();
for (const x of r) console.log(JSON.stringify(x));