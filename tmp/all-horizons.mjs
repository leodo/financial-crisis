import { readFileSync } from 'node:fs';
const base = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_';
function load(id) {
  return JSON.parse(readFileSync(base + id + '.json', 'utf8'));
}
function horizonMetrics(bundle, hd) {
  const h = bundle.horizons.find((x) => x.horizon_days === hd);
  if (!h) return null;
  const ev = h.evaluation || {};
  const rs = ev.regime_separation || {};
  const td = h.threshold_diagnostics || {};
  const fs = td.final_summary || {};
  return {
    threshold: h.decision_threshold,
    repair_reason: td.repair_reason,
    pw_lift: rs.positive_window_lift_vs_normal,
    ew_lift: rs.early_warning_lift_vs_normal,
    pw_avg: rs.positive_window_avg_probability,
    normal_avg: rs.normal_avg_probability,
    precision: fs.precision,
    recall: fs.recall,
    ew_hit_rate: fs.early_warning_hit_rate,
    normal_hit_rate: fs.normal_hit_rate,
    brier: ev.brier_score,
  };
}
for (const [label, id] of [['r1 (v2)', '20261211T152516'], ['r2 (v3)', '20261211T155907']]) {
  const b = load(id);
  console.log(`\n===== ${label} =====`);
  for (const hd of [5, 20, 60]) {
    const m = horizonMetrics(b, hd);
    console.log(`  [${hd}d] ${JSON.stringify(m)}`);
  }
}