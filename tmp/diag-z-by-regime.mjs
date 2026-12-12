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

const feats = [
  'us_federal_deficit_gdp_impulse_3y',
  'us_federal_debt_gdp_change_8y',
  'us_unemployment_change_12m',
];
const KEY = 'formal_v2_main_1990_daily:20261211T124358';

// Compare z distribution: normal vs positive_window vs in_crisis.
for (const regime of ['normal', 'positive_window', 'in_crisis', 'pre_warning_buffer']) {
  const rows = db
    .prepare(
      `SELECT features_json FROM analytics_formal_dataset_rows
       WHERE dataset_key = ? AND regime_20d = ? AND split_name IN ('train','calibration','evaluation')`
    )
    .all(KEY, regime);
  console.log('\n=== ' + regime + ' (n=' + rows.length + ') ===');
  for (const f of feats) {
    const s = smap[f];
    const w = cmap[f];
    if (!s || w === undefined) continue;
    const zs = [];
    for (const r of rows) {
      let val = null;
      try { val = JSON.parse(r.features_json)[f]; } catch {}
      if (val === null || val === undefined) continue;
      zs.push((val - s.mean) / s.std_dev);
    }
    if (!zs.length) continue;
    zs.sort((a, b2) => a - b2);
    const p50 = zs[Math.floor(zs.length * 0.5)];
    const p90 = zs[Math.floor(zs.length * 0.9)];
    console.log('  ' + f + ' (w=' + w.toFixed(3) + '): z p50=' + p50.toFixed(2) + ' p90=' + p90.toFixed(2) + ' max=' + zs[zs.length-1].toFixed(2));
  }
}