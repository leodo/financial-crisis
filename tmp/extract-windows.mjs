import { readFileSync } from 'node:fs';
const CSV =
  'artifacts/research/leadtime-audit/episode-evidence/us_formal_family_hybrid_20260722T165450-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-enriched-manual-review.csv';
const text = readFileSync(CSV, 'utf8');
const lines = text.split('\n').filter((l) => l.trim() !== '');
const header = lines[0].split(',');
const ci = header.indexOf('cluster_id');
const si = header.indexOf('start_date');
const ei = header.indexOf('end_date');
const want = [
  'fp-ep-2007-02-12-89b4ae',
  'fp-ep-2001-11-20-75e2ab',
  'fp-ep-2002-08-23-193b7f',
  'fp-ep-2009-12-21-1f197d',
  'fp-ep-2010-08-26-21f930',
  'fp-ep-1997-09-16-4e828e',
  'fp-ep-2011-08-11-556208',
  'fp-ep-2000-03-27-751f63',
  'fp-ep-2000-07-19-75f432',
  'fp-ep-2000-12-06-548d74',
  'fp-ep-2008-10-18-f7a3c7',
  'fp-ep-2009-01-29-8d1d47',
  'fp-ep-2009-05-27-af5d86',
];
for (const line of lines.slice(1)) {
  const cols = line.split(',');
  const id = cols[ci].replace(/"/g, '');
  if (want.includes(id)) console.log(id, '|', cols[si], '|', cols[ei]);
}