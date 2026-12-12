import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261211T235755.json', 'utf8'));
const h = b.horizons.find((x) => x.horizon_days === 20);
const rt = h.evaluation.regime_separation.regime_tail_diagnostics;
const coeffs = h.raw_model.coefficients;
const smap = {};
for (const s of h.raw_model.feature_stats) smap[s.name] = s;

// Collect all top_feature_normalized_value across regimes; flag |z|>5.
console.log('=== top-sample z values exceeding clip ±5 (train/eval inconsistency) ===');
let over = 0;
for (const regime of Object.keys(rt)) {
  for (const s of rt[regime].top_samples) {
    const z = s.top_feature_normalized_value;
    if (Math.abs(z) > 5) {
      over++;
      console.log(regime + ' ' + s.as_of_date + ' z=' + z.toFixed(1) + ' feat=' + s.top_feature_name + ' w=' + s.top_feature_weight.toFixed(3) + ' contrib=' + s.top_feature_contribution.toFixed(1));
    }
  }
}
console.log('\ntop samples with |z|>5: ' + over);

// Which features have small std (so z can exceed 5 easily)?
console.log('\n=== features with std_dev < 0.05 (z easily exceeds 5) ===');
for (const s of h.raw_model.feature_stats) {
  if (s.std_dev < 0.05) {
    const w = (coeffs.find((c) => c.name === s.name) || {}).weight || 0;
    console.log(s.name + ': std=' + s.std_dev.toFixed(5) + ' w=' + w.toFixed(3));
  }
}