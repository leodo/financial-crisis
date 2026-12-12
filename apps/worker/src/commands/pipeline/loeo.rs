use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

use anyhow::{bail, Context};
use chrono::{NaiveDate, Utc};
use fc_domain::{apply_platt_probability_calibration, probability_feature_names_for_transform};
use serde::Serialize;

use super::resolve_formal_dataset_key;

pub(crate) const DEFAULT_LOEO_OUTPUT_DIR: &str = "artifacts/research/loeo";
const DEFAULT_LOEO_MIN_ROWS_PER_FOLD: usize = 20;
const DEFAULT_LOEO_HORIZONS: &str = "20,60";
const SUPPORTED_LOEO_HORIZONS: &[u32] = &[5, 20, 60];

const LOEO_LABEL_MODE_NOTE: &str = "forward_crisis";
const LOEO_PROBABILITY_CALIBER_NOTE: &str = "Held-out rows are re-scored with the refitted base head from train_horizon_bundle: raw sigmoid score from bundle.raw_model, with the refit's Platt calibration applied when and only when bundle.calibration is retained. This matches the evaluation-probability caliber inside train_horizon_bundle (select_probability_calibration_strategy applies the same retained calibration to evaluation rows), and probabilities are compared against the refit's bundle decision_threshold.";
const LOEO_EVALUATION_SPLIT_POLICY_NOTE: &str = "Held-out rows contain only the target scenario's rows regardless of their persisted split_name. Rows from the original evaluation split that do not belong to the target scenario are discarded for that fold: they are neither merged into held-out nor moved into train/calibration. Rows whose primary_scenario_id is None stay in the train/calibration pool of every fold.";
const LOEO_EPISODE_LEVEL_NOTE: &str = "This is an episode-level generalization test: for each fold the model is refit with every row of the held-out scenario removed from train and calibration, so the refitted model has never seen any row of the held-out episode. A fold counts as pre_crisis_warning only when at least one held-out row with as_of_date strictly before the scenario's crisis_start reaches the refit decision_threshold.";

#[derive(Debug, Clone)]
pub(crate) struct LoEOOptions {
    pub(crate) dataset_id: String,
    pub(crate) dataset_version: Option<String>,
    pub(crate) dataset_key: Option<String>,
    pub(crate) market_scope: Option<String>,
    pub(crate) from: Option<NaiveDate>,
    pub(crate) to: Option<NaiveDate>,
    pub(crate) min_rows_per_fold: usize,
    pub(crate) horizons: Vec<u32>,
    pub(crate) output_dir: PathBuf,
}

impl LoEOOptions {
    pub(crate) fn parse(args: &[String]) -> anyhow::Result<Self> {
        let mut dataset_id = crate::DEFAULT_FORMAL_DATASET_ID.to_string();
        let mut dataset_version = None;
        let mut dataset_key = None;
        let mut market_scope = None;
        let mut from = None;
        let mut to = None;
        let mut min_rows_per_fold = DEFAULT_LOEO_MIN_ROWS_PER_FOLD;
        let mut horizons = parse_horizon_list(DEFAULT_LOEO_HORIZONS)?;
        let mut output_dir = PathBuf::from(DEFAULT_LOEO_OUTPUT_DIR);
        let mut index = 0;
        while index < args.len() {
            match args[index].as_str() {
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
                "--market-scope" => {
                    index += 1;
                    market_scope = Some(
                        args.get(index)
                            .with_context(|| "--market-scope requires a value")?
                            .clone(),
                    );
                }
                "--from" => {
                    index += 1;
                    from = Some(crate::parse_date_arg(args.get(index), "--from")?);
                }
                "--to" => {
                    index += 1;
                    to = Some(crate::parse_date_arg(args.get(index), "--to")?);
                }
                "--min-rows-per-fold" => {
                    index += 1;
                    min_rows_per_fold = args
                        .get(index)
                        .with_context(|| "--min-rows-per-fold requires a number")?
                        .parse::<usize>()
                        .context("--min-rows-per-fold must be an integer")?;
                    if min_rows_per_fold < 1 {
                        bail!("--min-rows-per-fold must be at least 1");
                    }
                }
                "--horizons" => {
                    index += 1;
                    horizons = parse_horizon_list(
                        args.get(index)
                            .with_context(|| "--horizons requires a value")?,
                    )?;
                }
                "--output-dir" => {
                    index += 1;
                    output_dir = PathBuf::from(
                        args.get(index)
                            .with_context(|| "--output-dir requires a path")?,
                    );
                }
                other => bail!("unknown research pipeline loeo option: {other}"),
            }
            index += 1;
        }

        Ok(Self {
            dataset_id,
            dataset_version,
            dataset_key,
            market_scope,
            from,
            to,
            min_rows_per_fold,
            horizons,
            output_dir,
        })
    }
}

