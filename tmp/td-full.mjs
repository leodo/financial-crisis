import { readFileSync } from 'node:fs';
const base = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_';
function load(id) {
  return JSON.parse(readFileSync(base + id + '.json', 'utf8'));
}
for (const [label, id] of [['r1 (v2)', '20261211T152516'], ['r2 (v3)', '20261211T155907']]) {
  const b = load(id);
  const h = b.horizons.find((x) => x.horizon_days === 20);
  const td = h.threshold_diagnostics || {};
  console.log(`\n===== ${label} 20d threshold_diagnostics =====`);
  for (const k of [
    'label_mode','early_warning_regime','full_calibration_row_count','eligible_row_count',
    'eligible_positive_count','eligible_negative_count','used_full_split_fallback',
    'selected_row_count','selected_positive_count','selected_negative_count',
    'base_threshold','final_threshold','repair_applied','repair_eligible','repair_reason',
    'early_warning_probability_cap','prediction_ceiling','relaxed_prediction_ceiling',
  ]) {
    console.log(`  ${k}: ${JSON.stringify(td[k])}`);
  }
  console.log('  calibration_regime_evidence:', JSON.stringify(td.calibration_regime_evidence, null, 1));
}