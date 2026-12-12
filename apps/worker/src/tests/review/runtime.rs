use super::*;

#[test]
fn release_review_structured_signal_counts_disable_bridge_for_trend_formal_main() {
    let as_of_date = NaiveDate::from_ymd_opt(2023, 2, 20).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_dates(
        "scenario_trend_formal",
        "Trend Formal",
        Some(as_of_date),
        None,
        Some(18),
        None,
        0,
    )];
    let history = vec![runtime_history_point_with_state(
        as_of_date,
        58.0,
        0.02,
        0.10,
        0.18,
        DecisionPosture::Prepare,
        TimeToRiskBucket::Months,
        46.0,
        &[],
    )];
    let mut method = formal_main_audit_method_wire();
    method.method.feature_set_version = "feature_formal_v1_trend_20260621".to_string();
    method.runtime_thresholds = Some(RuntimeThresholdDiagnosticsWire {
        prepare_p60d: 0.99,
        hedge_p20d: 0.99,
        defend_p5d: 0.99,
        severe_now_p20d: 0.27,
        elevated_weeks_p60d: 0.20,
        external_prepare_p20d: 0.99,
        carry_prepare_p60d: 0.99,
        downgrade_prepare_p60d: 0.99,
        downgrade_hedge_p20d: 0.99,
        downgrade_defend_p5d: 0.99,
        history_runtime_policy_version: "runtime_history_test".to_string(),
    });

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 0);
    assert_eq!(runtime_floor_hit_count, 0);
}

#[test]
fn release_review_runtime_snapshot_validation_accepts_matching_release_backed_method() {
    let mut method = formal_main_audit_method_wire();
    method.method.release_id = Some("candidate_release".to_string());
    method.method.probability_mode = "formal_bundle_v1".to_string();
    method
        .runtime_thresholds
        .as_mut()
        .unwrap()
        .history_runtime_policy_version =
        "runtime_history_v8_20260608|class=formal_main|prepare=0.740|hedge=0.710|defend=0.050"
            .to_string();
    let assessment_method = method.method.clone();
    let release = release_review_test_release("candidate_release", "formal_bundle_v1");

    validate_release_review_runtime_methods("candidate", &release, &method, &assessment_method)
        .unwrap();
}

#[test]
fn release_review_runtime_snapshot_validation_rejects_heuristic_fallback_evidence() {
    let mut method = formal_main_audit_method_wire();
    method.method.release_id = None;
    method.method.probability_mode = "heuristic_mvp".to_string();
    method
        .runtime_thresholds
        .as_mut()
        .unwrap()
        .history_runtime_policy_version =
        "runtime_history_v8_20260608|class=heuristic|prepare=0.350|hedge=0.300|defend=0.300"
            .to_string();
    let assessment_method = method.method.clone();
    let release = release_review_test_release("candidate_release", "formal_bundle_v1");

    let error =
        validate_release_review_runtime_methods("candidate", &release, &method, &assessment_method)
            .unwrap_err()
            .to_string();

    assert!(error.contains("not backed by expected release candidate_release"));
    assert!(error.contains("FC_DATA_MODE=sqlite"));
}

#[test]
fn release_review_structured_signal_counts_distinguish_strict_and_runtime_hits() {
    let crisis_start = NaiveDate::from_ymd_opt(2023, 3, 10).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_dates(
        "scenario_structural",
        "Structural Only",
        Some(NaiveDate::from_ymd_opt(2023, 2, 20).unwrap()),
        None,
        Some(18),
        None,
        0,
    )];
    let history = vec![
        runtime_history_point_with_state(
            NaiveDate::from_ymd_opt(2023, 2, 10).unwrap(),
            52.0,
            0.02,
            0.08,
            0.14,
            DecisionPosture::Normal,
            TimeToRiskBucket::Normal,
            41.0,
            &[],
        ),
        runtime_history_point_with_state(
            NaiveDate::from_ymd_opt(2023, 2, 20).unwrap(),
            54.0,
            0.02,
            0.09,
            0.16,
            DecisionPosture::Normal,
            TimeToRiskBucket::Normal,
            42.0,
            &[],
        ),
        runtime_history_point_with_state(
            crisis_start,
            60.0,
            0.05,
            0.21,
            0.32,
            DecisionPosture::Normal,
            TimeToRiskBucket::Normal,
            44.0,
            &[],
        ),
    ];
    let method = formal_main_audit_method_wire();

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 0);
    assert_eq!(runtime_floor_hit_count, 2);
}

