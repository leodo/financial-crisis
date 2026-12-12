import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261211T235755.json', 'utf8'));
const h = b.horizons.find((x) => x.horizon_days === 20);
const smap = {};
for (const s of h.raw_model.feature_stats) smap[s.name] = s;
const cmap = {};
for (const c of h.raw_model.coefficients) cmap[c.name] = c.weight;

// Large-weight features to inspect.
const feats = [
  'us_baa_10y_spread_percentile_10y',
  'us_federal_deficit_gdp_impulse_3y',
  'us_baa_10y_spread_acceleration_20d',
  'us_federal_debt_gdp_change_8y',
  'us_unemployment_change_12m',
  'family_proxy__imminent_stress',
];

// Get evaluation-split normal-regime rows' feature values for these features.
// features are in features_json. We need regime_20d='normal' AND split_name='evaluation'.
const KEY = 'formal_v2_main_1990_daily:20261211T124358';
const rows = db
  .prepare(
    `SELECT as_of_date, features_json FROM analytics_formal_dataset_rows
     WHERE dataset_key = ? AND regime_20d = 'normal' AND split_name = 'evaluation'`
  )
  .all(KEY);
console.log('normal evaluation rows: ' + rows.length);

// For each feature, compute z distribution on normal rows, and the contribution w*z.
for (const f of feats) {
  const s = smap[f];
  const w = cmap[f];
  if (!s || w === undefined) { console.log(f + ': no stat/coeff'); continue; }
  const zs = [];
  let maxContrib = 0;
  let countAbove3 = 0;
  for (const r of rows) {
    let val = null;
    try {
      const fj = JSON.parse(r.features_json);
      val = fj[f];
    } catch {}
    if (val === null || val === undefined) continue;
    const z = (val - s.mean) / s.std_dev;
    zs.push(z);
    const contrib = w * z;
    if (contrib > maxContrib) maxContrib = contrib;
    if (contrib > 3.26) countAbove3++; // exceeds threshold-saturation contribution
  }
  zs.sort((a, b2) => a - b2);
  const p50 = zs[Math.floor(zs.length * 0.5)];
  const p90 = zs[Math.floor(zs.length * 0.9)];
  const p99 = zs[Math.floor(zs.length * 0.99)];
  console.log(
    f + ': w=' + w.toFixed(3) + ' std=' + s.std_dev.toFixed(4) +
    ' | normal z: p50=' + p50.toFixed(2) + ' p90=' + p90.toFixed(2) + ' p99=' + p99.toFixed(2) +
    ' | maxContrib=' + maxContrib.toFixed(2) + ' rowsWithContrib>3.26=' + countAbove3 + '/' + zs.length
  );
}