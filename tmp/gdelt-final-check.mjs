import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const r = db
  .prepare(
    'SELECT COUNT(*) n, MIN(as_of_date) mn, MAX(as_of_date) mx FROM ts_indicator_observations WHERE indicator_id = ?'
  )
  .get('global_news_financial_stress_count');
console.log('gdelt obs:', JSON.stringify(r));
try {
  const runs = db
    .prepare(
      `SELECT run_id, status, records_written FROM ingest_runs WHERE run_id LIKE '%gdelt%' ORDER BY rowid DESC LIMIT 3`
    )
    .all();
  console.log('ingest_runs:', JSON.stringify(runs));
} catch (e) {
  console.log('ingest_runs query failed:', e.message);
}