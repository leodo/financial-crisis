import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const rows = db
  .prepare(`SELECT release_id, status, serving_status, created_at FROM analytics_model_releases WHERE release_id LIKE 'us_formal_main%' OR release_id LIKE '%20261211%'`)
  .all();
console.log('matching releases:', JSON.stringify(rows, null, 1));
console.log('total releases:', db.prepare(`SELECT COUNT(*) n FROM analytics_model_releases`).get().n);