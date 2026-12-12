import { readFileSync } from 'node:fs';
const base = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_';
function load(id) {
  return JSON.parse(readFileSync(base + id + '.json', 'utf8'));
}
// Find the object containing "precision" and "recall" and "early_warning_hit_rate".
function findMetrics(obj, path = '') {
  if (obj && typeof obj === 'object') {
    if (obj.precision !== undefined && obj.recall !== undefined && obj.early_warning_hit_rate !== undefined) {
      console.log(`  found at ${path}:`, JSON.stringify(obj, null, 1));
      return true;
    }
    for (const [k, v] of Object.entries(obj)) {
      if (findMetrics(v, `${path}.${k}`)) return true;
    }
  }
  return false;
}
for (const [label, id] of [['r1 (v2,T152516)', '20261211T152516'], ['r2 (v3,T155907)', '20261211T155907']]) {
  console.log(`\n===== ${label} =====`);
  const b = load(id);
  const h = b.horizons.find((x) => x.horizon_days === 20);
  findMetrics(h, 'horizon20');
}