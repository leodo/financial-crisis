use super::*;

#[test]
fn threshold_diagnostics_rejects_sparse_positive_window_support_as_usable() {
    let mut rows = Vec::new();
    let mut probabilities = Vec::new();
    for index in 0..10 {
        rows.push(forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 1).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ));
        probabilities.push(if index < 2 { 0.91 } else { 0.42 });
    }
    for index in 0..10 {
        rows.push(forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 1).unwrap(),
            0,
            ProbabilityTrainingRegime::PreWarningBuffer,
        ));
        probabilities.push(if index < 4 { 0.92 } else { 0.40 });
    }
    for _ in 0..20 {
        rows.push(forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 1).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ));
        probabilities.push(0.30);
    }

    let row_refs = rows.iter().collect::<Vec<_>>();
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

    assert_eq!(diagnostics.base_summary.early_warning_hit_rate, 0.40);
    assert_eq!(diagnostics.base_summary.positive_window_hit_rate, 0.20);
    assert_eq!(
        diagnostics.repair_reason,
        "base_hits_early_warning_but_positive_window_support_is_too_weak"
    );
}

#[test]
fn threshold_selection_excludes_in_crisis_negatives_for_60d_forward_crisis() {
    let build_row = |regime_60d: ProbabilityTrainingRegime, label_60d: u8| ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 1, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("fresh".to_string()),
        time_to_risk_bucket: Some("test".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some("scenario".to_string()),
        scenario_family: Some("systemic_credit_banking_crisis".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: Some(20),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d: 0,
        label_60d,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d: ProbabilityTrainingRegime::Normal,
        regime_60d,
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
    };

    let rows = vec![
        build_row(ProbabilityTrainingRegime::PositiveWindow, 1),
        build_row(ProbabilityTrainingRegime::PreWarningBuffer, 0),
        build_row(ProbabilityTrainingRegime::Normal, 0),
        build_row(ProbabilityTrainingRegime::PostCrisisCooldown, 0),
        build_row(ProbabilityTrainingRegime::InCrisis, 0),
    ];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.9, 0.55, 0.20, 0.10, 0.88];
    let labels = rows
        .iter()
        .map(|row| row.label_60d as f64)
        .collect::<Vec<_>>();

    let selection = probability_decision_threshold_selection(
        &probabilities,
        &labels,
        &row_refs,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(!selection.used_full_split_fallback);
    assert_eq!(selection.rows.len(), 4);
    assert_eq!(
        selection
            .labels
            .iter()
            .filter(|label| **label >= 0.5)
            .count(),
        1
    );
    assert_eq!(
        selection
            .labels
            .iter()
            .filter(|label| **label < 0.5)
            .count(),
        3
    );
    assert!(selection
        .rows
        .iter()
        .all(|row| row.regime_60d != ProbabilityTrainingRegime::InCrisis));
}

#[test]
fn calibration_regime_evidence_surfaces_protected_no_positive_main_episode_rows() {
    let protected_hedge_row = ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2022, 4, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("fresh".to_string()),
        time_to_risk_bucket: Some("weeks".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some("us_rate_shock_2022".to_string()),
        scenario_family: Some("rate_shock_or_policy_dislocation".to_string()),
        scenario_training_role: Some("no_positive_main".to_string()),
        days_to_primary_crisis_start: Some(40),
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
        action_label_20d: 1,
        action_label_60d: 0,
        prepare_episode_label: 0,
        hedge_episode_label: 1,
        defend_episode_label: 0,
        primary_action_level: Some("hedge".to_string()),
        action_episode_id: Some("us_rate_shock_2022:hedge".to_string()),
        action_episode_phase: "primary".to_string(),
        protected_action_window: true,
    };
    let normal_row = ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2022, 4, 2).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("fresh".to_string()),
        time_to_risk_bucket: Some("weeks".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: None,
        scenario_family: None,
        scenario_training_role: None,
        days_to_primary_crisis_start: None,
        primary_scenario_supports_5d: false,
        primary_scenario_supports_20d: false,
        primary_scenario_supports_60d: false,
        label_5d: 0,
        label_20d: 0,
        label_60d: 0,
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
    };
    let rows = vec![protected_hedge_row, normal_row];
    let row_refs = rows.iter().collect::<Vec<_>>();
    let probabilities = vec![0.33, 0.08];
    let labels = rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let calibration_selection = ProbabilityCalibrationSelection {
        rows: row_refs.clone(),
        eligible_row_count: row_refs.len(),
        eligible_positive_count: 0,
        eligible_negative_count: row_refs.len(),
        used_full_split_fallback: false,
    };
    let threshold_selection = ProbabilityThresholdSelection {
        rows: row_refs.clone(),
        probabilities: probabilities.clone(),
        labels: labels.clone(),
        used_full_split_fallback: false,
    };

    let diagnostics =
        build_probability_threshold_diagnostics(ProbabilityThresholdDiagnosticsInput {
            full_calibration_rows: &rows,
            calibration_selection: &calibration_selection,
            threshold_selection: &threshold_selection,
            horizon_days: 20,
            label_mode: ProbabilityTargetLabelMode::ForwardCrisis,
            base_threshold: 0.28,
            final_threshold: 0.28,
        });
    let prewarning_evidence = diagnostics
        .calibration_regime_evidence
        .iter()
        .find(|row| row.regime == "pre_warning_buffer")
        .expect("pre-warning calibration evidence");

    assert_eq!(prewarning_evidence.full_row_count, 1);
    assert_eq!(prewarning_evidence.protected_action_window_count, 1);
    assert_eq!(prewarning_evidence.episode_native_objective_row_count, 1);
    assert_eq!(prewarning_evidence.protected_no_positive_main_row_count, 1);
    assert_eq!(prewarning_evidence.avg_training_target, 0.34);
    assert_eq!(prewarning_evidence.avg_objective_weight, 0.90);
    assert_eq!(
        prewarning_evidence.protected_no_positive_main_avg_training_target,
        0.34
    );
    assert_eq!(
        prewarning_evidence.protected_no_positive_main_avg_objective_weight,
        0.90
    );
}