fn release_review_test_release(
    release_id: &str,
    probability_mode: &str,
) -> fc_domain::ModelReleaseRecord {
    fc_domain::ModelReleaseRecord {
        manifest: fc_domain::ModelReleaseManifest {
            release_id: release_id.to_string(),
            market_scope: "financial_system".to_string(),
            status: "candidate".to_string(),
            probability_mode: probability_mode.to_string(),
            serving_status: "shadow".to_string(),
            bundle_uri: format!("bundles/{release_id}.json"),
            feature_set_version: crate::DEFAULT_FORMAL_FEATURE_SET_VERSION.to_string(),
            label_version: crate::DEFAULT_FORMAL_LABEL_VERSION.to_string(),
            prob_model_version: "prob_v1".to_string(),
            calibration_version: "calib_v1".to_string(),
            posture_policy_version: "posture_v1".to_string(),
            action_playbook_version: "playbook_v1".to_string(),
            point_in_time_mode: "best_effort".to_string(),
            training_range_start: None,
            training_range_end: None,
            calibration_range_start: None,
            calibration_range_end: None,
            evaluation_range_start: None,
            evaluation_range_end: None,
            brier_score: Some(0.1),
            log_loss: Some(0.2),
            ece: Some(0.1),
            note: "test".to_string(),
        },
        created_at: Utc::now(),
        activated_at: None,
        retired_at: None,
    }
}

#[test]
fn release_review_structured_signal_counts_accept_relaxed_strict_p20d_mapping() {
    let crisis_start = NaiveDate::from_ymd_opt(2023, 3, 10).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_dates(
        "scenario_prepare",
        "Prepare Window",
        Some(NaiveDate::from_ymd_opt(2023, 2, 20).unwrap()),
        Some(NaiveDate::from_ymd_opt(2023, 2, 20).unwrap()),
        Some(18),
        Some(18),
        1,
    )];
    let history = vec![runtime_history_point_with_state(
        NaiveDate::from_ymd_opt(2023, 2, 20).unwrap(),
        57.0,
        0.02,
        0.13,
        0.48,
        DecisionPosture::Prepare,
        TimeToRiskBucket::Months,
        45.0,
        &["prepare_p60d_structural"],
    )];
    let method = formal_main_audit_method_wire();

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 1);
    assert_eq!(runtime_floor_hit_count, 1);
    assert!(crisis_start > history[0].as_of_date);
}

#[test]
fn release_review_actionable_diagnostic_uses_runtime_derived_strict_p20d_gate() {
    let as_of_date = NaiveDate::from_ymd_opt(2023, 2, 20).unwrap();
    let crisis_start = NaiveDate::from_ymd_opt(2023, 3, 10).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_window(
        "scenario_runtime_derived_p20d",
        "Runtime Derived P20D",
        crisis_start,
        NaiveDate::from_ymd_opt(2023, 3, 20).unwrap(),
        None,
        None,
        None,
        None,
        0,
    )];
    let point = runtime_history_point_with_state(
        as_of_date,
        57.0,
        0.02,
        0.13,
        0.11,
        DecisionPosture::Prepare,
        TimeToRiskBucket::Months,
        45.0,
        &["prepare_p60d_structural"],
    );
    let method = formal_main_audit_method_wire();
    let history = vec![point];

    let rows = build_release_review_scenario_focus_diagnostics(
        &backtests, &backtests, &history, &history, &method, &method,
    );

    assert_eq!(rows.len(), 1);
    let diagnostic = rows[0]
        .baseline_first_runtime_floor_hit_without_l3_reason
        .as_deref()
        .expect("runtime floor hit should be blocked by strict review gate");
    assert!(diagnostic.contains("p60d 11.0% < 25.0%"));
    assert!(!diagnostic.contains("p20d 13.0% < 18.0%"));
    assert!(!diagnostic.contains("p20d 13.0% < 12.0%"));
}

