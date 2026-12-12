import { readFileSync } from 'node:fs';
const base = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_';
const b = JSON.parse(readFileSync(base + '20261211T155907.json', 'utf8'));
const h = b.horizons.find((x) => x.horizon_days === 20);
console.log('horizon 20d keys:', Object.keys(h));
console.log('\nraw_model keys:', h.raw_model ? Object.keys(h.raw_model) : '(none)');
if (h.raw_model && h.raw_model.coefficients) {
  const imminent = h.raw_model.coefficients.filter((c) => String(c.feature || c.name).includes('imminent'));
  console.log('imminent_stress coeffs:', JSON.stringify(imminent));
  console.log('total coeffs:', h.raw_model.coefficients.length);
  console.log('sample coeff shape:', JSON.stringify(h.raw_model.coefficients[0]));
}
console.log('\nevaluation keys:', Object.keys(h.evaluation || {}));
const ev = h.evaluation;
if (ev) {
  console.log('regime_separation keys:', Object.keys(ev.regime_separation || {}));
  console.log('full regime_separation:', JSON.stringify(ev.regime_separation, null, 1).slice(0, 1200));
}
// Look for precision/recall anywhere.
const flat = JSON.stringify(b);
for (const needle of ['"precision"', '"recall"', 'normal_day', 'trigger_rate', 'confusion']) {
  const idx = flat.indexOf(needle);
  if (idx >= 0) console.log(`\n"${needle}" near:`, flat.slice(idx, idx + 160));
}