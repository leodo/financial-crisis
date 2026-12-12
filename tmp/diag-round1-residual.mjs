import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261212T022200.json', 'utf8'));
const h20 = b.horizons.find((x) => x.horizon_days === 20);
const smap = {};
for (const s of h20.raw_model.feature_stats) smap[s.name] = s;
const cmap = {};
for (const c of h20.raw_model.coefficients) cmap[c.name] = c.weight;

// curve_inversion_duration stat
const f = 'us_curve_10y2y_inversion_duration';
const s = smap[f];
console.log(f + ': mean=' + s.mean.toFixed(4) + ' std=' + s.std_dev.toFixed(5) + ' w=' + cmap[f].toFixed(3));
console.log('z=12 -> raw value = ' + (s.mean + 12 * s.std_dev).toFixed(3));
console.log('z=19 -> raw value = ' + (s.mean + 19 * s.std_dev).toFixed(3));
console.log('contrib at z=19: ' + (cmap[f] * 19).toFixed(2));

// How many features have std < 0.05 AND appear in normal top samples with |z|>5?
console.log('\n=== small-std features (std<0.05) with nonzero weight ===');
for (const name of Object.keys(smap)) {
  const st = smap[name];
  const w = cmap[name] || 0;
  if (st.std_dev < 0.05 && Math.abs(w) > 0.05) {
    console.log(name + ': std=' + st.std_dev.toFixed(5) + ' w=' + w.toFixed(3) + ' (z at |contrib|=3: ' + (3 / Math.abs(w)).toFixed(1) + ')');
  }
}

// Check: does the new bundle still have train/eval z mismatch? Count top samples |z|>5.
console.log('\n=== top samples with |z|>5 in T022200 20d (train/eval mismatch) ===');
const rt = h20.evaluation.regime_separation.regime_tail_diagnostics;
let over = 0;
for (const regime of Object.keys(rt)) {
  for (const s2 of rt[regime].top_samples) {
    if (Math.abs(s2.top_feature_normalized_value) > 5) {
      over++;
      console.log(regime + ' ' + s2.as_of_date + ' z=' + s2.top_feature_normalized_value.toFixed(1) + ' feat=' + s2.top_feature_name + ' w=' + s2.top_feature_weight.toFixed(3));
    }
  }
}
console.log('total |z|>5 top samples: ' + over);