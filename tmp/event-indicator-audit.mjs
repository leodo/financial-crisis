import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });

// EDGAR-related indicators in observations
const edgarObs = db
  .prepare(
    `SELECT indicator_id, entity_id, COUNT(*) n, MIN(as_of_date) min_d, MAX(as_of_date) max_d
     FROM ts_indicator_observations
     WHERE indicator_id LIKE '%edgar%' OR indicator_id LIKE '%sec_%' OR indicator_id LIKE '%filing%' OR indicator_id LIKE '%8k%'
     GROUP BY indicator_id, entity_id`
  )
  .all();
console.log('EDGAR-like observations:', JSON.stringify(edgarObs, null, 1));

// GDELT
const gdeltObs = db
  .prepare(
    `SELECT indicator_id, entity_id, COUNT(*) n, MIN(as_of_date) min_d, MAX(as_of_date) max_d
     FROM ts_indicator_observations WHERE indicator_id LIKE '%gdelt%' OR indicator_id LIKE '%news%'
     GROUP BY indicator_id, entity_id`
  )
  .all();
console.log('GDELT-like observations:', JSON.stringify(gdeltObs, null, 1));

// metadata: enabled flags for these indicator ids
const ids = new Set([...edgarObs, ...gdeltObs].map((r) => r.indicator_id));
for (const id of ids) {
  const meta = db
    .prepare(`SELECT indicator_id, display_name, enabled, dimension FROM metadata_indicators WHERE indicator_id = ?`)
    .get(id);
  console.log('META', JSON.stringify(meta));
}