import { readFileSync } from 'node:fs';
const b = JSON.parse(
  readFileSync('artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T114256.json', 'utf8')
);
const h20 = b.horizons.find((h) => h.horizon_days === 20);
const coeffs = h20.raw_model.coefficients || [];
console.log(`20d intercept: ${h20.raw_model.intercept}`);
console.log(`20d coefficient count: ${coeffs.length}`);
// Sort by |weight| desc.
const sorted = [...coeffs].sort((a, b2) => Math.abs(b2.weight) - Math.abs(a.weight));
console.log('\n=== 20d coefficients sorted by |weight| (top 25) ===');
for (const c of sorted.slice(0, 25)) {
  console.log(`  ${c.name}: ${c.weight.toFixed(4)}`);
}
// Specifically the top separating features.
console.log('\n=== top-separating features: their 20d coefficients ===');
const watch = [
  'trigger_score',
  'overall_score',
  'us_nfci_percentile_10y',
  'us_nfci_level',
  'us_baa_10y_spread_change_20d',
  'us_curve_10y2y_level',
  'us_unemployment_level',
  'structural_score',
  'us_stlfsi_percentile_10y',
  'us_baa_10y_spread_acceleration_20d',
];
for (const name of watch) {
  const c = coeffs.find((x) => x.name === name);
  console.log(`  ${name}: ${c ? c.weight.toFixed(4) : '(not found)'}`);
}
// Count zero coefficients.
const zeros = coeffs.filter((c) => Math.abs(c.weight) < 1e-9);
console.log(`\n=== zero coefficients: ${zeros.length}/${coeffs.length} ===`);
console.log(zeros.map((c) => c.name).join(', '));
// feature_stats for the watch features (to understand normalization).
console.log('\n=== feature_stats (mean/std) for watch features ===');
const stats = h20.raw_model.feature_stats || [];
for (const name of watch) {
  const s = stats.find((x) => x.name === name);
  if (s) console.log(`  ${name}: mean=${s.mean?.toFixed(4)} std=${s.std_dev?.toFixed(4)}`);
}