import { request } from 'node:https';

function doh(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = request({
      hostname: u.hostname, port: 443, path: u.pathname + u.search,
      servername: u.hostname,
      headers: { Accept: 'application/dns-json', 'User-Agent': 'Mozilla/5.0' },
      timeout: 15000,
    }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

for (const base of ['https://dns.alidns.com/dns-query', 'https://doh.pub/dns-query', 'https://doh.360.cn/dns-query']) {
  for (const name of ['web.archive.org', 'archive.org']) {
    try {
      const r = await doh(`${base}?name=${name}&type=A`);
      let ips = [];
      try { ips = (JSON.parse(r.body).Answer || []).filter(a => a.type === 1).map(a => a.data); } catch {}
      console.log(`${base.slice(8, 25)} ${name} -> status=${r.status} [${ips.join(', ')}]`);
    } catch (e) { console.log(`${base.slice(8, 25)} ${name} ERR ${e.message}`); }
  }
}