import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
console.log('=== formal datasets (main + ext) ===');
const ds = db
  .prepare(
    `SELECT dataset_key, split_name, COUNT(*) n, MIN(as_of_date) mn, MAX(as_of_date) mx
     FROM analytics_formal_dataset_rows
     WHERE dataset_key LIKE 'formal_v2_main%' OR dataset_key LIKE 'formal_v1_ext%'
     GROUP BY dataset_key, split_name ORDER BY dataset_key`
  )
  .all();
const byKey = {};
for (const r of ds) {
  byKey[r.dataset_key] ??= { splits: [], total: 0, mn: 'z', mx: '' };
  byKey[r.dataset_key].splits.push(`${r.split_name}=${r.n}`);
  byKey[r.dataset_key].total += r.n;
  if (r.mn < byKey[r.dataset_key].mn) byKey[r.dataset_key].mn = r.mn;
  if (r.mx > byKey[r.dataset_key].mx) byKey[r.dataset_key].mx = r.mx;
}
for (const [k, v] of Object.entries(byKey)) {
  console.log(`${k}: total=${v.total} range=${v.mn}..${v.mx} | ${v.splits.join(' ')}`);
}
// 144513 20d calibration detail.
console.log('\n=== T144513 20d calibration detail ===');
const b = JSON.parse(
  readFileSync('artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T144513.json', 'utf8')
);
const h20 = b.horizons.find((h) => h.horizon_days === 20);
console.log('calibration:', JSON.stringify(h20.calibration));
const td = h20.threshold_diagnostics;
console.log('calibration_regime_evidence:');
for (const e of td.calibration_regime_evidence || []) {
  console.log(`  ${e.regime}: rows=${e.full_row_count} pos=${e.positive_label_count} avg_target=${e.avg_training_target} avg_wt=${e.avg_objective_weight}`);
}
console.log('selected_pos/neg:', td.selected_positive_count, '/', td.selected_negative_count);