import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261211T235755.json', 'utf8'));
const h = b.horizons.find((x) => x.horizon_days === 20);
const coeffs = h.raw_model.coefficients;
const stats = h.raw_model.feature_stats;
const smap = {};
for (const s of stats) smap[s.name] = s;

// Large-weight features and their contribution at various z levels.
console.log('=== contribution = |w| * |z| at saturation threshold ===');
console.log('sigmoid saturates (~p>0.95) when |w*z + intercept| > ~3. intercept=-4.59 (approx).');
console.log('For a single feature to push p>0.95 alone, need |w*z| > ~3+4.59 = 7.6 (if z sign aligns).\n');
const large = coeffs.filter((c) => Math.abs(c.weight) > 1.0).sort((a, b2) => Math.abs(b2.weight) - Math.abs(a.weight));
for (const c of large) {
  const s = smap[c.name] || {};
  const std = s.std_dev;
  // z needed for |w*z| = 3 (partial saturation contribution)
  const zFor3 = 3 / Math.abs(c.weight);
  // what raw value gives that z (assuming mean~0 for centered)
  console.log(
    c.name + ': w=' + c.weight.toFixed(3) +
    '  z_for_|wz|=3: ' + zFor3.toFixed(2) +
    '  std=' + (std !== undefined ? std.toFixed(4) : 'n/a') +
    '  raw_for_z=' + zFor3.toFixed(1) + 'std=' + (std !== undefined ? (zFor3 * std).toFixed(3) : 'n/a')
  );
}

// Specifically deficit_gdp_impulse_3y: val=-8.41, z=-3.6, w=-1.842, contrib=6.6
console.log('\n=== us_federal_deficit_gdp_impulse_3y detail ===');
const s = smap['us_federal_deficit_gdp_impulse_3y'];
console.log('mean=' + s.mean.toFixed(5) + ' std=' + s.std_dev.toFixed(5) + ' fill=' + (s.fill_value !== undefined ? s.fill_value.toFixed(5) : 'n/a'));
console.log('val=-8.41 -> z=(-8.41-(-0.1747))/2.2986=' + ((-8.41 - s.mean) / s.std_dev).toFixed(2));
console.log('w*z = -1.842 * -3.6 = ' + (-1.842 * -3.6).toFixed(2) + ' (positive, pushes p up)');
console.log('This feature has NEGATIVE weight and NEGATIVE value -> positive contribution.');
console.log('Is -8.41 a typical normal-day value or an outlier? mean=' + s.mean.toFixed(3) + ' std=' + s.std_dev.toFixed(3) + ' -> -8.41 is ' + ((-8.41 - s.mean) / s.std_dev).toFixed(1) + ' std below mean.');