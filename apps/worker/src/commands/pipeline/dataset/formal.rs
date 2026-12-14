use std::collections::BTreeMap;

use anyhow::{bail, Context};
use fc_domain::FormalDatasetRowRecord;
use fc_storage::SqliteStore;

use super::super::{PipelineDatasetSource, PipelineTrainOptions};
use super::features::formal_feature_names;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct FormalTopologyRepairSummary {
    promoted_train_rows: usize,
    promoted_calibration_rows: usize,
}

impl FormalTopologyRepairSummary {
    fn has_repairs(self) -> bool {
        self.promoted_train_rows > 0 || self.promoted_calibration_rows > 0
    }
}

pub(crate) async fn resolve_formal_dataset_key(
    store: &SqliteStore,
    dataset_key: Option<&str>,
    dataset_id: &str,
    dataset_version: Option<&str>,
    market_scope: Option<&str>,
) -> anyhow::Result<String> {
    if let Some(dataset_key) = dataset_key {
        return Ok(dataset_key.to_string());
    }
    if let Some(dataset_version) = dataset_version {
        return Ok(crate::formal_dataset_key(dataset_id, dataset_version));
    }

    let market_scope = market_scope.unwrap_or("financial_system");
    let latest = store
        .list_formal_datasets(Some(market_scope), Some(dataset_id), Some(1))
        .await?
        .into_iter()
        .next()
        .with_context(|| {
            format!(
                "no persisted formal dataset found for market scope {market_scope} and dataset id {dataset_id}"
            )
        })?;
    Ok(crate::formal_dataset_key(
        &latest.manifest.dataset_id,
        &latest.manifest.dataset_version,
    ))
}

pub(super) async fn load_formal_training_dataset(
    store: &SqliteStore,
    options: &PipelineTrainOptions,
) -> anyhow::Result<crate::ProbabilityTrainingInput> {
    let primary_dataset_key = resolve_formal_training_dataset_key(store, options).await?;
    let mut dataset_keys = vec![primary_dataset_key.clone()];
    for dataset_key in &options.aux_dataset_keys {
        if !dataset_keys.contains(dataset_key) {
            dataset_keys.push(dataset_key.clone());
        }
    }

    let primary_dataset = store
        .load_formal_dataset(&primary_dataset_key)
        .await?
        .with_context(|| format!("formal dataset {primary_dataset_key} was not found in SQLite"))?;

    let mut combined_rows = Vec::<FormalDatasetRowRecord>::new();
    let mut positive_by_id = BTreeMap::<String, crate::CrisisScenario>::new();
    let mut context_by_id = BTreeMap::<String, crate::CrisisScenario>::new();

    for dataset_key in &dataset_keys {
        let dataset = store
            .load_formal_dataset(dataset_key)
            .await?
            .with_context(|| format!("formal dataset {dataset_key} was not found in SQLite"))?;
        if dataset.manifest.market_scope != primary_dataset.manifest.market_scope {
            bail!(
                "auxiliary formal dataset {dataset_key} has market scope {} but primary dataset {} uses {}; mixed-market training is not supported",
                dataset.manifest.market_scope,
                primary_dataset_key,
                primary_dataset.manifest.market_scope
            );
        }
        if dataset.manifest.point_in_time_mode != primary_dataset.manifest.point_in_time_mode {
            bail!(
                "auxiliary formal dataset {dataset_key} has point_in_time_mode {} but primary dataset {} uses {}; mixed PIT modes are not supported",
                dataset.manifest.point_in_time_mode,
                primary_dataset_key,
                primary_dataset.manifest.point_in_time_mode
            );
        }
        if dataset.manifest.feature_set_version != primary_dataset.manifest.feature_set_version {
            bail!(
                "auxiliary formal dataset {dataset_key} has feature_set_version {} but primary dataset {} uses {}; mixed feature sets are not supported",
                dataset.manifest.feature_set_version,
                primary_dataset_key,
                primary_dataset.manifest.feature_set_version
            );
        }

        let mut rows = store
            .list_formal_dataset_rows(dataset_key, None, None)
            .await?;
        if let Some(from) = options.query.from {
            rows.retain(|row| row.as_of_date >= from);
        }
        if let Some(to) = options.query.to {
            rows.retain(|row| row.as_of_date <= to);
        }
        if rows.is_empty() {
            bail!(
                "formal dataset {dataset_key} has no rows after the requested date filters; widen --from/--to or choose a different auxiliary dataset"
            );
        }
        combined_rows.extend(rows);

        let scenario_sets = crate::load_formal_dataset_scenario_sets(
            &dataset.manifest.scenario_set_version,
            &dataset.manifest.label_version,
        )?;
        for scenario in scenario_sets.positive_scenarios {
            positive_by_id.insert(scenario.scenario_id.clone(), scenario);
        }
        for scenario in scenario_sets.context_scenarios {
            context_by_id.insert(scenario.scenario_id.clone(), scenario);
        }
    }

    if combined_rows.len() < 90 {
        bail!(
            "formal dataset {} is too small after filters: {} rows found across {} dataset(s), at least 90 are required; backfill more free historical observations and rebuild the formal dataset, or use --dataset-source snapshot only for transitional research runs (never for bootstrap-formal-release)",
            primary_dataset_key,
            combined_rows.len(),
            dataset_keys.len()
        );
    }

    let positive_scenarios = positive_by_id.into_values().collect::<Vec<_>>();
    let context_scenarios = context_by_id.into_values().collect::<Vec<_>>();
    let scenario_by_id = context_scenarios
        .iter()
        .cloned()
        .map(|scenario| (scenario.scenario_id.clone(), scenario))
        .collect::<BTreeMap<_, _>>();

    let mut train_rows = combined_rows
        .iter()
        .filter(|row| row.split_name == "train")
        .map(|row| {
            formal_row_to_training_row(
                row,
                &positive_scenarios,
                &context_scenarios,
                &scenario_by_id,
            )
        })
        .collect::<Vec<_>>();
    let mut calibration_rows = combined_rows
        .iter()
        .filter(|row| row.split_name == "calibration")
        .map(|row| {
            formal_row_to_training_row(
                row,
                &positive_scenarios,
                &context_scenarios,
                &scenario_by_id,
            )
        })
        .collect::<Vec<_>>();
    let mut evaluation_rows = combined_rows
        .iter()
        .filter(|row| row.split_name == "evaluation")
        .map(|row| {
            formal_row_to_training_row(
                row,
                &positive_scenarios,
                &context_scenarios,
                &scenario_by_id,
            )
        })
        .collect::<Vec<_>>();
    let mut actionability_evaluation_rows = evaluation_rows.clone();

    let topology_repair_summary =
        apply_formal_topology_repairs(&mut train_rows, &mut calibration_rows, &mut evaluation_rows);

    train_rows.sort_by_key(|row| row.as_of_date);
    calibration_rows.sort_by_key(|row| row.as_of_date);
    evaluation_rows.sort_by_key(|row| row.as_of_date);
    actionability_evaluation_rows.sort_by_key(|row| row.as_of_date);

    if train_rows.is_empty() || calibration_rows.is_empty() || evaluation_rows.is_empty() {
        bail!(
            "formal dataset {} is missing one or more required splits after filters (train={}, calibration={}, evaluation={}); rebuild it from a broader historical range before training the formal bundle",
            primary_dataset_key,
            train_rows.len(),
            calibration_rows.len(),
            evaluation_rows.len()
        );
    }

    let dataset_label = if dataset_keys.len() == 1 {
        primary_dataset_key.clone()
    } else {
        format!(
            "{} + aux({})",
            primary_dataset_key,
            dataset_keys[1..].join(", ")
        )
    };
    let dataset_label = if topology_repair_summary.has_repairs() {
        format!(
            "{} [protected_topology_repair train={} calibration={}]",
            dataset_label,
            topology_repair_summary.promoted_train_rows,
            topology_repair_summary.promoted_calibration_rows,
        )
    } else {
        dataset_label
    };

    Ok(crate::ProbabilityTrainingInput {
        dataset_source: PipelineDatasetSource::Formal,
        dataset_label,
        market_scope: primary_dataset.manifest.market_scope.clone(),
        point_in_time_mode: primary_dataset.manifest.point_in_time_mode.clone(),
        feature_set_version: primary_dataset.manifest.feature_set_version.clone(),
        label_version: primary_dataset.manifest.label_version.clone(),
        feature_names: formal_feature_names(),
        train_rows,
        calibration_rows,
        evaluation_rows,
        actionability_evaluation_rows,
    })
}

