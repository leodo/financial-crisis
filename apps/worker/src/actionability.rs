use fc_domain::ActionabilityEvaluationSummary;

mod guardrails;
mod runtime;
mod summary;
mod threshold;
mod train;

#[cfg(test)]
pub(crate) use guardrails::actionability_bundle_quality_regressions;
pub(crate) use guardrails::{
    actionability_guardrail_policy, actionability_level_quality_regressions,
    actionability_prediction_count_ceiling_from_actual_positive_count, percentage_score,
};
#[cfg(test)]
pub(crate) use runtime::{
    actionability_runtime_fused_scores, evaluate_runtime_fused_actionability_summary,
};
pub(crate) use summary::evaluate_actionability_summary;
#[cfg(test)]
pub(crate) use threshold::select_actionability_calibration_strategy;
#[cfg(test)]
pub(crate) use threshold::select_actionability_decision_threshold;
#[cfg(test)]
pub(crate) use train::actionability_feature_names;
pub(crate) use train::{
    actionability_level_training_plan, actionability_trainability_blocking_issues,
    actionability_trainability_diagnostic_for_policy, log_actionability_trainability_diagnostic,
    train_actionability_bundle, ActionabilityLevelTrainingPlan,
    ActionabilityTrainabilityDiagnostic, ActionabilityTrainabilityPolicy,
};
#[cfg(test)]
pub(crate) use train::{actionability_level_training_rows, actionability_trainability_diagnostic};

fn actionability_precision_floor_score(horizon_days: u32) -> i64 {
    match horizon_days {
        5 => 120,
        20 => 100,
        60 => 80,
        _ => 100,
    }
}

fn actionability_prediction_count_ceiling(
    summary: &ActionabilityEvaluationSummary,
    horizon_days: u32,
) -> u32 {
    guardrails::actionability_prediction_count_ceiling_from_actual_positive_count(
        summary.actual_positive_count,
        horizon_days,
    )
}
