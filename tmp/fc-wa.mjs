import { request } from 'node:https';
import { gunzipSync } from 'node:zlib';

export function maybeGunzip(buf) {
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try { return gunzipSync(buf); } catch { return buf; }
  }
  return buf;
}

export function waFetch(path, { timeout = 90000, maxBytes = 100 * 1024 * 1024, host = 'web.archive.org', ip = '207.241.237.3' } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: ip, port: 443, path, method: 'GET',
      servername: 'fred.stlouisfed.org',
      rejectUnauthorized: false,
      headers: { Host: host, 'User-Agent': 'Mozilla/5.0 (fc-backfill)', Accept: '*/*', 'Accept-Encoding': 'identity' },
      timeout,
    }, res => {
      const chunks = []; let len = 0;
      res.on('data', c => { len += c.length; if (len <= maxBytes) chunks.push(c); });
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const buf = maybeGunzip(raw);
        resolve({ status: res.statusCode, headers: res.headers, buf, body: buf.toString('utf8'), truncated: len > maxBytes, totalBytes: len });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

if (process.argv[2] === 'cdx') {
  const path = '/cdx/search/cdx?url=' + encodeURIComponent('fred.stlouisfed.org/graph/fredgraph.csv') + '&filter=original:.*BAMLH0A0HYM2.*&from=2023&to=2026&output=json&limit=100';
  const r = await waFetch(path);
  console.log('status', r.status, 'bytes', r.totalBytes);
  console.log(r.body.slice(0, 9000));
}