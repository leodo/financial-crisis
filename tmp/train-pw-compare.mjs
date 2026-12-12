import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
// The retrain used: r1 = v2_main(124358) + ext_stress(124424) + ext_acute(124452)
//                 r2 = v3_main(155820) + ext_stress(124424) + ext_acute(124452)
// Recompute the ACTUAL training positive_window (regime recomputed with combined scenarios).
// Combined positive scenarios for r1: v2_main(6) + ext_stress(4) + ext_acute(3) = 11 unique.
// Combined for r2: v3_main(10) + ext_stress(4) + ext_acute(3) = 11 unique (v3 superset).
// So the combined anchor set is the SAME (11) for both. The difference is which DATASET rows exist.
const anchors = {
  us_early_90s_banking_stress: '1990-10-01', us_black_monday_1987: '1987-10-14',
  us_bond_massacre_1994: '1994-02-04', us_ltcm_1998: '1998-08-17',
  us_dotcom_unwind_2000: '2000-03-10', us_gfc_2008: '2007-08-01',
  us_funding_stress_2011: '2011-07-29', us_repo_crisis_2019: '2019-09-17',
  us_nov_2026_risk_off: '2026-11-17', us_covid_liquidity_2020: '2020-02-24',
  us_regional_banks_2023: '2023-03-08',
};
const anchorDays = Object.values(anchors).map((s) => Date.parse(s + 'T00:00:00Z') / 86400000);
function pw(d) {
  const x = Date.parse(d + 'T00:00:00Z') / 86400000;
  return anchorDays.some((a) => { const l = a - x; return l >= 1 && l <= 20; });
}
function trainCalibPw(mainKey) {
  const keys = [mainKey, 'formal_v1_ext_stress_1990_daily:20261211T124424', 'formal_v1_ext_acute_pre1990:20261211T124452'];
  let rows = 0; const dates = new Set();
  for (const key of keys) {
    const r = db.prepare(`SELECT as_of_date FROM analytics_formal_dataset_rows WHERE dataset_key=? AND split_name IN ('train','calibration')`).all(key);
    for (const x of r) if (pw(x.as_of_date)) { rows++; dates.add(x.as_of_date); }
  }
  return { rows, unique: dates.size };
}
const r1 = trainCalibPw('formal_v2_main_1990_daily:20261211T124358');
const r2 = trainCalibPw('formal_v3_main_1990_daily:20261211T155820');
console.log('r1 (v2 main + aux) train+calib positive_window:');
console.log(`  rows=${r1.rows}  unique_dates=${r1.unique}`);
console.log('r2 (v3 main + aux) train+calib positive_window:');
console.log(`  rows=${r2.rows}  unique_dates=${r2.unique}`);