async fn resolve_formal_training_dataset_key(
    store: &SqliteStore,
    options: &PipelineTrainOptions,
) -> anyhow::Result<String> {
    resolve_formal_dataset_key(
        store,
        options.dataset_key.as_deref(),
        &options.dataset_id,
        options.dataset_version.as_deref(),
        options.query.market_scope.as_deref(),
    )
    .await
}

pub(crate) fn formal_row_to_training_row(
    row: &FormalDatasetRowRecord,
    positive_scenarios: &[crate::CrisisScenario],
    context_scenarios: &[crate::CrisisScenario],
    scenario_by_id: &BTreeMap<String, crate::CrisisScenario>,
) -> crate::ProbabilityTrainingRow {
    let primary_scenario = row
        .primary_scenario_id
        .as_ref()
        .and_then(|scenario_id| scenario_by_id.get(scenario_id));
    crate::ProbabilityTrainingRow {
        as_of_date: row.as_of_date,
        market_scope: row.market_scope.clone(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some(row.sample_quality_grade.clone()),
        time_to_risk_bucket: row.primary_scenario_id.clone(),
        split_name: Some(row.split_name.clone()),
        features: row.features.clone(),
        primary_scenario_id: row.primary_scenario_id.clone(),
        scenario_family: row.scenario_family.clone(),
        scenario_training_role: row
            .scenario_training_role
            .clone()
            .or_else(|| primary_scenario.map(|scenario| scenario.training_role.clone())),
        days_to_primary_crisis_start: primary_scenario
            .map(|scenario| (scenario.crisis_start - row.as_of_date).num_days()),
        primary_scenario_supports_5d: primary_scenario
            .is_some_and(|scenario| crate::scenario_supports_horizon(scenario, 5)),
        primary_scenario_supports_20d: primary_scenario
            .is_some_and(|scenario| crate::scenario_supports_horizon(scenario, 20)),
        primary_scenario_supports_60d: primary_scenario
            .is_some_and(|scenario| crate::scenario_supports_horizon(scenario, 60)),
        label_5d: row.label_5d,
        label_20d: row.label_20d,
        label_60d: row.label_60d,
        regime_5d: crate::forward_crisis_training_regime_with_context(
            row.as_of_date,
            positive_scenarios,
            context_scenarios,
            5,
        ),
        regime_20d: crate::forward_crisis_training_regime_with_context(
            row.as_of_date,
            positive_scenarios,
            context_scenarios,
            20,
        ),
        regime_60d: crate::forward_crisis_training_regime_with_context(
            row.as_of_date,
            positive_scenarios,
            context_scenarios,
            60,
        ),
        action_label_5d: row.action_label_5d,
        action_label_20d: row.action_label_20d,
        action_label_60d: row.action_label_60d,
        prepare_episode_label: row.prepare_episode_label,
        hedge_episode_label: row.hedge_episode_label,
        defend_episode_label: row.defend_episode_label,
        primary_action_level: row.primary_action_level.clone(),
        action_episode_id: row.action_episode_id.clone(),
        action_episode_phase: row.action_episode_phase.clone(),
        protected_action_window: row.protected_action_window,
    }
}

fn apply_formal_topology_repairs(
    train_rows: &mut Vec<crate::ProbabilityTrainingRow>,
    calibration_rows: &mut Vec<crate::ProbabilityTrainingRow>,
    evaluation_rows: &mut Vec<crate::ProbabilityTrainingRow>,
) -> FormalTopologyRepairSummary {
    let mut summary = FormalTopologyRepairSummary::default();
    let mut retained_evaluation_rows = Vec::with_capacity(evaluation_rows.len());

    for mut row in evaluation_rows.drain(..) {
        let Some(target_split) = protected_context_topology_repair_target(&row) else {
            retained_evaluation_rows.push(row);
            continue;
        };

        row.split_name = Some(format!("{target_split}_topology_repair"));
        match target_split {
            "train" => {
                summary.promoted_train_rows += 1;
                train_rows.push(row);
            }
            "calibration" => {
                summary.promoted_calibration_rows += 1;
                calibration_rows.push(row);
            }
            _ => retained_evaluation_rows.push(row),
        }
    }

    *evaluation_rows = retained_evaluation_rows;
    summary
}

fn protected_context_topology_repair_target(
    row: &crate::ProbabilityTrainingRow,
) -> Option<&'static str> {
    let supports_repair = row.protected_action_window
        && protected_context_topology_repair_role(row)
        && row.action_episode_id.is_some();
    if !supports_repair {
        return None;
    }

    match row.action_episode_phase.as_str() {
        "primary"
            if row.scenario_training_role.as_deref() == Some("no_positive_main")
                && matches!(row.primary_action_level.as_deref(), Some("prepare")) =>
        {
            Some("calibration")
        }
        "primary" => Some("train"),
        "late_validation"
            if row.scenario_training_role.as_deref() == Some("no_positive_main")
                && matches!(row.primary_action_level.as_deref(), None | Some("prepare")) =>
        {
            Some("calibration")
        }
        _ => None,
    }
}

