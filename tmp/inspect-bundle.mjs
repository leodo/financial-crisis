import { readFileSync } from 'node:fs';

const targets = new Set([
  'decision_threshold','regime_separation','threshold_diagnostics','normal_hit_rate',
  'calibration','positive_window_avg_probability','normal_avg_probability',
  'positive_window_lift_vs_normal','early_warning_lift_vs_normal','repair_reason',
  'horizon_days','final_summary','base_threshold','final_threshold','calibration_retained',
  'early_warning_regime','diagnosis','base_hits','calibration_applied'
]);

function walk(o, path, out, depth = 0) {
  if (depth > 9 || out.length > 400) return;
  if (Array.isArray(o)) { o.forEach((v, i) => walk(v, path + '[' + i + ']', out, depth + 1)); return; }
  if (o && typeof o === 'object') {
    for (const k of Object.keys(o)) {
      if (targets.has(k)) {
        let v = o[k];
        let s = (v && typeof v === 'object') ? JSON.stringify(v).slice(0, 240) : String(v);
        out.push(path + '.' + k + ' = ' + s);
      }
      walk(o[k], path + '.' + k, out, depth + 1);
    }
  }
}

for (const f of process.argv.slice(2)) {
  let o;
  try { o = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { console.log('=== ' + f + ' === READ ERROR ' + e.message); continue; }
  const out = [];
  walk(o, '', out);
  console.log('=== ' + f + ' ===');
  console.log('TOP KEYS: ' + Object.keys(o).join(', '));
  console.log(out.slice(0, 120).join('\n'));
  console.log('');
}