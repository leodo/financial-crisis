import { readFileSync } from 'node:fs';
const base = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_';
function load(id) {
  return JSON.parse(readFileSync(base + id + '.json', 'utf8'));
}
function summaries(bundle) {
  const h = bundle.horizons.find((x) => x.horizon_days === 20);
  const td = h.threshold_diagnostics || {};
  const pick = (o) => o && ({
    threshold: o.threshold ?? o.decision_threshold,
    predicted_positive_count: o.predicted_positive_count,
    precision: o.precision,
    recall: o.recall,
    early_warning_hit_rate: o.early_warning_hit_rate,
    early_warning_row_count: o.early_warning_row_count,
    normal_hit_rate: o.normal_hit_rate,
    normal_row_count: o.normal_row_count,
    positive_window_hit_rate: o.positive_window_hit_rate,
    positive_window_row_count: o.positive_window_row_count,
  });
  const out = { threshold_diagnostics_keys: Object.keys(td) };
  for (const k of Object.keys(td)) {
    if (td[k] && typeof td[k] === 'object' && (td[k].precision !== undefined || td[k].normal_hit_rate !== undefined)) {
      out[k] = pick(td[k]);
    }
  }
  // also evaluation.final_summary if present
  const ev = h.evaluation || {};
  for (const k of Object.keys(ev)) {
    if (ev[k] && typeof ev[k] === 'object' && ev[k].precision !== undefined) out[`evaluation.${k}`] = pick(ev[k]);
  }
  return out;
}
for (const [label, id] of [['r1 (v2)', '20261211T152516'], ['r2 (v3)', '20261211T155907']]) {
  console.log(`\n===== ${label} =====`);
  console.log(JSON.stringify(summaries(load(id)), null, 1));
}