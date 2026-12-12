import { readFileSync } from 'node:fs';
const p = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152516.json';
const b = JSON.parse(readFileSync(p, 'utf8'));
console.log('top-level keys:', Object.keys(b));
// manifest / dataset info
for (const k of ['manifest', 'dataset', 'training', 'provenance', 'metadata']) {
  if (b[k]) console.log(`\n--- ${k} ---`, JSON.stringify(b[k]).slice(0, 1500));
}
// Look for any positive_window / regime count fields anywhere.
const flat = JSON.stringify(b);
for (const needle of ['positive_window', 'dataset_key', 'training_rows', 'regime', 'sample_count', 'row_count']) {
  const idx = flat.indexOf(needle);
  if (idx >= 0) console.log(`\ncontains "${needle}" near:`, flat.slice(Math.max(0, idx - 80), idx + 120));
}