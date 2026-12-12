import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const q = (id, from, to) =>
  db
    .prepare(
      'SELECT as_of_date d, value v FROM ts_indicator_observations WHERE indicator_id=? AND as_of_date>=? AND as_of_date<=? ORDER BY as_of_date'
    )
    .all(id, from, to);
console.log('=== VIX 2026-11 ===');
for (const r of q('us_market_vix_close', '2026-11-01', '2026-12-11')) console.log(r.d, r.v);
console.log('=== STLFSI weekly 2026-10..12 ===');
for (const r of q('us_liquidity_financial_stress_stl', '2026-10-01', '2026-12-11')) console.log(r.d, r.v);
console.log('=== HY OAS 2026-11 ===');
for (const r of q('us_credit_high_yield_oas', '2026-11-01', '2026-12-11')) console.log(r.d, r.v);
console.log('=== SOFR/EFFR 2026-11 ===');
for (const r of q('us_liquidity_sofr', '2026-11-01', '2026-12-11')) console.log('SOFR', r.d, r.v);