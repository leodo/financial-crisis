import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
function get(id) { return JSON.parse(readFileSync(dir + id + '.json', 'utf8')); }
const base = get('us_formal_family_hybrid_20261211T235755');
const r1 = get('us_formal_family_hybrid_20261212T022200');
const r2 = get('us_formal_family_hybrid_20261212T022437');
function metrics(b, hz) {
  const h = b.horizons.find((x) => x.horizon_days === hz);
  const rs = h.evaluation.regime_separation;
  const fsu = h.threshold_diagnostics.final_summary;
  const ev = h.evaluation;
  return {
    thr: h.decision_threshold,
    pw_lift: rs.positive_window_lift_vs_normal,
    ew_lift: rs.early_warning_lift_vs_normal,
    nm_avg: rs.normal_avg_probability,
    nm_hit: fsu.normal_hit_rate,
    prec: fsu.precision,
    rec: fsu.recall,
    brier: ev.brier_score,
    ece: ev.ece,
    diag: rs.diagnosis,
  };
}
for (const hz of [5, 20, 60]) {
  const a = metrics(base, hz), b = metrics(r1, hz), c = metrics(r2, hz);
  console.log('=== ' + hz + 'd ===');
  console.log('  metric        T235755(base)  T022200(bound)  T022437(bound+clip)');
  for (const k of Object.keys(a)) {
    const fmt = (v) => (typeof v === 'number' ? v.toFixed(3) : String(v)).padEnd(15);
    console.log('  ' + k.padEnd(12) + ' ' + fmt(a[k]) + fmt(b[k]) + fmt(c[k]));
  }
}