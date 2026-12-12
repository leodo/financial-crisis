import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const mainKey = 'formal_v2_main_1990_daily:20261211T124358';
const extKey = 'formal_v1_ext_stress_1990_daily:20261211T124424';
// Pick a train-split date that is positive_window in BOTH and compare features.
const anchors = ['1990-10-01','1994-02-04','2000-03-10','2007-08-01','2011-07-29','2019-09-17','2020-02-24','2023-03-08'].map((s)=>Date.parse(s+'T00:00:00Z')/86400000);
function pw(d){const x=Date.parse(d+'T00:00:00Z')/86400000;return anchors.some((a)=>{const l=a-x;return l>=1&&l<=20;});}
const mainRows = db.prepare(`SELECT as_of_date, features_json, regime_20d, primary_scenario_id FROM analytics_formal_dataset_rows WHERE dataset_key=? AND split_name='train'`).all(mainKey);
const extRows = db.prepare(`SELECT as_of_date, features_json, regime_20d, primary_scenario_id FROM analytics_formal_dataset_rows WHERE dataset_key=? AND split_name='train'`).all(extKey);
const extByDate = new Map(extRows.map((r)=>[r.as_of_date, r]));
let same=0, diff=0, diffExamples=[];
for (const m of mainRows) {
  const e = extByDate.get(m.as_of_date);
  if (!e) continue;
  if (m.features_json === e.features_json) same++;
  else { diff++; if (diffExamples.length<3) diffExamples.push({date:m.as_of_date, mainScen:m.primary_scenario_id, extScen:e.primary_scenario_id, mainLen:m.features_json.length, extLen:e.features_json.length}); }
}
console.log(`main∩ext_stress train overlapping dates: ${same+diff}`);
console.log(`  identical features: ${same}`);
console.log(`  different features: ${diff}`);
for (const ex of diffExamples) console.log(`   diff example:`, JSON.stringify(ex));
// Also: for overlapping positive_window dates, is regime_20d stored same?
let regimeSame=0, regimeDiff=0;
for (const m of mainRows) {
  const e = extByDate.get(m.as_of_date);
  if (!e) continue;
  if (m.regime_20d === e.regime_20d) regimeSame++; else regimeDiff++;
}
console.log(`  stored regime_20d same: ${regimeSame}  diff: ${regimeDiff}`);
// Check ext_acute disjoint dates: what scenarios/dates?
const acuteKey='formal_v1_ext_acute_pre1990:20261211T124452';
const acute = db.prepare(`SELECT primary_scenario_id, split_name, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key=? AND regime_20d='positive_window' GROUP BY primary_scenario_id, split_name`).all(acuteKey);
console.log(`\next_acute positive_window by scenario/split:`);
for (const a of acute) console.log(`   ${a.primary_scenario_id} [${a.split_name}]: ${a.n}`);