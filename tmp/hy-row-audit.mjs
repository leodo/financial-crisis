import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });

// All HY OAS rows: field-level anomaly scan
const rows = db
  .prepare(
    `SELECT rowid, as_of_date, entity_id, frequency, value, unit, currency, source_id, dataset_id,
            revision_time, publication_time, vintage_date, raw_payload_id, quality_score, quality_flags_json, created_at
     FROM ts_indicator_observations WHERE indicator_id = 'us_credit_high_yield_oas'`
  )
  .all();
console.log('total HY OAS rows:', rows.length);

const anomalies = [];
for (const r of rows) {
  const issues = [];
  if (r.quality_flags_json == null || r.quality_flags_json === '') issues.push('flags_null_or_empty');
  if (r.value == null) issues.push('value_null');
  if (r.as_of_date == null || r.as_of_date === '') issues.push('as_of_null');
  if (r.entity_id == null || r.entity_id === '') issues.push('entity_null');
  if (r.frequency == null || r.frequency === '') issues.push('freq_null');
  if (r.unit == null || r.unit === '') issues.push('unit_null');
  if (r.source_id == null || r.source_id === '') issues.push('source_null');
  if (r.dataset_id == null || r.dataset_id === '') issues.push('dataset_null');
  if (r.created_at == null || r.created_at === '') issues.push('created_null');
  if (r.quality_flags_json) {
    try {
      JSON.parse(r.quality_flags_json);
    } catch {
      issues.push('flags_bad_json');
    }
  }
  if (issues.length) anomalies.push({ rowid: r.rowid, as_of: r.as_of_date, issues });
}
console.log('anomalies:', anomalies.length);
console.log(JSON.stringify(anomalies.slice(0, 20), null, 1));

// Compare one backfilled row vs one original row field-by-field
const backfilled = rows.find((r) => r.quality_flags_json && r.quality_flags_json.includes('wayback'));
const original = rows.find((r) => r.quality_flags_json && !r.quality_flags_json.includes('wayback'));
console.log('BACKFILLED SAMPLE:', JSON.stringify(backfilled, null, 1));
console.log('ORIGINAL SAMPLE:', JSON.stringify(original, null, 1));

// distinct value patterns of currency across ALL observations (is NULL normal?)
const cur = db
  .prepare(
    `SELECT currency, COUNT(*) n FROM ts_indicator_observations GROUP BY currency`
  )
  .all();
console.log('currency distribution:', JSON.stringify(cur));