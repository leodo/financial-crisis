import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const rows = db.prepare(`
  SELECT i.indicator_id, m.external_code, m.dataset_id, s.source_id, m.valid_from, m.valid_to
  FROM metadata_external_indicator_mappings m
  JOIN metadata_indicators i ON i.indicator_id = m.indicator_id
  LEFT JOIN metadata_sources s ON s.source_id = m.source_id
  WHERE i.indicator_id IN (
    'us_credit_high_yield_oas',
    'us_liquidity_financial_stress_stl',
    'global_news_financial_stress_count',
    'us_market_vix_close',
    'us_credit_baa_10y_spread'
  )
`).all();
console.log(JSON.stringify(rows, null, 1));
const srcs = db.prepare(`SELECT source_id, display_name, base_url, access_tier FROM metadata_sources`).all();
console.log(JSON.stringify(srcs, null, 1));