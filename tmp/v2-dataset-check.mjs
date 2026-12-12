import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const key = 'formal_v2_main_1990_daily:20261211T082351';

console.log('=== splits ===');
console.log(
  JSON.stringify(
    db
      .prepare(
        `SELECT split_name, COUNT(*) n, SUM(label_5d) p5, SUM(label_20d) p20, SUM(label_60d) p60 FROM analytics_formal_dataset_rows WHERE dataset_key=? GROUP BY split_name`
      )
      .all(key),
    null,
    1
  )
);

console.log('=== scenario x split ===');
const rows = db
  .prepare(
    `SELECT primary_scenario_id, split_name, COUNT(*) n, SUM(label_5d) p5, SUM(label_20d) p20, SUM(label_60d) p60, MIN(as_of_date) first, MAX(as_of_date) last FROM analytics_formal_dataset_rows WHERE dataset_key=? AND primary_scenario_id IS NOT NULL GROUP BY primary_scenario_id, split_name ORDER BY primary_scenario_id, split_name`
  )
  .all(key);
for (const r of rows) {
  console.log(
    `${r.primary_scenario_id} | ${r.split_name} | n=${r.n} p5=${r.p5} p20=${r.p20} p60=${r.p60} | ${String(r.first).slice(0, 10)} -> ${String(r.last).slice(0, 10)}`
  );
}

console.log('=== regime distribution (60d) ===');
console.log(
  JSON.stringify(
    db
      .prepare(
        `SELECT regime_60d, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? GROUP BY regime_60d`
      )
      .all(key),
    null,
    1
  )
);