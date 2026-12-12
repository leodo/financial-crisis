use fc_domain::{
    apply_platt_probability_calibration, ActionabilityEvaluationSummary, ActionabilityLevel,
    PlattCalibrationArtifact, ProbabilityHorizonBundle,
};

pub(crate) fn select_actionability_decision_threshold(
    probabilities: &[f64],
    rows: &[crate::ProbabilityTrainingRow],
    horizon_days: u32,
) -> f64 {
    let mut thresholds = probabilities
        .iter()
        .copied()
        .filter(|value| value.is_finite())
        .filter(|value| (0.01..0.99).contains(value))
        .collect::<Vec<_>>();
    thresholds.extend((5..=60).map(|value| value as f64 / 100.0));
    thresholds.push(0.3);
    thresholds.sort_by(f64::total_cmp);
    thresholds.dedup_by(|left, right| (*left - *right).abs() < 1e-6);

    let mut best_threshold = 0.3;
    let mut best_score = None::<(bool, bool, bool, i64, i64, i64, i64, i64)>;
    for threshold in thresholds {
        let summary = super::summary::evaluate_actionability_summary(
            probabilities,
            rows,
            horizon_days,
            threshold,
        );
        if summary.predicted_positive_count == 0 {
            continue;
        }
        let hit_scenario_count =
            summary.advance_warning_scenario_count + summary.late_confirmation_scenario_count;
        if hit_scenario_count == 0 {
            continue;
        }
        let precision_score =
            (summary.precision_at_threshold.unwrap_or_default() * 1_000.0).round() as i64;
        let false_positive_penalty = -(summary.false_positive_count as i64);
        let threshold_score = (threshold * 1_000.0).round() as i64;
        let meets_precision_floor =
            precision_score >= super::actionability_precision_floor_score(horizon_days);
        let meets_volume_ceiling = summary.predicted_positive_count
            <= super::actionability_prediction_count_ceiling(&summary, horizon_days);
        let score = actionability_threshold_selection_score(
            meets_precision_floor,
            meets_volume_ceiling,
            hit_scenario_count,
            summary.advance_warning_scenario_count,
            precision_score,
            false_positive_penalty,
            threshold_score,
        );
        if best_score.is_none_or(|best| score > best) {
            best_score = Some(score);
            best_threshold = threshold;
        }
    }

    crate::round3(best_threshold).clamp(actionability_threshold_floor(horizon_days), 0.95)
}

fn actionability_threshold_floor(horizon_days: u32) -> f64 {
    match horizon_days {
        60 => 0.30,
        _ => 0.05,
    }
}

#[cfg(test)]
pub(crate) fn select_actionability_calibration_strategy(
    calibration_raw_probabilities: &[f64],
    calibration_rows: &[crate::ProbabilityTrainingRow],
    evaluation_raw_probabilities: &[f64],
    horizon_days: u32,
    calibration_candidate: PlattCalibrationArtifact,
) -> (Option<PlattCalibrationArtifact>, Vec<f64>, f64) {
    let raw_threshold = select_actionability_decision_threshold(
        calibration_raw_probabilities,
        calibration_rows,
        horizon_days,
    );
    let raw_summary = super::summary::evaluate_actionability_summary(
        calibration_raw_probabilities,
        calibration_rows,
        horizon_days,
        raw_threshold,
    );
    let raw_score =
        actionability_summary_selection_score(&raw_summary, raw_threshold, horizon_days);

    let calibration_probabilities = calibration_raw_probabilities
        .iter()
        .map(|raw_probability| {
            apply_platt_probability_calibration(*raw_probability, &calibration_candidate)
        })
        .collect::<Vec<_>>();
    let calibrated_threshold = select_actionability_decision_threshold(
        &calibration_probabilities,
        calibration_rows,
        horizon_days,
    );
    let calibrated_summary = super::summary::evaluate_actionability_summary(
        &calibration_probabilities,
        calibration_rows,
        horizon_days,
        calibrated_threshold,
    );
    let calibrated_score = actionability_summary_selection_score(
        &calibrated_summary,
        calibrated_threshold,
        horizon_days,
    );

    let calibrated_hit_count =
        calibrated_summary.pre_start_hit_count + calibrated_summary.post_start_hit_count;
    let keep_calibration = calibration_candidate.alpha > 0.0
        && calibrated_hit_count > 0
        && calibrated_score > raw_score;
    println!(
        "  actionability_calibration_diag horizon={} raw_threshold={:.3} raw_max={:.3} raw_predicted={} raw_hit={} calibrated_threshold={:.3} calibrated_max={:.3} calibrated_predicted={} calibrated_hit={} keep={}",
        horizon_days,
        raw_threshold,
        max_probability(calibration_raw_probabilities),
        raw_summary.predicted_positive_count,
        raw_summary.pre_start_hit_count + raw_summary.post_start_hit_count,
        calibrated_threshold,
        max_probability(&calibration_probabilities),
        calibrated_summary.predicted_positive_count,
        calibrated_summary.pre_start_hit_count + calibrated_summary.post_start_hit_count,
        keep_calibration
    );
    if keep_calibration {
        let evaluation_probabilities = evaluation_raw_probabilities
            .iter()
            .map(|raw_probability| {
                apply_platt_probability_calibration(*raw_probability, &calibration_candidate)
            })
            .collect::<Vec<_>>();
        (
            Some(calibration_candidate),
            evaluation_probabilities,
            calibrated_threshold,
        )
    } else {
        (None, evaluation_raw_probabilities.to_vec(), raw_threshold)
    }
}

