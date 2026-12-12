import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const cols = db.prepare(`PRAGMA table_info(analytics_model_releases)`).all().map((c) => c.name);
console.log('columns:', cols.join(', '));
const rows = db
  .prepare(`SELECT * FROM analytics_model_releases ORDER BY rowid DESC LIMIT 6`)
  .all();
for (const r of rows) {
  const brief = {};
  for (const k of Object.keys(r)) {
    const v = r[k];
    brief[k] = typeof v === 'string' && v.length > 160 ? v.slice(0, 160) + '…' : v;
  }
  console.log(JSON.stringify(brief, null, 1));
}
console.log('pointers:', JSON.stringify(db.prepare(`SELECT * FROM analytics_active_model_pointers`).all(), null, 1));