import { readFileSync } from 'node:fs';

const ids = {
  'r1': 'us_formal_family_hybrid_20261211T152516',
  'K=5': 'us_formal_family_hybrid_20261211T235755',
};

for (const [label, id] of Object.entries(ids)) {
  const path = `artifacts/research/model-bundles/generated/${id}.json`;
  const b = JSON.parse(readFileSync(path, 'utf8'));
  console.log(`\n### ${label}`);

  for (const hz of [5, 20, 60]) {
    const h = b.horizons.find((x) => x.horizon_days === hz);
    if (!h) continue;

    const ev = h.evaluation || {};
    const rs = ev.regime_separation || {};
    const td = h.threshold_diagnostics || {};
    const fsu = td.final_summary || {};

    console.log(
      `${hz}d: thr=${h.decision_threshold} pw_lift=${rs.positive_window_lift_vs_normal?.toFixed?.(3)} ew_lift=${rs.early_warning_lift_vs_normal?.toFixed?.(3)} nm_avg=${rs.normal_avg_probability?.toFixed?.(4)} | precision=${fsu.precision} recall=${fsu.recall} normal_hit=${fsu.normal_hit_rate} | brier=${ev.brier_score?.toFixed?.(4)}`
    );
  }
}