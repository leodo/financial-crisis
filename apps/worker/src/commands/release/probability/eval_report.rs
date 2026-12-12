//! Evaluation-only report card for a formal release.
//!
//! Unlike `research release review`, whose precision/recall/false-positive
//! numbers are computed over the mixed train+calibration+evaluation run
//! history, this command scores the persisted formal dataset with the release
//! bundle offline and reports metrics over the `evaluation` split only.
//!
//! Simplifications (also spelled out in the generated Markdown report):
//! - A row "belongs to" the scenario named by its `primary_scenario_id`;
//!   rows without a catalog-matchable scenario never count as timely warnings.
//! - The pre-crisis window of a scenario is `[pre_warning_start, crisis_start)`
//!   taken from the worker-side crisis scenario catalog
//!   (config/research_crisis_scenarios.us.json, same source as release review
//!   scenario coverage).
//! - `longest_false_positive_episode_days` is the longest run of consecutive
//!   calendar days on which the horizon both hits the decision threshold and
//!   carries `label == 0` for that day's row.

use std::{collections::BTreeMap, fs, path::PathBuf};

use anyhow::{bail, Context};
use chrono::{NaiveDate, Utc};
use fc_domain::{FormalDatasetRowRecord, ProbabilityBundle};
use serde::Serialize;

use super::common::sanitize_release_probability_slice_component;
use super::execute::read_release_probability_bundle;
use super::formal::{
    score_release_formal_probability_slice_rows, ReleaseFormalProbabilitySlicePoint,
};

pub(crate) const EVAL_REPORT_SPLIT_NAME: &str = "evaluation";
const EVAL_REPORT_HORIZON_DAYS: [u32; 3] = [5, 20, 60];
const DEFAULT_EVAL_REPORT_MARKET_SCOPE: &str = "financial_system";

#[derive(Debug, Clone)]
pub(crate) struct ReleaseEvalReportOptions {
    pub(crate) release_id: Option<String>,
    pub(crate) market_scope: Option<String>,
    pub(crate) dataset_id: String,
    pub(crate) dataset_version: Option<String>,
    pub(crate) dataset_key: Option<String>,
    pub(crate) output_dir: PathBuf,
}

impl ReleaseEvalReportOptions {
    pub(crate) fn parse(args: &[String]) -> anyhow::Result<Self> {
        let mut release_id = None;
        let mut market_scope = None;
        let mut dataset_id = crate::DEFAULT_FORMAL_DATASET_ID.to_string();
        let mut dataset_version = None;
        let mut dataset_key = None;
        let mut output_dir = PathBuf::from(crate::DEFAULT_RELEASE_EVAL_REPORT_OUTPUT_DIR);
        let mut index = 0;
        while index < args.len() {
            // Tolerate a bare `--` separator so `just formal-eval-report -- ...`
            // style invocations forward cleanly.
            if args[index] == "--" {
                index += 1;
                continue;
            }
            match args[index].as_str() {
                "--release-id" => {
                    index += 1;
                    release_id = Some(
                        args.get(index)
                            .with_context(|| "--release-id requires a value")?
                            .clone(),
                    );
                }
                "--market-scope" => {
                    index += 1;
                    market_scope = Some(
                        args.get(index)
                            .with_context(|| "--market-scope requires a value")?
                            .clone(),
                    );
                }
                "--dataset-id" => {
                    index += 1;
                    dataset_id = args
                        .get(index)
                        .with_context(|| "--dataset-id requires a value")?
                        .clone();
                }
                "--dataset-version" => {
                    index += 1;
                    dataset_version = Some(
                        args.get(index)
                            .with_context(|| "--dataset-version requires a value")?
                            .clone(),
                    );
                }
                "--dataset-key" => {
                    index += 1;
                    dataset_key = Some(
                        args.get(index)
                            .with_context(|| "--dataset-key requires a value")?
                            .clone(),
                    );
                }
                "--output-dir" => {
                    index += 1;
                    output_dir = PathBuf::from(
                        args.get(index)
                            .with_context(|| "--output-dir requires a directory path")?,
                    );
                }
                other => bail!("unknown release eval-report option: {other}"),
            }
            index += 1;
        }
        Ok(Self {
            release_id,
            market_scope,
            dataset_id,
            dataset_version,
            dataset_key,
            output_dir,
        })
    }
}

