import dns from 'node:dns/promises';

// 1) DNS over HTTPS to resolve web.archive.org
try {
  const r = await fetch('https://dns.google/resolve?name=web.archive.org&type=A', { signal: AbortSignal.timeout(20000) });
  const j = await r.json();
  console.log('doh web.archive.org:', (j.Answer || []).map(a => a.data).join(', '));
  const r2 = await fetch('https://dns.google/resolve?name=archive.org&type=A', { signal: AbortSignal.timeout(20000) });
  const j2 = await r2.json();
  console.log('doh archive.org:', (j2.Answer || []).map(a => a.data).join(', '));
} catch (e) { console.log('doh ERR', e.message); }

// 2) plain DNS
try { console.log('dns lookup web.archive.org:', (await dns.lookup('web.archive.org', { all: true })).map(x => x.address).join(', ')); } catch (e) { console.log('dns ERR', e.message); }

// 3) TCP connect test to port 443 on resolved IPs
for (const host of ['web.archive.org', 'archive.org', 'r.jina.ai', 'archive.ph']) {
  try {
    const addrs = await dns.lookup(host, { all: true });
    const ips = addrs.map(a => a.address);
    console.log(host, '->', ips.join(', '));
    for (const ip of ips.slice(0, 2)) {
      const t0 = Date.now();
      const ok = await new Promise(res => {
        const net = require('node:net');
        const s = net.connect({ host: ip, port: 443, timeout: 8000 });
        s.on('connect', () => { s.destroy(); res(true); });
        s.on('timeout', () => { s.destroy(); res(false); });
        s.on('error', () => res(false));
      });
      console.log(`  tcp ${ip}:443 ${ok ? 'OK' : 'FAIL'} ${Date.now() - t0}ms`);
    }
  } catch (e) { console.log(host, 'ERR', e.message); }
}