#[test]
fn release_review_runtime_separation_comparison_highlights_60d_floor_gap() {
    let baseline = ReleaseRuntimeReviewDiagnostics {
        release_id: "baseline".to_string(),
        history_point_count: 120,
        latest_probability_snapshot: None,
        posture_distribution: Vec::new(),
        time_bucket_distribution: Vec::new(),
        posture_trigger_distribution: Vec::new(),
        posture_blocker_distribution: Vec::new(),
        regime_probability_summaries: Vec::new(),
        regime_separation_summaries: vec![ReleaseRuntimeSeparationSummary {
            horizon_days: 60,
            early_warning_regime: "pre_warning_buffer".to_string(),
            normal_avg_probability: 0.28,
            pre_warning_buffer_avg_probability: 0.52,
            positive_window_avg_probability: 0.61,
            in_crisis_avg_probability: 0.66,
            post_crisis_cooldown_avg_probability: 0.35,
            early_warning_raw_lift_vs_normal: Some(1.92),
            early_warning_calibrated_lift_vs_normal: Some(1.86),
            early_warning_gap_retention: Some(0.81),
            positive_window_calibrated_lift_vs_normal: Some(2.18),
            positive_window_gap_vs_normal: Some(0.33),
            in_crisis_raw_lift_vs_normal: Some(2.36),
            in_crisis_calibrated_lift_vs_normal: Some(2.36),
            post_crisis_cooldown_calibrated_lift_vs_normal: Some(1.25),
            post_crisis_cooldown_gap_vs_normal: Some(0.07),
            max_non_normal_calibrated_lift_vs_normal: Some(2.36),
            max_non_normal_threshold_hit_rate: Some(0.0),
            diagnosis: "separated_but_below_runtime_floor".to_string(),
        }],
        runtime_thresholds: Some(RuntimeThresholdDiagnosticsWire {
            prepare_p60d: 0.65,
            hedge_p20d: 0.07,
            defend_p5d: 0.03,
            severe_now_p20d: 0.27,
            elevated_weeks_p60d: 0.20,
            external_prepare_p20d: 0.05,
            carry_prepare_p60d: 0.08,
            downgrade_prepare_p60d: 0.075,
            downgrade_hedge_p20d: 0.053,
            downgrade_defend_p5d: 0.02,
            history_runtime_policy_version: "runtime_history_test".to_string(),
        }),
        points_at_or_above_prepare_p60d: Some(0),
        points_at_or_above_hedge_p20d: Some(14),
        points_at_or_above_defend_p5d: Some(6),
        note: "test".to_string(),
    };
    let candidate = ReleaseRuntimeReviewDiagnostics {
        release_id: "candidate".to_string(),
        history_point_count: 120,
        latest_probability_snapshot: None,
        posture_distribution: Vec::new(),
        time_bucket_distribution: Vec::new(),
        posture_trigger_distribution: Vec::new(),
        posture_blocker_distribution: Vec::new(),
        regime_probability_summaries: Vec::new(),
        regime_separation_summaries: vec![ReleaseRuntimeSeparationSummary {
            horizon_days: 60,
            early_warning_regime: "pre_warning_buffer".to_string(),
            normal_avg_probability: 0.24,
            pre_warning_buffer_avg_probability: 0.58,
            positive_window_avg_probability: 0.64,
            in_crisis_avg_probability: 0.69,
            post_crisis_cooldown_avg_probability: 0.30,
            early_warning_raw_lift_vs_normal: Some(2.48),
            early_warning_calibrated_lift_vs_normal: Some(2.42),
            early_warning_gap_retention: Some(0.88),
            positive_window_calibrated_lift_vs_normal: Some(2.67),
            positive_window_gap_vs_normal: Some(0.40),
            in_crisis_raw_lift_vs_normal: Some(2.88),
            in_crisis_calibrated_lift_vs_normal: Some(2.88),
            post_crisis_cooldown_calibrated_lift_vs_normal: Some(1.25),
            post_crisis_cooldown_gap_vs_normal: Some(0.06),
            max_non_normal_calibrated_lift_vs_normal: Some(2.88),
            max_non_normal_threshold_hit_rate: Some(0.12),
            diagnosis: "usable_early_warning_separation".to_string(),
        }],
        runtime_thresholds: Some(RuntimeThresholdDiagnosticsWire {
            prepare_p60d: 0.45,
            hedge_p20d: 0.07,
            defend_p5d: 0.03,
            severe_now_p20d: 0.27,
            elevated_weeks_p60d: 0.20,
            external_prepare_p20d: 0.05,
            carry_prepare_p60d: 0.08,
            downgrade_prepare_p60d: 0.075,
            downgrade_hedge_p20d: 0.053,
            downgrade_defend_p5d: 0.02,
            history_runtime_policy_version: "runtime_history_test".to_string(),
        }),
        points_at_or_above_prepare_p60d: Some(9),
        points_at_or_above_hedge_p20d: Some(16),
        points_at_or_above_defend_p5d: Some(6),
        note: "test".to_string(),
    };

    let rows = build_release_review_runtime_separation_comparisons(&baseline, &candidate);

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].horizon_days, 60);
    assert_eq!(
        rows[0].baseline_diagnosis,
        "separated_but_below_runtime_floor"
    );
    assert_eq!(
        rows[0].candidate_diagnosis,
        "usable_early_warning_separation"
    );
    assert_eq!(rows[0].baseline_threshold, Some(0.65));
    assert_eq!(rows[0].candidate_threshold, Some(0.45));
    assert_eq!(rows[0].baseline_early_warning_avg_probability, Some(0.52));
    assert_eq!(rows[0].candidate_early_warning_avg_probability, Some(0.58));
    assert_eq!(rows[0].baseline_floor_gap, Some(-0.13));
    assert_eq!(rows[0].candidate_floor_gap, Some(0.13));
    assert_eq!(rows[0].baseline_threshold_hit_rate, Some(0.0));
    assert_eq!(rows[0].candidate_threshold_hit_rate, Some(0.12));
}

