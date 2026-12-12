import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261212T022437.json', 'utf8'));

// Final verification of T022437.
console.log('=== T022437 final verification ===');
for (const hz of [5, 20, 60]) {
  const h = b.horizons.find((x) => x.horizon_days === hz);
  const rs = h.evaluation.regime_separation;
  const fsu = h.threshold_diagnostics.final_summary;
  console.log('\n' + hz + 'd: thr=' + h.decision_threshold + ' pw_lift=' + rs.positive_window_lift_vs_normal.toFixed(3) + ' ew_lift=' + rs.early_warning_lift_vs_normal.toFixed(3) + ' nm_hit=' + fsu.normal_hit_rate.toFixed(3) + ' prec=' + fsu.precision.toFixed(3) + ' brier=' + h.evaluation.brier_score.toFixed(3) + ' diag=' + rs.diagnosis);
}

// 20d normal regime distribution.
const h20 = b.horizons.find((x) => x.horizon_days === 20);
const nm = h20.evaluation.regime_separation.regime_tail_diagnostics.normal;
console.log('\n=== T022437 20d normal regime ===');
console.log('p50=' + nm.p50_probability.toFixed(4) + ' p90=' + nm.p90_probability.toFixed(4) + ' p95=' + nm.p95_probability.toFixed(4) + ' max=' + nm.max_probability.toFixed(4));
console.log('hit@50=' + nm.hit_rate_at_50pct.toFixed(3) + ' hit@80=' + nm.hit_rate_at_80pct.toFixed(3) + ' hit@90=' + nm.hit_rate_at_90pct.toFixed(3));

// bounded feature weights.
console.log('\n=== bounded feature weights (T022437) ===');
for (const hz of [20]) {
  const h = b.horizons.find((x) => x.horizon_days === hz);
  for (const fname of ['us_federal_debt_gdp_change_8y', 'us_federal_deficit_gdp_impulse_3y']) {
    const c = h.raw_model.coefficients.find((x) => x.name === fname);
    console.log(hz + 'd ' + fname + ': w=' + (c ? c.weight.toFixed(3) : 'n/a'));
  }
}

// Confirm no |z|>5 anywhere (scoring clip working).
const rt = h20.evaluation.regime_separation.regime_tail_diagnostics;
let over = 0;
for (const regime of Object.keys(rt)) for (const s of rt[regime].top_samples) if (Math.abs(s.top_feature_normalized_value) > 5) over++;
console.log('\n|z|>5 top samples across all regimes: ' + over + ' (scoring clip working if 0)');