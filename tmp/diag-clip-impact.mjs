import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261211T235755.json', 'utf8'));
const h = b.horizons.find((x) => x.horizon_days === 20);
const rt = h.evaluation.regime_separation.regime_tail_diagnostics;

// Check z-values in top samples across regimes to judge clip tightening impact.
console.log('=== top_feature_normalized_value (z) in top samples per regime ===');
for (const regime of ['positive_window', 'pre_warning_buffer', 'normal', 'in_crisis']) {
  const t = rt[regime];
  if (!t) continue;
  console.log('\n' + regime + ' (n=' + t.sample_count + '):');
  for (const s of t.top_samples) {
    console.log('  ' + s.as_of_date + ' p=' + s.probability.toFixed(3) + ' z=' + s.top_feature_normalized_value.toFixed(1) + ' feat=' + s.top_feature_name);
  }
}

// Key question: does tightening z-clip from ±5 to ±3 hurt positive_window?
// positive_window p50=0.473 (good separation). If its top samples rely on |z|>3, tightening hurts.
console.log('\n=== analysis ===');
const pw = rt.positive_window;
const nm = rt.normal;
console.log('positive_window p50=' + pw.p50_probability.toFixed(3) + ' p90=' + pw.p90_probability.toFixed(3));
console.log('normal p50=' + nm.p50_probability.toFixed(3) + ' p90=' + nm.p90_probability.toFixed(3));
console.log('\nIf positive_window separation relies on |z| in [3,5], tightening clip to ±3 would compress it.');
console.log('If it relies on |z|<3, tightening is safe.');