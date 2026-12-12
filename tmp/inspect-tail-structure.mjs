import { readFileSync } from 'node:fs';

const path = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T235755.json';
const b = JSON.parse(readFileSync(path, 'utf8'));
const h20 = b.horizons.find((x) => x.horizon_days === 20);

console.log('20d horizon keys:', Object.keys(h20));
if (h20.regime_tail_diagnostics) {
  console.log('regime_tail_diagnostics:', JSON.stringify(h20.regime_tail_diagnostics, null, 2).slice(0, 500));
} else {
  console.log('regime_tail_diagnostics: (absent)');
  // Check evaluation structure.
  if (h20.evaluation) {
    console.log('evaluation keys:', Object.keys(h20.evaluation));
    if (h20.evaluation.regime_separation) {
      console.log('regime_separation keys:', Object.keys(h20.evaluation.regime_separation));
    }
  }
}