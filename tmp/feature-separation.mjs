import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const KEY = 'formal_v2_main_1990_daily:20261211T124358';
// Pull 20d rows: positive_window vs normal (all splits), for separation analysis.
const rows = db
  .prepare(
    `SELECT split_name, as_of_date, regime_20d, features_json
     FROM analytics_formal_dataset_rows
     WHERE dataset_key = ? AND regime_20d IN ('positive_window','normal')`
  )
  .all(KEY);
console.log(`total rows (pw+normal, 20d): ${rows.length}`);
const pw = rows.filter((r) => r.regime_20d === 'positive_window');
const nm = rows.filter((r) => r.regime_20d === 'normal');
console.log(`positive_window=${pw.length} normal=${nm.length}`);
// Parse features.
function parse(j) {
  try {
    return JSON.parse(j);
  } catch {
    return {};
  }
}
const pwF = pw.map((r) => parse(r.features_json));
const nmF = nm.map((r) => parse(r.features_json));
// Collect feature names.
const names = new Set();
for (const f of [...pwF, ...nmF]) for (const k of Object.keys(f)) names.add(k);
// AUC via Mann-Whitney (rank-based). Returns {auc, d, mean_pw, mean_nm}.
function stats(valsPw, valsNm) {
  const all = [...valsPw.map((v, i) => [v, 1, i]), ...valsNm.map((v, i) => [v, 0, i])];
  all.sort((a, b) => a[0] - b[0]);
  // assign ranks with tie averaging
  let i = 0;
  const ranks = new Array(all.length);
  while (i < all.length) {
    let j = i;
    while (j + 1 < all.length && all[j + 1][0] === all[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = avg;
    i = j + 1;
  }
  let sumPwRank = 0;
  for (let k = 0; k < all.length; k++) if (all[k][1] === 1) sumPwRank += ranks[k];
  const n1 = valsPw.length, n0 = valsNm.length;
  const auc = (sumPwRank - (n1 * (n1 + 1)) / 2) / (n1 * n0);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const std = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
  const mp = mean(valsPw), mn = mean(valsNm);
  const sp = std(valsPw), sn = std(valsNm);
  const pooled = Math.sqrt((sp * sp + sn * sn) / 2) || 1e-9;
  return { auc, d: (mp - mn) / pooled, mean_pw: mp, mean_nm: mn };
}
const results = [];
for (const name of names) {
  const vp = [], vn = [];
  for (const f of pwF) if (typeof f[name] === 'number' && isFinite(f[name])) vp.push(f[name]);
  for (const f of nmF) if (typeof f[name] === 'number' && isFinite(f[name])) vn.push(f[name]);
  if (vp.length < 20 || vn.length < 20) continue;
  const s = stats(vp, vn);
  results.push({ name, ...s, n_pw: vp.length, n_nm: vn.length });
}
// Sort by |AUC-0.5| descending.
results.sort((a, b) => Math.abs(b.auc - 0.5) - Math.abs(a.auc - 0.5));
console.log('\n=== top separating features (20d: positive_window vs normal) ===');
console.log('feature | AUC | |AUC-.5| | cohend | mean_pw | mean_nm');
for (const r of results.slice(0, 30)) {
  console.log(
    `${r.name} | ${r.auc.toFixed(3)} | ${Math.abs(r.auc - 0.5).toFixed(3)} | ${r.d.toFixed(3)} | ${r.mean_pw.toFixed(3)} | ${r.mean_nm.toFixed(3)}`
  );
}
console.log(`\n(total features analyzed: ${results.length})`);
console.log('\n=== features with |AUC-0.5| >= 0.05 (meaningful separation) ===');
const meaningful = results.filter((r) => Math.abs(r.auc - 0.5) >= 0.05);
console.log(`count: ${meaningful.length}`);
for (const r of meaningful) console.log(`  ${r.name}: AUC=${r.auc.toFixed(3)} d=${r.d.toFixed(3)}`);