pub(crate) async fn research_release_eval_report(args: &[String]) -> anyhow::Result<()> {
    let options = ReleaseEvalReportOptions::parse(args)?;
    let store = crate::open_sqlite_store().await?;
    store.migrate().await?;

    let (release, release_source) = match options.release_id.clone() {
        Some(release_id) => {
            let release = store
                .load_model_release(&release_id)
                .await?
                .with_context(|| format!("release {release_id} not found"))?;
            let market_scope = options
                .market_scope
                .clone()
                .unwrap_or_else(|| release.manifest.market_scope.clone());
            if release.manifest.market_scope != market_scope {
                bail!(
                    "release {} belongs to {}, not {}",
                    release.manifest.release_id,
                    release.manifest.market_scope,
                    market_scope
                );
            }
            (release, format!("explicit --release-id {release_id}"))
        }
        None => {
            let market_scope = options
                .market_scope
                .clone()
                .unwrap_or_else(|| DEFAULT_EVAL_REPORT_MARKET_SCOPE.to_string());
            let release = store
                .load_active_model_release(&market_scope)
                .await?
                .with_context(|| {
                    format!("no active release found for market scope {market_scope}")
                })?;
            (
                release,
                format!("active release for market scope {market_scope}"),
            )
        }
    };
    let market_scope = release.manifest.market_scope.clone();

    let dataset_key = super::super::super::pipeline::resolve_formal_dataset_key(
        &store,
        options.dataset_key.as_deref(),
        &options.dataset_id,
        options.dataset_version.as_deref(),
        Some(&market_scope),
    )
    .await?;

    let evaluation_rows = store
        .list_formal_dataset_rows(&dataset_key, Some(EVAL_REPORT_SPLIT_NAME), None)
        .await?;
    let manifest_range = (
        release.manifest.evaluation_range_start,
        release.manifest.evaluation_range_end,
    );
    let rows = filter_eval_report_rows(evaluation_rows, manifest_range);
    if rows.is_empty() {
        bail!(
            "formal dataset {dataset_key} has no evaluation-split rows{} after manifest range filtering",
            match manifest_range {
                (Some(start), Some(end)) => format!(" ({start} -> {end})"),
                (Some(start), None) => format!(" (>= {start})"),
                (None, Some(end)) => format!(" (<= {end})"),
                (None, None) => String::new(),
            }
        );
    }

    let bundle = read_release_probability_bundle(&release)?;
    let export = build_release_eval_report_export(ReleaseEvalReportBuildInput {
        release_id: &release.manifest.release_id,
        release_source: &release_source,
        market_scope: &market_scope,
        dataset_key: &dataset_key,
        bundle: &bundle,
        rows,
        manifest_range,
    });
    write_release_eval_report(&options.output_dir, &export)?;
    print_release_eval_report_summary(&export);
    Ok(())
}

/// Applies the evaluation-only filter (split_name == "evaluation") plus the
/// optional release manifest evaluation-range intersection. Kept pure so it
/// can be unit-tested with synthetic rows.
pub(super) fn filter_eval_report_rows(
    rows: Vec<FormalDatasetRowRecord>,
    manifest_range: (Option<NaiveDate>, Option<NaiveDate>),
) -> Vec<FormalDatasetRowRecord> {
    rows.into_iter()
        .filter(|row| row.split_name == EVAL_REPORT_SPLIT_NAME)
        .filter(|row| manifest_range.0.is_none_or(|start| row.as_of_date >= start))
        .filter(|row| manifest_range.1.is_none_or(|end| row.as_of_date <= end))
        .collect()
}

#[derive(Debug, Clone)]
pub(super) struct EvalScoredRow {
    pub as_of_date: NaiveDate,
    pub primary_scenario_id: Option<String>,
    pub label_5d: u8,
    pub label_20d: u8,
    pub label_60d: u8,
    pub final_probabilities: BTreeMap<u32, f64>,
}

impl EvalScoredRow {
    pub fn label_for_horizon(&self, horizon_days: u32) -> u8 {
        match horizon_days {
            5 => self.label_5d,
            20 => self.label_20d,
            60 => self.label_60d,
            _ => 0,
        }
    }

    pub fn final_probability_for_horizon(&self, horizon_days: u32) -> Option<f64> {
        self.final_probabilities.get(&horizon_days).copied()
    }
}

#[derive(Debug, Clone)]
pub(super) struct EvalScenarioWindow {
    pub scenario_id: String,
    pub scenario_label: String,
    pub pre_warning_start: NaiveDate,
    pub crisis_start: NaiveDate,
    pub crisis_end: NaiveDate,
}

/// Pairs bundle-scored points with their source rows' labels.
///
/// `score_release_formal_probability_slice_rows` stably sorts by `as_of_date`
/// internally; cloning the source rows and applying the same stable sort
/// yields an identical ordering, so a positional zip recovers the labels.
pub(super) fn pair_scored_rows_with_labels(
    rows: &[FormalDatasetRowRecord],
    scored: &[ReleaseFormalProbabilitySlicePoint],
) -> Vec<EvalScoredRow> {
    let mut labeled_rows = rows.to_vec();
    labeled_rows.sort_by(|left, right| left.as_of_date.cmp(&right.as_of_date));
    labeled_rows
        .into_iter()
        .zip(scored.iter())
        .map(|(row, point)| {
            let final_probabilities = point
                .probability_diagnostics
                .horizon_overlays
                .iter()
                .map(|horizon| (horizon.horizon_days, horizon.final_probability))
                .collect::<BTreeMap<_, _>>();
            EvalScoredRow {
                as_of_date: point.as_of_date,
                primary_scenario_id: point.primary_scenario_id.clone(),
                label_5d: row.label_5d,
                label_20d: row.label_20d,
                label_60d: row.label_60d,
                final_probabilities,
            }
        })
        .collect()
}

pub(super) struct ReleaseEvalReportBuildInput<'a> {
    pub release_id: &'a str,
    pub release_source: &'a str,
    pub market_scope: &'a str,
    pub dataset_key: &'a str,
    pub bundle: &'a ProbabilityBundle,
    pub rows: Vec<FormalDatasetRowRecord>,
    pub manifest_range: (Option<NaiveDate>, Option<NaiveDate>),
}

