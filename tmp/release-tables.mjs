import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%release%' OR name LIKE '%model%')`).all();
console.log('release/model tables:', tables.map((t) => t.name).join(', '));
for (const t of tables) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${t.name})`).all().map((c) => c.name);
    console.log(`\n${t.name} columns:`, cols.join(', '));
  } catch (e) {}
}