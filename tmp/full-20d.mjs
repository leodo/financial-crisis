import { readFileSync } from 'node:fs';
const B = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T114256.json';
const N = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152516.json';
function get20(p) { const o = JSON.parse(readFileSync(p, 'utf8')); return o.horizons.find(x => x.horizon_days === 20); }
const KEYS = ['early_warning_regime', 'normal_sample_count', 'pre_warning_buffer_sample_count', 'positive_window_sample_count', 'early_warning_sample_count', 'in_crisis_sample_count', 'post_crisis_cooldown_sample_count', 'normal_avg_probability', 'pre_warning_buffer_avg_probability', 'positive_window_avg_probability', 'early_warning_avg_probability', 'in_crisis_avg_probability', 'post_crisis_cooldown_avg_probability', 'positive_window_lift_vs_normal', 'early_warning_lift_vs_normal', 'post_crisis_cooldown_lift_vs_normal', 'max_non_normal_lift_vs_normal', 'diagnosis'];
for (const [label, p] of [['BASELINE T114256', B], ['NEW T152516', N]]) {
  const h = get20(p);
  console.log('===== ' + label + ' 20d =====');
  console.log('decision_threshold:', h.decision_threshold, ' calibration:', h.calibration ? JSON.stringify(h.calibration) : 'null');
  const td = h.threshold_diagnostics || {};
  console.log('threshold_diag: base=' + td.base_threshold + ' final=' + td.final_threshold + ' repair=' + td.repair_reason);
  const rs = h.evaluation.regime_separation || {};
  for (const k of KEYS) console.log('  rs.' + k + ' = ' + JSON.stringify(rs[k]));
  // coefficient on the new feature + top coefficients
  const coefs = (h.model && h.model.coefficients) || h.coefficients || [];
  console.log('  -- coefficients (top 12 by |weight|) --');
  const arr = (Array.isArray(coefs) ? coefs : []).slice().sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  for (const c of arr.slice(0, 12)) console.log('     ' + c.name + ' = ' + (c.weight != null ? c.weight.toFixed(4) : JSON.stringify(c)));
  const imp = arr.find(c => c.name && c.name.includes('imminent_stress'));
  console.log('  imminent_stress coefficient: ' + (imp ? imp.weight.toFixed(4) : 'NOT FOUND'));
  console.log('  total coefficients: ' + arr.length);
  console.log('');
}