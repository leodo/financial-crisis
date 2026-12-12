use fc_domain::{
    ActionabilityBundle, ActionabilityLevel, ActionabilityLevelBundle, ProbabilityHorizonBundle,
};
use std::collections::{BTreeMap, BTreeSet};

const ACTIONABILITY_MIN_TRAINABLE_ELIGIBLE_EPISODES: usize = 4;
const ACTIONABILITY_MIN_TRAINABLE_SCENARIOS: usize = 3;

const ACTIONABILITY_DEFEND_TIMING_TAIL_FEATURES: &[&str] = &[
    "tail_pos__us_vix_change_5d__15",
    "tail_pos__us_vix_change_20d__25",
    "tail_pos__us_nfci_change_20d__0.35",
    "tail_pos__us_stlfsi_change_20d__1",
    "tail_pos__us_baa_10y_spread_change_20d__0.75",
    "tail_abs_pos__us_usdjpy_change_20d__4",
];

pub(crate) fn train_actionability_bundle(
    train_rows: &[crate::ProbabilityTrainingRow],
    calibration_rows: &[crate::ProbabilityTrainingRow],
    evaluation_rows: &[crate::ProbabilityTrainingRow],
    feature_names: &[String],
    horizons: &[ProbabilityHorizonBundle],
    level_plans: &[ActionabilityLevelTrainingPlan],
    release_suffix: &str,
) -> anyhow::Result<ActionabilityBundle> {
    let levels = level_plans
        .iter()
        .copied()
        .map(|plan| {
            train_actionability_level_bundle(
                train_rows,
                calibration_rows,
                evaluation_rows,
                &actionability_level_feature_names(feature_names, plan.level),
                horizons,
                plan.level,
                plan.proxy_horizon_days,
                plan.policy,
            )
        })
        .collect::<anyhow::Result<Vec<_>>>()?;

    let policy_summary = level_plans
        .iter()
        .map(|plan| {
            format!(
                "{}={}",
                crate::actionability_level_text(plan.level),
                plan.policy.as_str()
            )
        })
        .collect::<Vec<_>>()
        .join(",");

    Ok(ActionabilityBundle {
        model_version: format!("actionability_bundle_{release_suffix}"),
        calibration_version: format!("actionability_platt_{release_suffix}"),
        fusion_policy_version: "fusion_policy_v3_probability_context_gate_20260601".to_string(),
        note: format!("Separate actionability head trained from episode-native prepare/hedge/defend labels using fast trigger and market-stress features only; slow macro/structural context remains in the crisis-prior head and runtime consumes threshold-aware confidence instead of treating raw action probabilities as direct posture signals. trained_level_policies={policy_summary}"),
        levels,
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ActionabilityLevelTrainingPlan {
    pub(crate) level: ActionabilityLevel,
    pub(crate) proxy_horizon_days: u32,
    pub(crate) policy: ActionabilityTrainabilityPolicy,
}

pub(crate) fn actionability_level_training_plan(
    level: ActionabilityLevel,
) -> ActionabilityLevelTrainingPlan {
    ActionabilityLevelTrainingPlan {
        level,
        proxy_horizon_days: actionability_proxy_horizon_days(level),
        policy: actionability_training_policy_for_level(level),
    }
}

pub(crate) fn actionability_training_policy_for_level(
    level: ActionabilityLevel,
) -> ActionabilityTrainabilityPolicy {
    match level {
        ActionabilityLevel::Prepare => {
            ActionabilityTrainabilityPolicy::MixedSystemicProtectedPrepareV1
        }
        ActionabilityLevel::Hedge | ActionabilityLevel::Defend => {
            ActionabilityTrainabilityPolicy::StrictIndependent
        }
    }
}

pub(crate) fn actionability_feature_names(feature_names: &[String]) -> Vec<String> {
    feature_names
        .iter()
        .filter(|feature_name| actionability_feature_is_allowed(feature_name))
        .cloned()
        .collect::<Vec<_>>()
}

fn actionability_level_feature_names(
    feature_names: &[String],
    level: ActionabilityLevel,
) -> Vec<String> {
    let mut names = actionability_feature_names(feature_names);
    match level {
        ActionabilityLevel::Prepare => {}
        ActionabilityLevel::Hedge => {}
        ActionabilityLevel::Defend => {
            append_actionability_features(&mut names, ACTIONABILITY_DEFEND_TIMING_TAIL_FEATURES);
        }
    }
    names
}

fn append_actionability_features(names: &mut Vec<String>, feature_names: &[&str]) {
    for feature_name in feature_names {
        if !names.iter().any(|existing| existing == feature_name) {
            names.push((*feature_name).to_string());
        }
    }
}

fn actionability_feature_is_allowed(feature_name: &str) -> bool {
    if matches!(
        feature_name,
        "overall_score"
            | "structural_score"
            | "trigger_score"
            | "external_dimension_score"
            | "coverage_score"
            | "us_vix_level"
            | "us_curve_10y2y_level"
            | "us_baa_10y_spread_level"
            | "us_fed_funds_level"
            | "us_nfci_level"
            | "us_stlfsi_level"
            | "us_unemployment_level"
            | "us_housing_starts_level"
            | "us_real_gdp_growth_level"
            | "us_recession_indicator"
            | "us_federal_debt_gdp_level"
            | "us_federal_deficit_gdp_level"
            | "us_household_debt_service_level"
            | "us_usdjpy_level"
            | "interaction__structural_score__trigger_score"
            | "interaction__external_dimension_score__us_usdjpy_level"
            | "tail_pos__overall_score__55"
            | "tail_pos__structural_score__52"
            | "tail_pos__external_dimension_score__50"
    ) {
        return false;
    }

    if feature_name.starts_with("family_proxy__") {
        return false;
    }

    if feature_name.contains("_gdp_")
        || feature_name.contains("debt_service")
        || feature_name.contains("recession_")
        || feature_name.contains("unemployment_")
        || feature_name.contains("real_gdp_growth_")
        || feature_name.contains("_percentile_")
        || feature_name.contains("_inversion_duration")
        || feature_name.contains("_inversion_depth_integral")
    {
        return false;
    }

    if feature_name.starts_with("family_context__macro_fiscal_fragility__")
        || feature_name.ends_with("__structural_score")
    {
        return false;
    }

    true
}

fn train_actionability_level_bundle(
    train_rows: &[crate::ProbabilityTrainingRow],
    calibration_rows: &[crate::ProbabilityTrainingRow],
    evaluation_rows: &[crate::ProbabilityTrainingRow],
    feature_names: &[String],
    horizons: &[ProbabilityHorizonBundle],
    level: ActionabilityLevel,
    proxy_horizon_days: u32,
    policy: ActionabilityTrainabilityPolicy,
) -> anyhow::Result<ActionabilityLevelBundle> {
    let label_mode = crate::ProbabilityTargetLabelMode::ActionEpisode;
    let train_diagnostic =
        actionability_trainability_diagnostic_for_policy("train", level, train_rows, policy);
    let calibration_diagnostic = actionability_trainability_diagnostic_for_policy(
        "calibration",
        level,
        calibration_rows,
        policy,
    );
    let evaluation_diagnostic = actionability_trainability_diagnostic_for_policy(
        "evaluation",
        level,
        evaluation_rows,
        policy,
    );
    log_actionability_trainability_diagnostic(&train_diagnostic);
    log_actionability_trainability_diagnostic(&calibration_diagnostic);
    log_actionability_trainability_diagnostic(&evaluation_diagnostic);

    let train_rows = actionability_level_training_rows_for_policy(train_rows, level, policy);
    let calibration_rows =
        actionability_level_training_rows_for_policy(calibration_rows, level, policy);
    let evaluation_rows =
        actionability_level_training_rows_for_policy(evaluation_rows, level, policy);

    crate::ensure_positive_labels(&train_rows, proxy_horizon_days, "train", label_mode)?;
    crate::ensure_positive_labels(
        &calibration_rows,
        proxy_horizon_days,
        "calibration",
        label_mode,
    )?;
    crate::ensure_positive_labels(
        &evaluation_rows,
        proxy_horizon_days,
        "evaluation",
        label_mode,
    )?;

    let raw_model = crate::fit_logistic_model(
        &train_rows,
        feature_names,
        proxy_horizon_days,
        label_mode,
        false,
    );
    log_actionability_model_diagnostics(level, proxy_horizon_days, &raw_model);
    let calibration_inputs = calibration_rows
        .iter()
        .map(|row| crate::score_logistic_model_for_dataset(&raw_model, row))
        .collect::<Vec<_>>();
    let calibration_labels = calibration_rows
        .iter()
        .map(|row| row.label_for_horizon(label_mode, proxy_horizon_days))
        .collect::<Vec<_>>();
    let calibration_candidate =
        crate::fit_platt_calibration(&calibration_inputs, &calibration_labels);
    let evaluation_raw_probabilities = evaluation_rows
        .iter()
        .map(|row| crate::score_logistic_model_for_dataset(&raw_model, row))
        .collect::<Vec<_>>();
    let evaluation_labels = evaluation_rows
        .iter()
        .map(|row| row.label_for_horizon(label_mode, proxy_horizon_days))
        .collect::<Vec<_>>();
    let (calibration, evaluation_probabilities, decision_threshold) =
        super::threshold::select_actionability_calibration_strategy_with_runtime_context(
            &calibration_inputs,
            &calibration_rows,
            &evaluation_raw_probabilities,
            proxy_horizon_days,
            level,
            horizons,
            calibration_candidate,
        );
    let evaluation_runtime_fused_scores = super::runtime::actionability_runtime_fused_scores(
        &evaluation_probabilities,
        &evaluation_rows,
        level,
        decision_threshold,
        horizons,
    );

    let mut evaluation =
        crate::evaluate_probabilities(&evaluation_probabilities, &evaluation_labels);
    evaluation.actionability = Some(
        super::runtime::evaluate_runtime_fused_actionability_summary(
            &evaluation_probabilities,
            &evaluation_rows,
            level,
            proxy_horizon_days,
            decision_threshold,
            horizons,
        ),
    );
    log_actionability_rank_diagnostics(
        level,
        proxy_horizon_days,
        &evaluation_runtime_fused_scores,
        &evaluation_rows,
    );
    log_actionability_top_row_diagnostics(
        level,
        proxy_horizon_days,
        &evaluation_runtime_fused_scores,
        &evaluation_rows,
    );

    Ok(ActionabilityLevelBundle {
        level,
        proxy_horizon_days,
        target_label_mode: label_mode.as_str().to_string(),
        decision_threshold,
        raw_model,
        calibration,
        evaluation,
    })
}

#[cfg(test)]
pub(crate) fn actionability_level_training_rows(
    rows: &[crate::ProbabilityTrainingRow],
    level: ActionabilityLevel,
) -> Vec<crate::ProbabilityTrainingRow> {
    actionability_level_training_rows_for_policy(
        rows,
        level,
        ActionabilityTrainabilityPolicy::StrictIndependent,
    )
}

fn actionability_level_training_rows_for_policy(
    rows: &[crate::ProbabilityTrainingRow],
    level: ActionabilityLevel,
    policy: ActionabilityTrainabilityPolicy,
) -> Vec<crate::ProbabilityTrainingRow> {
    let rows = rows
        .iter()
        .cloned()
        .map(|mut row| {
            if !actionability_primary_positive_allowed_for_policy(&row, level, policy) {
                demote_actionability_level(&mut row, level);
            }
            protect_actionability_regime_context(&mut row, level);
            row
        })
        .collect::<Vec<_>>();
    dedupe_actionability_level_rows(rows, level)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ActionabilityTrainabilityPolicy {
    StrictIndependent,
    MixedSystemicProtectedPrepareV1,
    MixedSystemicProtectedPrimaryProbe,
}

impl ActionabilityTrainabilityPolicy {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::StrictIndependent => "strict_independent",
            Self::MixedSystemicProtectedPrepareV1 => "mixed_systemic_protected_prepare_v1",
            Self::MixedSystemicProtectedPrimaryProbe => "mixed_systemic_protected_primary_probe",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ActionabilityTrainabilityDiagnostic {
    pub(crate) split_name: String,
    pub(crate) level: ActionabilityLevel,
    pub(crate) row_count: usize,
    pub(crate) eligible_positive_rows: usize,
    pub(crate) eligible_positive_episodes: usize,
    pub(crate) eligible_positive_scenarios: usize,
    pub(crate) demoted_protected_positive_rows: usize,
    pub(crate) demoted_unsupported_positive_rows: usize,
    pub(crate) eligible_positive_scenario_roles: Vec<String>,
    pub(crate) demoted_protected_positive_scenario_roles: Vec<String>,
    pub(crate) demoted_unsupported_positive_scenario_roles: Vec<String>,
    pub(crate) demoted_protected_positive_episode_shapes: Vec<String>,
    pub(crate) demoted_unsupported_positive_episode_shapes: Vec<String>,
    pub(crate) issues: Vec<String>,
}

#[cfg(test)]
pub(crate) fn actionability_trainability_diagnostic(
    split_name: &str,
    level: ActionabilityLevel,
    rows: &[crate::ProbabilityTrainingRow],
) -> ActionabilityTrainabilityDiagnostic {
    actionability_trainability_diagnostic_for_policy(
        split_name,
        level,
        rows,
        ActionabilityTrainabilityPolicy::StrictIndependent,
    )
}

pub(crate) fn actionability_trainability_diagnostic_for_policy(
    split_name: &str,
    level: ActionabilityLevel,
    rows: &[crate::ProbabilityTrainingRow],
    policy: ActionabilityTrainabilityPolicy,
) -> ActionabilityTrainabilityDiagnostic {
    let horizon_days = actionability_proxy_horizon_days(level);
    let label_mode = crate::ProbabilityTargetLabelMode::ActionEpisode;
    let strict_rows = actionability_level_training_rows_for_policy(rows, level, policy);
    let mut eligible_episode_ids = BTreeSet::new();
    let mut eligible_scenario_ids = BTreeSet::new();
    let mut eligible_scenario_role_counts = BTreeMap::new();
    let mut demoted_protected_scenario_role_counts = BTreeMap::new();
    let mut demoted_unsupported_scenario_role_counts = BTreeMap::new();
    let mut demoted_protected_episode_shape_counts = BTreeMap::new();
    let mut demoted_unsupported_episode_shape_counts = BTreeMap::new();
    let mut eligible_positive_rows = 0_usize;
    let mut demoted_protected_positive_rows = 0_usize;
    let mut demoted_unsupported_positive_rows = 0_usize;

    for row in &strict_rows {
        if row.label_for_horizon(label_mode, horizon_days) < 0.5 {
            continue;
        }
        eligible_positive_rows += 1;
        eligible_episode_ids.insert(actionability_episode_key(row, level));
        if let Some(scenario_id) = row.primary_scenario_id.as_deref() {
            eligible_scenario_ids.insert(scenario_id.to_string());
        }
        increment_actionability_scenario_role_count(&mut eligible_scenario_role_counts, row);
    }

    for row in rows {
        let positive = row.label_for_horizon(label_mode, horizon_days) >= 0.5;
        if positive
            && row.protected_action_window
            && !actionability_primary_positive_allowed_for_policy(row, level, policy)
        {
            demoted_protected_positive_rows += 1;
            increment_actionability_scenario_role_count(
                &mut demoted_protected_scenario_role_counts,
                row,
            );
            increment_actionability_episode_shape_count(
                &mut demoted_protected_episode_shape_counts,
                row,
                level,
            );
        } else if positive && !actionability_primary_positive_allowed_for_policy(row, level, policy)
        {
            demoted_unsupported_positive_rows += 1;
            increment_actionability_scenario_role_count(
                &mut demoted_unsupported_scenario_role_counts,
                row,
            );
            increment_actionability_episode_shape_count(
                &mut demoted_unsupported_episode_shape_counts,
                row,
                level,
            );
        }
    }

    let eligible_positive_episodes = eligible_episode_ids.len();
    let eligible_positive_scenarios = eligible_scenario_ids.len();
    let mut issues = Vec::new();
    if eligible_positive_rows == 0 {
        issues.push("no_eligible_positive_rows_after_demotion".to_string());
    }
    if eligible_positive_episodes < ACTIONABILITY_MIN_TRAINABLE_ELIGIBLE_EPISODES {
        issues.push(format!(
            "insufficient_independent_eligible_episodes:{}<{}",
            eligible_positive_episodes, ACTIONABILITY_MIN_TRAINABLE_ELIGIBLE_EPISODES
        ));
    }
    if eligible_positive_scenarios < ACTIONABILITY_MIN_TRAINABLE_SCENARIOS {
        issues.push(format!(
            "insufficient_eligible_scenario_diversity:{}<{}",
            eligible_positive_scenarios, ACTIONABILITY_MIN_TRAINABLE_SCENARIOS
        ));
    }
    if demoted_protected_positive_rows > eligible_positive_rows {
        issues.push(format!(
            "protected_positive_rows_dominate:{}>{}",
            demoted_protected_positive_rows, eligible_positive_rows
        ));
    }

    ActionabilityTrainabilityDiagnostic {
        split_name: split_name.to_string(),
        level,
        row_count: strict_rows.len(),
        eligible_positive_rows,
        eligible_positive_episodes,
        eligible_positive_scenarios,
        demoted_protected_positive_rows,
        demoted_unsupported_positive_rows,
        eligible_positive_scenario_roles: actionability_scenario_role_count_items(
            eligible_scenario_role_counts,
        ),
        demoted_protected_positive_scenario_roles: actionability_scenario_role_count_items(
            demoted_protected_scenario_role_counts,
        ),
        demoted_unsupported_positive_scenario_roles: actionability_scenario_role_count_items(
            demoted_unsupported_scenario_role_counts,
        ),
        demoted_protected_positive_episode_shapes: actionability_scenario_role_count_items(
            demoted_protected_episode_shape_counts,
        ),
        demoted_unsupported_positive_episode_shapes: actionability_scenario_role_count_items(
            demoted_unsupported_episode_shape_counts,
        ),
        issues,
    }
}

fn actionability_scenario_role_key(row: &crate::ProbabilityTrainingRow) -> String {
    format!(
        "{}({})",
        row.primary_scenario_id
            .as_deref()
            .unwrap_or("scenario_unknown"),
        row.scenario_training_role
            .as_deref()
            .unwrap_or("role_unknown")
    )
}

fn increment_actionability_scenario_role_count(
    counts: &mut BTreeMap<String, usize>,
    row: &crate::ProbabilityTrainingRow,
) {
    *counts
        .entry(actionability_scenario_role_key(row))
        .or_default() += 1;
}

fn actionability_episode_shape_key(
    row: &crate::ProbabilityTrainingRow,
    level: ActionabilityLevel,
) -> String {
    format!(
        "{}/{}/{}",
        actionability_scenario_role_key(row),
        row.action_episode_phase.as_str(),
        row.primary_action_level
            .as_deref()
            .unwrap_or_else(|| crate::actionability_level_text(level))
    )
}

fn increment_actionability_episode_shape_count(
    counts: &mut BTreeMap<String, usize>,
    row: &crate::ProbabilityTrainingRow,
    level: ActionabilityLevel,
) {
    *counts
        .entry(actionability_episode_shape_key(row, level))
        .or_default() += 1;
}

fn actionability_scenario_role_count_items(counts: BTreeMap<String, usize>) -> Vec<String> {
    counts
        .into_iter()
        .map(|(scenario_role, count)| format!("{scenario_role}={count}"))
        .collect::<Vec<_>>()
}

fn actionability_episode_key(
    row: &crate::ProbabilityTrainingRow,
    level: ActionabilityLevel,
) -> String {
    row.action_episode_id.clone().unwrap_or_else(|| {
        format!(
            "{}:{}:{}",
            row.primary_scenario_id
                .as_deref()
                .unwrap_or("scenario_unknown"),
            crate::actionability_level_text(level),
            row.as_of_date
        )
    })
}

pub(crate) fn actionability_trainability_blocking_issues(
    diagnostic: &ActionabilityTrainabilityDiagnostic,
) -> Vec<String> {
    diagnostic
        .issues
        .iter()
        .filter(|issue| {
            issue.as_str() == "no_eligible_positive_rows_after_demotion"
                || issue.starts_with("insufficient_independent_eligible_episodes:")
                || issue.starts_with("insufficient_eligible_scenario_diversity:")
        })
        .cloned()
        .collect::<Vec<_>>()
}

pub(crate) fn log_actionability_trainability_diagnostic(
    diagnostic: &ActionabilityTrainabilityDiagnostic,
) {
    let issues = if diagnostic.issues.is_empty() {
        "none".to_string()
    } else {
        diagnostic.issues.join(",")
    };
    println!(
        "  actionability_trainability_diag {} split={} rows={} eligible_positive_rows={} eligible_episodes={} eligible_scenarios={} demoted_protected_positive_rows={} demoted_unsupported_positive_rows={} eligible_scenario_roles={} demoted_protected_scenario_roles={} demoted_unsupported_scenario_roles={} demoted_protected_episode_shapes={} demoted_unsupported_episode_shapes={} issues={}",
        crate::actionability_level_text(diagnostic.level),
        diagnostic.split_name,
        diagnostic.row_count,
        diagnostic.eligible_positive_rows,
        diagnostic.eligible_positive_episodes,
        diagnostic.eligible_positive_scenarios,
        diagnostic.demoted_protected_positive_rows,
        diagnostic.demoted_unsupported_positive_rows,
        actionability_join_diag_list(&diagnostic.eligible_positive_scenario_roles),
        actionability_join_diag_list(&diagnostic.demoted_protected_positive_scenario_roles),
        actionability_join_diag_list(&diagnostic.demoted_unsupported_positive_scenario_roles),
        actionability_join_diag_list(&diagnostic.demoted_protected_positive_episode_shapes),
        actionability_join_diag_list(&diagnostic.demoted_unsupported_positive_episode_shapes),
        issues
    );
}

fn actionability_join_diag_list(values: &[String]) -> String {
    if values.is_empty() {
        "none".to_string()
    } else {
        values.join("|")
    }
}

fn actionability_primary_positive_allowed(row: &crate::ProbabilityTrainingRow) -> bool {
    match row.scenario_training_role.as_deref() {
        Some("mandatory") => !row.protected_action_window,
        Some("extension_only") => !row.protected_action_window,
        _ => false,
    }
}

fn actionability_primary_positive_allowed_for_policy(
    row: &crate::ProbabilityTrainingRow,
    level: ActionabilityLevel,
    policy: ActionabilityTrainabilityPolicy,
) -> bool {
    actionability_primary_positive_allowed(row)
        || matches!(
            policy,
            ActionabilityTrainabilityPolicy::MixedSystemicProtectedPrimaryProbe
        ) && mixed_systemic_protected_primary_probe_allows(row, level)
        || matches!(
            policy,
            ActionabilityTrainabilityPolicy::MixedSystemicProtectedPrepareV1
        ) && level == ActionabilityLevel::Prepare
            && mixed_systemic_protected_primary_probe_allows(row, level)
}

fn mixed_systemic_protected_primary_probe_allows(
    row: &crate::ProbabilityTrainingRow,
    level: ActionabilityLevel,
) -> bool {
    row.protected_action_window
        && row.action_episode_phase == "primary"
        && row.primary_action_level.as_deref() == Some(crate::actionability_level_text(level))
        && row.scenario_family.as_deref() == Some("mixed_systemic_stress")
        && matches!(
            row.scenario_training_role.as_deref(),
            Some("extension_only" | "candidate_optional")
        )
        && row.action_episode_id.is_some()
}

fn demote_actionability_level(row: &mut crate::ProbabilityTrainingRow, level: ActionabilityLevel) {
    let level_text = crate::actionability_level_text(level);
    match level {
        ActionabilityLevel::Prepare => {
            row.action_label_60d = 0;
            row.prepare_episode_label = 0;
        }
        ActionabilityLevel::Hedge => {
            row.action_label_20d = 0;
            row.hedge_episode_label = 0;
        }
        ActionabilityLevel::Defend => {
            row.action_label_5d = 0;
            row.defend_episode_label = 0;
        }
    }

    if row
        .action_episode_id
        .as_deref()
        .is_some_and(|episode_id| episode_id.ends_with(level_text))
    {
        row.action_episode_id = None;
        row.action_episode_phase = "outside".to_string();
    }
    if row.primary_action_level.as_deref() == Some(level_text) {
        row.primary_action_level = None;
    }
}

fn protect_actionability_regime_context(
    row: &mut crate::ProbabilityTrainingRow,
    level: ActionabilityLevel,
) {
    let horizon_days = actionability_proxy_horizon_days(level);
    if row.label_for_horizon(
        crate::ProbabilityTargetLabelMode::ActionEpisode,
        horizon_days,
    ) >= 0.5
    {
        return;
    }
    if !matches!(
        row.action_episode_phase_for_horizon(horizon_days),
        crate::ActionEpisodePhase::Outside
    ) {
        return;
    }

    let phase = match row.regime_for_horizon(horizon_days) {
        crate::ProbabilityTrainingRegime::InCrisis => crate::ActionEpisodePhase::LateValidation,
        crate::ProbabilityTrainingRegime::PostCrisisCooldown => crate::ActionEpisodePhase::Cooldown,
        _ => return,
    };

    let scenario_id = row
        .primary_scenario_id
        .as_deref()
        .unwrap_or("regime_context");
    row.action_episode_id = Some(format!(
        "{}:{}",
        scenario_id,
        crate::actionability_level_text(level)
    ));
    row.action_episode_phase = phase.as_str().to_string();
}

fn dedupe_actionability_level_rows(
    rows: Vec<crate::ProbabilityTrainingRow>,
    level: ActionabilityLevel,
) -> Vec<crate::ProbabilityTrainingRow> {
    let mut by_date =
        BTreeMap::<(chrono::NaiveDate, String), (i64, usize, crate::ProbabilityTrainingRow)>::new();

    for (index, row) in rows.into_iter().enumerate() {
        let key = (row.as_of_date, row.market_scope.clone());
        let score = actionability_row_dedupe_score(&row, level);
        if by_date
            .get(&key)
            .is_none_or(|(existing_score, existing_index, _)| {
                score > *existing_score || (score == *existing_score && index < *existing_index)
            })
        {
            by_date.insert(key, (score, index, row));
        }
    }

    by_date
        .into_values()
        .map(|(_, _, row)| row)
        .collect::<Vec<_>>()
}

fn actionability_row_dedupe_score(
    row: &crate::ProbabilityTrainingRow,
    level: ActionabilityLevel,
) -> i64 {
    let horizon_days = actionability_proxy_horizon_days(level);
    let mut score = 0_i64;
    if row.label_for_horizon(
        crate::ProbabilityTargetLabelMode::ActionEpisode,
        horizon_days,
    ) >= 0.5
    {
        score += 10_000;
    }
    if row.primary_scenario_id.is_some() {
        score += 1_000;
    }
    if row.action_episode_id.is_some() {
        score += 500;
    }
    if row.protected_action_window {
        score += 250;
    }
    match row.action_episode_phase.as_str() {
        "primary" => score += 120,
        "late_validation" => score += 80,
        "cooldown" => score += 40,
        _ => {}
    }
    if row.prepare_episode_label > 0 || row.hedge_episode_label > 0 || row.defend_episode_label > 0
    {
        score += 20;
    }
    score
}

fn actionability_proxy_horizon_days(level: ActionabilityLevel) -> u32 {
    match level {
        ActionabilityLevel::Prepare => 60,
        ActionabilityLevel::Hedge => 20,
        ActionabilityLevel::Defend => 5,
    }
}

fn log_actionability_rank_diagnostics(
    level: ActionabilityLevel,
    horizon_days: u32,
    probabilities: &[f64],
    rows: &[crate::ProbabilityTrainingRow],
) {
    let label_mode = crate::ProbabilityTargetLabelMode::ActionEpisode;
    let max_probability = probabilities
        .iter()
        .copied()
        .filter(|probability| probability.is_finite())
        .max_by(f64::total_cmp)
        .unwrap_or(0.0);
    let max_actual_probability = probabilities
        .iter()
        .zip(rows)
        .filter(|(_, row)| row.label_for_horizon(label_mode, horizon_days) >= 0.5)
        .map(|(probability, _)| *probability)
        .filter(|probability| probability.is_finite())
        .max_by(f64::total_cmp)
        .unwrap_or(0.0);
    let max_negative_probability = probabilities
        .iter()
        .zip(rows)
        .filter(|(_, row)| row.label_for_horizon(label_mode, horizon_days) < 0.5)
        .map(|(probability, _)| *probability)
        .filter(|probability| probability.is_finite())
        .max_by(f64::total_cmp)
        .unwrap_or(0.0);

    println!(
        "  actionability_rank_diag {} horizon={} max={:.3} max_actual={:.3} max_negative={:.3}",
        crate::actionability_level_text(level),
        horizon_days,
        max_probability,
        max_actual_probability,
        max_negative_probability
    );
    for threshold in [0.05, 0.10, 0.20, 0.30] {
        let summary =
            super::evaluate_actionability_summary(probabilities, rows, horizon_days, threshold);
        let precision = summary
            .precision_at_threshold
            .map(|value| format!("{:.1}%", value * 100.0))
            .unwrap_or_else(|| "n/a".to_string());
        println!(
            "  actionability_rank_diag {} @{} predicted={} hit={} false_positive={} precision={} advance={} late={} missed={}",
            crate::actionability_level_text(level),
            crate::round3(threshold),
            summary.predicted_positive_count,
            summary.pre_start_hit_count + summary.post_start_hit_count,
            summary.false_positive_count,
            precision,
            summary.advance_warning_scenario_count,
            summary.late_confirmation_scenario_count,
            summary.missed_scenario_count
        );
    }
}

fn log_actionability_model_diagnostics(
    level: ActionabilityLevel,
    horizon_days: u32,
    model: &crate::LogisticProbabilityModel,
) {
    let mut coefficients = model.coefficients.iter().collect::<Vec<_>>();
    coefficients.sort_by(|left, right| right.weight.abs().total_cmp(&left.weight.abs()));
    let top_coefficients = coefficients
        .iter()
        .take(6)
        .map(|coefficient| format!("{}={:.3}", coefficient.name, coefficient.weight))
        .collect::<Vec<_>>()
        .join(",");
    println!(
        "  actionability_model_diag {} horizon={} intercept={:.3} top={}",
        crate::actionability_level_text(level),
        horizon_days,
        model.intercept,
        top_coefficients
    );
}

fn log_actionability_top_row_diagnostics(
    level: ActionabilityLevel,
    horizon_days: u32,
    probabilities: &[f64],
    rows: &[crate::ProbabilityTrainingRow],
) {
    let label_mode = crate::ProbabilityTargetLabelMode::ActionEpisode;
    let mut ranked_rows = probabilities.iter().zip(rows).collect::<Vec<_>>();
    ranked_rows.sort_by(|(left_probability, _), (right_probability, _)| {
        right_probability.total_cmp(left_probability)
    });

    for (rank, (probability, row)) in ranked_rows.into_iter().take(5).enumerate() {
        println!(
            "  actionability_top_diag {} rank={} probability={:.3} actual={} date={} scenario={} role={} protected={} phase={} primary_level={} labels={}/{}/{}",
            crate::actionability_level_text(level),
            rank + 1,
            probability,
            (row.label_for_horizon(label_mode, horizon_days) >= 0.5) as u8,
            row.as_of_date,
            row.primary_scenario_id.as_deref().unwrap_or("none"),
            row.scenario_training_role.as_deref().unwrap_or("none"),
            row.protected_action_window as u8,
            row.action_episode_phase,
            row.primary_action_level.as_deref().unwrap_or("none"),
            row.prepare_episode_label,
            row.hedge_episode_label,
            row.defend_episode_label
        );
    }
}