pub(crate) fn select_actionability_calibration_strategy_with_runtime_context(
    calibration_raw_probabilities: &[f64],
    calibration_rows: &[crate::ProbabilityTrainingRow],
    evaluation_raw_probabilities: &[f64],
    horizon_days: u32,
    level: ActionabilityLevel,
    horizons: &[ProbabilityHorizonBundle],
    calibration_candidate: PlattCalibrationArtifact,
) -> (Option<PlattCalibrationArtifact>, Vec<f64>, f64) {
    let raw_threshold = select_actionability_decision_threshold(
        calibration_raw_probabilities,
        calibration_rows,
        horizon_days,
    );
    let raw_summary = super::runtime::evaluate_runtime_fused_actionability_summary(
        calibration_raw_probabilities,
        calibration_rows,
        level,
        horizon_days,
        raw_threshold,
        horizons,
    );
    let raw_score =
        actionability_summary_selection_score(&raw_summary, raw_summary.threshold, horizon_days);

    let calibration_probabilities = calibration_raw_probabilities
        .iter()
        .map(|raw_probability| {
            apply_platt_probability_calibration(*raw_probability, &calibration_candidate)
        })
        .collect::<Vec<_>>();
    let calibrated_threshold = select_actionability_decision_threshold(
        &calibration_probabilities,
        calibration_rows,
        horizon_days,
    );
    let calibrated_summary = super::runtime::evaluate_runtime_fused_actionability_summary(
        &calibration_probabilities,
        calibration_rows,
        level,
        horizon_days,
        calibrated_threshold,
        horizons,
    );
    let calibrated_score = actionability_summary_selection_score(
        &calibrated_summary,
        calibrated_summary.threshold,
        horizon_days,
    );

    let calibrated_hit_count =
        calibrated_summary.pre_start_hit_count + calibrated_summary.post_start_hit_count;
    let keep_calibration = calibration_candidate.alpha > 0.0
        && calibrated_hit_count > 0
        && calibrated_score > raw_score;
    println!(
        "  actionability_calibration_diag horizon={} raw_threshold={:.3} raw_max={:.3} raw_predicted={} raw_hit={} calibrated_threshold={:.3} calibrated_max={:.3} calibrated_predicted={} calibrated_hit={} keep={} eval=runtime_fused",
        horizon_days,
        raw_threshold,
        max_probability(calibration_raw_probabilities),
        raw_summary.predicted_positive_count,
        raw_summary.pre_start_hit_count + raw_summary.post_start_hit_count,
        calibrated_threshold,
        max_probability(&calibration_probabilities),
        calibrated_summary.predicted_positive_count,
        calibrated_summary.pre_start_hit_count + calibrated_summary.post_start_hit_count,
        keep_calibration
    );
    if keep_calibration {
        let evaluation_probabilities = evaluation_raw_probabilities
            .iter()
            .map(|raw_probability| {
                apply_platt_probability_calibration(*raw_probability, &calibration_candidate)
            })
            .collect::<Vec<_>>();
        (
            Some(calibration_candidate),
            evaluation_probabilities,
            calibrated_threshold,
        )
    } else {
        (None, evaluation_raw_probabilities.to_vec(), raw_threshold)
    }
}

fn max_probability(probabilities: &[f64]) -> f64 {
    probabilities
        .iter()
        .copied()
        .filter(|probability| probability.is_finite())
        .max_by(f64::total_cmp)
        .unwrap_or(0.0)
}

fn actionability_summary_selection_score(
    summary: &ActionabilityEvaluationSummary,
    threshold: f64,
    horizon_days: u32,
) -> (bool, bool, bool, i64, i64, i64, i64, i64) {
    let hit_scenario_count =
        summary.advance_warning_scenario_count + summary.late_confirmation_scenario_count;
    let precision_score =
        (summary.precision_at_threshold.unwrap_or_default() * 1_000.0).round() as i64;
    let false_positive_penalty = -(summary.false_positive_count as i64);
    let threshold_score = (threshold * 1_000.0).round() as i64;
    let meets_precision_floor =
        precision_score >= super::actionability_precision_floor_score(horizon_days);
    let meets_volume_ceiling = summary.predicted_positive_count
        <= super::actionability_prediction_count_ceiling(summary, horizon_days);
    actionability_threshold_selection_score(
        meets_precision_floor,
        meets_volume_ceiling,
        hit_scenario_count,
        summary.advance_warning_scenario_count,
        precision_score,
        false_positive_penalty,
        threshold_score,
    )
}

fn actionability_threshold_selection_score(
    meets_precision_floor: bool,
    meets_volume_ceiling: bool,
    hit_scenario_count: u32,
    advance_warning_scenario_count: u32,
    precision_score: i64,
    false_positive_penalty: i64,
    threshold_score: i64,
) -> (bool, bool, bool, i64, i64, i64, i64, i64) {
    let passes_quality_gate = meets_precision_floor && meets_volume_ceiling;
    if passes_quality_gate {
        return (
            true,
            true,
            true,
            hit_scenario_count as i64,
            advance_warning_scenario_count as i64,
            precision_score,
            false_positive_penalty,
            threshold_score,
        );
    }

    (
        false,
        meets_precision_floor,
        meets_volume_ceiling,
        precision_score,
        false_positive_penalty,
        hit_scenario_count as i64,
        advance_warning_scenario_count as i64,
        threshold_score,
    )
}
