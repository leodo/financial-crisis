import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/fc-local.sqlite', { readOnly: true });
const row = db
  .prepare(
    `SELECT as_of_date, features_json FROM analytics_feature_snapshots WHERE feature_set_version = 'feature_formal_v1_main_20260706_macroprior_v2' ORDER BY as_of_date DESC LIMIT 1`
  )
  .get();
if (!row) {
  console.log('no snapshot found');
  process.exit(0);
}
const feats = JSON.parse(row.features_json);
const names = Object.keys(feats);
console.log('as_of:', row.as_of_date, 'feature count:', names.length);
console.log(names.join('\n'));
const eventish = names.filter((n) => /edgar|event|filings?|8k|news|gdelt|alert/i.test(n));
console.log('EVENT-RELATED:', eventish.length ? eventish.join(', ') : '(none)');