#[test]
fn release_review_runtime_separation_takeaways_explain_floor_gap() {
    let rows = vec![ReleaseReviewRuntimeSeparationComparison {
        horizon_days: 60,
        baseline_diagnosis: "usable_early_warning_separation".to_string(),
        candidate_diagnosis: "separated_but_below_runtime_floor".to_string(),
        baseline_threshold: Some(0.45),
        candidate_threshold: Some(0.65),
        baseline_early_warning_regime: "pre_warning_buffer".to_string(),
        candidate_early_warning_regime: "pre_warning_buffer".to_string(),
        baseline_early_warning_avg_probability: Some(0.58),
        candidate_early_warning_avg_probability: Some(0.52),
        baseline_normal_avg_probability: Some(0.24),
        candidate_normal_avg_probability: Some(0.28),
        baseline_early_warning_gap_vs_normal: Some(0.34),
        candidate_early_warning_gap_vs_normal: Some(0.24),
        baseline_floor_gap: Some(0.13),
        candidate_floor_gap: Some(-0.13),
        baseline_early_warning_lift_vs_normal: Some(2.42),
        candidate_early_warning_lift_vs_normal: Some(1.86),
        baseline_threshold_hit_rate: Some(0.12),
        candidate_threshold_hit_rate: Some(0.0),
    }];

    let takeaways = release_review_runtime_separation_takeaways(&rows);

    assert_eq!(takeaways.len(), 1);
    assert!(takeaways[0].contains("60d"));
    assert!(takeaways[0].contains("runtime floor"));
    assert!(takeaways[0].contains("阈值 / runtime policy 瓶颈"));
}