#[derive(Debug, Clone, Serialize)]
pub(super) struct ReleaseEvalReportExport {
    exported_at: String,
    release_id: String,
    release_source: String,
    market_scope: String,
    dataset_key: String,
    split_filter: String,
    row_count: usize,
    first_as_of_date: Option<NaiveDate>,
    last_as_of_date: Option<NaiveDate>,
    manifest_evaluation_range: ReleaseEvalManifestRangeReport,
    scenario_catalog_source: String,
    horizons: Vec<ReleaseEvalHorizonReport>,
    scope_note: String,
    limitation_notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
struct ReleaseEvalManifestRangeReport {
    start: Option<NaiveDate>,
    end: Option<NaiveDate>,
    applied: bool,
    note: String,
}

#[derive(Debug, Clone, Serialize)]
pub(super) struct ReleaseEvalHorizonReport {
    horizon_days: u32,
    evaluable: bool,
    decision_threshold: Option<f64>,
    row_count: usize,
    positive_label_count: usize,
    hits_at_threshold: Option<usize>,
    true_positive_count: Option<usize>,
    false_positive_count: Option<usize>,
    timely_warning_count: Option<usize>,
    precision_at_threshold: Option<f64>,
    precision_note: Option<String>,
    longest_false_positive_episode_days: Option<usize>,
    scenario_leads: Vec<ReleaseEvalScenarioLeadReport>,
    note: String,
}

#[derive(Debug, Clone, Serialize)]
struct ReleaseEvalScenarioLeadReport {
    scenario_id: String,
    scenario_label: String,
    crisis_start: NaiveDate,
    crisis_end: NaiveDate,
    first_hit_before_crisis_start: Option<NaiveDate>,
    lead_days: Option<i64>,
}

pub(super) fn build_release_eval_report_export(
    input: ReleaseEvalReportBuildInput<'_>,
) -> ReleaseEvalReportExport {
    let ReleaseEvalReportBuildInput {
        release_id,
        release_source,
        market_scope,
        dataset_key,
        bundle,
        rows,
        manifest_range,
    } = input;

    let scored = score_release_formal_probability_slice_rows(bundle, rows.clone());
    let scored_rows = pair_scored_rows_with_labels(&rows, &scored);
    let scenarios = eval_report_scenario_windows();
    let catalog_source = crate::load_crisis_scenario_catalog().source;

    let horizons = EVAL_REPORT_HORIZON_DAYS
        .into_iter()
        .map(|horizon_days| {
            let threshold = bundle
                .horizons
                .iter()
                .find(|horizon| horizon.horizon_days == horizon_days)
                .and_then(|horizon| horizon.decision_threshold);
            compute_horizon_report(horizon_days, threshold, &scored_rows, &scenarios)
        })
        .collect();

    let first_as_of_date = scored_rows.iter().map(|row| row.as_of_date).min();
    let last_as_of_date = scored_rows.iter().map(|row| row.as_of_date).max();
    let manifest_applied = manifest_range.0.is_some() || manifest_range.1.is_some();
    let manifest_note = if manifest_applied {
        format!(
            "Release manifest evaluation range [{}, {}] was intersected with the evaluation-split rows.",
            manifest_range
                .0
                .map(|value| value.to_string())
                .unwrap_or_else(|| "-inf".to_string()),
            manifest_range
                .1
                .map(|value| value.to_string())
                .unwrap_or_else(|| "+inf".to_string())
        )
    } else {
        String::from(
            "Release manifest carries no evaluation_range_start/end; only the split_name == \"evaluation\" filter was applied.",
        )
    };

    ReleaseEvalReportExport {
        exported_at: Utc::now().to_rfc3339(),
        release_id: release_id.to_string(),
        release_source: release_source.to_string(),
        market_scope: market_scope.to_string(),
        dataset_key: dataset_key.to_string(),
        split_filter: EVAL_REPORT_SPLIT_NAME.to_string(),
        row_count: scored_rows.len(),
        first_as_of_date,
        last_as_of_date,
        manifest_evaluation_range: ReleaseEvalManifestRangeReport {
            start: manifest_range.0,
            end: manifest_range.1,
            applied: manifest_applied,
            note: manifest_note,
        },
        scenario_catalog_source: catalog_source,
        horizons,
        scope_note: String::from(
            "本报告只覆盖 evaluation split，不是 train+calibration+evaluation 混合口径。",
        ),
        limitation_notes: eval_report_limitation_notes(),
    }
}

fn eval_report_scenario_windows() -> Vec<EvalScenarioWindow> {
    crate::load_crisis_scenario_catalog()
        .scenarios
        .iter()
        .map(|scenario| EvalScenarioWindow {
            scenario_id: scenario.scenario_id.clone(),
            scenario_label: scenario.label.clone(),
            pre_warning_start: scenario.pre_warning_start,
            crisis_start: scenario.crisis_start,
            crisis_end: scenario.crisis_end,
        })
        .collect()
}

fn eval_report_limitation_notes() -> Vec<String> {
    vec![
        String::from(
            "Row-to-scenario attribution uses the row's primary_scenario_id; rows without a catalog-matchable scenario are never counted as timely warnings.",
        ),
        String::from(
            "Pre-crisis window formula: pre_warning_start <= as_of_date < crisis_start (from the worker crisis scenario catalog, same source as release-review scenario coverage).",
        ),
        String::from(
            "Timely warning formula: hit rows (final_probability >= decision_threshold) whose as_of_date falls inside their primary scenario's [pre_warning_start, crisis_start).",
        ),
        String::from(
            "Precision formula: TP = hits with label > 0 for that horizon; FP = hits with label == 0; precision = TP / (TP + FP); null when the denominator is 0.",
        ),
        String::from(
            "longest_false_positive_episode_days is the longest run of consecutive calendar days on which the horizon hit the threshold with label == 0 (simplified day-level measure; no episode smoothing).",
        ),
        String::from(
            "first_hit_before_crisis_start is the earliest as_of_date with final_probability >= decision_threshold strictly before crisis_start for the scenario; lead_days = crisis_start - first_hit_date in days; null when no such hit exists.",
        ),
        String::from(
            "A scenario is listed when its [pre_warning_start, crisis_end] span intersects the evaluation-split as_of_date window of the loaded rows.",
        ),
    ]
}

/// Pure evaluation-only metric computation for one horizon. Kept free of IO so
/// it can be unit-tested with synthetic scored rows.
pub(super) fn compute_horizon_report(
    horizon_days: u32,
    threshold: Option<f64>,
    scored_rows: &[EvalScoredRow],
    scenarios: &[EvalScenarioWindow],
) -> ReleaseEvalHorizonReport {
    let row_count = scored_rows.len();
    let positive_label_count = scored_rows
        .iter()
        .filter(|row| row.label_for_horizon(horizon_days) > 0)
        .count();

    let Some(threshold) = threshold else {
        return ReleaseEvalHorizonReport {
            horizon_days,
            evaluable: false,
            decision_threshold: None,
            row_count,
            positive_label_count,
            hits_at_threshold: None,
            true_positive_count: None,
            false_positive_count: None,
            timely_warning_count: None,
            precision_at_threshold: None,
            precision_note: Some(String::from(
                "bundle horizon carries no decision_threshold; metrics are not evaluable",
            )),
            longest_false_positive_episode_days: None,
            scenario_leads: eval_report_scenario_leads(horizon_days, None, scored_rows, scenarios),
            note: String::from("not evaluable: bundle horizon has no decision_threshold"),
        };
    };

    let hits: Vec<&EvalScoredRow> = scored_rows
        .iter()
        .filter(|row| {
            row.final_probability_for_horizon(horizon_days)
                .is_some_and(|probability| probability >= threshold)
        })
        .collect();
    let hits_at_threshold = hits.len();
    let true_positive_count = hits
        .iter()
        .filter(|row| row.label_for_horizon(horizon_days) > 0)
        .count();
    let false_positive_count = hits
        .iter()
        .filter(|row| row.label_for_horizon(horizon_days) == 0)
        .count();

    let scenario_by_id = scenarios
        .iter()
        .map(|scenario| (scenario.scenario_id.as_str(), scenario))
        .collect::<BTreeMap<_, _>>();
    let timely_warning_count = hits
        .iter()
        .filter(|row| {
            row.primary_scenario_id
                .as_deref()
                .and_then(|scenario_id| scenario_by_id.get(scenario_id).copied())
                .is_some_and(|scenario| {
                    row.as_of_date >= scenario.pre_warning_start
                        && row.as_of_date < scenario.crisis_start
                })
        })
        .count();

    let (precision_at_threshold, precision_note) = if true_positive_count + false_positive_count
        == 0
    {
        (
            None,
            Some(String::from(
                "no rows hit the decision threshold; precision denominator (TP + FP) is 0",
            )),
        )
    } else {
        (
            Some(true_positive_count as f64 / (true_positive_count + false_positive_count) as f64),
            None,
        )
    };

    let longest_false_positive_episode_days =
        longest_false_positive_episode_days(horizon_days, &hits);

    let note = String::from(
        "evaluation-split only; see the report's scope note and limitation notes for all formulas",
    );

    ReleaseEvalHorizonReport {
        horizon_days,
        evaluable: true,
        decision_threshold: Some(threshold),
        row_count,
        positive_label_count,
        hits_at_threshold: Some(hits_at_threshold),
        true_positive_count: Some(true_positive_count),
        false_positive_count: Some(false_positive_count),
        timely_warning_count: Some(timely_warning_count),
        precision_at_threshold,
        precision_note,
        longest_false_positive_episode_days: Some(longest_false_positive_episode_days),
        scenario_leads: eval_report_scenario_leads(
            horizon_days,
            Some(threshold),
            scored_rows,
            scenarios,
        ),
        note,
    }
}

fn longest_false_positive_episode_days(horizon_days: u32, hits: &[&EvalScoredRow]) -> usize {
    let mut false_positive_dates = hits
        .iter()
        .filter(|row| row.label_for_horizon(horizon_days) == 0)
        .map(|row| row.as_of_date)
        .collect::<Vec<_>>();
    false_positive_dates.sort();
    false_positive_dates.dedup();

    let mut longest = 0_usize;
    let mut run = 0_usize;
    let mut previous: Option<NaiveDate> = None;
    for date in false_positive_dates {
        run = match previous {
            Some(previous_date) if date == previous_date.succ_opt().unwrap_or(date) => run + 1,
            _ => 1,
        };
        longest = longest.max(run);
        previous = Some(date);
    }
    longest
}

fn eval_report_scenario_leads(
    horizon_days: u32,
    threshold: Option<f64>,
    scored_rows: &[EvalScoredRow],
    scenarios: &[EvalScenarioWindow],
) -> Vec<ReleaseEvalScenarioLeadReport> {
    let Some(window_start) = scored_rows.iter().map(|row| row.as_of_date).min() else {
        return Vec::new();
    };
    let Some(window_end) = scored_rows.iter().map(|row| row.as_of_date).max() else {
        return Vec::new();
    };

    scenarios
        .iter()
        .filter(|scenario| {
            scenario.pre_warning_start <= window_end && scenario.crisis_end >= window_start
        })
        .map(|scenario| {
            let first_hit = threshold.and_then(|threshold| {
                scored_rows
                    .iter()
                    .filter(|row| {
                        row.primary_scenario_id.as_deref() == Some(scenario.scenario_id.as_str())
                            && row
                                .final_probability_for_horizon(horizon_days)
                                .is_some_and(|probability| probability >= threshold)
                            && row.as_of_date < scenario.crisis_start
                    })
                    .map(|row| row.as_of_date)
                    .min()
            });
            let lead_days = first_hit.map(|date| (scenario.crisis_start - date).num_days());
            ReleaseEvalScenarioLeadReport {
                scenario_id: scenario.scenario_id.clone(),
                scenario_label: scenario.scenario_label.clone(),
                crisis_start: scenario.crisis_start,
                crisis_end: scenario.crisis_end,
                first_hit_before_crisis_start: first_hit,
                lead_days,
            }
        })
        .collect()
}

pub(super) fn write_release_eval_report(
    output_dir: &PathBuf,
    export: &ReleaseEvalReportExport,
) -> anyhow::Result<()> {
    fs::create_dir_all(output_dir)?;
    let stem = format!(
        "{}-evaluation-only-report-card",
        sanitize_release_probability_slice_component(&export.release_id)
    );
    let json_path = output_dir.join(format!("{stem}.json"));
    let markdown_path = output_dir.join(format!("{stem}.md"));
    fs::write(&json_path, serde_json::to_string_pretty(export)?)?;
    fs::write(&markdown_path, render_release_eval_report_markdown(export))?;
    println!("Release evaluation-only report card exported.");
    println!("  JSON {}", json_path.display());
    println!("  Markdown {}", markdown_path.display());
    Ok(())
}

pub(super) fn print_release_eval_report_summary(export: &ReleaseEvalReportExport) {
    println!(
        "Release evaluation-only report card release={} dataset_key={} split={} rows={} range={} -> {}",
        export.release_id,
        export.dataset_key,
        export.split_filter,
        export.row_count,
        export
            .first_as_of_date
            .map(|date| date.to_string())
            .unwrap_or_else(|| "-".to_string()),
        export
            .last_as_of_date
            .map(|date| date.to_string())
            .unwrap_or_else(|| "-".to_string()),
    );
    for horizon in &export.horizons {
        match (horizon.evaluable, horizon.hits_at_threshold) {
            (true, Some(hits)) => println!(
                "  horizon {}d threshold={:.4} rows={} positives={} hits={} timely_warnings={} precision={} fp_episode_days={}",
                horizon.horizon_days,
                horizon.decision_threshold.unwrap_or(f64::NAN),
                horizon.row_count,
                horizon.positive_label_count,
                hits,
                horizon.timely_warning_count.unwrap_or_default(),
                horizon
                    .precision_at_threshold
                    .map(|value| format!("{value:.4}"))
                    .unwrap_or_else(|| "null".to_string()),
                horizon.longest_false_positive_episode_days.unwrap_or_default(),
            ),
            _ => println!(
                "  horizon {}d not evaluable (no decision_threshold in bundle)",
                horizon.horizon_days
            ),
        }
    }
}

fn render_release_eval_report_markdown(export: &ReleaseEvalReportExport) -> String {
    let mut markdown = String::new();
    markdown.push_str(&format!(
        "# Release evaluation-only report card: {}\n\n",
        export.release_id
    ));
    markdown.push_str(&format!("> **{}**\n\n", export.scope_note));
    markdown.push_str(&format!(
        "- release_id: `{}`（{}）\n- market_scope: `{}`\n- dataset_key: `{}`\n- exported_at: `{}`\n- split filter: `split_name == \"{}\"`\n- evaluation rows: {}（{} -> {}）\n",
        export.release_id,
        export.release_source,
        export.market_scope,
        export.dataset_key,
        export.exported_at,
        export.split_filter,
        export.row_count,
        export
            .first_as_of_date
            .map(|date| date.to_string())
            .unwrap_or_else(|| "-".to_string()),
        export
            .last_as_of_date
            .map(|date| date.to_string())
            .unwrap_or_else(|| "-".to_string()),
    ));
    markdown.push_str(&format!(
        "- manifest evaluation range filter: {}\n- scenario catalog source: `{}`\n",
        export.manifest_evaluation_range.note, export.scenario_catalog_source
    ));

    markdown.push_str("\n## 指标口径（所有公式）\n\n");
    for note in &export.limitation_notes {
        markdown.push_str(&format!("- {note}\n"));
    }

    markdown.push_str("\n## 每个 horizon 的 evaluation-only 指标\n");
    for horizon in &export.horizons {
        markdown.push_str(&format!("\n### horizon {}d\n\n", horizon.horizon_days));
        if !horizon.evaluable {
            markdown.push_str(&format!(
                "- 不可评估：{}；row_count={}，positive_label_count={}\n",
                horizon.note, horizon.row_count, horizon.positive_label_count
            ));
            continue;
        }
        markdown.push_str(&format!(
            "- row_count: {}\n- positive_label_count: {}\n- decision_threshold: {}\n- hits_at_threshold: {}\n- TP / FP: {} / {}\n- timely_warning_count: {}\n- precision_at_threshold: {}\n- longest_false_positive_episode_days: {}\n",
            horizon.row_count,
            horizon.positive_label_count,
            horizon
                .decision_threshold
                .map(|value| format!("{value:.4}"))
                .unwrap_or_else(|| "-".to_string()),
            horizon.hits_at_threshold.unwrap_or_default(),
            horizon.true_positive_count.unwrap_or_default(),
            horizon.false_positive_count.unwrap_or_default(),
            horizon.timely_warning_count.unwrap_or_default(),
            horizon
                .precision_at_threshold
                .map(|value| format!("{value:.4}"))
                .unwrap_or_else(|| {
                    format!(
                        "null（{}）",
                        horizon.precision_note.as_deref().unwrap_or("denominator is 0")
                    )
                }),
            horizon.longest_false_positive_episode_days.unwrap_or_default(),
        ));
        if let Some(note) = horizon.precision_note.as_deref() {
            markdown.push_str(&format!("- precision note: {note}\n"));
        }
        markdown.push_str("\n| scenario | crisis_start | crisis_end | first_hit_before_crisis_start | lead_days |\n");
        markdown.push_str("| --- | --- | --- | --- | --- |\n");
        for scenario in &horizon.scenario_leads {
            markdown.push_str(&format!(
                "| {} | {} | {} | {} | {} |\n",
                scenario.scenario_id,
                scenario.crisis_start,
                scenario.crisis_end,
                scenario
                    .first_hit_before_crisis_start
                    .map(|date| date.to_string())
                    .unwrap_or_else(|| "null".to_string()),
                scenario
                    .lead_days
                    .map(|days| days.to_string())
                    .unwrap_or_else(|| "null".to_string()),
            ));
        }
    }

    markdown.push_str("\n## 限制\n\n");
    markdown.push_str(
        "- 本报告是离线确定性打分，不经过 API runtime；与 release-review 的 runtime 口径不同。\n",
    );
    markdown.push_str("- 标签为数据集持久化的 forward-crisis label（label_5d/label_20d/label_60d），非人工裁决。\n");
    markdown.push_str("- 场景 lead 指标只使用 primary_scenario_id 归属，未做邻近场景模糊匹配。\n");
    markdown
}

#[cfg(test)]
mod tests {
    use std::{collections::BTreeMap, path::PathBuf};

