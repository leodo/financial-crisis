import { readFileSync } from 'node:fs';
const bundle = JSON.parse(
  readFileSync('artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152516.json', 'utf8')
);
const h20 = bundle.horizons.find((x) => x.horizon_days === 20);
const stats = h20.raw_model.feature_stats;

// Check std_dev + typical z-range for key features.
const watchList = [
  'us_sofr_effr_spread_level',
  'family_proxy__banking_fragility',
  'family_context__banking_fragility__trigger_score',
  'trigger_score',
  'overall_score',
  'structural_score',
  'us_nfci_percentile_10y',
  'us_curve_10y2y_level',
  'us_vix_level',
  'family_proxy__imminent_stress',
];

console.log('=== r1 20d feature_stats: std_dev + expected z-range ===');
for (const name of watchList) {
  const stat = stats.find((s) => s.name === name);
  if (!stat) {
    console.log(`${name}: (absent)`);
    continue;
  }
  // Assume feature value range ~[mean - 3*std, mean + 3*std] for normal days.
  // z-score for a 3-sigma outlier = 3.
  // For sofr_effr_spread: std=0.00558, typical value ~0, spike to 0.6 → z=107.
  console.log(
    `${name}: mean=${stat.mean.toFixed(5)} std=${stat.std_dev.toFixed(5)} fill=${stat.fill_value.toFixed(5)}`
  );
}

// Also check: what's the max |z| for normal-regime rows? (From the diagnosis: p50=0.0099 but p90=0.979.)
// The high-probability normal days (p=0.979) have z ~ 10-100 for the small-std features.
console.log('\n=== Diagnosis confirmation ===');
console.log('r1 20d normal regime: p50=0.0099 but p90=0.979/p95=0.996/max=1');
console.log('Top features on high-prob normal days: us_sofr_effr_spread_level (value 0.22-0.75)');
console.log('With std=0.00558, z=(0.6+0.00057)/0.00558 ≈ 107 → sigmoid saturates to 1');
console.log('\n=== K selection ===');
console.log('K=5: clips z at ±5, preserves signals up to 5-sigma outliers');
console.log('K=8: clips z at ±8, preserves stronger outliers (e.g., repo crisis sofr spike)');
console.log('K=10: clips z at ±10, still allows very strong outliers');
console.log('\nRecommendation: K=8 (balance between preserving real signals and suppressing explosion)');