import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const rows = db
  .prepare(
    `SELECT indicator_id, COUNT(*) n, MIN(as_of_date) mn, MAX(as_of_date) mx
     FROM ts_indicator_observations
     WHERE as_of_date >= '2007-01-01' AND as_of_date <= '2026-06-30' AND entity_id = 'us'
       AND indicator_id LIKE 'us_event%' OR indicator_id LIKE 'us_banking%'
     GROUP BY indicator_id`
  )
  .all();
console.log(JSON.stringify(rows, null, 1));
const meta = db
  .prepare(
    `SELECT indicator_id, display_name, dimension, quality_tier FROM metadata_indicators WHERE indicator_id LIKE 'us_event%' OR indicator_id LIKE 'us_banking_filing%'`
  )
  .all();
console.log(JSON.stringify(meta, null, 1));