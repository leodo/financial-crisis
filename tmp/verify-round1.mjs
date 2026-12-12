import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261212T022200.json', 'utf8'));

// Check the two bounded features' weights in the new bundle across horizons.
console.log('=== bounded feature weights in T022200 ===');
for (const hz of [5, 20, 60]) {
  const h = b.horizons.find((x) => x.horizon_days === hz);
  if (!h) continue;
  for (const fname of ['us_federal_debt_gdp_change_8y', 'us_federal_deficit_gdp_impulse_3y']) {
    const c = h.raw_model.coefficients.find((x) => x.name === fname);
    console.log(hz + 'd ' + fname + ': w=' + (c ? c.weight.toFixed(3) : 'n/a'));
  }
}

// 20d normal regime distribution (should be single-peak now).
const h20 = b.horizons.find((x) => x.horizon_days === 20);
const nm = h20.evaluation.regime_separation.regime_tail_diagnostics.normal;
console.log('\n=== T022200 20d normal regime ===');
console.log('n=' + nm.sample_count + ' p50=' + nm.p50_probability.toFixed(4) + ' p90=' + nm.p90_probability.toFixed(4) + ' p95=' + nm.p95_probability.toFixed(4) + ' max=' + nm.max_probability.toFixed(4));
console.log('hit@50=' + nm.hit_rate_at_50pct.toFixed(3) + ' hit@80=' + nm.hit_rate_at_80pct.toFixed(3) + ' hit@90=' + nm.hit_rate_at_90pct.toFixed(3));
console.log('\ntop normal samples:');
for (const s of nm.top_samples) {
  console.log('  ' + s.as_of_date + ' p=' + s.probability.toFixed(3) + ' feat=' + s.top_feature_name + ' z=' + s.top_feature_normalized_value.toFixed(1) + ' w=' + s.top_feature_weight.toFixed(3));
}

// positive_window separation check.
const pw = h20.evaluation.regime_separation.regime_tail_diagnostics.positive_window;
console.log('\n=== T022200 20d positive_window ===');
console.log('n=' + pw.sample_count + ' p50=' + pw.p50_probability.toFixed(4) + ' p90=' + pw.p90_probability.toFixed(4));

// ew_lift / regime averages.
const rs = h20.evaluation.regime_separation;
console.log('\n=== T022200 20d regime averages ===');
console.log('normal=' + rs.normal_avg_probability.toFixed(3) + ' pre_warning_buffer=' + rs.pre_warning_buffer_avg_probability.toFixed(3) + ' positive_window=' + rs.positive_window_avg_probability.toFixed(3));
console.log('ew_lift=' + rs.early_warning_lift_vs_normal.toFixed(3) + ' pw_lift=' + rs.positive_window_lift_vs_normal.toFixed(3));
console.log('threshold=' + h20.decision_threshold);