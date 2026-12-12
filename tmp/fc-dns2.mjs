import { Resolver } from 'node:dns/promises';
for (const server of ['223.5.5.5', '114.114.114.114', '180.76.76.76', '119.29.29.29', '8.8.8.8']) {
  const r = new Resolver();
  r.setServers([server]);
  try {
    const res = await Promise.race([
      r.resolve4('web.archive.org'),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
    ]);
    console.log(server, '->', res.join(', '));
  } catch (e) { console.log(server, 'ERR', e.message); }
}