    use chrono::{NaiveDate, Utc};
    use fc_domain::{
        FormalDatasetRowRecord, HorizonEvaluationSummary, LogisticProbabilityModel,
        ProbabilityBundle, ProbabilityHorizonBundle,
    };

    use super::{
        compute_horizon_report, eval_report_scenario_windows, filter_eval_report_rows,
        pair_scored_rows_with_labels, score_release_formal_probability_slice_rows,
        EvalScenarioWindow, EvalScoredRow, ReleaseEvalReportOptions,
    };

    fn date(value: &str) -> NaiveDate {
        NaiveDate::parse_from_str(value, "%Y-%m-%d").unwrap()
    }

    fn eval_row(
        as_of_date: &str,
        split_name: &str,
        primary_scenario_id: Option<&str>,
        label_5d: u8,
        label_20d: u8,
        label_60d: u8,
        feature_x: f64,
    ) -> FormalDatasetRowRecord {
        FormalDatasetRowRecord {
            dataset_key: "formal_v1_main_1990_daily@test".to_string(),
            split_name: split_name.to_string(),
            entity_id: format!("entity-{as_of_date}"),
            market_scope: "financial_system".to_string(),
            as_of_date: date(as_of_date),
            point_in_time_mode: "strict".to_string(),
            latest_visible_at: None,
            coverage_score: 1.0,
            core_feature_coverage: 1.0,
            trigger_feature_coverage: 1.0,
            external_feature_coverage: 1.0,
            sample_quality_grade: "a".to_string(),
            primary_scenario_id: primary_scenario_id.map(str::to_string),
            scenario_family: primary_scenario_id
                .map(|_| "rate_shock_or_policy_dislocation".to_string()),
            scenario_training_role: None,
            label_5d,
            label_20d,
            label_60d,
            regime_5d: "normal".to_string(),
            regime_20d: "normal".to_string(),
            regime_60d: "normal".to_string(),
            action_label_5d: 0,
            action_label_20d: 0,
            action_label_60d: 0,
            prepare_episode_label: 0,
            hedge_episode_label: 0,
            defend_episode_label: 0,
            primary_action_level: None,
            action_episode_id: None,
            action_episode_phase: String::new(),
            protected_action_window: false,
            features: BTreeMap::from([("x".to_string(), feature_x)]),
            created_at: Utc::now(),
        }
    }

