import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const tables = db
  .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%feature%' OR name LIKE '%dataset%' OR name LIKE '%snapshot%' ORDER BY name`)
  .all();
console.log('=== relevant tables ===');
for (const t of tables) console.log(t.name);
// Inspect the formal dataset rows schema + a sample row to see how features are stored.
console.log('\n=== analytics_formal_dataset_rows schema ===');
try {
  const cols = db.prepare(`PRAGMA table_info(analytics_formal_dataset_rows)`).all();
  console.log(cols.map((c) => `${c.name}(${c.type})`).join(', '));
} catch (e) {
  console.log('err:', e.message);
}
console.log('\n=== sample row (one 20d-related row) ===');
try {
  const row = db
    .prepare(
      `SELECT * FROM analytics_formal_dataset_rows
       WHERE dataset_key = 'formal_v2_main_1990_daily:20261211T124358' LIMIT 1`
    )
    .get();
  if (row) {
    for (const [k, v] of Object.entries(row)) {
      const s = typeof v === 'string' && v.length > 200 ? v.slice(0, 200) + '...' : v;
      console.log(`  ${k}: ${s}`);
    }
  }
} catch (e) {
  console.log('err:', e.message);
}