import { readFileSync } from 'node:fs';
const N = 'artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261211T152516.json';
const o = JSON.parse(readFileSync(N, 'utf8'));
const h20 = o.horizons.find(x => x.horizon_days === 20);
console.log('horizon[20d] keys:', Object.keys(h20).join(', '));
// find where coefficients live
function findCoef(o, path, depth = 0, out = []) {
  if (depth > 6) return out;
  if (Array.isArray(o)) {
    if (o.length && o[0] && typeof o[0] === 'object' && ('weight' in o[0] || 'name' in o[0])) {
      out.push(path + ' [array of ' + o.length + ' coef-like; first keys=' + Object.keys(o[0]).join(',') + ']');
    }
    o.forEach((v, i) => findCoef(v, path + '[' + i + ']', depth + 1, out));
  } else if (o && typeof o === 'object') {
    for (const k of Object.keys(o)) findCoef(o[k], path + '.' + k, depth + 1, out);
  }
  return out;
}
console.log('coef-like arrays:\n' + findCoef(h20, 'h20').slice(0, 20).join('\n'));
// search for imminent_stress anywhere
const str = JSON.stringify(o);
console.log('\nimminent_stress occurrences in bundle:', (str.match(/imminent_stress/g) || []).length);
console.log('family_proxy occurrences:', (str.match(/family_proxy/g) || []).length);
// feature_names top-level
console.log('\ntop feature_names (count=' + (o.feature_names || []).length + '):');
console.log((o.feature_names || []).filter(n => /imminent|family_proxy/.test(n)).join(', ') || '(none matching)');
// horizon model structure
console.log('\nh20.model keys:', h20.model ? Object.keys(h20.model).join(', ') : 'NO model key');
if (h20.model && h20.model.coefficients) {
  console.log('h20.model.coefficients count:', h20.model.coefficients.length);
  const imp = h20.model.coefficients.find(c => /imminent_stress/.test(c.name));
  console.log('imminent_stress coef:', imp ? imp.weight : 'NOT FOUND');
  const sorted = h20.model.coefficients.slice().sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
  console.log('top 10:', sorted.slice(0, 10).map(c => c.name + '=' + c.weight.toFixed(3)).join(', '));
}