    fn scored_row(
        as_of_date: &str,
        primary_scenario_id: Option<&str>,
        label: u8,
        final_probability: f64,
    ) -> EvalScoredRow {
        EvalScoredRow {
            as_of_date: date(as_of_date),
            primary_scenario_id: primary_scenario_id.map(str::to_string),
            label_5d: label,
            label_20d: label,
            label_60d: label,
            final_probabilities: BTreeMap::from([
                (5_u32, final_probability),
                (20_u32, final_probability),
                (60_u32, final_probability),
            ]),
        }
    }

    fn scenario_window(
        scenario_id: &str,
        pre_warning_start: &str,
        crisis_start: &str,
        crisis_end: &str,
    ) -> EvalScenarioWindow {
        EvalScenarioWindow {
            scenario_id: scenario_id.to_string(),
            scenario_label: format!("{scenario_id} label"),
            pre_warning_start: date(pre_warning_start),
            crisis_start: date(crisis_start),
            crisis_end: date(crisis_end),
        }
    }

    fn constant_horizon(
        horizon_days: u32,
        decision_threshold: Option<f64>,
        intercept: f64,
        coefficient_weight: f64,
    ) -> ProbabilityHorizonBundle {
        ProbabilityHorizonBundle {
            horizon_days,
            decision_threshold,
            threshold_diagnostics: None,
            raw_model: LogisticProbabilityModel {
                intercept,
                feature_transform: fc_domain::PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1.to_string(),
                feature_stats: Vec::new(),
                coefficients: if coefficient_weight == 0.0 {
                    Vec::new()
                } else {
                    vec![fc_domain::ProbabilityCoefficient {
                        name: "x".to_string(),
                        weight: coefficient_weight,
                    }]
                },
            },
            calibration: None,
            evaluation: HorizonEvaluationSummary::default(),
            family_overlays: Vec::new(),
            family_overlay_audits: Vec::new(),
        }
    }

