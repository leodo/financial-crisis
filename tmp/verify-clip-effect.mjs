import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
function get(id) { return JSON.parse(readFileSync(dir + id + '.json', 'utf8')); }
const r1 = get('us_formal_family_hybrid_20261212T022200');
const r2 = get('us_formal_family_hybrid_20261212T022437');

for (const [label, b] of [['T022200(bound only)', r1], ['T022437(bound+clip)', r2]]) {
  const h20 = b.horizons.find((x) => x.horizon_days === 20);
  const rt = h20.evaluation.regime_separation.regime_tail_diagnostics;
  console.log('\n=== ' + label + ' 20d normal top samples z ===');
  for (const s of rt.normal.top_samples) {
    console.log('  ' + s.as_of_date + ' p=' + s.probability.toFixed(3) + ' z=' + s.top_feature_normalized_value.toFixed(1) + ' feat=' + s.top_feature_name);
  }
  // count |z|>5
  let over = 0;
  for (const regime of Object.keys(rt)) for (const s of rt[regime].top_samples) if (Math.abs(s.top_feature_normalized_value) > 5) over++;
  console.log('  |z|>5 top samples: ' + over);
}