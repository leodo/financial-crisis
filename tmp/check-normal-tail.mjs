import { readFileSync } from 'node:fs';

const ids = {
  'r1 (no clip)': 'us_formal_family_hybrid_20261211T152516',
  'K=5': 'us_formal_family_hybrid_20261211T235755',
};

for (const [label, id] of Object.entries(ids)) {
  const path = `artifacts/research/model-bundles/generated/${id}.json`;
  const b = JSON.parse(readFileSync(path, 'utf8'));
  const h20 = b.horizons.find((x) => x.horizon_days === 20);
  if (!h20 || !h20.regime_tail_diagnostics) continue;

  console.log(`\n### ${label} 20d normal regime tail:`);
  const normalTail = h20.regime_tail_diagnostics.find((r) => r.regime === 'normal');
  if (normalTail) {
    console.log(
      `  p50=${normalTail.p50?.toFixed?.(4)} p90=${normalTail.p90?.toFixed?.(4)} p95=${normalTail.p95?.toFixed?.(4)} max=${normalTail.max?.toFixed?.(4)}`
    );
    console.log(`  Unimodal check: p50/p90 ratio = ${(normalTail.p50 / normalTail.p90).toFixed(2)}`);
    console.log(`  (r1 was bimodal: p50=0.0099 but p90=0.979, ratio=0.01)`);
  }
}