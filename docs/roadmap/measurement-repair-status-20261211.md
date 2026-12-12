# 度量修复包状态 — 2026-12-11

This is a dated audit snapshot of the "measurement repair package" (度量修复包),
the first step of the research-unblocking plan agreed on 2026-12-11. It records
what landed, what the new trustworthy measurements say about the current
baseline, and what they imply for the next research moves. Live planning stays
in `crisis-probability-design-todo.md`; the prior point-in-time assessment is
`status-assessment-20260705.md`.

Scope of this package (from `status-assessment-20260705.md` §6 items 1, 4, and
the leave-one-episode-out idea): fix the threshold policy, add an
evaluation-only report path, and build an episode-level generalization harness.
Deliberately NOT in scope: pairwise constraint re-tuning (bottleneck #2),
catalog expansion (bottleneck #4), the 8-cluster human adjudication (still
waiting on the user).

## 1. What landed

### 1.1 Threshold policy cap (bottleneck #1 fix)

`adjust_probability_decision_threshold_for_regime_support`
(`apps/worker/src/probability/threshold/decision/regime.rs`) now caps every
return value at the realized positive-window average probability of the
calibration rows (`positive_window_decision_threshold_cap`). The invariant:
**the adjusted decision threshold may never sit above the positive-window
average**, which is the shape that produced the historical 0.99 bug — an alarm
threshold above every score the model produces, zeroing out
`timely_warning_rate` and `actionable_precision` regardless of model quality.

- All return paths are capped: the preserved-base early returns, both
  fail-closed floors, the 60d cooldown-bleed `0.99` branch, the conservative
  clamps, and the final repaired-threshold clamp.
- When calibration rows carry no positive-window evidence
  (`positive_window_sample_count == 0` or non-positive average), no cap is
  applied; the previous behavior stands.
- Six existing test assertions that encoded the pre-cap behavior (preserving
  0.90/0.99 above the positive-window distribution) were updated with the
  policy rationale in comments; a new regression test
  `regime_support_adjustment_keeps_60d_threshold_below_positive_window_average`
  reproduces the status-doc failure shape (60d, positive-window average 0.586,
  cooldown-dominant repair) and asserts the threshold stays at or below 0.586.
- `cargo test -p fc-worker threshold`: 42/42 pass.

Known trade-off, recorded honestly: capping at the positive-window *average*
can re-admit cooldown bleed that a 0.90/0.99 threshold used to suppress (see
`regime_support_adjustment_raises_60d_threshold_to_suppress_cooldown_bleed`,
now asserting the bleed returns at 0.603). That trade-off belongs to
bottleneck #2 (pairwise re-tuning), not to the threshold policy.

### 1.2 Evaluation-only report card (bottleneck #6 fix)

New command: `cargo run -p fc-worker -- research release eval-report`
(just recipe `formal-eval-report`; implementation in
`apps/worker/src/commands/release/probability/eval_report.rs`, 11 unit tests).

- Loads only `split_name == "evaluation"` rows of the formal dataset
  (SQL-level filter plus defensive second pass), intersected with the release
  manifest `evaluation_range_start/end` when present; the applied caliber is
  printed in the report.
- Scores rows offline with the release bundle
  (`score_release_formal_probability_slice_rows`), then computes per-horizon
  (5/20/60) evaluation-only metrics: decision threshold, hits, TP/FP,
  precision at threshold, timely warning count (hits inside their primary
  scenario's `[pre_warning_start, crisis_start)`), longest consecutive-day
  false-positive episode, and per-scenario first-hit-before-crisis-start with
  lead days.
- Scenario catalog source: the same worker crisis catalog used by release
  review coverage (`config/research_crisis_scenarios.us.json`).
- Output: JSON + Markdown under `artifacts/research/eval-report/`
  (`DEFAULT_RELEASE_EVAL_REPORT_OUTPUT_DIR`), with all formulas and limitations
  stated in the report itself.

### 1.3 Leave-one-episode-out harness

New command: `cargo run -p fc-worker -- research pipeline loeo`
(just recipe `formal-loeo`; implementation in
`apps/worker/src/commands/pipeline/loeo.rs`, 4 unit tests).

- For every catalog scenario with at least `--min-rows-per-fold` rows
  (default 20), all of that scenario's rows are held out regardless of their
  persisted split; the remaining rows are regrouped by original
  train/calibration split; original evaluation-split rows of other scenarios
  are discarded for that fold. The model is refit with `train_horizon_bundle`
  (ForwardCrisis labels, default horizons 20/60) and scored on the held-out
  rows with the refit's own calibration and refit decision threshold.
- A fold counts as `pre_crisis_warning` only when a held-out row strictly
  before `crisis_start` reaches the refit threshold; otherwise
  `post_crisis_only` or `missed`. Folds without positive-label support on the
  required side are reported as `insufficient_support` with the exact blocker.
- Output: JSON + Markdown under `artifacts/research/loeo/`.

## 2. First trustworthy measurements of the baseline

Active release `us_formal_family_hybrid_20260606T112926`, dataset
`formal_v1_main_1990_daily:20260704T102342` (13,328 rows).

### 2.1 Evaluation-only report card (2,277 evaluation rows, 2020-03-07 → 2026-05-31)

| horizon | threshold | positives | hits | TP/FP | precision | timely warnings | longest FP episode |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5d | 0.0300 | 7 | 584 | 4/580 | 0.0068 | 15 | 97d |
| 20d | 0.2820 | 20 | 264 | 16/248 | 0.0606 | 28 | 36d |
| 60d | 0.5680 | 60 | 555 | 60/495 | 0.1081 | 35 | 204d |

Per-scenario first hit before crisis_start: `us_regional_banks_2023` fires
2023-01-07, 60 days before crisis_start, on all three horizons.
`us_covid_liquidity_2020` has no pre-crisis hit on any horizon;
`us_rate_shock_2022` has a 33-day 5d lead but no 20d/60d pre-crisis hit.

Reading: the headline release-review precision (~70% actionable precision) was
in-sample-leaning, as the 2026-07-05 assessment suspected. On the evaluation
split alone, precision at the decision threshold is 0.7%–10.8%, and the
evaluation split carries only 7/20/60 positive rows per horizon. The 60d
longest-FP episode of 204 days is the largest single quality problem visible
in this report. These numbers are a different caliber from the release-review
`actionable_precision` (posture-rule classification of actionable signals);
both remain valid, but the report card is the one that isolates the split.

### 2.2 LOEO episode-level generalization (8 folds, 20d/60d)

- 7 of 8 folds are `insufficient_support`, each with a named blocker:
  - `held_out_no_positive_labels`: 1994 bond massacre, 2000 dotcom, early-90s
    banking, 2011 funding stress, 2022 rate shock — the extension/protected
    scenarios carry no main-line positive labels.
  - `train_no_positive_labels` for **2008 GFC**: removing the 2008 episode
    leaves the entire train window without a single main-line positive. The
    training signal of the main line is carried by one episode.
  - `calibration_no_positive_labels` for 2020: its rows straddle the
    train/calibration boundary, so holding it out empties calibration.
- The only evaluable fold, `us_regional_banks_2023`, generalizes: the refit
  model — which has never seen a single 2023 row — warns 60 days before
  crisis_start on both horizons (20d threshold 0.051, 60d threshold 0.091,
  first warning 2023-01-07), consistent with the evaluation report card's
  60-day regional-banks lead.

Reading: bottleneck #4 (catalog thinness) is now quantified fold by fold.
Daily-split training hides this: the model can score well on mixed splits
while being unable to generalize to any episode outside its three positives.
The single evaluable fold passing at a 60-day lead is a real, honest
generalization result — n=1, but it is the first one this project can point
to.

## 3. Verification state

- `cargo test -p fc-worker`: 266 passed, 1 failed. The single failure is
  `tests::training::trend_constraints::forward_crisis_raw_trend_family_caps_apply_on_supported_horizons`,
  an untracked work-in-progress file from the interaction-tail line
  (`model/constraints.rs` carries +269 uncommitted lines); it exercises
  `project_forward_crisis_sign_constraints` only and is unrelated to this
  package. It was failing before these changes landed.
- `cargo clippy -p fc-worker`: 5 warnings, all in pre-existing files
  (`actionability/train.rs`, `probability.rs`); zero in the new files.
- `cargo fmt -p fc-worker -- --check`: clean.
- Both new commands were run end-to-end against the local SQLite store in
  release mode; artifacts under `artifacts/research/eval-report/` and
  `artifacts/research/loeo/`.

## 4. What this implies for the next moves

1. **Bottleneck #2 (pairwise re-tuning) is now the primary research blocker.**
   The threshold cap no longer masks it: with the cap in place, candidate
   trainings should be re-run and judged on the evaluation-only report card
   instead of the mixed-split release-review numbers. Target: 60d
   positive_window separation like the 20d 3.13×, without re-admitting
   cooldown bleed at the capped threshold.
2. **Catalog expansion has a concrete, fold-level target list.** The LOEO
   blockers name exactly which episodes need main-line positive labels (or
   international analogs that bring them): 1994/2000/2011/2022 currently
   contribute nothing to generalization testing, and 2008 alone carries the
   train window. Lifting the evaluable-fold count from 1 to 3+ is the single
   highest-value research investment right now.
3. **The 8-cluster human adjudication (38 evaluation rows) is unchanged and
   still blocking** the evaluation FP-rate question; the report card's 204-day
   60d FP episode shows where the stakes are.
4. **The trend_constraints work-in-progress should be finished or parked** so
   the test suite returns to green; it is the only red in an otherwise clean
   verification state.

## 5. Commands added

```powershell
just formal-eval-report            # evaluation-only report card (active release)
just formal-eval-report --release-id us_formal_xxx --output-dir reports/eval-report
just formal-loeo                   # leave-one-episode-out generalization harness
just formal-loeo --horizons 20,60 --min-rows-per-fold 20 --output-dir DIR
```