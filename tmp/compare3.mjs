import { readFileSync } from 'node:fs';
const REL = {
  base: 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T114256.json',
  r1: 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152516.json',
  r2: 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152943.json',
};
function load(p) { return JSON.parse(readFileSync(p, 'utf8')); }
function horizonMap(bundle) {
  const m = {};
  for (const h of bundle.horizons || []) {
    const rs = (h.evaluation && h.evaluation.regime_separation) || {};
    const td = h.threshold_diagnostics || {};
    const fs = td.final_summary || {};
    const coefs = (h.raw_model && h.raw_model.coefficients) || [];
    const imp = coefs.find(c => /imminent_stress/.test(c.name));
    m[h.horizon_days] = {
      threshold: h.decision_threshold,
      base_thr: td.base_threshold,
      repair: td.repair_reason,
      normal_fire: fs.normal_hit_rate,
      precision: fs.precision,
      recall: fs.recall,
      ew_hit: fs.early_warning_hit_rate,
      calib: h.calibration != null,
      pw_avg: rs.positive_window_avg_probability,
      normal_avg: rs.normal_avg_probability,
      pwbuf_avg: rs.pre_warning_buffer_avg_probability,
      pw_lift: rs.positive_window_lift_vs_normal,
      ew_lift: rs.early_warning_lift_vs_normal,
      pw_n: rs.positive_window_sample_count,
      diag: rs.diagnosis,
      imp_w: imp ? imp.weight : null,
      imp_rank: imp ? (coefs.slice().sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).findIndex(c => /imminent_stress/.test(c.name)) + 1) : null,
      ncoef: coefs.length,
    };
  }
  return m;
}
const M = { base: horizonMap(load(REL.base)), r1: horizonMap(load(REL.r1)), r2: horizonMap(load(REL.r2)) };
const fmt = v => (v == null ? '-' : (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(4)) : String(v)));
const fields = [
  ['threshold', 'threshold'], ['base_thr', 'base_thr'], ['pw_avg', 'pw_avg'], ['normal_avg', 'normal_avg'],
  ['pwbuf_avg', 'pwbuf_avg'], ['pw_lift', 'pw_lift'], ['ew_lift', 'ew_lift'], ['normal_fire', 'normal_fire'],
  ['precision', 'precision'], ['recall', 'recall'], ['ew_hit', 'ew_hit_rate'], ['pw_n', 'pw_n'],
  ['calib', 'calib_kept'], ['imp_w', 'imp_stress_w'], ['imp_rank', 'imp_rank'], ['ncoef', 'n_coef'],
];
for (const hz of [5, 20, 60]) {
  console.log('===== horizon ' + hz + 'd =====');
  console.log('field             base(T114256)      r1(w=8.0)        r2(w=5.0)');
  for (const [k, label] of fields) {
    console.log(label.padEnd(15) + fmt(M.base[hz][k]).padEnd(18) + fmt(M.r1[hz][k]).padEnd(18) + fmt(M.r2[hz][k]));
  }
  console.log('diag              ' + [M.base[hz].diag, M.r1[hz].diag, M.r2[hz].diag].map(s => String(s).padEnd(18)).join(''));
  console.log('repair            ' + [M.base[hz].repair, M.r1[hz].repair, M.r2[hz].repair].map(s => String(s).slice(0, 16).padEnd(18)).join(''));
  console.log('');
}