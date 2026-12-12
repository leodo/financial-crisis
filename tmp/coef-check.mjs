import { readFileSync } from 'node:fs';
const N = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152516.json';
const o = JSON.parse(readFileSync(N, 'utf8'));
for (const hz of [5, 20, 60]) {
  const h = o.horizons.find(x => x.horizon_days === hz);
  const coefs = h.raw_model.coefficients;
  const imp = coefs.find(c => /imminent_stress/.test(c.name));
  const zero = coefs.filter(c => Math.abs(c.weight) < 1e-9).length;
  const sorted = coefs.slice().sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  const rank = sorted.findIndex(c => /imminent_stress/.test(c.name));
  console.log('=== ' + hz + 'd: total=' + coefs.length + ' zero-coefs=' + zero + ' ===');
  console.log('  imminent_stress weight: ' + (imp ? imp.weight.toFixed(4) : 'NOT FOUND') + '  rank(by |w|): ' + (rank + 1) + '/' + coefs.length);
  console.log('  top 10: ' + sorted.slice(0, 10).map(c => c.name.replace('family_proxy__', 'fp:').replace('us_', '') + '=' + c.weight.toFixed(2)).join(', '));
  // show the strong-signal raw features the diagnosis flagged as zeroed
  for (const nm of ['trigger_score', 'overall_score', 'us_curve_10y2y_level', 'structural_score', 'us_nfci_percentile_10y', 'us_stlfsi_percentile_10y', 'us_baa_10y_spread_change_20d']) {
    const c = coefs.find(x => x.name === nm);
    if (c) console.log('    raw ' + nm + ' = ' + c.weight.toFixed(4));
  }
}