fn parse_horizon_list(raw: &str) -> anyhow::Result<Vec<u32>> {
    let mut horizons = Vec::new();
    for part in raw.split(',') {
        let part = part.trim();
        if part.is_empty() {
            continue;
        }
        let horizon: u32 = part
            .parse()
            .with_context(|| format!("--horizons entry {part} must be an integer"))?;
        if !SUPPORTED_LOEO_HORIZONS.contains(&horizon) {
            bail!("unsupported --horizons entry {horizon}; supported values are 5, 20, 60");
        }
        if !horizons.contains(&horizon) {
            horizons.push(horizon);
        }
    }
    if horizons.is_empty() {
        bail!("--horizons must contain at least one horizon");
    }
    horizons.sort_unstable();
    Ok(horizons)
}

#[derive(Debug, Clone)]
struct LoEOFoldPlan {
    scenario_id: String,
    held_out_indices: Vec<usize>,
    train_indices: Vec<usize>,
    calibration_indices: Vec<usize>,
    discarded_evaluation_indices: Vec<usize>,
    ignored_row_count: usize,
}

#[derive(Debug, Clone, Serialize)]
struct LoEOSkippedScenario {
    scenario_id: String,
    row_count: usize,
}

#[derive(Debug, Clone, Default)]
struct LoEOFoldPlanSet {
    folds: Vec<LoEOFoldPlan>,
    skipped_scenarios: Vec<LoEOSkippedScenario>,
}

fn plan_loeo_folds(
    rows: &[crate::ProbabilityTrainingRow],
    min_rows_per_fold: usize,
) -> LoEOFoldPlanSet {
    let mut indices_by_scenario = BTreeMap::<String, Vec<usize>>::new();
    for (index, row) in rows.iter().enumerate() {
        if let Some(scenario_id) = row.primary_scenario_id.as_deref() {
            indices_by_scenario
                .entry(scenario_id.to_string())
                .or_default()
                .push(index);
        }
    }

    let mut folds = Vec::new();
    let mut skipped_scenarios = Vec::new();
    for (scenario_id, scenario_indices) in &indices_by_scenario {
        if scenario_indices.len() < min_rows_per_fold {
            skipped_scenarios.push(LoEOSkippedScenario {
                scenario_id: scenario_id.clone(),
                row_count: scenario_indices.len(),
            });
            continue;
        }

        let scenario_indices = scenario_indices.to_vec();
        let scenario_index_set = scenario_indices.iter().copied().collect::<BTreeSet<_>>();
        let mut train_indices = Vec::new();
        let mut calibration_indices = Vec::new();
        let mut discarded_evaluation_indices = Vec::new();
        let mut ignored_row_count = 0;
        for (index, row) in rows.iter().enumerate() {
            if scenario_index_set.contains(&index) {
                continue;
            }
            match row.split_name.as_deref() {
                Some("train") => train_indices.push(index),
                Some("calibration") => calibration_indices.push(index),
                Some("evaluation") => discarded_evaluation_indices.push(index),
                _ => ignored_row_count += 1,
            }
        }
        train_indices.sort_unstable();
        calibration_indices.sort_unstable();
        discarded_evaluation_indices.sort_unstable();

        folds.push(LoEOFoldPlan {
            scenario_id: scenario_id.clone(),
            held_out_indices: scenario_indices,
            train_indices,
            calibration_indices,
            discarded_evaluation_indices,
            ignored_row_count,
        });
    }

    LoEOFoldPlanSet {
        folds,
        skipped_scenarios,
    }
}

fn loeo_fold_support_blockers(
    train_rows: &[crate::ProbabilityTrainingRow],
    calibration_rows: &[crate::ProbabilityTrainingRow],
    held_out_rows: &[crate::ProbabilityTrainingRow],
    horizon_days: u32,
    label_mode: crate::ProbabilityTargetLabelMode,
) -> Vec<&'static str> {
    let mut blockers = Vec::new();
    for (split_name, rows) in [
        ("train", train_rows),
        ("calibration", calibration_rows),
        ("held_out_evaluation", held_out_rows),
    ] {
        if rows.is_empty() {
            blockers.push(match split_name {
                "train" => "train_split_empty",
                "calibration" => "calibration_split_empty",
                _ => "held_out_split_empty",
            });
            continue;
        }
        if !rows
            .iter()
            .any(|row| row.label_for_horizon(label_mode, horizon_days) > 0.0)
        {
            blockers.push(match split_name {
                "train" => "train_no_positive_labels",
                "calibration" => "calibration_no_positive_labels",
                _ => "held_out_no_positive_labels",
            });
        }
    }
    blockers
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum LoEOFoldOutcome {
    PrecrisisWarning,
    PostCrisisOnly,
    Missed,
}

impl LoEOFoldOutcome {
    fn as_str(self) -> &'static str {
        match self {
            Self::PrecrisisWarning => "pre_crisis_warning",
            Self::PostCrisisOnly => "post_crisis_only",
            Self::Missed => "missed",
        }
    }
}

