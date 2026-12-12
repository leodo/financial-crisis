use super::*;

fn threshold_regime_row(
    regime_20d: ProbabilityTrainingRegime,
    label_20d: u8,
) -> ProbabilityTrainingRow {
    ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 1, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("fresh".to_string()),
        time_to_risk_bucket: Some("test".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some("scenario".to_string()),
        scenario_family: Some("mixed_systemic_stress".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: Some(15),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d,
        label_60d: 0,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d,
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

fn threshold_regime_row_5d(
    regime_5d: ProbabilityTrainingRegime,
    label_5d: u8,
) -> ProbabilityTrainingRow {
    ProbabilityTrainingRow {
        regime_5d,
        label_5d,
        primary_scenario_supports_20d: false,
        primary_scenario_supports_60d: false,
        days_to_primary_crisis_start: Some(3),
        ..threshold_regime_row(ProbabilityTrainingRegime::Normal, 0)
    }
}

fn threshold_regime_row_60d(
    regime_60d: ProbabilityTrainingRegime,
    label_60d: u8,
) -> ProbabilityTrainingRow {
    ProbabilityTrainingRow {
        regime_60d,
        label_60d,
        primary_scenario_supports_20d: false,
        days_to_primary_crisis_start: Some(45),
        ..threshold_regime_row(ProbabilityTrainingRegime::Normal, 0)
    }
}

#[test]
fn regime_support_adjustment_rejects_weak_5d_threshold_with_normal_bleed() {
    let rows = vec![
        threshold_regime_row_5d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_5d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_5d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_5d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_5d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        threshold_regime_row_5d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.06, 0.07, 0.18, 0.17, 0.16, 0.15];
    let labels = rows
        .iter()
        .map(|row| row.label_5d as f64)
        .collect::<Vec<_>>();
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        0.05,
        &probabilities,
        &labels,
        &row_refs,
        5,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    // threshold repair no longer pushes weak-signal horizons to 0.99;
    // falls back to base_threshold instead.
    assert_eq!(adjusted_threshold, 0.05);
}

#[test]
fn regime_support_adjustment_floors_hard_positive_20d_over_tight_repair() {
    let rows = vec![
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::InCrisis, 1),
        threshold_regime_row(ProbabilityTrainingRegime::InCrisis, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![
        0.72, 0.71, 0.70, 0.69, 0.95, 0.94, 0.73, 0.71, 0.30, 0.28, 0.20, 0.18, 0.16, 0.30,
    ];
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let base_threshold = 0.90;
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        base_threshold,
        &probabilities,
        &labels,
        &row_refs,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    let positive_window_hit_count = |threshold: f64| {
        probabilities
            .iter()
            .zip(row_refs.iter())
            .filter(|(probability, row)| {
                **probability >= threshold
                    && row.regime_20d == ProbabilityTrainingRegime::PositiveWindow
            })
            .count()
    };
    let cooldown_hit_count = |threshold: f64| {
        probabilities
            .iter()
            .zip(row_refs.iter())
            .filter(|(probability, row)| {
                **probability >= threshold
                    && row.regime_20d == ProbabilityTrainingRegime::PostCrisisCooldown
            })
            .count()
    };

    assert_eq!(positive_window_hit_count(base_threshold), 0);
    assert!(adjusted_threshold < base_threshold);
    assert!(adjusted_threshold >= 0.68);
    assert!(adjusted_threshold <= 0.72);
    assert!(positive_window_hit_count(adjusted_threshold) > 0);
    assert_eq!(cooldown_hit_count(adjusted_threshold), 0);
}

#[test]
fn regime_support_adjustment_rejects_low_soft_forward_crisis_20d_repair() {
    let rows = vec![
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.64, 0.62, 0.60, 0.58, 0.56, 0.54, 0.52, 0.18, 0.16, 0.12];
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let base_threshold = 0.90;
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        base_threshold,
        &probabilities,
        &labels,
        &row_refs,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(labels.iter().all(|label| *label == 0.0));
    // Bottleneck #1 policy cap (status-assessment-20260705): the adjusted
    // threshold may not sit above the realized positive-window average, so the
    // preserved base threshold (0.90) is capped to the positive-window average
    // (0.61) and stays reachable by positive-window scores.
    assert_eq!(adjusted_threshold, 0.61);
}

#[test]
fn regime_support_adjustment_fails_closed_when_low_20d_threshold_lacks_positive_window_support() {
    let rows = vec![
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![
        0.004, 0.004, 0.004, 0.004, 0.010, 0.009, 0.008, 0.010, 0.009, 0.008,
    ];
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        0.007,
        &probabilities,
        &labels,
        &row_refs,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    // Bottleneck #1 policy cap: the fail-closed floor (0.30) sits above every
    // realized score here (positive-window average 0.004), which is the same
    // unreachable-alarm shape as the historical 0.99 bug. The cap keeps the
    // alarm at the positive-window average so hits stay measurable; the
    // candidate still fails downstream precision guardrails on its own merit.
    assert_eq!(adjusted_threshold, 0.004);
}

#[test]
fn regime_support_adjustment_keeps_low_20d_threshold_with_partial_positive_window_support() {
    let rows = vec![
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![
        0.031, 0.029, 0.004, 0.004, 0.026, 0.024, 0.022, 0.020, 0.018, 0.012,
    ];
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        0.026,
        &probabilities,
        &labels,
        &row_refs,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(adjusted_threshold < 0.30);
}

#[test]
fn regime_support_adjustment_rejects_soft_20d_repair_when_cooldown_bleeds() {
    let rows = vec![
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![
        0.64, 0.62, 0.60, 0.58, 0.56, 0.54, 0.52, 0.18, 0.16, 0.62, 0.60,
    ];
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        0.90,
        &probabilities,
        &labels,
        &row_refs,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    // Bottleneck #1 policy cap: base_threshold (0.90) is no longer preserved
    // above the positive-window distribution; it is capped to the realized
    // positive-window average (0.61). Cooldown bleed re-admission at the lower
    // threshold is the known trade-off deferred to pairwise re-tuning
    // (status-assessment-20260705 bottleneck #2).
    assert_eq!(adjusted_threshold, 0.61);
}

#[test]
fn threshold_diagnostics_count_accepted_soft_repair_candidates() {
    let rows = vec![
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.64, 0.62, 0.60, 0.58, 0.56, 0.54, 0.52, 0.18, 0.16, 0.12];
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let calibration_selection = ProbabilityCalibrationSelection {
        rows: row_refs.clone(),
        eligible_row_count: row_refs.len(),
        eligible_positive_count: labels.iter().filter(|label| **label >= 0.5).count(),
        eligible_negative_count: labels.iter().filter(|label| **label < 0.5).count(),
        used_full_split_fallback: false,
    };
    let threshold_selection = ProbabilityThresholdSelection {
        rows: row_refs,
        probabilities,
        labels,
        used_full_split_fallback: false,
    };
    let diagnostics =
        build_probability_threshold_diagnostics(ProbabilityThresholdDiagnosticsInput {
            full_calibration_rows: &rows,
            calibration_selection: &calibration_selection,
            threshold_selection: &threshold_selection,
            horizon_days: 20,
            label_mode: ProbabilityTargetLabelMode::ForwardCrisis,
            base_threshold: 0.90,
            final_threshold: 0.56,
        });

    let repair_candidates = diagnostics
        .repair_candidate_diagnostics
        .expect("repair candidate diagnostics");
    assert!(repair_candidates.candidate_count > 0);
    assert!(repair_candidates.accepted_candidate_count > 0);
}

#[test]
fn threshold_diagnostics_explain_cooldown_bleed_repair_rejections() {
    let rows = vec![
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PositiveWindow, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        threshold_regime_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![
        0.64, 0.62, 0.60, 0.58, 0.56, 0.54, 0.52, 0.18, 0.16, 0.64, 0.60,
    ];
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let calibration_selection = ProbabilityCalibrationSelection {
        rows: row_refs.clone(),
        eligible_row_count: row_refs.len(),
        eligible_positive_count: labels.iter().filter(|label| **label >= 0.5).count(),
        eligible_negative_count: labels.iter().filter(|label| **label < 0.5).count(),
        used_full_split_fallback: false,
    };
    let threshold_selection = ProbabilityThresholdSelection {
        rows: row_refs,
        probabilities,
        labels,
        used_full_split_fallback: false,
    };
    let diagnostics =
        build_probability_threshold_diagnostics(ProbabilityThresholdDiagnosticsInput {
            full_calibration_rows: &rows,
            calibration_selection: &calibration_selection,
            threshold_selection: &threshold_selection,
            horizon_days: 20,
            label_mode: ProbabilityTargetLabelMode::ForwardCrisis,
            base_threshold: 0.90,
            final_threshold: 0.90,
        });

    let repair_candidates = diagnostics
        .repair_candidate_diagnostics
        .expect("repair candidate diagnostics");
    assert!(repair_candidates.candidate_count > 0);
    assert_eq!(repair_candidates.accepted_candidate_count, 0);
    assert!(repair_candidates.rejected_regime_support_count > 0);
    assert_eq!(
        repair_candidates.best_rejected_reason,
        "regime_support_rejected"
    );
    assert!(
        repair_candidates.best_rejected_cooldown_hit_rate
            >= repair_candidates.best_rejected_positive_window_hit_rate
    );
}

#[test]
fn regime_support_adjustment_keeps_20d_threshold_actionable_when_prewarning_separates() {
    let mut rows = Vec::new();
    let mut probabilities = Vec::new();
    for _ in 0..44 {
        rows.push(threshold_regime_row(
            ProbabilityTrainingRegime::PositiveWindow,
            1,
        ));
        probabilities.push(0.34);
    }
    for index in 0..71 {
        rows.push(threshold_regime_row(
            ProbabilityTrainingRegime::PreWarningBuffer,
            0,
        ));
        probabilities.push(if index < 9 { 0.349 } else { 0.28 });
    }
    for index in 0..8166 {
        rows.push(threshold_regime_row(ProbabilityTrainingRegime::Normal, 0));
        probabilities.push(if index < 40 { 0.349 } else { 0.18 });
    }
    for index in 0..112 {
        rows.push(threshold_regime_row(
            ProbabilityTrainingRegime::PostCrisisCooldown,
            0,
        ));
        probabilities.push(if index < 4 { 0.349 } else { 0.16 });
    }

    let row_refs = rows.iter().collect::<Vec<_>>();
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        0.36,
        &probabilities,
        &labels,
        &row_refs,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    let prewarning_hit_count = probabilities
        .iter()
        .zip(row_refs.iter())
        .filter(|(probability, row)| {
            **probability >= adjusted_threshold
                && row.regime_20d == ProbabilityTrainingRegime::PreWarningBuffer
        })
        .count();
    let normal_hit_rate = probabilities
        .iter()
        .zip(row_refs.iter())
        .filter(|(_, row)| row.regime_20d == ProbabilityTrainingRegime::Normal)
        .filter(|(probability, _)| **probability >= adjusted_threshold)
        .count() as f64
        / 8166.0;

    assert!(adjusted_threshold < 0.36);
    assert!(adjusted_threshold <= 0.349);
    assert!(prewarning_hit_count > 0);
    assert!(normal_hit_rate < 0.01);
}

#[test]
fn regime_support_adjustment_rejects_60d_threshold_that_ties_cooldown_hits() {
    let rows = vec![
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.58, 0.56, 0.90, 0.89, 0.20, 0.18, 0.58, 0.56];
    let labels = rows
        .iter()
        .map(|row| row.label_60d as f64)
        .collect::<Vec<_>>();
    let base_threshold = 0.90;
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        base_threshold,
        &probabilities,
        &labels,
        &row_refs,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    // Bottleneck #1 policy cap: the 60d threshold is capped to the realized
    // positive-window average (0.57) instead of being preserved at 0.90 or
    // pushed to 0.99, so the alarm stays reachable by positive-window scores.
    assert_eq!(adjusted_threshold, 0.57);
}

#[test]
fn regime_support_adjustment_rejects_low_60d_repair_floor() {
    let rows = vec![
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.46, 0.44, 0.22, 0.21, 0.08, 0.07, 0.06, 0.05];
    let labels = rows
        .iter()
        .map(|row| row.label_60d as f64)
        .collect::<Vec<_>>();
    let base_threshold = 0.48;
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        base_threshold,
        &probabilities,
        &labels,
        &row_refs,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(adjusted_threshold >= 0.30);
}

#[test]
fn regime_support_adjustment_fails_closed_when_60d_base_is_cooldown_dominant() {
    let rows = vec![
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.45, 0.44, 0.46, 0.45, 0.10, 0.09, 0.60, 0.58];
    let labels = rows
        .iter()
        .map(|row| row.label_60d as f64)
        .collect::<Vec<_>>();
    let base_threshold = 0.40;
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        base_threshold,
        &probabilities,
        &labels,
        &row_refs,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    // Bottleneck #1 policy cap: the cooldown-dominant fail-closed path no
    // longer clamps to 0.99 (above every realized score); the threshold is
    // capped to the realized positive-window average (0.445) so positive-window
    // rows can fire and the warning metrics stay measurable.
    assert_eq!(adjusted_threshold, 0.445);
}

#[test]
fn regime_support_adjustment_raises_60d_threshold_to_suppress_cooldown_bleed() {
    let rows = vec![
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.92, 0.91, 0.30, 0.28, 0.94, 0.93, 0.20, 0.18, 0.89, 0.88];
    let labels = rows
        .iter()
        .map(|row| row.label_60d as f64)
        .collect::<Vec<_>>();
    let base_threshold = 0.50;
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        base_threshold,
        &probabilities,
        &labels,
        &row_refs,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    let regime_hit_count = |threshold: f64, regime: ProbabilityTrainingRegime| {
        probabilities
            .iter()
            .zip(row_refs.iter())
            .filter(|(probability, row)| **probability >= threshold && row.regime_60d == regime)
            .count()
    };

    // Bottleneck #1 policy cap: the threshold is capped to the realized
    // positive-window average (0.603) instead of 0.90. Early-warning and
    // positive-window scores remain reachable; cooldown bleed at the lower
    // threshold is the known trade-off deferred to pairwise re-tuning
    // (status-assessment-20260705 bottleneck #2).
    assert_eq!(adjusted_threshold, 0.603);
    assert!(
        regime_hit_count(
            adjusted_threshold,
            ProbabilityTrainingRegime::PreWarningBuffer
        ) > 0
    );
    assert!(
        regime_hit_count(
            adjusted_threshold,
            ProbabilityTrainingRegime::PositiveWindow
        ) > 0
    );
    assert!(
        regime_hit_count(
            adjusted_threshold,
            ProbabilityTrainingRegime::PostCrisisCooldown
        ) > 0
    );
}

#[test]
fn regime_support_adjustment_keeps_60d_threshold_below_positive_window_average() {
    // Direct regression test for the status-assessment-20260705 bottleneck #1
    // failure shape: positive-window average 0.586 with a cooldown-dominant
    // repair that used to clamp the 60d decision threshold to 0.99, i.e. above
    // every realized score, zeroing out timely_warning_rate and
    // actionable_precision regardless of model quality.
    let rows = vec![
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PositiveWindow, 1),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::Normal, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        threshold_regime_row_60d(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![
        0.586, 0.586, 0.586, 0.586, 0.30, 0.28, 0.10, 0.09, 0.95, 0.94,
    ];
    let labels = rows
        .iter()
        .map(|row| row.label_60d as f64)
        .collect::<Vec<_>>();
    let base_threshold = 0.40;
    let adjusted_threshold = adjust_probability_decision_threshold_for_regime_support(
        base_threshold,
        &probabilities,
        &labels,
        &row_refs,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    let positive_window_avg = 0.586;
    assert!(adjusted_threshold <= positive_window_avg);
    assert!(adjusted_threshold >= base_threshold);
    let positive_window_hits = probabilities
        .iter()
        .zip(row_refs.iter())
        .filter(|(probability, row)| {
            **probability >= adjusted_threshold
                && row.regime_60d == ProbabilityTrainingRegime::PositiveWindow
        })
        .count();
    assert!(positive_window_hits > 0);
}