#[test]
fn release_review_structured_signal_counts_accept_probability_plateau_clause_for_formal_main() {
    let crisis_start = NaiveDate::from_ymd_opt(2023, 3, 10).unwrap();
    let plateau_date = NaiveDate::from_ymd_opt(2023, 2, 1).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_dates(
        "scenario_probability_plateau",
        "Probability Plateau",
        Some(plateau_date),
        Some(plateau_date),
        Some(56),
        Some(56),
        0,
    )];
    let history = vec![
        runtime_history_point_with_state(
            plateau_date,
            44.4,
            0.03,
            0.905,
            0.892,
            DecisionPosture::Prepare,
            TimeToRiskBucket::Months,
            50.2,
            &["prepare_probability_plateau"],
        ),
        runtime_history_point_with_state(
            crisis_start,
            62.0,
            0.05,
            0.35,
            0.52,
            DecisionPosture::Hedge,
            TimeToRiskBucket::Weeks,
            52.0,
            &["hedge_p20d_context"],
        ),
    ];
    let method = formal_main_audit_method_wire();

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 1);
    assert_eq!(runtime_floor_hit_count, 1);
}

#[test]
fn release_review_structured_signal_counts_accept_relaxed_probability_plateau_clause() {
    let plateau_date = NaiveDate::from_ymd_opt(2023, 2, 1).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_dates(
        "scenario_probability_plateau_relaxed",
        "Relaxed Probability Plateau",
        Some(plateau_date),
        Some(plateau_date),
        Some(74),
        Some(74),
        0,
    )];
    let history = vec![runtime_history_point_with_state(
        plateau_date,
        44.4,
        0.03,
        0.50,
        0.67,
        DecisionPosture::Prepare,
        TimeToRiskBucket::Months,
        40.7,
        &["prepare_probability_plateau"],
    )];
    let mut method = formal_main_audit_method_wire();
    method.runtime_thresholds = Some(RuntimeThresholdDiagnosticsWire {
        prepare_p60d: 0.568,
        hedge_p20d: 0.282,
        defend_p5d: 0.05,
        severe_now_p20d: 0.564,
        elevated_weeks_p60d: 0.909,
        external_prepare_p20d: 0.197,
        carry_prepare_p60d: 0.454,
        downgrade_prepare_p60d: 0.426,
        downgrade_hedge_p20d: 0.212,
        downgrade_defend_p5d: 0.034,
        history_runtime_policy_version: "runtime_history_test".to_string(),
    });

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 1);
    assert_eq!(runtime_floor_hit_count, 1);
}

#[test]
fn release_review_structured_signal_counts_accept_weeks_trigger_dominant_clause() {
    let plateau_date = NaiveDate::from_ymd_opt(2000, 1, 28).unwrap();
    let crisis_start = NaiveDate::from_ymd_opt(2000, 3, 15).unwrap();
    let crisis_end = NaiveDate::from_ymd_opt(2000, 3, 25).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_window(
        "scenario_weeks_trigger_dominant",
        "Weeks Trigger Dominant",
        crisis_start,
        crisis_end,
        Some(plateau_date),
        Some(plateau_date),
        Some(47),
        Some(47),
        0,
    )];
    let history = vec![runtime_history_point_with_state(
        plateau_date,
        53.1,
        0.01,
        0.564,
        0.315,
        DecisionPosture::Normal,
        TimeToRiskBucket::Weeks,
        36.1,
        &[],
    )];
    let mut method = formal_main_audit_method_wire();
    method.runtime_thresholds = Some(RuntimeThresholdDiagnosticsWire {
        prepare_p60d: 0.568,
        hedge_p20d: 0.282,
        defend_p5d: 0.05,
        severe_now_p20d: 0.564,
        elevated_weeks_p60d: 0.909,
        external_prepare_p20d: 0.197,
        carry_prepare_p60d: 0.454,
        downgrade_prepare_p60d: 0.426,
        downgrade_hedge_p20d: 0.212,
        downgrade_defend_p5d: 0.034,
        history_runtime_policy_version: "runtime_history_test".to_string(),
    });

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 1);
    assert_eq!(runtime_floor_hit_count, 1);
}