    fn constant_bundle(horizons: Vec<ProbabilityHorizonBundle>) -> ProbabilityBundle {
        ProbabilityBundle {
            bundle_id: "test-bundle".to_string(),
            market_scope: "financial_system".to_string(),
            probability_mode: "formal_bundle_v1".to_string(),
            model_family: fc_domain::PROBABILITY_MODEL_FAMILY_LINEAR_V1.to_string(),
            feature_transform: fc_domain::PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1.to_string(),
            created_at: Utc::now(),
            feature_names: vec!["x".to_string()],
            monotonic_min_gap_5d_to_20d: 0.0,
            monotonic_min_gap_20d_to_60d: 0.0,
            note: "test".to_string(),
            horizons,
            evaluation: None,
            actionability: None,
        }
    }

    #[test]
    fn options_default_to_active_release_and_default_output_dir() {
        let options = ReleaseEvalReportOptions::parse(&[]).unwrap();
        assert_eq!(options.release_id, None);
        assert_eq!(options.market_scope, None);
        assert_eq!(
            options.output_dir,
            PathBuf::from(crate::DEFAULT_RELEASE_EVAL_REPORT_OUTPUT_DIR)
        );

        let options = ReleaseEvalReportOptions::parse(&[
            "--release-id".to_string(),
            "rel_1".to_string(),
            "--market-scope".to_string(),
            "financial_system".to_string(),
        ])
        .unwrap();
        assert_eq!(options.release_id.as_deref(), Some("rel_1"));
        assert_eq!(options.market_scope.as_deref(), Some("financial_system"));
    }

