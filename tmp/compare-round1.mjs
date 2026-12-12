import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
function get(id) { return JSON.parse(readFileSync(dir + id + '.json', 'utf8')); }
const base = get('us_formal_family_hybrid_20261211T235755');
const cand = get('us_formal_family_hybrid_20261212T022200');
function metrics(b, hz) {
  const h = b.horizons.find((x) => x.horizon_days === hz);
  const rs = h.evaluation.regime_separation;
  const fsu = h.threshold_diagnostics.final_summary;
  const ev = h.evaluation;
  const nm = rs.regime_tail_diagnostics.normal;
  return {
    thr: h.decision_threshold,
    pw_lift: rs.positive_window_lift_vs_normal,
    ew_lift: rs.early_warning_lift_vs_normal,
    nm_avg: rs.normal_avg_probability,
    pw_avg: rs.positive_window_avg_probability,
    pwb_avg: rs.pre_warning_buffer_avg_probability,
    nm_hit: fsu.normal_hit_rate,
    prec: fsu.precision,
    rec: fsu.recall,
    brier: ev.brier_score,
    ece: ev.ece,
    nm_p90: nm.p90_probability,
    diag: rs.diagnosis,
  };
}
for (const hz of [5, 20, 60]) {
  const a = metrics(base, hz), c = metrics(cand, hz);
  console.log('=== ' + hz + 'd ===');
  for (const k of Object.keys(a)) {
    const av = typeof a[k] === 'number' ? a[k].toFixed(3) : a[k];
    const cv = typeof c[k] === 'number' ? c[k].toFixed(3) : c[k];
    let chg = '';
    if (typeof a[k] === 'number' && a[k] !== 0) chg = (((c[k] - a[k]) / Math.abs(a[k])) * 100).toFixed(0) + '%';
    console.log('  ' + k + ': base=' + av + '  cand=' + cv + '  ' + chg);
  }
}