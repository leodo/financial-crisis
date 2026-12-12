import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const gdelt = db
  .prepare(
    'SELECT COUNT(*) n, MIN(as_of_date) mn, MAX(as_of_date) mx FROM ts_indicator_observations WHERE indicator_id = ?'
  )
  .get('global_news_financial_stress_count');
console.log('gdelt:', JSON.stringify(gdelt));
const freshest = db
  .prepare(
    `SELECT indicator_id, COUNT(*) n, MAX(as_of_date) mx
     FROM ts_indicator_observations
     WHERE as_of_date >= '2026-06-01'
     GROUP BY indicator_id ORDER BY mx DESC LIMIT 15`
  )
  .all();
console.log('post-2026-06 by indicator:', JSON.stringify(freshest, null, 1));