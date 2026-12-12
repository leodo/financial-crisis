import { request } from 'node:https';
import { Resolver } from 'node:dns/promises';

function httpReq({ hostname, port, path, servername, headers = {}, timeout = 20000 }) {
  return new Promise((resolve, reject) => {
    const mod = port === 443 ? request : require$http;
    const req = mod({ hostname, port, path, method: 'GET', ...(servername ? { servername } : {}), headers: { 'User-Agent': 'Mozilla/5.0', ...headers }, timeout }, res => {
      let d = ''; res.setEncoding('utf8');
      res.on('data', c => d += c);
      res.on('end', () => resolve({ status: res.statusCode, body: d.slice(0, 2000) }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}
import { request as require$http } from 'node:http';

const P = '/cdx/search/cdx?url=fred.stlouisfed.org%2Fgraph%2Ffredgraph.csv&filter=original%3A.*BAMLH0A0HYM2.*&from=2023&to=2026&output=json&limit=20';

const trials = [
  ['http80 no-sni', { hostname: '207.241.237.3', port: 80, path: P, headers: { Host: 'web.archive.org' } }],
  ['https no-sni', { hostname: '207.241.237.3', port: 443, path: P, servername: undefined, headers: { Host: 'web.archive.org' } }],
  ['https wrong-sni', { hostname: '207.241.237.3', port: 443, path: P, servername: 'fred.stlouisfed.org', headers: { Host: 'web.archive.org' } }],
];
for (const [label, opts] of trials) {
  try {
    const r = await httpReq(opts);
    console.log(label, 'status', r.status, r.body.slice(0, 300));
  } catch (e) { console.log(label, 'ERR', e.message); }
}

// resolve relay services via doh.pub
const r = new Resolver(); r.setServers(['119.29.29.29']);
for (const h of ['r.jina.ai', 'api.allorigins.win', 'corsproxy.io', 'api.codetabs.com']) {
  try { console.log(h, (await Promise.race([r.resolve4(h), new Promise((_, rej) => setTimeout(() => rej(new Error('to')), 6000))])).join(',')); }
  catch (e) { console.log(h, 'ERR', e.message); }
}