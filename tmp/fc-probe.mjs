const urls = [
  'https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=1990-01-01&coed=2026-12-31',
  'https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=BAMLH0A0HYM2&vintage_date=2026-12-01',
  'https://web.archive.org/cdx/search/cdx?url=fred.stlouisfed.org/graph/fredgraph.csv&filter=original:.*BAMLH0A0HYM2.*&from=2023&to=2026&output=json&limit=60',
];
for (const u of urls) {
  const t0 = Date.now();
  try {
    const res = await fetch(u, { signal: AbortSignal.timeout(90000), headers: { 'User-Agent': 'Mozilla/5.0 (fc-backfill)' } });
    const body = await res.text();
    const lines = body.split('\n');
    console.log(`== ${u.slice(0, 110)}\nstatus=${res.status} bytes=${body.length} lines=${lines.length} ms=${Date.now() - t0}`);
    console.log(lines.slice(0, 3).join('\n'));
    console.log('...');
    console.log(lines.slice(-2).join('\n'));
  } catch (e) {
    console.log(`== ${u.slice(0, 110)}\nERR ${e.name}: ${e.message} ms=${Date.now() - t0}`);
  }
}