#[test]
fn release_review_structured_signal_counts_accept_history_hysteresis_months_clause() {
    let plateau_date = NaiveDate::from_ymd_opt(1990, 7, 17).unwrap();
    let crisis_start = NaiveDate::from_ymd_opt(1990, 9, 10).unwrap();
    let crisis_end = NaiveDate::from_ymd_opt(1990, 9, 20).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_window(
        "scenario_history_hysteresis_months",
        "History Hysteresis Months",
        crisis_start,
        crisis_end,
        Some(plateau_date),
        Some(plateau_date),
        Some(55),
        Some(55),
        0,
    )];
    let history = vec![runtime_history_point_with_state(
        plateau_date,
        43.9,
        0.01,
        0.37,
        0.658,
        DecisionPosture::Prepare,
        TimeToRiskBucket::Months,
        37.0,
        &["prepare_history_hysteresis", "prepare_probability_plateau"],
    )];
    let method = formal_main_audit_method_wire();

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 1);
    assert_eq!(runtime_floor_hit_count, 1);
}

#[test]
fn release_review_structured_signal_counts_accept_history_hysteresis_months_structural_carry_clause(
) {
    let plateau_date = NaiveDate::from_ymd_opt(1990, 7, 27).unwrap();
    let crisis_start = NaiveDate::from_ymd_opt(1990, 9, 10).unwrap();
    let crisis_end = NaiveDate::from_ymd_opt(1990, 9, 20).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_window(
        "scenario_history_hysteresis_months_structural_carry",
        "History Hysteresis Months Structural Carry",
        crisis_start,
        crisis_end,
        Some(plateau_date),
        Some(plateau_date),
        Some(45),
        Some(45),
        0,
    )];
    let history = vec![runtime_history_point_with_state(
        plateau_date,
        44.6,
        0.02,
        0.322,
        0.85,
        DecisionPosture::Prepare,
        TimeToRiskBucket::Months,
        30.2,
        &["prepare_history_hysteresis"],
    )];
    let method = formal_main_audit_method_wire();

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 1);
    assert_eq!(runtime_floor_hit_count, 1);
}

#[test]
fn release_review_structured_signal_counts_require_confirmation_for_saturated_weeks_plateau_hysteresis(
) {
    let plateau_date = NaiveDate::from_ymd_opt(2022, 12, 8).unwrap();
    let crisis_start = NaiveDate::from_ymd_opt(2023, 3, 8).unwrap();
    let crisis_end = NaiveDate::from_ymd_opt(2023, 3, 18).unwrap();
    let backtests = vec![synthetic_backtest_summary_with_window(
        "scenario_prepare_weeks_plateau_hysteresis",
        "Prepare Weeks Plateau Hysteresis",
        crisis_start,
        crisis_end,
        Some(plateau_date),
        Some(plateau_date),
        Some(92),
        Some(92),
        0,
    )];
    let history = vec![runtime_history_point_with_state(
        plateau_date,
        51.8,
        0.02,
        0.456,
        0.93,
        DecisionPosture::Prepare,
        TimeToRiskBucket::Weeks,
        33.4,
        &["prepare_probability_plateau", "prepare_history_hysteresis"],
    )];
    let method = formal_main_audit_method_wire();

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &history, &method);

    assert_eq!(strict_actionable_point_count, 0);
    assert_eq!(runtime_floor_hit_count, 1);

    let confirmed_history = vec![runtime_history_point_with_state(
        plateau_date,
        51.8,
        0.02,
        0.456,
        0.93,
        DecisionPosture::Prepare,
        TimeToRiskBucket::Weeks,
        48.0,
        &["prepare_probability_plateau", "prepare_history_hysteresis"],
    )];

    let (strict_actionable_point_count, runtime_floor_hit_count) =
        release_review_structured_signal_counts(&backtests, &confirmed_history, &method);

    assert_eq!(strict_actionable_point_count, 1);
    assert_eq!(runtime_floor_hit_count, 1);
}
