import { readFileSync } from 'node:fs';
const base = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_';
function load(id) {
  return JSON.parse(readFileSync(base + id + '.json', 'utf8'));
}
function td(bundle) {
  const h = bundle.horizons.find((x) => x.horizon_days === 20);
  const d = h.threshold_diagnostics || {};
  return {
    decision_threshold: h.decision_threshold,
    precision: d.precision,
    recall: d.recall,
    early_warning_row_count: d.early_warning_row_count,
    early_warning_hit_count: d.early_warning_hit_count,
    early_warning_hit_rate: d.early_warning_hit_rate,
    normal_row_count: d.normal_row_count,
    normal_hit_count: d.normal_hit_count,
    normal_hit_rate: d.normal_hit_rate,
    base_threshold: d.base_threshold,
    final_threshold: d.final_threshold,
    repair_reason: d.repair_reason,
    calibration_regime_evidence_pw: d.calibration_regime_evidence && d.calibration_regime_evidence.positive_window,
  };
}
function rs(bundle) {
  const h = bundle.horizons.find((x) => x.horizon_days === 20);
  const r = (h.evaluation || {}).regime_separation || {};
  return {
    pw_lift: r.positive_window_lift_vs_normal,
    ew_lift: r.early_warning_lift_vs_normal,
    pw_avg: r.positive_window_avg_probability,
    normal_avg: r.normal_avg_probability,
    prewarn_avg: r.pre_warning_buffer_avg_probability,
    brier: (h.evaluation || {}).brier_score,
  };
}
for (const [label, id] of [['r1 (v2,T152516)', '20261211T152516'], ['r2 (v3,T155907)', '20261211T155907']]) {
  const b = load(id);
  console.log(`\n===== ${label} =====`);
  console.log('threshold_diagnostics:', JSON.stringify(td(b), null, 1));
  console.log('regime_separation:', JSON.stringify(rs(b), null, 1));
}