import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261211T235755.json', 'utf8'));
const h = b.horizons.find((x) => x.horizon_days === 20);
const rs = h.evaluation.regime_separation;
const rt = rs.regime_tail_diagnostics;
const coeffs = h.raw_model.coefficients;
const stats = h.raw_model.feature_stats;
const cmap = {};
for (const c of coeffs) cmap[c.name] = c.weight;
const smap = {};
for (const s of stats) smap[s.name] = s;

console.log('=== 20d regime averages ===');
console.log('normal_avg=' + rs.normal_avg_probability.toFixed(4));
console.log('pre_warning_buffer_avg=' + rs.pre_warning_buffer_avg_probability.toFixed(4));
console.log('positive_window_avg=' + rs.positive_window_avg_probability.toFixed(4));
console.log('in_crisis_avg=' + rs.in_crisis_avg_probability.toFixed(4));
console.log('post_crisis_cooldown_avg=' + rs.post_crisis_cooldown_avg_probability.toFixed(4));
console.log('early_warning_regime=' + rs.early_warning_regime);
console.log('threshold=' + h.decision_threshold);

console.log('\n=== normal regime tail ===');
const nm = rt.normal;
console.log('n=' + nm.sample_count + ' p50=' + nm.p50_probability.toFixed(4) + ' p90=' + nm.p90_probability.toFixed(4) + ' p95=' + nm.p95_probability.toFixed(4) + ' max=' + nm.max_probability);
console.log('hit@50=' + nm.hit_rate_at_50pct.toFixed(3) + ' hit@80=' + nm.hit_rate_at_80pct.toFixed(3) + ' hit@90=' + nm.hit_rate_at_90pct.toFixed(3));

console.log('\n=== top normal samples (pushed high) ===');
for (const s of nm.top_samples) {
  console.log(
    s.as_of_date + ' p=' + s.probability.toFixed(3) + ' feat=' + s.top_feature_name +
    ' val=' + s.top_feature_value + ' z=' + s.top_feature_normalized_value.toFixed(1) +
    ' w=' + s.top_feature_weight.toFixed(3) + ' contrib=' + s.top_feature_contribution.toFixed(1)
  );
}

console.log('\n=== large-weight features (|w|>1.0) with their std_dev ===');
const large = coeffs.filter((c) => Math.abs(c.weight) > 1.0).sort((a, b2) => Math.abs(b2.weight) - Math.abs(a.weight));
for (const c of large) {
  const s = smap[c.name] || {};
  console.log(c.name + ': w=' + c.weight.toFixed(3) + ' std=' + (s.std_dev !== undefined ? s.std_dev.toFixed(5) : 'n/a') + ' mean=' + (s.mean !== undefined ? s.mean.toFixed(5) : 'n/a'));
}

console.log('\n=== pre_warning_buffer tail ===');
const pwb = rt.pre_warning_buffer;
console.log('n=' + pwb.sample_count + ' p50=' + pwb.p50_probability.toFixed(4) + ' p90=' + pwb.p90_probability.toFixed(4) + ' max=' + pwb.max_probability);
console.log('hit@50=' + pwb.hit_rate_at_50pct.toFixed(3));
for (const s of pwb.top_samples.slice(0, 3)) {
  console.log('  ' + s.as_of_date + ' p=' + s.probability.toFixed(3) + ' feat=' + s.top_feature_name + ' w=' + s.top_feature_weight.toFixed(3));
}

console.log('\n=== positive_window tail ===');
const pw = rt.positive_window;
console.log('n=' + pw.sample_count + ' p50=' + pw.p50_probability.toFixed(4) + ' p90=' + pw.p90_probability.toFixed(4));