fn classify_loeo_fold_outcome(
    scored_rows: &[(NaiveDate, f64)],
    decision_threshold: f64,
    crisis_start: NaiveDate,
) -> (LoEOFoldOutcome, Option<NaiveDate>, Option<i64>) {
    let mut first_warning_date: Option<NaiveDate> = None;
    let mut post_crisis_hit = false;
    for (as_of_date, probability) in scored_rows {
        if *probability < decision_threshold {
            continue;
        }
        if *as_of_date < crisis_start {
            if first_warning_date.is_none_or(|existing| as_of_date < &existing) {
                first_warning_date = Some(*as_of_date);
            }
        } else {
            post_crisis_hit = true;
        }
    }

    match first_warning_date {
        Some(date) => (
            LoEOFoldOutcome::PrecrisisWarning,
            Some(date),
            Some((crisis_start - date).num_days()),
        ),
        None if post_crisis_hit => (LoEOFoldOutcome::PostCrisisOnly, None, None),
        None => (LoEOFoldOutcome::Missed, None, None),
    }
}

#[derive(Debug, Serialize)]
struct LoEOHorizonFoldReport {
    scenario_id: String,
    crisis_start: String,
    pre_warning_start: String,
    outcome: &'static str,
    decision_threshold: f64,
    first_warning_date: Option<String>,
    lead_days: Option<i64>,
    held_out_row_count: usize,
    pre_crisis_threshold_hits: usize,
    post_crisis_threshold_hits: usize,
    train_row_count: usize,
    calibration_row_count: usize,
}

#[derive(Debug, Serialize)]
struct LoEOHorizonSummary {
    horizon_days: u32,
    evaluated_folds: usize,
    insufficient_support_folds: usize,
    training_error_folds: usize,
    folds_with_precrisis_warning: usize,
    folds_with_precrisis_warning_ratio: f64,
    folds: Vec<LoEOHorizonFoldReport>,
    insufficient_support: Vec<LoEOInsufficientSupportReport>,
    training_errors: Vec<LoEOTrainingErrorReport>,
}

#[derive(Debug, Serialize)]
struct LoEOInsufficientSupportReport {
    scenario_id: String,
    horizon_days: u32,
    blockers: Vec<String>,
    held_out_row_count: usize,
    train_row_count: usize,
    calibration_row_count: usize,
}

#[derive(Debug, Serialize)]
struct LoEOTrainingErrorReport {
    scenario_id: String,
    horizon_days: u32,
    error: String,
}

#[derive(Debug, Serialize)]
struct LoEOReport {
    generated_at: String,
    command: &'static str,
    dataset_key: String,
    market_scope: String,
    feature_set_version: String,
    label_version: String,
    scenario_set_version: String,
    total_rows: usize,
    min_rows_per_fold: usize,
    horizons: Vec<u32>,
    label_mode: &'static str,
    episode_level_note: &'static str,
    probability_caliber_note: &'static str,
    evaluation_split_policy_note: &'static str,
    discarded_evaluation_rows_per_fold_note: String,
    ignored_split_rows_per_fold_note: String,
    skipped_scenarios: Vec<LoEOSkippedScenario>,
    horizon_summaries: Vec<LoEOHorizonSummary>,
}

