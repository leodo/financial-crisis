import { request } from 'node:https';

function get(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = request({
      hostname: u.hostname, port: 443, path: u.pathname + u.search, method: 'GET',
      servername: u.hostname,
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/dns-json', ...opts.headers },
      timeout: 20000,
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

for (const doh of [
  'https://cloudflare-dns.com/dns-query?name=web.archive.org&type=A',
  'https://dns.quad9.net:5050/dns-query?name=web.archive.org&type=A',
]) {
  try {
    const r = await get(doh);
    console.log(doh.slice(8, 30), r.status, r.body.slice(0, 500));
  } catch (e) { console.log(doh.slice(8, 30), 'ERR', e.message); }
}