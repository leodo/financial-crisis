import { DatabaseSync } from 'node:sqlite';
const sql = process.argv[2];
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const rows = db.prepare(sql).all();
console.log(JSON.stringify(rows, null, 1));
db.close();