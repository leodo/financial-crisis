const urls = [
  'https://archive.org/wayback/available?url=fred.stlouisfed.org/graph/fredgraph.csv%3Fid%3DBAMLH0A0HYM2&timestamp=20250601',
  'https://web.archive.org/cdx/search/cdx?url=fred.stlouisfed.org%2Fgraph%2Ffredgraph.csv&filter=original%3A.*BAMLH0A0HYM2.*&from=2023&to=2026&output=json&limit=60',
];
for (const u of urls) {
  const t0 = Date.now();
  try {
    const res = await fetch(u, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'Mozilla/5.0 (fc-backfill)' } });
    const body = await res.text();
    console.log(`== ${u.slice(0, 90)}\nstatus=${res.status} ms=${Date.now() - t0}\n${body.slice(0, 3000)}`);
  } catch (e) {
    console.log(`== ${u.slice(0, 90)}\nERR ${e.name}: ${e.message} ms=${Date.now() - t0}`);
  }
}