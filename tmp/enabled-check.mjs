import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const r = db
  .prepare(
    `SELECT indicator_id, display_name, enabled, dimension FROM metadata_indicators WHERE indicator_id IN ('us_credit_high_yield_oas','global_news_financial_stress_count','us_liquidity_financial_stress_stl','us_event_bank_8k_count')`
  )
  .all();
console.log(JSON.stringify(r, null, 1));