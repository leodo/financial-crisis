import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const keys = {
  main: 'formal_v2_main_1990_daily:20261211T124358',
  ext_stress: 'formal_v1_ext_stress_1990_daily:20261211T124424',
  ext_acute: 'formal_v1_ext_acute_pre1990:20261211T124452',
};
// 1. Overlap of as_of_date across datasets (train split).
const dateSets = {};
for (const [label, key] of Object.entries(keys)) {
  const rows = db
    .prepare(
      `SELECT DISTINCT as_of_date FROM analytics_formal_dataset_rows WHERE dataset_key = ? AND split_name = 'train'`
    )
    .all(key);
  dateSets[label] = new Set(rows.map((r) => r.as_of_date));
  console.log(`${label} train distinct dates: ${dateSets[label].size}`);
}
const inter = (a, b) => [...dateSets[a]].filter((d) => dateSets[b].has(d)).length;
console.log(`main∩ext_stress train dates: ${inter('main', 'ext_stress')}`);
console.log(`main∩ext_acute train dates: ${inter('main', 'ext_acute')}`);
console.log(`ext_stress∩ext_acute train dates: ${inter('ext_stress', 'ext_acute')}`);
// 2. Unique positive_window (recomputed) by as_of_date in train+calibration.
const anchors = ['1990-10-01','1987-10-14','1994-02-04','1998-08-17','2000-03-10','2007-08-01','2011-07-29','2019-09-17','2026-11-17','2020-02-24','2023-03-08'].map((s)=>Date.parse(s+'T00:00:00Z')/86400000);
function pw(d){const x=Date.parse(d+'T00:00:00Z')/86400000;return anchors.some((a)=>{const l=a-x;return l>=1&&l<=20;});}
const all = [];
for (const [label, key] of Object.entries(keys)) {
  const rows = db
    .prepare(
      `SELECT as_of_date, split_name FROM analytics_formal_dataset_rows WHERE dataset_key = ? AND split_name IN ('train','calibration')`
    )
    .all(key);
  for (const r of rows) all.push(r);
}
const pwRows = all.filter((r) => pw(r.as_of_date));
const uniquePwDates = new Set(pwRows.map((r) => r.as_of_date));
console.log(`\ntrain+calib recomputed positive_window rows (with dup): ${pwRows.length}`);
console.log(`train+calib recomputed positive_window UNIQUE as_of_date: ${uniquePwDates.size}`);
// 3. Are features identical across datasets for same as_of_date? Check one date.
const sampleDate = [...uniquePwDates][0];
const featCheck = db
  .prepare(
    `SELECT dataset_key, length(features_json) fl FROM analytics_formal_dataset_rows WHERE as_of_date = ? AND split_name IN ('train','calibration')`
  )
  .all(sampleDate);
console.log(`\nsample positive_window date ${sampleDate} appears in:`);
for (const f of featCheck) console.log(`   ${f.dataset_key} features_len=${f.fl}`);