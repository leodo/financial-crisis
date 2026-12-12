import { readFileSync, existsSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const ids = {
  'baseline T114256': 'us_formal_family_hybrid_20261211T114256',
  'r1 w8.0 T152516': 'us_formal_family_hybrid_20261211T152516',
  'r2 w5.0 T152943': 'us_formal_family_hybrid_20261211T152943',
};
for (const [label, id] of Object.entries(ids)) {
  const path = dir + id + '.json';
  if (!existsSync(path)) {
    console.log(`\n### ${label}: FILE NOT FOUND (${path})`);
    continue;
  }
  const b = JSON.parse(readFileSync(path, 'utf8'));
  console.log(`\n### ${label} (${id})`);
  for (const hz of [5, 20, 60]) {
    const h = b.horizons.find((x) => x.horizon_days === hz);
    if (!h) continue;
    const ev = h.evaluation || {};
    const rs = ev.regime_separation || {};
    const td = h.threshold_diagnostics || {};
    const calib = h.calibration ? `alpha=${h.calibration.alpha?.toFixed?.(3)}` : 'NONE';
    console.log(
      `${hz}d: thr=${h.decision_threshold} calib=${calib} | pw_avg=${rs.positive_window_avg_probability?.toFixed?.(4)} nm_avg=${rs.normal_avg_probability?.toFixed?.(4)} pw_lift=${rs.positive_window_lift_vs_normal?.toFixed?.(3)} ew_lift=${rs.early_warning_lift_vs_normal?.toFixed?.(3)} | base=${td.base_threshold} final=${td.final_threshold} repair=${td.repair_reason}`
    );
    if (hz === 20) {
      const fs = td.final_summary;
      if (fs)
        console.log(
          `     final_summary: precision=${fs.precision} recall=${fs.recall} normal_hit=${fs.normal_hit_rate} ew_hit=${fs.early_warning_hit_rate}`
        );
      // imminent_stress coefficient.
      const coeffs = h.raw_model?.coefficients || [];
      const imp = coeffs.find((c) => c.name === 'family_proxy__imminent_stress');
      console.log(`     imminent_stress coeff: ${imp ? imp.weight.toFixed(4) : '(absent)'}`);
      const sorted = [...coeffs].sort((a, b2) => Math.abs(b2.weight) - Math.abs(a.weight));
      console.log(`     top5 |coeff|: ${sorted.slice(0, 5).map((c) => `${c.name}=${c.weight.toFixed(2)}`).join(', ')}`);
    }
  }
}