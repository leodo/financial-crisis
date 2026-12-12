const r = await fetch('https://fred.stlouisfed.org/series/STLFSI4', { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'Mozilla/5.0' } });
const t = await r.text();
const m = t.match(/dc\.extra[^>]*content="([^"]*)"/);
console.log('dc.extra:', m ? m[1].slice(0, 500) : 'none');
const m2 = t.match(/(?:observation start|first observation|starting in)[^<>]{0,160}/gi);
console.log((m2 || []).slice(0, 8).join('\n'));
const m3 = t.match(/(?:1971|1993-12|december 1993)[^<>]{0,100}/gi);
console.log((m3 || []).slice(0, 12).join('\n'));
// 页面内嵌的 observation start 数据
const m4 = t.match(/"observation_start"\s*:\s*"([^"]*)"/);
console.log('observation_start json:', m4 ? m4[1] : 'n/a');
const m5 = t.match(/Observation Start[^A-Za-z]{0,10}([A-Za-z0-9 ,]+)/i);
console.log('Observation Start text:', m5 ? m5[1] : 'n/a');