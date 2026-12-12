const cdx = 'http://web.archive.org/cdx/search/cdx?url=' + encodeURIComponent('fred.stlouisfed.org/graph/fredgraph.csv') + '&filter=original:.*BAMLH0A0HYM2.*&from=2023&to=2026&output=json&limit=100&collapse=digest';
const t0 = Date.now();
try {
  const res = await fetch(cdx, { signal: AbortSignal.timeout(120000), headers: { 'User-Agent': 'Mozilla/5.0 (fc-backfill)' } });
  const body = await res.text();
  console.log('cdx status=' + res.status + ' ms=' + (Date.now() - t0));
  console.log(body.slice(0, 6000));
} catch (e) {
  console.log('cdx ERR ' + e.name + ': ' + e.message + ' ms=' + (Date.now() - t0));
}