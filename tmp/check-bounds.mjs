import { readFileSync } from 'node:fs';
const s = readFileSync('apps/worker/src/model/constraints.rs', 'utf8');
const feats = [
  'us_baa_10y_spread_percentile_10y',
  'us_federal_deficit_gdp_impulse_3y',
  'us_baa_10y_spread_acceleration_20d',
  'us_federal_debt_gdp_change_8y',
  'us_unemployment_change_12m',
  'family_proxy__imminent_stress',
  'interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y',
];
// Find all (horizon, "feature") => Some(CoefficientBounds {...}) patterns for horizon 20.
for (const f of feats) {
  // search for the feature name near a "(20," pattern
  const idx = s.indexOf('"' + f + '"');
  if (idx < 0) {
    console.log(f + ': NOT FOUND in constraints.rs');
    continue;
  }
  // look backwards for "(20," or "(5 | 20," or "(20 | 60,"
  const before = s.slice(Math.max(0, idx - 120), idx);
  const after = s.slice(idx, idx + 260);
  const horizonMatch = before.match(/\((\d+)\s*,\s*$/);
  const horizonMatch2 = before.match(/\(([^)]*\|\s*20[^)]*)\s*,\s*$/);
  console.log('\n### ' + f);
  console.log('  preceding: ...' + before.slice(-80).replace(/\n/g, ' '));
  // find the bounds block after
  const boundsMatch = after.match(/CoefficientBounds\s*\{([\s\S]{0,160}?)\}/);
  if (boundsMatch) {
    console.log('  bounds: {' + boundsMatch[1].replace(/\s+/g, ' ').trim() + '}');
  } else {
    console.log('  bounds: (none immediately after)');
  }
}