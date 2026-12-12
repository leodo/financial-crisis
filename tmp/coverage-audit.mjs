import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });

const dsCols = db.prepare(`PRAGMA table_info(analytics_formal_dataset_rows)`).all().map((c) => c.name);
console.log('formal_dataset_rows columns:', dsCols.join(', '));

const q = db.prepare(`
  SELECT i.indicator_id, i.display_name, i.dimension, i.unit, i.frequency,
         COUNT(o.as_of_date) AS n,
         MIN(o.as_of_date) AS first_obs,
         MAX(o.as_of_date) AS last_obs
  FROM metadata_indicators i
  LEFT JOIN ts_indicator_observations o ON o.indicator_id = i.indicator_id
  GROUP BY i.indicator_id
  ORDER BY n DESC
`);
const rows = q.all();
console.log('\nindicator | dim | unit | freq | n | first | last');
for (const r of rows) {
  console.log(
    `${r.indicator_id} | ${r.dimension} | ${r.unit} | ${r.frequency} | ${r.n} | ${String(r.first_obs).slice(0, 10)} | ${String(r.last_obs).slice(0, 10)}`
  );
}

const ds = db
  .prepare(`
  SELECT split_name, COUNT(*) AS n, MIN(as_of_date) AS first, MAX(as_of_date) AS last
  FROM analytics_formal_dataset_rows
  GROUP BY split_name
`)
  .all();
console.log('\nformal dataset splits:');
for (const r of ds) console.log(`${r.split_name}: n=${r.n} ${r.first} -> ${r.last}`);

const byYear = db
  .prepare(`
  SELECT substr(CAST(as_of_date AS TEXT), 1, 4) AS yr, COUNT(*) AS n
  FROM analytics_formal_dataset_rows
  WHERE split_name = 'train'
  GROUP BY yr ORDER BY yr
`)
  .all();
console.log('\ntrain rows by year:');
for (const r of byYear) console.log(`${r.yr}: ${r.n}`);

// scenario coverage inside formal dataset rows
const scen = db
  .prepare(`
  SELECT primary_scenario_id, COUNT(*) AS n, SUM(CASE WHEN label_60d > 0 THEN 1 ELSE 0 END) AS pos60,
         MIN(as_of_date) AS first, MAX(as_of_date) AS last
  FROM analytics_formal_dataset_rows
  GROUP BY primary_scenario_id ORDER BY n DESC
`)
  .all();
console.log('\nscenario | rows | pos60 | first | last');
for (const r of scen)
  console.log(
    `${r.primary_scenario_id} | ${r.n} | ${r.pos60} | ${String(r.first).slice(0, 10)} | ${String(r.last).slice(0, 10)}`
  );