import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const r = db.prepare(`SELECT release_id, status, serving_status, activated_at, label_version FROM analytics_model_releases WHERE release_id IN ('us_formal_family_hybrid_20261211T152516','us_formal_family_hybrid_20261211T155907') ORDER BY release_id`).all();
console.log('releases:');
for (const x of r) console.log(`  ${x.release_id}: status=${x.status} serving=${x.serving_status} activated_at=${x.activated_at} label=${x.label_version}`);
const p = db.prepare(`SELECT market_scope, release_id, updated_at FROM analytics_active_model_pointers`).all();
console.log('\nactive pointers:');
for (const x of p) console.log(`  ${x.market_scope}: ${x.release_id} (updated ${x.updated_at})`);