import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const inds = db
  .prepare(`SELECT indicator_id, display_name FROM metadata_indicators WHERE lower(display_name) LIKE '%oas%' OR lower(display_name) LIKE '%high yield%' OR lower(display_name) LIKE '%hy %' OR indicator_id LIKE '%hy%' OR indicator_id LIKE '%oas%'`)
  .all();
console.log('candidate indicators:', JSON.stringify(inds, null, 1));
for (const ind of inds) {
  const cov = db
    .prepare(
      `SELECT COUNT(*) n, MIN(as_of_date) min_d, MAX(as_of_date) max_d FROM ts_indicator_observations WHERE indicator_id = ?`
    )
    .get(ind.indicator_id);
  console.log(ind.indicator_id, JSON.stringify(cov));
}