import { readFileSync } from 'node:fs';
const CSV =
  'artifacts/research/leadtime-audit/episode-evidence/us_formal_family_hybrid_20260722T165450-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-enriched-manual-review-ai-promoted.csv';
const text = readFileSync(CSV, 'utf8');
// Minimal RFC4180 parser.
function parseCsv(t) {
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inQ) {
      if (ch === '"') {
        if (t[i + 1] === '"') { field += '"'; i++; } else { inQ = false; }
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch === '\r') { /* skip */ }
    else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const rows = parseCsv(text).filter((r) => r.length > 1);
const header = rows[0];
const idx = (name) => header.indexOf(name);
const cId = idx('cluster_id'), cCls = idx('ai_proposed_class'), cConf = idx('ai_confidence');
const cElig = idx('ai_promotion_eligible'), cIss = idx('ai_promotion_issues'), cStat = idx('ai_proposal_status');
let eligible = 0, pending = 0;
const highNotEligible = [];
for (const r of rows.slice(1)) {
  const elig = r[cElig];
  if (elig === 'true') eligible++; else pending++;
  if (r[cConf] === 'high' && elig !== 'true') {
    highNotEligible.push({ id: r[cId], cls: r[cCls], status: r[cStat], issues: r[cIss] });
  }
}
console.log('eligible:', eligible, 'pending:', pending, 'total:', rows.length - 1);
console.log('HIGH but not eligible:', highNotEligible.length);
for (const h of highNotEligible) console.log(' -', h.id, '|', h.cls, '|', h.status, '|', h.issues);