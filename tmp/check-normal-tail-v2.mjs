import { readFileSync } from 'node:fs';

const ids = {
  'r1 (no clip)': 'us_formal_family_hybrid_20261211T152516',
  'K=5': 'us_formal_family_hybrid_20261211T235755',
};

for (const [label, id] of Object.entries(ids)) {
  const path = `artifacts/research/model-bundles/generated/${id}.json`;
  const b = JSON.parse(readFileSync(path, 'utf8'));
  const h20 = b.horizons.find((x) => x.horizon_days === 20);
  if (!h20) continue;

  const rs = h20.evaluation?.regime_separation;
  if (!rs || !rs.regime_tail_diagnostics) {
    console.log(`${label}: regime_tail_diagnostics absent`);
    continue;
  }

  console.log(`\n### ${label} 20d regime_tail_diagnostics:`);
  for (const regime of ['normal', 'positive_window', 'pre_warning_buffer']) {
    const tail = rs.regime_tail_diagnostics.find((r) => r.regime === regime);
    if (tail) {
      console.log(
        `  ${regime}: p50=${tail.p50?.toFixed?.(4)} p90=${tail.p90?.toFixed?.(4)} p95=${tail.p95?.toFixed?.(4)} max=${tail.max?.toFixed?.(4)}`
      );
    }
  }

  // Check diagnosis.
  if (rs.diagnosis) {
    console.log(`  diagnosis: ${rs.diagnosis}`);
  }
}