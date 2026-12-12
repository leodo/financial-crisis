import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite');
const before = db
  .prepare(
    `SELECT COUNT(*) n FROM ts_indicator_observations WHERE indicator_id = 'us_credit_high_yield_oas' AND revision_time = '2025-11-04'`
  )
  .get().n;
const res = db
  .prepare(
    `UPDATE ts_indicator_observations SET revision_time = '' WHERE indicator_id = 'us_credit_high_yield_oas' AND revision_time = '2025-11-04'`
  )
  .run();
const after = db
  .prepare(
    `SELECT COUNT(*) n FROM ts_indicator_observations WHERE indicator_id = 'us_credit_high_yield_oas' AND revision_time = '2025-11-04'`
  )
  .get().n;
console.log(JSON.stringify({ before, changed: res.changes, after }));