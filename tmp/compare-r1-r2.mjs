import { readFileSync } from 'node:fs';
const base = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_';
function load(id) {
  return JSON.parse(readFileSync(base + id + '.json', 'utf8'));
}
function metrics(bundle) {
  const h = bundle.horizons.find((x) => x.horizon_days === 20);
  if (!h) return null;
  const ev = h.evaluation || {};
  const rs = ev.regime_separation || {};
  const td = ev.threshold_diagnostics || {};
  const fs = ev.final_summary || ev.summary || {};
  return {
    decision_threshold: h.decision_threshold,
    calibrated: h.calibration ? true : false,
    calib_alpha: h.calibration && h.calibration.alpha !== undefined ? h.calibration.alpha : (h.calibration && h.calibration.intercept),
    pw_avg: rs.positive_window_avg_probability,
    normal_avg: rs.normal_avg_probability,
    prewarn_avg: rs.pre_warning_buffer_avg_probability,
    pw_lift: rs.positive_window_lift_vs_normal,
    ew_lift: rs.early_warning_lift_vs_normal,
    precision: ev.precision,
    recall: ev.recall,
    normal_hit: fs.normal_hit_rate ?? ev.normal_day_trigger_rate,
    brier: ev.brier_score,
    sample_count: ev.sample_count,
    positive_rate: ev.positive_rate,
  };
}
const r1 = metrics(load('20261211T152516'));
const r2 = metrics(load('20261211T155907'));
const fmt = (m) => m ? Object.entries(m).map(([k, v]) => `    ${k}: ${v}`).join('\n') : '(none)';
console.log('===== r1 baseline (T152516, v2 main + aux) 20d =====');
console.log(fmt(r1));
console.log('\n===== r2 new (T155907, v3 main + aux) 20d =====');
console.log(fmt(r2));
// Also check the composite feature coefficient in the new bundle.
const b2 = load('20261211T155907');
const h20 = b2.horizons.find((x) => x.horizon_days === 20);
const coeffs = (h20.raw_model && h20.raw_model.coefficients) || [];
const imminent = coeffs.find((c) => String(c.feature).includes('imminent_stress'));
console.log('\ncomposite feature coefficient (r2):', JSON.stringify(imminent));
const b1 = load('20261211T152516');
const h20b1 = b1.horizons.find((x) => x.horizon_days === 20);
const c1 = (h20b1.raw_model && h20b1.raw_model.coefficients) || [];
const imminent1 = c1.find((c) => String(c.feature).includes('imminent_stress'));
console.log('composite feature coefficient (r1):', JSON.stringify(imminent1));