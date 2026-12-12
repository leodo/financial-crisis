import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const anchors = ['1990-10-01','1987-10-14','1994-02-04','1998-08-17','2000-03-10','2007-08-01','2011-07-29','2019-09-17','2026-11-17','2020-02-24','2023-03-08'].map((s)=>Date.parse(s+'T00:00:00Z')/86400000);
function pw(d){const x=Date.parse(d+'T00:00:00Z')/86400000;return anchors.some((a)=>{const l=a-x;return l>=1&&l<=20;});}
// For r1 (v2 main + aux): positive_window rows by split AND by source dataset.
const keys = {
  'v2_main': 'formal_v2_main_1990_daily:20261211T124358',
  'ext_stress': 'formal_v1_ext_stress_1990_daily:20261211T124424',
  'ext_acute': 'formal_v1_ext_acute_pre1990:20261211T124452',
};
console.log('=== r1 (v2+aux) recomputed positive_window by source dataset + split ===');
for (const [label, key] of Object.entries(keys)) {
  const rows = db.prepare(`SELECT as_of_date, split_name FROM analytics_formal_dataset_rows WHERE dataset_key=?`).all(key);
  const bySplit = {};
  for (const r of rows) if (pw(r.as_of_date)) bySplit[r.split_name] = (bySplit[r.split_name]||0)+1;
  console.log(`  ${label}: ${JSON.stringify(bySplit)}`);
}
// Total train rows per dataset (to understand the train-set size difference).
console.log('\n=== train row counts per dataset ===');
for (const [label, key] of Object.entries(keys)) {
  const n = db.prepare(`SELECT COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? AND split_name='train'`).get(key);
  console.log(`  ${label} train: ${n.n}`);
}
// v3 main train rows + its positive_window
const v3='formal_v3_main_1990_daily:20261211T155820';
const v3rows = db.prepare(`SELECT as_of_date, split_name FROM analytics_formal_dataset_rows WHERE dataset_key=?`).all(v3);
const v3bySplit={};
for (const r of v3rows) if (pw(r.as_of_date)) v3bySplit[r.split_name]=(v3bySplit[r.split_name]||0)+1;
console.log(`\n  v3_main recomputed pw by split: ${JSON.stringify(v3bySplit)}`);
const v3train = db.prepare(`SELECT COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? AND split_name='train'`).get(v3);
console.log(`  v3_main train: ${v3train.n}`);