fn protected_context_topology_repair_role(row: &crate::ProbabilityTrainingRow) -> bool {
    match row.scenario_training_role.as_deref() {
        Some("no_positive_main") => true,
        Some("extension_only") => matches!(
            row.scenario_family.as_deref(),
            Some("mixed_systemic_stress")
        ),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use chrono::NaiveDate;

    use crate::{ProbabilityTrainingRegime, ProbabilityTrainingRow};

    use super::{apply_formal_topology_repairs, protected_context_topology_repair_target};

    /// task-15: fixed-threshold re-evaluation of the task-14 five-arm ablation.
    ///
    /// Loads the exact evaluation rows the task-14 training used, scores them with
    /// each arm's stored bundle (`score_probability_horizon_bundle`; we use the
    /// `calibrated_probability` field = main head + calibration, which is what the
    /// eval-JSON regime separation was computed on), then recomputes the
    /// threshold-dependent decision metrics (early-warning / normal hit rate,
    /// precision, recall, F1) on a common threshold sweep so the threshold-repair
    /// selection effect is removed. Writes tmp/task15-fixed-threshold-results.json.
    #[tokio::test]
    async fn task15_fixed_threshold_reeval() {
        let workspace_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let db_path = workspace_root.join("data").join("fc-local.sqlite");
        let bundle_dir = workspace_root
            .join("artifacts")
            .join("research")
            .join("model-bundles")
            .join("generated");
        let out_path = workspace_root
            .join("tmp")
            .join("task15-fixed-threshold-results.json");

        if !db_path.exists() || !bundle_dir.exists() {
            eprintln!("task15: prerequisites missing, skipping");
            return;
        }

        // 1. Load the exact evaluation rows the task-14 training used (primary + aux,
        //    topology repairs applied). Row features are the full materialized set, so
        //    every arm's bundle can score from this single load.
        let options = crate::commands::pipeline::PipelineTrainOptions::parse(&[
            "--model-shape".to_string(),
            "family_hybrid_v1".to_string(),
            "--dataset-key".to_string(),
            "formal_v4_main_1990_daily:20261212T152153".to_string(),
            "--aux-dataset-key".to_string(),
            "formal_v1_ext_stress_1990_daily:20261212T152224".to_string(),
            "--aux-dataset-key".to_string(),
            "formal_v1_ext_acute_pre1990:20261212T152327".to_string(),
        ])
        .expect("parse train options");
        let store = fc_storage::SqliteStore::connect(&db_path)
            .await
            .expect("open sqlite store");
        let input = crate::commands::pipeline::load_probability_training_input(&store, &options)
            .await
            .expect("load formal training input");
        let evaluation_rows = &input.evaluation_rows;
        eprintln!("task15: evaluation rows = {}", evaluation_rows.len());

        let horizon_days = 20u32;
        let arms: [(&str, &str); 5] = [
            ("baseline", "us_formal_family_hybrid_20261212T152347"),
            ("move", "us_formal_family_hybrid_20261212T152639"),
            ("bank", "us_formal_family_hybrid_20261212T152924"),
            ("auction", "us_formal_family_hybrid_20261212T153203"),
            ("all", "us_formal_family_hybrid_20261212T153455"),
        ];
        let thresholds = [
            0.10f64, 0.12, 0.14, 0.153, 0.16, 0.17, 0.177, 0.18, 0.19, 0.20, 0.22, 0.25,
        ];

        let mut arms_out = serde_json::Map::new();
        for (arm_name, release_id) in arms {
            let bundle_path = bundle_dir.join(format!("{release_id}.json"));
            let text = std::fs::read_to_string(&bundle_path)
                .unwrap_or_else(|e| panic!("read {bundle_path:?}: {e}"));
            let bundle: fc_domain::ProbabilityBundle = serde_json::from_str(&text)
                .unwrap_or_else(|e| panic!("parse {bundle_path:?}: {e}"));
            let horizon = bundle
                .horizons
                .iter()
                .find(|h| h.horizon_days == horizon_days)
                .unwrap_or_else(|| panic!("no {horizon_days}d horizon in {release_id}"));

            let mut calibrated: Vec<f64> = Vec::with_capacity(evaluation_rows.len());
            let mut regime_codes: Vec<u8> = Vec::with_capacity(evaluation_rows.len());
            let mut labels: Vec<f64> = Vec::with_capacity(evaluation_rows.len());
            for row in evaluation_rows {
                let score = fc_domain::score_probability_horizon_bundle(horizon, &row.features);
                calibrated.push(score.calibrated_probability);
                regime_codes.push(match row.regime_for_horizon(horizon_days) {
                    crate::ProbabilityTrainingRegime::Normal => 0,
                    crate::ProbabilityTrainingRegime::PositiveWindow => 1,
                    crate::ProbabilityTrainingRegime::PreWarningBuffer => 2,
                    crate::ProbabilityTrainingRegime::InCrisis => 3,
                    crate::ProbabilityTrainingRegime::PostCrisisCooldown => 4,
                });
                labels.push(row.label_for_horizon(
                    crate::ProbabilityTargetLabelMode::ForwardCrisis,
                    horizon_days,
                ));
            }

            // Regime codes: 0=normal 1=positive_window 2=pre_warning_buffer 3=in_crisis 4=cooldown.
            let regime_names = [
                "normal",
                "positive_window",
                "pre_warning_buffer",
                "in_crisis",
                "post_crisis_cooldown",
            ];

            // Threshold-independent regime separation on calibrated probabilities.
            let mut regime_sum = [0.0f64; 5];
            let mut regime_cnt = [0usize; 5];
            for (i, &code) in regime_codes.iter().enumerate() {
                regime_sum[code as usize] += calibrated[i];
                regime_cnt[code as usize] += 1;
            }
            let avg = |idx: usize| -> f64 {
                if regime_cnt[idx] > 0 {
                    regime_sum[idx] / regime_cnt[idx] as f64
                } else {
                    0.0
                }
            };
            let normal_avg = avg(0);
            let lift = |idx: usize| -> f64 {
                if normal_avg > 0.0 {
                    avg(idx) / normal_avg
                } else {
                    0.0
                }
            };
            let mut regime_counts = serde_json::Map::new();
            for (idx, name) in regime_names.iter().enumerate() {
                regime_counts.insert(name.to_string(), serde_json::json!(regime_cnt[idx]));
            }
            let regime_separation = serde_json::json!({
                "normal_avg": normal_avg,
                "pw_lift": lift(1),
                "ew_lift_pre_warning_buffer": lift(2),
                "in_crisis_lift": lift(3),
                "cooldown_lift": lift(4),
                "regime_counts": regime_counts,
            });

            // Threshold sweep of the decision metrics on calibrated probabilities.
            let actual_positives = labels.iter().filter(|l| **l >= 0.5).count();
            let mut sweep = Vec::new();
            for &thr in &thresholds {
                let (
                    mut ew_rows,
                    mut ew_hits,
                    mut normal_rows,
                    mut normal_hits,
                    mut pw_rows,
                    mut pw_hits,
                    mut ic_rows,
                    mut ic_hits,
                    mut pp,
                    mut tp,
                ) = (0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
                for (i, &code) in regime_codes.iter().enumerate() {
                    let hit = calibrated[i] >= thr;
                    match code {
                        0 => {
                            normal_rows += 1;
                            if hit {
                                normal_hits += 1;
                            }
                        }
                        1 => {
                            pw_rows += 1;
                            if hit {
                                pw_hits += 1;
                            }
                        }
                        2 => {
                            ew_rows += 1;
                            if hit {
                                ew_hits += 1;
                            }
                        }
                        3 => {
                            ic_rows += 1;
                            if hit {
                                ic_hits += 1;
                            }
                        }
                        _ => {}
                    }
                    if hit {
                        pp += 1;
                        if labels[i] >= 0.5 {
                            tp += 1;
                        }
                    }
                }
                let precision = if pp > 0 { tp as f64 / pp as f64 } else { 0.0 };
                let recall = if actual_positives > 0 {
                    tp as f64 / actual_positives as f64
                } else {
                    0.0
                };
                let f1 = if precision + recall > 0.0 {
                    2.0 * precision * recall / (precision + recall)
                } else {
                    0.0
                };
                sweep.push(serde_json::json!({
                    "threshold": thr,
                    "ew_hit_rate": if ew_rows > 0 { ew_hits as f64 / ew_rows as f64 } else { 0.0 },
                    "ew_hits": ew_hits, "ew_rows": ew_rows,
                    "normal_hit_rate": if normal_rows > 0 { normal_hits as f64 / normal_rows as f64 } else { 0.0 },
                    "normal_hits": normal_hits, "normal_rows": normal_rows,
                    "pw_hit_rate": if pw_rows > 0 { pw_hits as f64 / pw_rows as f64 } else { 0.0 },
                    "pw_hits": pw_hits, "pw_rows": pw_rows,
                    "in_crisis_hit_rate": if ic_rows > 0 { ic_hits as f64 / ic_rows as f64 } else { 0.0 },
                    "precision": precision, "recall": recall, "f1": f1,
                    "predicted_positives": pp, "true_positives": tp, "actual_positives": actual_positives,
                }));
            }

            arms_out.insert(
                arm_name.to_string(),
                serde_json::json!({
                    "release_id": release_id,
                    "decision_threshold": horizon.decision_threshold,
                    "calibration_present": horizon.calibration.is_some(),
                    "overlay_count": horizon.family_overlays.len(),
                    "regime_separation": regime_separation,
                    "sweep": sweep,
                }),
            );
            eprintln!(
                "task15: scored arm {arm_name} (calibration={}, overlays={})",
                horizon.calibration.is_some(),
                horizon.family_overlays.len()
            );
        }

        let out = serde_json::json!({
            "evaluation_row_count": evaluation_rows.len(),
            "horizon_days": horizon_days,
            "note": "calibrated_probability = main-head + calibration (matches eval-JSON regime separation). Decision-metric sweep computed on the evaluation split at fixed thresholds.",
            "arms": arms_out,
        });
        std::fs::write(
            &out_path,
            serde_json::to_string_pretty(&out).expect("serialize"),
        )
        .expect("write results");
        eprintln!("task15: wrote {}", out_path.display());
    }

    /// task-16: production activation validation — matched-false-alarm basis.
    ///
    /// Scores the incumbent T022437, the task-14 baseline (47) + auction (49)
    /// arms, and the NEW production candidate (49; release id read from
    /// tmp/task16-train-summary.json) on the SAME evaluation rows (the
    /// production_v7 dataset), computing the threshold-independent regime
    /// separation and the fixed-threshold decision sweep. The production
    /// candidate vs T022437 comparison on this common basis drives the
    /// activation decision.
    ///
    /// Caveat: T022437's bundle was trained on the macroprior_v2 feature
    /// caliber, so scoring it on production_v7 rows is an approximation (the
    /// normalization lineage differs); tmp/task16-validate.mjs cross-checks its
    /// regime_separation against its stored eval JSON. Writes
    /// tmp/task16-matched-fa-results.json.
    #[tokio::test]
    async fn task16_production_validation() {
        let workspace_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let db_path = workspace_root.join("data").join("fc-local.sqlite");
        let bundle_dir = workspace_root
            .join("artifacts")
            .join("research")
            .join("model-bundles")
            .join("generated");
        let summary_path = workspace_root.join("tmp").join("task16-train-summary.json");
        let out_path = workspace_root
            .join("tmp")
            .join("task16-matched-fa-results.json");

        if !db_path.exists() || !bundle_dir.exists() || !summary_path.exists() {
            eprintln!("task16: prerequisites missing, skipping");
            return;
        }
        let summary: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&summary_path).expect("read summary"))
                .expect("parse summary");
        let release_field = summary["release"].as_str().unwrap_or("");
        if release_field.is_empty() || release_field == "?" {
            eprintln!("task16: production release id missing, skipping");
            return;
        }
        let main_key = summary["main_key"].as_str().expect("main_key");
        let stress_key = summary["stress_key"].as_str().expect("stress_key");
        let acute_key = summary["acute_key"].as_str().expect("acute_key");

        let options = crate::commands::pipeline::PipelineTrainOptions::parse(&[
            "--model-shape".to_string(),
            "family_hybrid_v1".to_string(),
            "--dataset-key".to_string(),
            main_key.to_string(),
            "--aux-dataset-key".to_string(),
            stress_key.to_string(),
            "--aux-dataset-key".to_string(),
            acute_key.to_string(),
        ])
        .expect("parse train options");
        let store = fc_storage::SqliteStore::connect(&db_path)
            .await
            .expect("open sqlite store");
        let input = crate::commands::pipeline::load_probability_training_input(&store, &options)
            .await
            .expect("load formal training input");
        let evaluation_rows = &input.evaluation_rows;
        eprintln!("task16: evaluation rows = {}", evaluation_rows.len());

        let horizon_days = 20u32;
        let models: Vec<(&str, String)> = vec![
            (
                "T022437",
                "us_formal_family_hybrid_20261212T022437".to_string(),
            ),
            (
                "baseline47",
                "us_formal_family_hybrid_20261212T152347".to_string(),
            ),
            (
                "auction49",
                "us_formal_family_hybrid_20261212T153203".to_string(),
            ),
            ("production", release_field.to_string()),
        ];
        let thresholds = [
            0.10f64, 0.12, 0.14, 0.153, 0.16, 0.17, 0.177, 0.18, 0.19, 0.20, 0.22, 0.25,
        ];
        let regime_names = [
            "normal",
            "positive_window",
            "pre_warning_buffer",
            "in_crisis",
            "post_crisis_cooldown",
        ];

        let mut models_out = serde_json::Map::new();
        for (model_name, release_id) in &models {
            let bundle_path = bundle_dir.join(format!("{release_id}.json"));
            let text = std::fs::read_to_string(&bundle_path)
                .unwrap_or_else(|e| panic!("read {bundle_path:?}: {e}"));
            let bundle: fc_domain::ProbabilityBundle = serde_json::from_str(&text)
                .unwrap_or_else(|e| panic!("parse {bundle_path:?}: {e}"));
            let horizon = bundle
                .horizons
                .iter()
                .find(|h| h.horizon_days == horizon_days)
                .unwrap_or_else(|| panic!("no {horizon_days}d horizon in {release_id}"));

            let mut calibrated: Vec<f64> = Vec::with_capacity(evaluation_rows.len());
            let mut regime_codes: Vec<u8> = Vec::with_capacity(evaluation_rows.len());
            let mut labels: Vec<f64> = Vec::with_capacity(evaluation_rows.len());
            for row in evaluation_rows {
                let score = fc_domain::score_probability_horizon_bundle(horizon, &row.features);
                calibrated.push(score.calibrated_probability);
                regime_codes.push(match row.regime_for_horizon(horizon_days) {
                    crate::ProbabilityTrainingRegime::Normal => 0,
                    crate::ProbabilityTrainingRegime::PositiveWindow => 1,
                    crate::ProbabilityTrainingRegime::PreWarningBuffer => 2,
                    crate::ProbabilityTrainingRegime::InCrisis => 3,
                    crate::ProbabilityTrainingRegime::PostCrisisCooldown => 4,
                });
                labels.push(row.label_for_horizon(
                    crate::ProbabilityTargetLabelMode::ForwardCrisis,
                    horizon_days,
                ));
            }

            let mut regime_sum = [0.0f64; 5];
            let mut regime_cnt = [0usize; 5];
            for (i, &code) in regime_codes.iter().enumerate() {
                regime_sum[code as usize] += calibrated[i];
                regime_cnt[code as usize] += 1;
            }
            let avg = |idx: usize| -> f64 {
                if regime_cnt[idx] > 0 {
                    regime_sum[idx] / regime_cnt[idx] as f64
                } else {
                    0.0
                }
            };
            let normal_avg = avg(0);
            let lift = |idx: usize| -> f64 {
                if normal_avg > 0.0 {
                    avg(idx) / normal_avg
                } else {
                    0.0
                }
            };
            let mut regime_counts = serde_json::Map::new();
            for (idx, name) in regime_names.iter().enumerate() {
                regime_counts.insert(name.to_string(), serde_json::json!(regime_cnt[idx]));
            }
            let regime_separation = serde_json::json!({
                "normal_avg": normal_avg,
                "pw_lift": lift(1),
                "ew_lift_pre_warning_buffer": lift(2),
                "in_crisis_lift": lift(3),
                "cooldown_lift": lift(4),
                "regime_counts": regime_counts,
            });

            let actual_positives = labels.iter().filter(|l| **l >= 0.5).count();
            let mut sweep = Vec::new();
            for &thr in &thresholds {
                let (
                    mut ew_rows,
                    mut ew_hits,
                    mut normal_rows,
                    mut normal_hits,
                    mut pw_rows,
                    mut pw_hits,
                    mut ic_rows,
                    mut ic_hits,
                    mut pp,
                    mut tp,
                ) = (0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
                for (i, &code) in regime_codes.iter().enumerate() {
                    let hit = calibrated[i] >= thr;
                    match code {
                        0 => {
                            normal_rows += 1;
                            if hit {
                                normal_hits += 1;
                            }
                        }
                        1 => {
                            pw_rows += 1;
                            if hit {
                                pw_hits += 1;
                            }
                        }
                        2 => {
                            ew_rows += 1;
                            if hit {
                                ew_hits += 1;
                            }
                        }
                        3 => {
                            ic_rows += 1;
                            if hit {
                                ic_hits += 1;
                            }
                        }
                        _ => {}
                    }
                    if hit {
                        pp += 1;
                        if labels[i] >= 0.5 {
                            tp += 1;
                        }
                    }
                }
                let precision = if pp > 0 { tp as f64 / pp as f64 } else { 0.0 };
                let recall = if actual_positives > 0 {
                    tp as f64 / actual_positives as f64
                } else {
                    0.0
                };
                let f1 = if precision + recall > 0.0 {
                    2.0 * precision * recall / (precision + recall)
                } else {
                    0.0
                };
                sweep.push(serde_json::json!({
                    "threshold": thr,
                    "ew_hit_rate": if ew_rows > 0 { ew_hits as f64 / ew_rows as f64 } else { 0.0 },
                    "ew_hits": ew_hits, "ew_rows": ew_rows,
                    "normal_hit_rate": if normal_rows > 0 { normal_hits as f64 / normal_rows as f64 } else { 0.0 },
                    "normal_hits": normal_hits, "normal_rows": normal_rows,
                    "pw_hit_rate": if pw_rows > 0 { pw_hits as f64 / pw_rows as f64 } else { 0.0 },
                    "pw_hits": pw_hits, "pw_rows": pw_rows,
                    "in_crisis_hit_rate": if ic_rows > 0 { ic_hits as f64 / ic_rows as f64 } else { 0.0 },
                    "precision": precision, "recall": recall, "f1": f1,
                    "predicted_positives": pp, "true_positives": tp, "actual_positives": actual_positives,
                }));
            }

            models_out.insert(
                model_name.to_string(),
                serde_json::json!({
                    "release_id": release_id,
                    "decision_threshold": horizon.decision_threshold,
                    "calibration_present": horizon.calibration.is_some(),
                    "overlay_count": horizon.family_overlays.len(),
                    "regime_separation": regime_separation,
                    "sweep": sweep,
                }),
            );
            eprintln!("task16: scored {model_name} ({release_id})");
        }

        let out = serde_json::json!({
            "evaluation_row_count": evaluation_rows.len(),
            "horizon_days": horizon_days,
            "note": "task-16 production activation validation. production candidate + T022437 + task-14 baseline47/auction49 scored on the SAME production_v7 evaluation rows. T022437 trained on macroprior_v2 caliber -> approximation; cross-check its regime_separation against its eval JSON.",
            "models": models_out,
        });
        std::fs::write(
            &out_path,
            serde_json::to_string_pretty(&out).expect("serialize"),
        )
        .expect("write results");
        eprintln!("task16: wrote {}", out_path.display());
    }

    fn topology_repair_row(
        as_of_date: &str,
        action_episode_phase: &str,
        primary_action_level: Option<&str>,
        protected_action_window: bool,
        scenario_training_role: Option<&str>,
        scenario_family: &str,
    ) -> ProbabilityTrainingRow {
        ProbabilityTrainingRow {
            as_of_date: NaiveDate::parse_from_str(as_of_date, "%Y-%m-%d").unwrap(),
            market_scope: "financial_system".to_string(),
            release_id: None,
            probability_mode: Some("formal_bundle_v1".to_string()),
            freshness_status: Some("a".to_string()),
            time_to_risk_bucket: None,
            split_name: Some("evaluation".to_string()),
            features: BTreeMap::new(),
            primary_scenario_id: Some("us_rate_shock_2022".to_string()),
            scenario_family: Some(scenario_family.to_string()),
            scenario_training_role: scenario_training_role.map(str::to_string),
            days_to_primary_crisis_start: Some(30),
            primary_scenario_supports_5d: false,
            primary_scenario_supports_20d: true,
            primary_scenario_supports_60d: true,
            label_5d: 0,
            label_20d: 0,
            label_60d: 0,
            regime_5d: ProbabilityTrainingRegime::Normal,
            regime_20d: ProbabilityTrainingRegime::PreWarningBuffer,
            regime_60d: ProbabilityTrainingRegime::PreWarningBuffer,
            action_label_5d: 0,
            action_label_20d: 0,
            action_label_60d: 0,
            prepare_episode_label: u8::from(matches!(primary_action_level, Some("prepare"))),
            hedge_episode_label: u8::from(matches!(primary_action_level, Some("hedge"))),
            defend_episode_label: 0,
            primary_action_level: primary_action_level.map(str::to_string),
            action_episode_id: primary_action_level
                .map(|level| format!("us_rate_shock_2022:{level}")),
            action_episode_phase: action_episode_phase.to_string(),
            protected_action_window,
        }
    }

    #[test]
    fn protected_no_positive_main_rows_route_by_phase() {
        let primary = topology_repair_row(
            "2022-01-10",
            "primary",
            Some("prepare"),
            true,
            Some("no_positive_main"),
            "rate_shock_or_policy_dislocation",
        );
        let late_validation = topology_repair_row(
            "2022-07-01",
            "late_validation",
            Some("prepare"),
            true,
            Some("no_positive_main"),
            "rate_shock_or_policy_dislocation",
        );
        let mut late_validation_unleveled = topology_repair_row(
            "2022-08-01",
            "late_validation",
            None,
            true,
            Some("no_positive_main"),
            "rate_shock_or_policy_dislocation",
        );
        late_validation_unleveled.action_episode_id =
            Some("us_rate_shock_2022:late_validation".to_string());
        let late_validation_hedge = topology_repair_row(
            "2022-07-15",
            "late_validation",
            Some("hedge"),
            true,
            Some("no_positive_main"),
            "rate_shock_or_policy_dislocation",
        );
        let primary_hedge = topology_repair_row(
            "2022-05-01",
            "primary",
            Some("hedge"),
            true,
            Some("no_positive_main"),
            "rate_shock_or_policy_dislocation",
        );
        let cooldown = topology_repair_row(
            "2022-10-10",
            "cooldown",
            Some("hedge"),
            true,
            Some("no_positive_main"),
            "rate_shock_or_policy_dislocation",
        );

        assert_eq!(
            protected_context_topology_repair_target(&primary),
            Some("calibration")
        );
        assert_eq!(
            protected_context_topology_repair_target(&late_validation),
            Some("calibration")
        );
        assert_eq!(
            protected_context_topology_repair_target(&late_validation_unleveled),
            Some("calibration")
        );
        assert_eq!(
            protected_context_topology_repair_target(&primary_hedge),
            Some("train")
        );
        assert_eq!(
            protected_context_topology_repair_target(&late_validation_hedge),
            None
        );
        assert_eq!(protected_context_topology_repair_target(&cooldown), None);
    }

    #[test]
    fn protected_extension_only_mixed_systemic_primary_routes_to_train() {
        let mixed_systemic_primary = topology_repair_row(
            "2011-06-20",
            "primary",
            Some("prepare"),
            true,
            Some("extension_only"),
            "mixed_systemic_stress",
        );
        let mixed_systemic_late_validation = topology_repair_row(
            "2011-08-15",
            "late_validation",
            Some("hedge"),
            true,
            Some("extension_only"),
            "mixed_systemic_stress",
        );
        let rate_shock_extension = topology_repair_row(
            "2022-01-10",
            "primary",
            Some("prepare"),
            true,
            Some("extension_only"),
            "rate_shock_or_policy_dislocation",
        );

        assert_eq!(
            protected_context_topology_repair_target(&mixed_systemic_primary),
            Some("train")
        );
        assert_eq!(
            protected_context_topology_repair_target(&mixed_systemic_late_validation),
            None
        );
        assert_eq!(
            protected_context_topology_repair_target(&rate_shock_extension),
            None
        );
    }

    #[test]
    fn topology_repair_promotes_supported_primary_rows_out_of_evaluation() {
        let mut train_rows = vec![topology_repair_row(
            "2008-09-01",
            "outside",
            Some("prepare"),
            false,
            Some("mandatory"),
            "systemic_credit_banking_crisis",
        )];
        let mut calibration_rows = vec![topology_repair_row(
            "2016-02-01",
            "outside",
            Some("hedge"),
            false,
            Some("mandatory"),
            "systemic_credit_banking_crisis",
        )];
        let retained_evaluation = topology_repair_row(
            "2023-03-15",
            "outside",
            Some("hedge"),
            false,
            Some("mandatory"),
            "systemic_credit_banking_crisis",
        );
        let mut evaluation_rows = vec![
            topology_repair_row(
                "2022-01-10",
                "primary",
                Some("prepare"),
                true,
                Some("no_positive_main"),
                "rate_shock_or_policy_dislocation",
            ),
            topology_repair_row(
                "2022-03-15",
                "late_validation",
                Some("prepare"),
                true,
                Some("no_positive_main"),
                "rate_shock_or_policy_dislocation",
            ),
            {
                let mut row = topology_repair_row(
                    "2022-08-01",
                    "late_validation",
                    None,
                    true,
                    Some("no_positive_main"),
                    "rate_shock_or_policy_dislocation",
                );
                row.action_episode_id = Some("us_rate_shock_2022:late_validation".to_string());
                row
            },
            topology_repair_row(
                "2011-06-20",
                "primary",
                Some("prepare"),
                true,
                Some("extension_only"),
                "mixed_systemic_stress",
            ),
            retained_evaluation.clone(),
        ];

        let summary = apply_formal_topology_repairs(
            &mut train_rows,
            &mut calibration_rows,
            &mut evaluation_rows,
        );

        assert_eq!(summary.promoted_train_rows, 1);
        assert_eq!(summary.promoted_calibration_rows, 3);
        assert!(train_rows
            .iter()
            .any(|row| row.split_name.as_deref() == Some("train_topology_repair")));
        assert!(calibration_rows
            .iter()
            .any(|row| row.split_name.as_deref() == Some("calibration_topology_repair")));
        assert_eq!(evaluation_rows.len(), 1);
        assert!(evaluation_rows
            .iter()
            .any(|row| row.as_of_date == retained_evaluation.as_of_date
                && row.split_name.as_deref() == Some("evaluation")));
        assert!(calibration_rows.iter().any(|row| row.as_of_date
            == NaiveDate::parse_from_str("2022-03-15", "%Y-%m-%d").unwrap()
            && row.split_name.as_deref() == Some("calibration_topology_repair")));
        assert!(calibration_rows.iter().any(|row| row.as_of_date
            == NaiveDate::parse_from_str("2022-01-10", "%Y-%m-%d").unwrap()
            && row.split_name.as_deref() == Some("calibration_topology_repair")));
        assert!(calibration_rows.iter().any(|row| row.as_of_date
            == NaiveDate::parse_from_str("2022-08-01", "%Y-%m-%d").unwrap()
            && row.split_name.as_deref() == Some("calibration_topology_repair")));
    }
}
