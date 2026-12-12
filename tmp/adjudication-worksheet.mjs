import { readFileSync } from 'node:fs';

const path =
  'artifacts/research/leadtime-audit/episode-evidence/us_formal_family_hybrid_20260722T165450-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-enriched-manual-review.csv';

// Minimal CSV parser (quoted fields with embedded commas/quotes/newlines).
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const rows = parseCsv(readFileSync(path, 'utf8'));
const header = rows[0];
const idx = (name) => header.indexOf(name);
const cols = [
  'cluster_id',
  'start_date',
  'end_date',
  'day_count',
  'peak_date',
  'peak_score',
  'nearest_scenario_id',
  'nearest_days_to_crisis_start',
  'nearest_scenario_training_role',
  'split_names',
  'provisional_class',
  'review_priority',
  'episode_slice_rows',
  'event_row_count',
];
console.log(cols.join('\t'));
for (const r of rows.slice(1)) {
  console.log(cols.map((c) => (r[idx(c)] ?? '').replace(/\t/g, ' ')).join('\t'));
}