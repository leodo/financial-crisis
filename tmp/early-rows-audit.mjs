import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });

// Which indicators have observations <= 1996-12-31?
const early = db
  .prepare(
    `SELECT indicator_id, COUNT(*) n, MIN(as_of_date) mn, MAX(as_of_date) mx
     FROM ts_indicator_observations WHERE as_of_date <= '1996-12-31'
     GROUP BY indicator_id`
  )
  .all();
console.log('indicators with observations <= 1996-12-31:', JSON.stringify(early, null, 1));

// Scan those rows for JSON parse issues in quality_flags_json
const bad = db
  .prepare(
    `SELECT rowid, indicator_id, as_of_date, quality_flags_json
     FROM ts_indicator_observations WHERE as_of_date <= '1996-12-31'`
  )
  .all();
let badCount = 0;
const samples = [];
for (const r of bad) {
  const f = r.quality_flags_json;
  let ok = true;
  if (f == null || f === '') ok = false;
  else {
    try {
      JSON.parse(f);
    } catch {
      ok = false;
    }
  }
  if (!ok) {
    badCount++;
    if (samples.length < 10) samples.push({ rowid: r.rowid, ind: r.indicator_id, as_of: r.as_of_date, flags: f });
  }
}
console.log('total early rows:', bad.length, 'bad flags rows:', badCount);
console.log(JSON.stringify(samples, null, 1));

// Also check metadata_indicators columns for anything JSON-ish that might be empty
const metaCols = db.prepare(`PRAGMA table_info(metadata_indicators)`).all().map((c) => c.name);
console.log('metadata_indicators columns:', metaCols.join(', '));