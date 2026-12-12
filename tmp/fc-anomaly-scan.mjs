import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const rows = (sql, ...p) => db.prepare(sql).all(...p);
const H2 = '2026-06-27'; // 刷新缺口起点；异常扫描窗口 2026-06-27..2026-12-11

function series(indicator, since = '2026-06-01') {
  return rows(
    `SELECT as_of_date d, value v FROM ts_indicator_observations
     WHERE indicator_id=? AND as_of_date>=? ORDER BY as_of_date`, indicator, since
  ).map(r => ({ d: r.d, v: r.value ?? r.v }));
}

function fmt(rowsArr, n = 12) {
  return rowsArr.slice(0, n).map(r => `${r.d}=${typeof r.v === 'number' ? +r.v.toFixed(3) : r.v}${r.note ? ' (' + r.note + ')' : ''}`).join('; ');
}

// ---- VIX ----
{
  const s = series('us_market_vix_close');
  const h2 = s.filter(r => r.d >= H2);
  const hist = s.filter(r => r.d < '2026-06-27' && r.d >= '2025-06-27');
  const mean = hist.reduce((a, r) => a + r.v, 0) / hist.length;
  const sd = Math.sqrt(hist.reduce((a, r) => a + (r.v - mean) ** 2, 0) / hist.length);
  const spikes = h2.filter(r => r.v >= Math.max(25, mean + 2 * sd)).sort((a, b) => b.v - a.v);
  const top = [...h2].sort((a, b) => b.v - a.v).slice(0, 10);
  console.log(`== VIX 近12月 mean=${mean.toFixed(2)} sd=${sd.toFixed(2)} 阈值(max(25,mean+2sd))=${Math.max(25, mean + 2 * sd).toFixed(2)}`);
  console.log(`   H2 尖峰(>=阈值): ${fmt(spikes, 15) || '无'}`);
  console.log(`   H2 top10: ${fmt(top, 10)}`);
  console.log(`   H2 最新: ${h2[h2.length - 1].d}=${h2[h2.length - 1].v}`);
}

// ---- 周频压力指数 STLFSI4 / NFCI ----
for (const [name, ind] of [['STLFSI4', 'us_liquidity_financial_stress_stl'], ['NFCI', 'us_liquidity_national_financial_conditions']]) {
  const s = series(ind, '2025-06-01');
  const jumps = [];
  for (let i = 1; i < s.length; i++) {
    const chg = s[i].v - s[i - 1].v;
    if (s[i].d >= H2 && Math.abs(chg) >= 0.25) jumps.push({ d: s[i].d, v: s[i].v, note: `周变动${chg >= 0 ? '+' : ''}${chg.toFixed(3)}` });
  }
  jumps.sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  const h2v = s.filter(r => r.d >= H2);
  const maxV = h2v.reduce((a, r) => (r.v > a.v ? r : a), h2v[0]);
  const minV = h2v.reduce((a, r) => (r.v < a.v ? r : a), h2v[0]);
  console.log(`== ${name} H2 max=${maxV.d}:${maxV.v.toFixed(3)} min=${minV.d}:${minV.v.toFixed(3)} 最新=${h2v[h2v.length - 1].d}:${h2v[h2v.length - 1].v.toFixed(3)}`);
  console.log(`   |周变动|>=0.25 的跳变: ${fmt(jumps, 10) || '无'}`);
}

// ---- 日频利差/汇率/利率：H2 top 变动 ----
for (const [name, ind] of [
  ['10Y2Y', 'us_rates_yield_curve_10y2y'],
  ['HYOAS', 'us_credit_high_yield_oas'],
  ['BAA10Y', 'us_credit_baa_10y_spread'],
  ['USDJPY', 'us_external_usdjpy_level'],
]) {
  const s = series(ind);
  const h2 = s.filter(r => r.d >= H2);
  const maxV = h2.reduce((a, r) => (r.v > a.v ? r : a), h2[0]);
  const minV = h2.reduce((a, r) => (r.v < a.v ? r : a), h2[0]);
  const moves = [];
  for (let i = 1; i < s.length; i++) {
    if (s[i].d >= H2) moves.push({ d: s[i].d, v: s[i].v, note: `日变动${s[i].v - s[i - 1].v >= 0 ? '+' : ''}${(s[i].v - s[i - 1].v).toFixed(3)}` });
  }
  moves.sort((a, b) => Math.abs(parseFloat(b.note.slice(4))) - Math.abs(parseFloat(a.note.slice(4))));
  const last = h2[h2.length - 1];
  console.log(`== ${name} H2 max=${maxV.d}:${maxV.v.toFixed(3)} min=${minV.d}:${minV.v.toFixed(3)} 最新=${last.d}:${last.v.toFixed(3)}`);
  console.log(`   top5 日变动: ${fmt(moves, 5)}`);
}

// ---- SOFR-EFFR 利差 ----
{
  const sofr = new Map(rows(`SELECT as_of_date d, value v FROM ts_indicator_observations WHERE indicator_id='us_liquidity_sofr' AND as_of_date>='2026-06-01'`).map(r => [r.d, r.v]));
  const effr = rows(`SELECT as_of_date d, value v FROM ts_indicator_observations WHERE indicator_id='us_liquidity_effr' AND as_of_date>='2026-06-01'`).filter(r => r.d !== '1985-01-01');
  const spread = [];
  for (const r of effr) {
    const s = sofr.get(r.d);
    if (s !== undefined) spread.push({ d: r.d, v: +(s - r.v).toFixed(4) });
  }
  spread.sort((a, b) => b.v - a.v);
  console.log(`== SOFR-EFFR 利差 H2 top8: ${spread.slice(0, 8).map(r => `${r.d}=${r.v}`).join('; ')}`);
  const hist = rows(`SELECT value v FROM ts_indicator_observations a WHERE indicator_id='us_liquidity_sofr' AND as_of_date>='2025-06-27' AND as_of_date<'2026-06-27'`).length;
  console.log(`   （对照：近12月 SOFR 观测数=${hist}）`);
}

// ---- 衰退指示 / 失业 ----
{
  const rec = rows(`SELECT as_of_date d, value v FROM ts_indicator_observations WHERE indicator_id='us_macro_recession_indicator' AND as_of_date>='2026-01-01' ORDER BY as_of_date`);
  console.log(`== USREC 2026: ${rec.map(r => `${r.d}=${r.v}`).join('; ')}`);
  const ur = rows(`SELECT as_of_date d, value v FROM ts_indicator_observations WHERE indicator_id='us_macro_unemployment_rate' AND as_of_date>='2026-01-01' ORDER BY as_of_date`);
  console.log(`== UNRATE 2026: ${ur.map(r => `${r.d}=${r.v}`).join('; ')}`);
}
db.close();