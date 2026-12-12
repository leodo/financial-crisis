import { readFileSync } from 'node:fs';

const ids = {
  'r1 (no clip)': 'us_formal_family_hybrid_20261211T152516',
  'zclip K=8': 'us_formal_family_hybrid_20261211T235549',
};

for (const [label, id] of Object.entries(ids)) {
  const path = `artifacts/research/model-bundles/generated/${id}.json`;
  const b = JSON.parse(readFileSync(path, 'utf8'));
  console.log(`\n### ${label} (${id})`);

  for (const hz of [5, 20, 60]) {
    const h = b.horizons.find((x) => x.horizon_days === hz);
    if (!h) continue;

    const ev = h.evaluation || {};
    const rs = ev.regime_separation || {};
    const td = h.threshold_diagnostics || {};
    const fsu = td.final_summary || {};
    const calib = h.calibration ? `alpha=${h.calibration.alpha?.toFixed?.(3)}` : 'NONE';

    console.log(
      `${hz}d: thr=${h.decision_threshold} calib=${calib} | pw_avg=${rs.positive_window_avg_probability?.toFixed?.(4)} nm_avg=${rs.normal_avg_probability?.toFixed?.(4)} pw_lift=${rs.positive_window_lift_vs_normal?.toFixed?.(3)} ew_lift=${rs.early_warning_lift_vs_normal?.toFixed?.(3)} | base=${td.base_threshold} final=${td.final_threshold} repair=${td.repair_reason}`
    );

    if (fsu.precision !== undefined) {
      console.log(
        `     precision=${fsu.precision} recall=${fsu.recall} normal_hit=${fsu.normal_hit_rate} ew_hit=${fsu.early_warning_hit_rate}`
      );
    }

    // Check normal regime tail diagnostics (p50/p90/p95).
    if (h.regime_tail_diagnostics) {
      const normalTail = h.regime_tail_diagnostics.find((r) => r.regime === 'normal');
      if (normalTail) {
        console.log(
          `     normal tail: p50=${normalTail.p50?.toFixed?.(4)} p90=${normalTail.p90?.toFixed?.(4)} p95=${normalTail.p95?.toFixed?.(4)} max=${normalTail.max?.toFixed?.(4)}`
        );
      }
    }

    // Check brier/ece if present.
    if (ev.brier_score !== undefined) {
      console.log(`     brier=${ev.brier_score?.toFixed?.(4)} ece=${ev.ece?.toFixed?.(4)}`);
    }
  }
}