    #[test]
    fn filter_keeps_only_evaluation_split_rows() {
        let rows = vec![
            eval_row(
                "2024-01-05",
                "train",
                Some("us_rate_shock_2022"),
                1,
                1,
                1,
                1.0,
            ),
            eval_row("2024-02-05", "calibration", None, 0, 0, 0, 0.0),
            eval_row(
                "2024-03-01",
                "evaluation",
                Some("us_rate_shock_2022"),
                1,
                0,
                0,
                1.0,
            ),
            eval_row("2024-04-01", "evaluation", None, 0, 1, 0, -1.0),
        ];
        let filtered = filter_eval_report_rows(rows, (None, None));
        assert_eq!(filtered.len(), 2);
        assert!(filtered.iter().all(|row| row.split_name == "evaluation"));
        assert_eq!(filtered[0].as_of_date, date("2024-03-01"));
        assert_eq!(filtered[1].as_of_date, date("2024-04-01"));
    }

    #[test]
    fn filter_applies_manifest_evaluation_range_intersection() {
        let rows = vec![
            eval_row("2024-01-15", "evaluation", None, 0, 0, 0, 0.0),
            eval_row("2024-03-01", "evaluation", None, 1, 1, 1, 1.0),
            eval_row("2024-06-01", "evaluation", None, 0, 0, 0, 0.0),
        ];
        let filtered =
            filter_eval_report_rows(rows, (Some(date("2024-02-01")), Some(date("2024-05-01"))));
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].as_of_date, date("2024-03-01"));
    }

    #[test]
    fn threshold_hits_and_precision_count_true_and_false_positives() {
        let scenarios = vec![scenario_window(
            "s1",
            "2024-01-01",
            "2024-03-01",
            "2024-06-01",
        )];
        let rows = vec![
            scored_row("2024-02-15", Some("s1"), 1, 0.9),
            scored_row("2024-02-20", Some("s1"), 0, 0.8),
            scored_row("2024-03-10", None, 0, 0.7),
            scored_row("2024-04-01", None, 1, 0.1),
        ];
        let report = compute_horizon_report(20, Some(0.5), &rows, &scenarios);
        assert!(report.evaluable);
        assert_eq!(report.row_count, 4);
        assert_eq!(report.positive_label_count, 2);
        assert_eq!(report.hits_at_threshold, Some(3));
        assert_eq!(report.true_positive_count, Some(1));
        assert_eq!(report.false_positive_count, Some(2));
        assert_eq!(report.precision_at_threshold, Some(1.0 / 3.0));
        // timely warning: 2024-02-15 hit inside [pre_warning_start, crisis_start)
        // for s1; 2024-02-20 also hits inside the same window.
        assert_eq!(report.timely_warning_count, Some(2));
    }

    #[test]
    fn precision_is_null_when_no_row_hits_the_threshold() {
        let rows = vec![
            scored_row("2024-02-15", Some("s1"), 1, 0.2),
            scored_row("2024-02-20", None, 0, 0.1),
        ];
        let report = compute_horizon_report(20, Some(0.5), &rows, &[]);
        assert_eq!(report.hits_at_threshold, Some(0));
        assert_eq!(report.true_positive_count, Some(0));
        assert_eq!(report.false_positive_count, Some(0));
        assert_eq!(report.precision_at_threshold, None);
        assert!(report.precision_note.is_some());
    }

    #[test]
    fn horizon_without_decision_threshold_is_not_evaluable() {
        let rows = vec![scored_row("2024-02-15", None, 1, 0.9)];
        let report = compute_horizon_report(5, None, &rows, &[]);
        assert!(!report.evaluable);
        assert_eq!(report.hits_at_threshold, None);
        assert_eq!(report.precision_at_threshold, None);
        assert_eq!(report.row_count, 1);
    }

    #[test]
    fn longest_false_positive_episode_counts_consecutive_calendar_days() {
        let scenarios = vec![];
        let rows = vec![
            // three consecutive FP days, then a gap, then a single FP day.
            scored_row("2024-03-01", None, 0, 0.9),
            scored_row("2024-03-02", None, 0, 0.9),
            scored_row("2024-03-03", None, 0, 0.9),
            scored_row("2024-03-04", None, 1, 0.9),
            scored_row("2024-03-06", None, 0, 0.9),
            // a non-hit FP day must not extend the episode.
            scored_row("2024-03-07", None, 0, 0.1),
        ];
        let report = compute_horizon_report(60, Some(0.5), &rows, &scenarios);
        assert_eq!(report.longest_false_positive_episode_days, Some(3));
    }

    #[test]
    fn scenario_lead_reports_first_hit_before_crisis_start() {
        let scenarios = vec![
            scenario_window("s1", "2024-01-01", "2024-03-01", "2024-06-01"),
            // outside the evaluation window entirely.
            scenario_window("s_far", "2030-01-01", "2030-03-01", "2030-06-01"),
        ];
        let rows = vec![
            scored_row("2024-01-10", Some("s1"), 0, 0.9),
            scored_row("2024-01-20", Some("s1"), 0, 0.95),
            scored_row("2024-03-15", Some("s1"), 1, 0.9),
        ];
        let report = compute_horizon_report(20, Some(0.5), &rows, &scenarios);
        assert_eq!(report.scenario_leads.len(), 1);
        let lead = &report.scenario_leads[0];
        assert_eq!(lead.scenario_id, "s1");
        assert_eq!(lead.first_hit_before_crisis_start, Some(date("2024-01-10")));
        assert_eq!(
            lead.lead_days,
            Some((date("2024-03-01") - date("2024-01-10")).num_days())
        );
    }

    #[test]
    fn scenario_lead_is_null_when_no_hit_precedes_crisis_start() {
        let scenarios = vec![scenario_window(
            "s1",
            "2024-01-01",
            "2024-03-01",
            "2024-06-01",
        )];
        let rows = vec![scored_row("2024-03-15", Some("s1"), 1, 0.9)];
        let report = compute_horizon_report(20, Some(0.5), &rows, &scenarios);
        assert_eq!(report.scenario_leads.len(), 1);
        assert_eq!(report.scenario_leads[0].first_hit_before_crisis_start, None);
        assert_eq!(report.scenario_leads[0].lead_days, None);
    }

    #[test]
    fn scenario_windows_come_from_the_worker_crisis_catalog() {
        let scenarios = eval_report_scenario_windows();
        assert!(!scenarios.is_empty());
        assert!(scenarios.iter().all(|scenario| scenario.pre_warning_start
            <= scenario.crisis_start
            && scenario.crisis_start <= scenario.crisis_end));
    }

    #[test]
    fn pairing_survives_date_reordering_and_bundles_score_offline() {
        // Rows are supplied out of date order on purpose: the scorer sorts by
        // as_of_date internally, and pairing must still attach labels to the
        // correct rows.
        let rows = vec![
            eval_row("2024-02-02", "evaluation", Some("s1"), 0, 0, 0, -1.0),
            eval_row("2024-02-01", "evaluation", Some("s1"), 1, 1, 1, 1.0),
        ];
        let bundle = constant_bundle(vec![constant_horizon(20, Some(0.5), 0.0, 4.0)]);
        let scored = score_release_formal_probability_slice_rows(&bundle, rows.clone());
        let paired = pair_scored_rows_with_labels(&rows, &scored);
        assert_eq!(paired.len(), 2);
        let first = paired
            .iter()
            .find(|row| row.as_of_date == date("2024-02-01"))
            .unwrap();
        let second = paired
            .iter()
            .find(|row| row.as_of_date == date("2024-02-02"))
            .unwrap();
        assert_eq!(first.label_20d, 1);
        assert_eq!(second.label_20d, 0);
        assert!(
            first.final_probability_for_horizon(20).unwrap()
                > second.final_probability_for_horizon(20).unwrap()
        );

        let report = compute_horizon_report(20, Some(0.5), &paired, &[]);
        assert_eq!(report.hits_at_threshold, Some(1));
        assert_eq!(report.true_positive_count, Some(1));
        assert_eq!(report.false_positive_count, Some(0));
        assert_eq!(report.precision_at_threshold, Some(1.0));
    }
}
