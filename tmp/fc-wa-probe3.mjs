import { writeFileSync } from 'node:fs';
import { waFetch } from './fc-wa.mjs';

const cands = [
  ['20251104204105', 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2'],
  ['20251103031826', 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&fml=a'],
  ['20260419003803', 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=1996-01-01&coed=2026-01-01'],
  ['20260505010742', 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=1996-12-31&coed=2023-06-01'],
  ['20260505010647', 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=1996-12-31&coed=2024-12-31'],
  ['20260623184700', 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=1996-12-31'],
];
for (const [ts, url] of cands) {
  try {
    const r = await waFetch(`/web/${ts}id_/${url}`);
    const lines = r.body.split('\n').map(l => l.trim()).filter(Boolean);
    const data = lines.filter(l => /^\d{4}-\d{2}-\d{2},/.test(l));
    console.log(`== ${ts} status=${r.status} plainBytes=${r.buf.length} lines=${lines.length} dataRows=${data.length}`);
    if (data.length) {
      console.log('first:', data[0], '| last:', data[data.length - 1]);
      writeFileSync(`tmp/wa-${ts}.csv`, r.body);
    } else {
      console.log('head:', lines.slice(0, 3).join(' | ').slice(0, 300));
    }
  } catch (e) { console.log(`== ${ts} ERR ${e.message}`); }
}