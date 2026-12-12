import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
console.log(
  'macroprior snapshot pit modes:',
  JSON.stringify(
    db
      .prepare(
        `SELECT point_in_time_mode, COUNT(*) n FROM analytics_feature_snapshots WHERE feature_set_version='feature_formal_v1_main_20260706_macroprior_v2' GROUP BY point_in_time_mode`
      )
      .all()
  )
);
console.log(
  'v1 main dataset manifests:',
  JSON.stringify(
    db
      .prepare(
        `SELECT dataset_version, point_in_time_mode, feature_set_version FROM analytics_formal_datasets WHERE dataset_id='formal_v1_main_1990_daily' ORDER BY created_at DESC LIMIT 3`
      )
      .all(),
    null,
    1
  )
);
console.log(
  'macroprior dataset manifest:',
  JSON.stringify(
    db
      .prepare(
        `SELECT dataset_id, dataset_version, point_in_time_mode FROM analytics_formal_datasets WHERE dataset_id='formal_v1_macroprior_v2_main'`
      )
      .all(),
    null,
    1
  )
);