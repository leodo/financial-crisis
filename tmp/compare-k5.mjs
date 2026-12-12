import { readFileSync } from 'node:fs';

const ids = {
  'r1 (no clip)': 'us_formal_family_hybrid_20261211T152516',
  'zclip K=8': 'us_formal_family_hybrid_20261211T235549',
  'zclip K=5': 'us_formal_family_hybrid_20261211T235755',
};

for (const [label, id] of Object.entries(ids)) {
  const path = `artifacts/research/model-bundles/generated/${id}.json`;
  const b = JSON.parse(readFileSync(path, 'utf8'));
  const h20 = b.horizons.find((x) => x.horizon_days === 20);
  if (!h20) continue;

  const ev = h20.evaluation || {};
  const rs = ev.regime_separation || {};
  const td = h20.threshold_diagnostics || {};
  const fsu = td.final_summary || {};

  console.log(
    `${label}: 20d thr=${h20.decision_threshold} pw_avg=${rs.positive_window_avg_probability?.toFixed?.(4)} nm_avg=${rs.normal_avg_probability?.toFixed?.(4)} pw_lift=${rs.positive_window_lift_vs_normal?.toFixed?.(3)} ew_lift=${rs.early_warning_lift_vs_normal?.toFixed?.(3)} | precision=${fsu.precision} recall=${fsu.recall} normal_hit=${fsu.normal_hit_rate} | brier=${ev.brier_score?.toFixed?.(4)}`
  );
}