import { readFileSync } from 'node:fs';
const dir = 'artifacts/research/model-bundles/generated/';
const b = JSON.parse(readFileSync(dir + 'us_formal_family_hybrid_20261211T235755.json', 'utf8'));
const h = b.horizons.find((x) => x.horizon_days === 20);
const rs = h.evaluation.regime_separation;
const rt = rs.regime_tail_diagnostics;
const nm = rt.normal;

// normal_hit_rate is the fraction of normal rows above the decision threshold.
const thr = h.decision_threshold;
console.log('threshold=' + thr);
console.log('normal_hit_rate=' + nm.hit_rate_at_50pct + ' (this is hit@50pct, not vs threshold)');
// final_summary.normal_hit_rate is the actual metric.
const fsu = h.threshold_diagnostics.final_summary;
console.log('final_summary.normal_hit_rate=' + fsu.normal_hit_rate);
console.log('final_summary.precision=' + fsu.precision);
console.log('final_summary.recall=' + fsu.recall);

// Estimate: normal rows with p > threshold. p50=0.047 means 50% below 0.047.
// threshold=0.209. We need fraction of normal rows with p>0.209.
// p50=0.047, p90=0.929. So between p50 and p90, probability goes 0.047->0.929.
// threshold 0.209 is above p50 (0.047) but below p90 (0.929).
// normal_hit_rate=0.359 means 35.9% of normal rows have p>0.209.
console.log('\nEstimate: normal_hit_rate 0.359 = 35.9% of 17549 normal rows have p>0.209 = ~' + Math.round(0.359 * 17549) + ' rows.');

// The question: are these pushed up by a few large-weight features?
// top_samples all show us_federal_deficit_gdp_impulse_3y (w=-1.842, contrib=6.6).
// Let's check: what fraction of normal rows would exceed threshold from THIS feature alone?
// deficit_gdp_impulse_3y: mean=-0.175, std=2.299. w=-1.842.
// For p>0.209 need logit(p) > logit(0.209) = -1.33. intercept=-4.59.
// Need sum of w*z > -1.33 - (-4.59) = 3.26.
// From deficit alone: w*z = -1.842*z. For w*z>3.26 need z < -1.77 (i.e., val < mean-1.77*std = -0.175-4.07 = -4.24).
console.log('\nFrom deficit_gdp_impulse_3y alone (w=-1.842):');
console.log('  need w*z > 3.26 (to overcome intercept+threshold logit gap)');
console.log('  need z < -1.77, i.e., raw value < ' + (-0.175 + -1.77 * 2.299).toFixed(2));
console.log('  mean=-0.175 std=2.299, so value<-4.24 is about ' + ((-4.24 - -0.175) / 2.299).toFixed(2) + ' std below mean.');
console.log('  In a normal distribution, P(z < -1.77) = ~4%. So ~4% of normal rows pushed >threshold by this feature alone.');
console.log('  But normal_hit_rate=35.9% >> 4%, so MULTIPLE features contribute (叠加).');

// Check in_crisis and pre_warning_buffer for comparison.
console.log('\n=== regime comparison (avg probability vs target) ===');
console.log('normal: avg=' + rs.normal_avg_probability.toFixed(3) + ' target=0.0  (OVER by ' + rs.normal_avg_probability.toFixed(3) + ')');
console.log('pre_warning_buffer: avg=' + rs.pre_warning_buffer_avg_probability.toFixed(3) + ' target=0.18');
console.log('positive_window: avg=' + rs.positive_window_avg_probability.toFixed(3) + ' target=0.24');
console.log('in_crisis: avg=' + rs.in_crisis_avg_probability.toFixed(3) + ' target=0.08');
console.log('post_crisis_cooldown: avg=' + rs.post_crisis_cooldown_avg_probability.toFixed(3) + ' target=0.01');
console.log('\nNormal is the ONLY regime far above its target (0.268 vs 0.0). This is the z-score/large-weight saturation problem.');