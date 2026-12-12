import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
function load(id) {
  return JSON.parse(readFileSync(dir + id + '.json', 'utf8'));
}
const ids = {
  'T114256 (olddataset pw1.30)': 'us_formal_family_hybrid_20261211T114256',
  'T145013 (olddataset pw2.60)': 'us_formal_family_hybrid_20261211T145013',
};
for (const [label, id] of Object.entries(ids)) {
  const b = load(id);
  console.log(`\n========== ${label} (${id}) ==========`);
  for (const hz of [5, 20, 60]) {
    const h = b.horizons.find((x) => x.horizon_days === hz);
    if (!h) continue;
    const calib = h.calibration ? `alpha=${h.calibration.alpha.toFixed(3)}` : 'NONE';
    const ev = h.evaluation || {};
    const rs = ev.regime_separation || {};
    console.log(
      `${hz}d: threshold=${h.decision_threshold} calib=${calib} | ` +
        `posWindow_avg=${rs.positive_window_avg_probability} normal_avg=${rs.normal_avg_probability} ` +
        `pw_lift=${rs.positive_window_lift_vs_normal?.toFixed?.(3)} ew_lift=${rs.early_warning_lift_vs_normal?.toFixed?.(3)} ` +
        `brier=${ev.brier_score?.toFixed?.(4)} ece=${ev.ece?.toFixed?.(4)}`
    );
    const td = h.threshold_diagnostics;
    if (td) {
      console.log(
        `     td: base=${td.base_threshold} final=${td.final_threshold} repair=${td.repair_reason} ` +
          `pw_cap=${td.early_warning_probability_cap}`
      );
      const fs = td.final_summary;
      if (fs) {
        console.log(
          `     final_summary: precision=${fs.precision} recall=${fs.recall} ` +
            `normal_hit=${fs.normal_hit_rate} early_warning_hit=${fs.early_warning_hit_rate} pw_hit=${fs.positive_window_hit_rate}`
        );
      }
    }
  }
}