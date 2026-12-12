import { readFileSync } from 'node:fs';

const path = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152516.json';
const b = JSON.parse(readFileSync(path, 'utf8'));
const h20 = b.horizons.find((x) => x.horizon_days === 20);
const rs = h20.evaluation?.regime_separation;

console.log('regime_tail_diagnostics type:', typeof rs.regime_tail_diagnostics);
console.log('is array:', Array.isArray(rs.regime_tail_diagnostics));
if (Array.isArray(rs.regime_tail_diagnostics)) {
  console.log('length:', rs.regime_tail_diagnostics.length);
  console.log('first element:', JSON.stringify(rs.regime_tail_diagnostics[0], null, 2));
} else {
  console.log('value:', JSON.stringify(rs.regime_tail_diagnostics, null, 2).slice(0, 300));
}