pub(crate) async fn research_pipeline_loeo(args: &[String]) -> anyhow::Result<()> {
    let options = LoEOOptions::parse(args)?;
    let store = crate::open_sqlite_store().await?;
    store.migrate().await?;

    println!("Loading formal dataset for LOEO validation...");
    let dataset_key = resolve_formal_dataset_key(
        &store,
        options.dataset_key.as_deref(),
        &options.dataset_id,
        options.dataset_version.as_deref(),
        options.market_scope.as_deref(),
    )
    .await?;
    let dataset = store
        .load_formal_dataset(&dataset_key)
        .await?
        .with_context(|| format!("formal dataset {dataset_key} was not found in SQLite"))?;
    let mut formal_rows = store
        .list_formal_dataset_rows(&dataset_key, None, None)
        .await?;
    if let Some(from) = options.from {
        formal_rows.retain(|row| row.as_of_date >= from);
    }
    if let Some(to) = options.to {
        formal_rows.retain(|row| row.as_of_date <= to);
    }
    if formal_rows.is_empty() {
        bail!(
            "formal dataset {dataset_key} has no rows after the requested date filters; widen --from/--to"
        );
    }

    let scenario_sets = crate::commands::load_formal_dataset_scenario_sets(
        &dataset.manifest.scenario_set_version,
        &dataset.manifest.label_version,
    )?;
    let positive_scenarios = scenario_sets.positive_scenarios;
    let context_scenarios = scenario_sets.context_scenarios;
    let scenario_by_id = context_scenarios
        .iter()
        .cloned()
        .map(|scenario| (scenario.scenario_id.clone(), scenario))
        .collect::<BTreeMap<_, _>>();

    let training_rows = formal_rows
        .iter()
        .map(|row| {
            super::dataset::formal_row_to_training_row(
                row,
                &positive_scenarios,
                &context_scenarios,
                &scenario_by_id,
            )
        })
        .collect::<Vec<_>>();

    println!(
        "Loaded formal dataset {dataset_key}: rows={} folds_min_rows={}",
        training_rows.len(),
        options.min_rows_per_fold
    );

    let fold_plan = plan_loeo_folds(&training_rows, options.min_rows_per_fold);
    if fold_plan.folds.is_empty() {
        bail!(
            "no scenario in formal dataset {dataset_key} reaches --min-rows-per-fold={}; scenarios considered: {}",
            options.min_rows_per_fold,
            fold_plan
                .skipped_scenarios
                .iter()
                .map(|scenario| format!("{}({} rows)", scenario.scenario_id, scenario.row_count))
                .collect::<Vec<_>>()
                .join(", ")
        );
    }

    let feature_names = formal_feature_names();
    let base_feature_names = probability_feature_names_for_transform(
        &feature_names,
        crate::PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1,
    );
    let overlay_feature_names = base_feature_names.clone();
    let label_mode = crate::ProbabilityTargetLabelMode::ForwardCrisis;
    let episode_balanced = false;

    let mut horizon_summaries = Vec::new();
    for horizon_days in &options.horizons {
        println!("Running LOEO folds for horizon {horizon_days}d (forward_crisis labels)...");
        let mut folds = Vec::new();
        let mut insufficient_support = Vec::new();
        let mut training_errors = Vec::new();

        for fold in &fold_plan.folds {
            let Some(scenario) = scenario_by_id.get(&fold.scenario_id) else {
                insufficient_support.push(LoEOInsufficientSupportReport {
                    scenario_id: fold.scenario_id.clone(),
                    horizon_days: *horizon_days,
                    blockers: vec!["scenario_missing_from_catalog".to_string()],
                    held_out_row_count: fold.held_out_indices.len(),
                    train_row_count: fold.train_indices.len(),
                    calibration_row_count: fold.calibration_indices.len(),
                });
                continue;
            };

            let train_rows = gather_rows(&training_rows, &fold.train_indices);
            let calibration_rows = gather_rows(&training_rows, &fold.calibration_indices);
            let held_out_rows = gather_rows(&training_rows, &fold.held_out_indices);

            let blockers = loeo_fold_support_blockers(
                &train_rows,
                &calibration_rows,
                &held_out_rows,
                *horizon_days,
                label_mode,
            );
            if !blockers.is_empty() {
                insufficient_support.push(LoEOInsufficientSupportReport {
                    scenario_id: fold.scenario_id.clone(),
                    horizon_days: *horizon_days,
                    blockers: blockers.iter().map(|blocker| blocker.to_string()).collect(),
                    held_out_row_count: held_out_rows.len(),
                    train_row_count: train_rows.len(),
                    calibration_row_count: calibration_rows.len(),
                });
                println!(
                    "  fold {} horizon {}d insufficient_support blockers={}",
                    fold.scenario_id,
                    horizon_days,
                    blockers.join(",")
                );
                continue;
            }

            let bundle = match crate::train_horizon_bundle(
                &train_rows,
                &calibration_rows,
                &held_out_rows,
                &base_feature_names,
                &overlay_feature_names,
                *horizon_days,
                label_mode,
                episode_balanced,
            ) {
                Ok(bundle) => bundle,
                Err(error) => {
                    training_errors.push(LoEOTrainingErrorReport {
                        scenario_id: fold.scenario_id.clone(),
                        horizon_days: *horizon_days,
                        error: format!("{error:#}"),
                    });
                    println!(
                        "  fold {} horizon {}d training error: {error:#}",
                        fold.scenario_id, horizon_days
                    );
                    continue;
                }
            };
            let Some(decision_threshold) = bundle.decision_threshold else {
                training_errors.push(LoEOTrainingErrorReport {
                    scenario_id: fold.scenario_id.clone(),
                    horizon_days: *horizon_days,
                    error: "refit bundle has no decision_threshold".to_string(),
                });
                continue;
            };

            let scored_rows = held_out_rows
                .iter()
                .map(|row| {
                    let raw_probability =
                        crate::score_logistic_model_for_dataset(&bundle.raw_model, row);
                    let probability =
                        bundle
                            .calibration
                            .as_ref()
                            .map_or(raw_probability, |calibration| {
                                apply_platt_probability_calibration(raw_probability, calibration)
                            });
                    (row.as_of_date, probability)
                })
                .collect::<Vec<_>>();

            let (outcome, first_warning_date, lead_days) =
                classify_loeo_fold_outcome(&scored_rows, decision_threshold, scenario.crisis_start);
            let pre_crisis_threshold_hits = scored_rows
                .iter()
                .filter(|(as_of_date, probability)| {
                    *probability >= decision_threshold && *as_of_date < scenario.crisis_start
                })
                .count();
            let post_crisis_threshold_hits = scored_rows
                .iter()
                .filter(|(as_of_date, probability)| {
                    *probability >= decision_threshold && *as_of_date >= scenario.crisis_start
                })
                .count();

            folds.push(LoEOHorizonFoldReport {
                scenario_id: fold.scenario_id.clone(),
                crisis_start: scenario.crisis_start.to_string(),
                pre_warning_start: scenario.pre_warning_start.to_string(),
                outcome: outcome.as_str(),
                decision_threshold: crate::round6(decision_threshold),
                first_warning_date: first_warning_date.map(|date| date.to_string()),
                lead_days,
                held_out_row_count: held_out_rows.len(),
                pre_crisis_threshold_hits,
                post_crisis_threshold_hits,
                train_row_count: train_rows.len(),
                calibration_row_count: calibration_rows.len(),
            });
            println!(
                "  fold {} horizon {}d outcome={} threshold={:.3} first_warning={} lead_days={}",
                fold.scenario_id,
                horizon_days,
                outcome.as_str(),
                decision_threshold,
                first_warning_date
                    .map(|date| date.to_string())
                    .unwrap_or_else(|| "none".to_string()),
                lead_days
                    .map(|days| days.to_string())
                    .unwrap_or_else(|| "none".to_string()),
            );
        }

        let evaluated_folds = folds.len();
        let folds_with_precrisis_warning = folds
            .iter()
            .filter(|fold| fold.outcome == LoEOFoldOutcome::PrecrisisWarning.as_str())
            .count();
        horizon_summaries.push(LoEOHorizonSummary {
            horizon_days: *horizon_days,
            evaluated_folds,
            insufficient_support_folds: insufficient_support.len(),
            training_error_folds: training_errors.len(),
            folds_with_precrisis_warning,
            folds_with_precrisis_warning_ratio: crate::round6(crate::safe_divide(
                folds_with_precrisis_warning as f64,
                evaluated_folds.max(1) as f64,
            )),
            folds,
            insufficient_support,
            training_errors,
        });
    }

    let discarded_note = fold_plan
        .folds
        .iter()
        .map(|fold| {
            format!(
                "{}:{}",
                fold.scenario_id,
                fold.discarded_evaluation_indices.len()
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    let ignored_note = fold_plan
        .folds
        .iter()
        .map(|fold| format!("{}:{}", fold.scenario_id, fold.ignored_row_count))
        .collect::<Vec<_>>()
        .join(", ");

    let report = LoEOReport {
        generated_at: Utc::now().to_rfc3339(),
        command: "research pipeline loeo",
        dataset_key: dataset_key.clone(),
        market_scope: dataset.manifest.market_scope.clone(),
        feature_set_version: dataset.manifest.feature_set_version.clone(),
        label_version: dataset.manifest.label_version.clone(),
        scenario_set_version: dataset.manifest.scenario_set_version.clone(),
        total_rows: training_rows.len(),
        min_rows_per_fold: options.min_rows_per_fold,
        horizons: options.horizons.clone(),
        label_mode: LOEO_LABEL_MODE_NOTE,
        episode_level_note: LOEO_EPISODE_LEVEL_NOTE,
        probability_caliber_note: LOEO_PROBABILITY_CALIBER_NOTE,
        evaluation_split_policy_note: LOEO_EVALUATION_SPLIT_POLICY_NOTE,
        discarded_evaluation_rows_per_fold_note: discarded_note,
        ignored_split_rows_per_fold_note: ignored_note,
        skipped_scenarios: fold_plan.skipped_scenarios,
        horizon_summaries,
    };

    fs::create_dir_all(&options.output_dir)?;
    let json_path = options.output_dir.join("loeo-report.json");
    let markdown_path = options.output_dir.join("loeo-report.md");
    fs::write(
        &json_path,
        serde_json::to_string_pretty(&report).context("serialize loeo report")?,
    )?;
    fs::write(&markdown_path, render_loeo_markdown(&report))?;

    print_loeo_summary(&report, &json_path, &markdown_path);
    Ok(())
}

fn gather_rows(
    rows: &[crate::ProbabilityTrainingRow],
    indices: &[usize],
) -> Vec<crate::ProbabilityTrainingRow> {
    indices.iter().map(|index| rows[*index].clone()).collect()
}

fn formal_feature_names() -> Vec<String> {
    crate::FORMAL_PROBABILITY_BUNDLE_FEATURES
        .iter()
        .map(|feature| (*feature).to_string())
        .collect()
}

fn render_loeo_markdown(report: &LoEOReport) -> String {
    let mut lines = Vec::new();
    lines.push("# LOEO (Leave-One-Episode-Out) Validation Report".to_string());
    lines.push(String::new());
    lines.push(format!("- generated_at: {}", report.generated_at));
    lines.push(format!("- command: {}", report.command));
    lines.push(format!("- dataset_key: {}", report.dataset_key));
    lines.push(format!("- market_scope: {}", report.market_scope));
    lines.push(format!(
        "- feature_set_version: {} / label_version: {} / scenario_set_version: {}",
        report.feature_set_version, report.label_version, report.scenario_set_version
    ));
    lines.push(format!(
        "- total_rows: {} / min_rows_per_fold: {}",
        report.total_rows, report.min_rows_per_fold
    ));
    lines.push(format!(
        "- horizons: {}",
        report
            .horizons
            .iter()
            .map(|horizon| horizon.to_string())
            .collect::<Vec<_>>()
            .join(", ")
    ));
    lines.push(format!("- label_mode: {}", report.label_mode));
    lines.push(String::new());
    lines.push("## Method".to_string());
    lines.push(String::new());
    lines.push(format!("- {}", report.episode_level_note));
    lines.push(format!("- {}", report.evaluation_split_policy_note));
    lines.push(format!("- {}", report.probability_caliber_note));
    lines.push(String::new());
    if !report.skipped_scenarios.is_empty() {
        lines.push("## Skipped Scenarios (below --min-rows-per-fold)".to_string());
        lines.push(String::new());
        for scenario in &report.skipped_scenarios {
            lines.push(format!(
                "- {} ({} rows < {})",
                scenario.scenario_id, scenario.row_count, report.min_rows_per_fold
            ));
        }
        lines.push(String::new());
    }
    lines.push(format!(
        "- discarded evaluation-split rows per fold (scenario:count): {}",
        report.discarded_evaluation_rows_per_fold_note
    ));
    lines.push(format!(
        "- rows with split names outside train/calibration/evaluation per fold (scenario:count): {}",
        report.ignored_split_rows_per_fold_note
    ));
    lines.push(String::new());
    for summary in &report.horizon_summaries {
        lines.push(format!("## Horizon {}d", summary.horizon_days));
        lines.push(String::new());
        lines.push(format!(
            "- folds_with_precrisis_warning / evaluable_folds: {} / {}",
            summary.folds_with_precrisis_warning, summary.evaluated_folds
        ));
        lines.push(format!(
            "- insufficient_support folds: {} / training_error folds: {}",
            summary.insufficient_support_folds, summary.training_error_folds
        ));
        lines.push(String::new());
        lines.push("| scenario | outcome | threshold | first_warning_date | lead_days | held_out_rows | pre-crisis hits | post-crisis hits |".to_string());
        lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |".to_string());
        for fold in &summary.folds {
            lines.push(format!(
                "| {} | {} | {:.3} | {} | {} | {} | {} | {} |",
                fold.scenario_id,
                fold.outcome,
                fold.decision_threshold,
                fold.first_warning_date.as_deref().unwrap_or("-"),
                fold.lead_days
                    .map(|days| days.to_string())
                    .unwrap_or_else(|| "-".to_string()),
                fold.held_out_row_count,
                fold.pre_crisis_threshold_hits,
                fold.post_crisis_threshold_hits,
            ));
        }
        if !summary.insufficient_support.is_empty() {
            lines.push(String::new());
            lines.push("### Insufficient Support".to_string());
            lines.push(String::new());
            for entry in &summary.insufficient_support {
                lines.push(format!(
                    "- {} (held_out={} train={} calibration={}): {}",
                    entry.scenario_id,
                    entry.held_out_row_count,
                    entry.train_row_count,
                    entry.calibration_row_count,
                    entry.blockers.join(", ")
                ));
            }
        }
        if !summary.training_errors.is_empty() {
            lines.push(String::new());
            lines.push("### Training Errors".to_string());
            lines.push(String::new());
            for entry in &summary.training_errors {
                lines.push(format!("- {}: {}", entry.scenario_id, entry.error));
            }
        }
        lines.push(String::new());
    }
    lines.join("\n")
}

fn print_loeo_summary(report: &LoEOReport, json_path: &Path, markdown_path: &Path) {
    println!("LOEO episode-level generalization summary.");
    println!("  dataset_key   {}", report.dataset_key);
    println!("  total_rows    {}", report.total_rows);
    println!("  min_rows_per_fold {}", report.min_rows_per_fold);
    println!("  label_mode    {}", report.label_mode);
    for summary in &report.horizon_summaries {
        println!(
            "  horizon {:>2}d pre_crisis_warning/evaluable_folds = {}/{} (insufficient_support={} training_error={})",
            summary.horizon_days,
            summary.folds_with_precrisis_warning,
            summary.evaluated_folds,
            summary.insufficient_support_folds,
            summary.training_error_folds,
        );
        for fold in &summary.folds {
            println!(
                "    {:<36} {:>2}d {:<18} threshold={:.3} first_warning={} lead_days={}",
                fold.scenario_id,
                summary.horizon_days,
                fold.outcome,
                fold.decision_threshold,
                fold.first_warning_date.as_deref().unwrap_or("-"),
                fold.lead_days
                    .map(|days| days.to_string())
                    .unwrap_or_else(|| "-".to_string()),
            );
        }
    }
    println!("  json     {}", json_path.display());
    println!("  markdown {}", markdown_path.display());
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use crate::{ProbabilityTargetLabelMode, ProbabilityTrainingRegime, ProbabilityTrainingRow};

    use super::{
        classify_loeo_fold_outcome, loeo_fold_support_blockers, plan_loeo_folds, LoEOFoldOutcome,
        LoEOOptions,
    };

    fn date(value: &str) -> NaiveDate {
        NaiveDate::parse_from_str(value, "%Y-%m-%d").unwrap()
    }

    fn loeo_test_row(
        as_of_date: &str,
        split_name: &str,
        primary_scenario_id: Option<&str>,
        label_20d: u8,
        label_60d: u8,
    ) -> ProbabilityTrainingRow {
        ProbabilityTrainingRow {
            as_of_date: date(as_of_date),
            market_scope: "financial_system".to_string(),
            release_id: None,
            probability_mode: Some("formal_bundle_v1".to_string()),
            freshness_status: Some("a".to_string()),
            time_to_risk_bucket: primary_scenario_id.map(str::to_string),
            split_name: Some(split_name.to_string()),
            features: Default::default(),
            primary_scenario_id: primary_scenario_id.map(str::to_string),
            scenario_family: Some("systemic_credit_banking_crisis".to_string()),
            scenario_training_role: Some("mandatory".to_string()),
            days_to_primary_crisis_start: Some(30),
            primary_scenario_supports_5d: false,
            primary_scenario_supports_20d: true,
            primary_scenario_supports_60d: true,
            label_5d: 0,
            label_20d,
            label_60d,
            regime_5d: ProbabilityTrainingRegime::Normal,
            regime_20d: ProbabilityTrainingRegime::Normal,
            regime_60d: ProbabilityTrainingRegime::Normal,
            action_label_5d: 0,
            action_label_20d: 0,
            action_label_60d: 0,
            prepare_episode_label: 0,
            hedge_episode_label: 0,
            defend_episode_label: 0,
            primary_action_level: None,
            action_episode_id: None,
            action_episode_phase: "outside".to_string(),
            protected_action_window: false,
        }
    }

    fn synthetic_rows() -> Vec<ProbabilityTrainingRow> {
        vec![
            // Scenario "alpha" spans all three splits and has positive labels.
            loeo_test_row("2008-01-10", "train", Some("alpha"), 0, 0),
            loeo_test_row("2008-02-10", "train", Some("alpha"), 1, 1),
            loeo_test_row("2008-05-10", "calibration", Some("alpha"), 1, 0),
            loeo_test_row("2008-08-10", "evaluation", Some("alpha"), 1, 1),
            // Scenario "beta" only appears in train and has no positive labels.
            loeo_test_row("2020-01-10", "train", Some("beta"), 0, 0),
            loeo_test_row("2020-02-10", "train", Some("beta"), 0, 0),
            // Scenario "gamma" reaches the minimum fold size via evaluation rows.
            loeo_test_row("2023-01-10", "evaluation", Some("gamma"), 1, 1),
            loeo_test_row("2023-02-10", "evaluation", Some("gamma"), 1, 1),
            // Unassigned rows stay in the train/calibration pool of every fold.
            loeo_test_row("2015-01-10", "train", None, 1, 1),
            loeo_test_row("2015-06-10", "calibration", None, 1, 1),
        ]
    }

    #[test]
    fn loeo_fold_planning_holds_out_only_the_target_scenario() {
        let rows = synthetic_rows();
        let plan = plan_loeo_folds(&rows, 2);

        let alpha = plan
            .folds
            .iter()
            .find(|fold| fold.scenario_id == "alpha")
            .expect("alpha should form a fold");
        let held_out = alpha
            .held_out_indices
            .iter()
            .map(|index| rows[*index].primary_scenario_id.clone())
            .collect::<Vec<_>>();
        assert!(held_out
            .iter()
            .all(|scenario| scenario.as_deref() == Some("alpha")));
        assert_eq!(held_out.len(), 4);

        let train_scenarios = alpha
            .train_indices
            .iter()
            .map(|index| rows[*index].primary_scenario_id.clone())
            .collect::<Vec<_>>();
        assert!(!train_scenarios
            .iter()
            .any(|scenario| scenario.as_deref() == Some("alpha")));
        assert!(train_scenarios.contains(&None));
        assert!(train_scenarios.contains(&Some("beta".to_string())));

        let calibration_scenarios = alpha
            .calibration_indices
            .iter()
            .map(|index| rows[*index].primary_scenario_id.clone())
            .collect::<Vec<_>>();
        assert!(!calibration_scenarios
            .iter()
            .any(|scenario| scenario.as_deref() == Some("alpha")));

        // beta only has train rows, so alpha's fold discards no evaluation rows
        // from other scenarios except gamma's evaluation rows.
        let discarded = alpha
            .discarded_evaluation_indices
            .iter()
            .map(|index| rows[*index].primary_scenario_id.clone())
            .collect::<Vec<_>>();
        assert!(discarded
            .iter()
            .all(|scenario| scenario.as_deref() == Some("gamma")));
    }

    #[test]
    fn loeo_fold_support_flags_missing_train_positives() {
        let rows = synthetic_rows();
        let plan = plan_loeo_folds(&rows, 2);
        let alpha = plan
            .folds
            .iter()
            .find(|fold| fold.scenario_id == "alpha")
            .unwrap();
        let train_rows: Vec<_> = alpha
            .train_indices
            .iter()
            .map(|index| rows[*index].clone())
            .collect();
        let calibration_rows: Vec<_> = alpha
            .calibration_indices
            .iter()
            .map(|index| rows[*index].clone())
            .collect();
        let held_out_rows: Vec<_> = alpha
            .held_out_indices
            .iter()
            .map(|index| rows[*index].clone())
            .collect();

        let blockers = loeo_fold_support_blockers(
            &train_rows,
            &calibration_rows,
            &held_out_rows,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        );
        assert!(blockers.is_empty(), "unexpected blockers: {blockers:?}");

        // Removing alpha's positive train row leaves the train split without positives.
        let train_rows_without_positives = train_rows
            .iter()
            .filter(|row| row.label_20d == 0)
            .cloned()
            .collect::<Vec<_>>();
        let blockers = loeo_fold_support_blockers(
            &train_rows_without_positives,
            &calibration_rows,
            &held_out_rows,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        );
        assert!(blockers.contains(&"train_no_positive_labels"));

        let empty_blockers = loeo_fold_support_blockers(
            &[],
            &calibration_rows,
            &held_out_rows,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        );
        assert!(empty_blockers.contains(&"train_split_empty"));
    }

    #[test]
    fn loeo_fold_outcome_computes_lead_days_from_first_pre_crisis_warning() {
        let crisis_start = date("2008-09-15");
        let scored = vec![
            (date("2008-08-20"), 0.80),
            (date("2008-09-01"), 0.90),
            (date("2008-06-01"), 0.10),
        ];
        let (outcome, first_warning_date, lead_days) =
            classify_loeo_fold_outcome(&scored, 0.5, crisis_start);
        assert_eq!(outcome, LoEOFoldOutcome::PrecrisisWarning);
        assert_eq!(first_warning_date, Some(date("2008-08-20")));
        assert_eq!(
            lead_days,
            Some((date("2008-09-15") - date("2008-08-20")).num_days())
        );
        assert_eq!(lead_days, Some(26));

        let post_crisis_only = vec![(date("2008-09-20"), 0.90), (date("2008-08-01"), 0.2)];
        let (outcome, first_warning_date, lead_days) =
            classify_loeo_fold_outcome(&post_crisis_only, 0.5, crisis_start);
        assert_eq!(outcome, LoEOFoldOutcome::PostCrisisOnly);
        assert_eq!(first_warning_date, None);
        assert_eq!(lead_days, None);

        let missed = vec![(date("2008-08-01"), 0.2), (date("2008-10-01"), 0.3)];
        let (outcome, first_warning_date, lead_days) =
            classify_loeo_fold_outcome(&missed, 0.5, crisis_start);
        assert_eq!(outcome, LoEOFoldOutcome::Missed);
        assert_eq!(first_warning_date, None);
        assert_eq!(lead_days, None);
    }

    #[test]
    fn loeo_options_defaults_and_overrides() {
        let options = LoEOOptions::parse(&[]).unwrap();
        assert_eq!(options.min_rows_per_fold, 20);
        assert_eq!(options.horizons, vec![20, 60]);
        assert_eq!(
            options.output_dir.to_string_lossy(),
            "artifacts/research/loeo"
        );

        let options = LoEOOptions::parse(&[
            "--min-rows-per-fold".to_string(),
            "5".to_string(),
            "--horizons".to_string(),
            "60,20".to_string(),
            "--output-dir".to_string(),
            "tmp/loeo".to_string(),
            "--market-scope".to_string(),
            "financial_system".to_string(),
        ])
        .unwrap();
        assert_eq!(options.min_rows_per_fold, 5);
        assert_eq!(options.horizons, vec![20, 60]);
        assert_eq!(options.output_dir.to_string_lossy(), "tmp/loeo");
        assert_eq!(options.market_scope.as_deref(), Some("financial_system"));

        let error = LoEOOptions::parse(&["--horizons".to_string(), "30".to_string()]).unwrap_err();
        assert!(
            error
                .to_string()
                .contains("unsupported --horizons entry 30"),
            "unexpected error: {error:#}"
        );
    }
}
