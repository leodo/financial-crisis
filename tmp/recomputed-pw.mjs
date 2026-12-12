import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const keys = {
  main: 'formal_v2_main_1990_daily:20261211T124358',
  ext_stress: 'formal_v1_ext_stress_1990_daily:20261211T124424',
  ext_acute: 'formal_v1_ext_acute_pre1990:20261211T124452',
};
// Combined positive_scenarios (11 unique) crisis_start anchors (20d anchor = crisis_start).
const anchors = {
  us_early_90s_banking_stress: '1990-10-01',
  us_black_monday_1987: '1987-10-14',
  us_bond_massacre_1994: '1994-02-04',
  us_ltcm_1998: '1998-08-17',
  us_dotcom_unwind_2000: '2000-03-10',
  us_gfc_2008: '2007-08-01',
  us_funding_stress_2011: '2011-07-29',
  us_repo_crisis_2019: '2019-09-17',
  us_nov_2026_risk_off: '2026-11-17',
  us_covid_liquidity_2020: '2020-02-24',
  us_regional_banks_2023: '2023-03-08',
};
const anchorDays = Object.values(anchors).map((s) => Date.parse(s + 'T00:00:00Z') / 86400000);
// Recomputed positive_window (20d): any anchor with (anchor - as_of) in [1,20].
function recomputedPw(asOfStr) {
  const d = Date.parse(asOfStr + 'T00:00:00Z') / 86400000;
  for (const a of anchorDays) {
    const lead = a - d;
    if (lead >= 1 && lead <= 20) return true;
  }
  return false;
}
// Load combined rows.
const all = [];
for (const [label, key] of Object.entries(keys)) {
  const rows = db
    .prepare(
      `SELECT as_of_date, split_name, regime_20d FROM analytics_formal_dataset_rows WHERE dataset_key = ?`
    )
    .all(key);
  for (const r of rows) all.push({ ...r, ds: label });
}
console.log('combined rows:', all.length);
// Compare stored vs recomputed positive_window by split.
const stats = { train: { stored: 0, recomputed: 0 }, calibration: { stored: 0, recomputed: 0 }, evaluation: { stored: 0, recomputed: 0 } };
for (const r of all) {
  const s = r.split_name;
  if (!stats[s]) continue;
  if (r.regime_20d === 'positive_window') stats[s].stored++;
  if (recomputedPw(r.as_of_date)) stats[s].recomputed++;
}
console.log('\n=== positive_window(20d) by split: stored vs recomputed(combined 11 anchors) ===');
for (const [s, v] of Object.entries(stats)) {
  console.log(`  ${s}: stored=${v.stored}  recomputed=${v.recomputed}  delta=${v.recomputed - v.stored}`);
}
const trainCalibStored = stats.train.stored + stats.calibration.stored;
const trainCalibRecomp = stats.train.recomputed + stats.calibration.recomputed;
console.log(`\ntrain+calibration: stored=${trainCalibStored}  recomputed=${trainCalibRecomp}`);
// Per-dataset date coverage near aux anchors (does main have rows in those windows?)
console.log('\n=== date coverage per dataset ===');
for (const [label, key] of Object.entries(keys)) {
  const r = db
    .prepare(
      `SELECT MIN(as_of_date) mn, MAX(as_of_date) mx, COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key = ?`
    )
    .get(key);
  console.log(`  ${label}: ${r.mn} .. ${r.mx}  (${r.n} rows)`);
}
// Which aux anchors have NO rows within [anchor-20, anchor) in the main dataset?
console.log('\n=== main dataset rows within 20d before each aux anchor ===');
for (const [name, anchor] of Object.entries(anchors)) {
  const a = Date.parse(anchor + 'T00:00:00Z');
  const lo = new Date(a - 20 * 86400000).toISOString().slice(0, 10);
  const hi = new Date(a).toISOString().slice(0, 10);
  const cnt = db
    .prepare(
      `SELECT COUNT(*) n FROM analytics_formal_dataset_rows WHERE dataset_key = ? AND as_of_date >= ? AND as_of_date < ?`
    )
    .get(keys.main, lo, hi);
  console.log(`  ${name} anchor=${anchor} window[${lo},${hi}): main rows=${cnt.n}`);
}