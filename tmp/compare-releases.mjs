import { readFileSync } from 'node:fs';

const BASE = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T114256.json';
const NEW = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152516.json';

function load(p) { return JSON.parse(readFileSync(p, 'utf8')); }

function horizonMap(bundle) {
  const m = {};
  for (const h of bundle.horizons || []) {
    const rs = (h.evaluation && h.evaluation.regime_separation) || {};
    const td = h.threshold_diagnostics || {};
    const fs = td.final_summary || {};
    m[h.horizon_days] = {
      decision_threshold: h.decision_threshold,
      base_threshold: td.base_threshold,
      final_threshold: td.final_threshold,
      repair_reason: td.repair_reason,
      normal_hit_rate: fs.normal_hit_rate,
      precision: fs.precision,
      recall: fs.recall,
      ew_hit_rate: fs.early_warning_hit_rate,
      calibration_retained: h.calibration != null,
      pw_avg: rs.positive_window_avg_probability,
      normal_avg: rs.normal_avg_probability,
      pw_lift: rs.positive_window_lift_vs_normal,
      ew_lift: rs.early_warning_lift_vs_normal,
      pw_n: rs.positive_window_sample_count,
      diagnosis: rs.diagnosis,
    };
  }
  return m;
}

const base = horizonMap(load(BASE));
const neo = horizonMap(load(NEW));

const fmt = v => (v == null ? '-' : (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(4)) : String(v)));
const fields = [
  ['decision_threshold', 'threshold'],
  ['final_threshold', 'final_thr'],
  ['base_threshold', 'base_thr'],
  ['pw_avg', 'pw_avg'],
  ['normal_avg', 'normal_avg'],
  ['pw_lift', 'pw_lift'],
  ['ew_lift', 'ew_lift'],
  ['normal_hit_rate', 'normal_fire'],
  ['precision', 'precision'],
  ['recall', 'recall'],
  ['ew_hit_rate', 'ew_hit_rate'],
  ['pw_n', 'pw_n'],
  ['calibration_retained', 'calib_kept'],
];

for (const hz of [5, 20, 60]) {
  const b = base[hz] || {}, n = neo[hz] || {};
  console.log('===== horizon ' + hz + 'd =====');
  console.log('field              baseline(T114256)     new(T152516)');
  for (const [k, label] of fields) {
    console.log(label.padEnd(16) + fmt(b[k]).padEnd(22) + fmt(n[k]));
  }
  console.log('diagnosis          ' + String(b.diagnosis) + '   ->   ' + String(n.diagnosis));
  console.log('repair_reason      ' + String(b.repair_reason) + '   ->   ' + String(n.repair_reason));
  console.log('');
}