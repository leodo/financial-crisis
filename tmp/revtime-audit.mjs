import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });

// Distinct revision_time / publication_time format patterns per backfilled indicator
const ids = [
  'us_credit_high_yield_oas',
  'us_banking_filing_stress_count',
  'us_event_bank_8k_count',
  'us_event_official_filing_severity',
  'global_news_financial_stress_count',
];
for (const id of ids) {
  const rev = db
    .prepare(
      `SELECT DISTINCT
         CASE
           WHEN revision_time IS NULL THEN 'NULL'
           WHEN revision_time = '' THEN 'empty'
           WHEN length(revision_time) = 10 THEN 'date_only'
           ELSE 'other:' || substr(revision_time, 1, 25)
         END AS pattern,
         COUNT(*) n
       FROM ts_indicator_observations WHERE indicator_id = ? GROUP BY pattern`
    )
    .all(id);
  const pub = db
    .prepare(
      `SELECT DISTINCT
         CASE
           WHEN publication_time IS NULL THEN 'NULL'
           WHEN publication_time = '' THEN 'empty'
           WHEN length(publication_time) < 20 THEN 'short'
           ELSE 'rfc3339_like'
         END AS pattern,
         COUNT(*) n
       FROM ts_indicator_observations WHERE indicator_id = ? GROUP BY pattern`
    )
    .all(id);
  console.log(id, 'revision_time:', JSON.stringify(rev), 'publication_time:', JSON.stringify(pub));
}