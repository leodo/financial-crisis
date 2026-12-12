use super::*;

#[test]
fn actionability_summary_distinguishes_advance_late_and_missed_scenarios() {
    let build_row =
        |scenario_id: &str, as_of_date: (i32, u32, u32), lead_days: i64, predicted: bool| {
            let action_label = 1_u8;
            let mut features = BTreeMap::new();
            if predicted {
                features.insert("predicted".to_string(), 1.0);
            }
            ProbabilityTrainingRow {
                as_of_date: NaiveDate::from_ymd_opt(as_of_date.0, as_of_date.1, as_of_date.2)
                    .unwrap(),
                market_scope: "financial_system".to_string(),
                release_id: None,
                probability_mode: Some("formal_bundle_v1".to_string()),
                freshness_status: Some("a".to_string()),
                time_to_risk_bucket: Some("weeks".to_string()),
                split_name: Some("evaluation".to_string()),
                features,
                primary_scenario_id: Some(scenario_id.to_string()),
                scenario_family: Some("systemic_credit_banking_crisis".to_string()),
                scenario_training_role: None,
                days_to_primary_crisis_start: Some(lead_days),
                primary_scenario_supports_5d: true,
                primary_scenario_supports_20d: true,
                primary_scenario_supports_60d: true,
                label_5d: 0,
                label_20d: 0,
                label_60d: 0,
                regime_5d: ProbabilityTrainingRegime::Normal,
                regime_20d: if lead_days > 0 {
                    ProbabilityTrainingRegime::PositiveWindow
                } else {
                    ProbabilityTrainingRegime::InCrisis
                },
                regime_60d: ProbabilityTrainingRegime::Normal,
                action_label_5d: 0,
                action_label_20d: action_label,
                action_label_60d: 0,
                prepare_episode_label: 0,
                hedge_episode_label: u8::from(lead_days > 0),
                defend_episode_label: 0,
                primary_action_level: (lead_days > 0).then_some("hedge".to_string()),
                action_episode_id: Some(format!("{scenario_id}:hedge")),
                action_episode_phase: if lead_days > 0 {
                    "primary".to_string()
                } else {
                    "late_validation".to_string()
                },
                protected_action_window: false,
            }
        };

    let false_positive_row = ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2024, 1, 10).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("normal".to_string()),
        split_name: Some("evaluation".to_string()),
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

    let rows = vec![
        build_row("scenario_a", (2007, 8, 20), 10, true),
        build_row("scenario_a", (2007, 9, 5), -2, true),
        build_row("scenario_b", (2020, 2, 20), 8, false),
        build_row("scenario_b", (2020, 3, 18), -3, true),
        build_row("scenario_c", (2011, 7, 20), 6, false),
        build_row("scenario_c", (2011, 8, 10), -1, false),
        false_positive_row,
    ];
    let probabilities = vec![0.82, 0.61, 0.12, 0.42, 0.18, 0.07, 0.77];

    let summary = evaluate_actionability_summary(&probabilities, &rows, 20, 0.3);

    assert_eq!(summary.predicted_positive_count, 4);
    assert_eq!(summary.actual_positive_count, 3);
    assert_eq!(summary.pre_start_positive_count, 3);
    assert_eq!(summary.post_start_positive_count, 3);
    assert_eq!(summary.pre_start_hit_count, 1);
    assert_eq!(summary.post_start_hit_count, 2);
    assert_eq!(summary.false_positive_count, 1);
    assert_eq!(summary.scenario_count, 3);
    assert_eq!(summary.advance_warning_scenario_count, 1);
    assert_eq!(summary.late_confirmation_scenario_count, 1);
    assert_eq!(summary.missed_scenario_count, 1);
    assert_eq!(summary.precision_at_threshold, Some(0.75));
    assert_eq!(
        summary.pre_start_recall_at_threshold,
        Some(round3(1.0 / 3.0))
    );
    assert_eq!(
        summary.post_start_recall_at_threshold,
        Some(round3(2.0 / 3.0))
    );
    assert_eq!(summary.advance_warning_rate, Some(round3(1.0 / 3.0)));
    assert_eq!(summary.late_confirmation_rate, Some(round3(1.0 / 3.0)));
    assert_eq!(summary.missed_rate, Some(round3(1.0 / 3.0)));
}

#[test]
fn actionability_threshold_selection_avoids_zero_hit_fixed_cutoff() {
    let build_row = |scenario_id: &str, lead_days: i64| ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 3, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("evaluation".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some(scenario_id.to_string()),
        scenario_family: Some("systemic_credit_banking_crisis".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: Some(lead_days),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d: 0,
        label_60d: 0,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d: ProbabilityTrainingRegime::PreWarningBuffer,
        regime_60d: ProbabilityTrainingRegime::Normal,
        action_label_5d: 0,
        action_label_20d: 1,
        action_label_60d: 0,
        prepare_episode_label: 0,
        hedge_episode_label: u8::from(lead_days > 0),
        defend_episode_label: 0,
        primary_action_level: (lead_days > 0).then_some("hedge".to_string()),
        action_episode_id: Some(format!("{scenario_id}:hedge")),
        action_episode_phase: if lead_days > 0 {
            "primary".to_string()
        } else {
            "late_validation".to_string()
        },
        protected_action_window: false,
    };
    let rows = vec![
        build_row("scenario_a", 8),
        build_row("scenario_a", -2),
        build_row("scenario_b", 10),
        build_row("scenario_b", -1),
    ];
    let probabilities = vec![0.24, 0.18, 0.22, 0.07];

    let threshold = select_actionability_decision_threshold(&probabilities, &rows, 20);
    let summary = evaluate_actionability_summary(&probabilities, &rows, 20, threshold);

    assert!(threshold < 0.3);
    assert!(summary.predicted_positive_count > 0);
    assert!(summary.advance_warning_scenario_count + summary.late_confirmation_scenario_count > 0);
}

#[test]
fn actionability_threshold_selection_raises_cutoff_when_low_threshold_is_overbroad() {
    let build_positive_row = |scenario_id: &str, lead_days: i64| ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 3, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("calibration".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some(scenario_id.to_string()),
        scenario_family: Some("systemic_credit_banking_crisis".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: Some(lead_days),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d: 0,
        label_60d: 0,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d: ProbabilityTrainingRegime::PreWarningBuffer,
        regime_60d: ProbabilityTrainingRegime::Normal,
        action_label_5d: 0,
        action_label_20d: 1,
        action_label_60d: 0,
        prepare_episode_label: 0,
        hedge_episode_label: u8::from(lead_days > 0),
        defend_episode_label: 0,
        primary_action_level: (lead_days > 0).then_some("hedge".to_string()),
        action_episode_id: Some(format!("{scenario_id}:hedge")),
        action_episode_phase: if lead_days > 0 {
            "primary".to_string()
        } else {
            "late_validation".to_string()
        },
        protected_action_window: false,
    };
    let build_false_positive_row = |day: u32| ProbabilityTrainingRow {
        as_of_date: if day <= 30 {
            NaiveDate::from_ymd_opt(2020, 4, day).unwrap()
        } else {
            NaiveDate::from_ymd_opt(2020, 5, day - 30).unwrap()
        },
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("normal".to_string()),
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

    let mut rows = vec![
        build_positive_row("scenario_a", 8),
        build_positive_row("scenario_b", 10),
    ];
    rows.extend((1..=20).map(build_false_positive_row));

    let mut probabilities = vec![0.82, 0.18];
    probabilities.extend(std::iter::repeat_n(0.18, 20));

    let threshold = select_actionability_decision_threshold(&probabilities, &rows, 20);
    let summary = evaluate_actionability_summary(&probabilities, &rows, 20, threshold);

    assert!(threshold > 0.18);
    assert_eq!(summary.false_positive_count, 0);
    assert_eq!(summary.advance_warning_scenario_count, 1);
}

#[test]
fn actionability_threshold_selection_allows_sparse_episode_cutoff_above_60pct() {
    let build_positive_row = |scenario_id: &str, lead_days: i64| ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 3, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("calibration".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some(scenario_id.to_string()),
        scenario_family: Some("systemic_credit_banking_crisis".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: Some(lead_days),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d: 0,
        label_60d: 0,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d: ProbabilityTrainingRegime::PreWarningBuffer,
        regime_60d: ProbabilityTrainingRegime::Normal,
        action_label_5d: 0,
        action_label_20d: 1,
        action_label_60d: 0,
        prepare_episode_label: 0,
        hedge_episode_label: 1,
        defend_episode_label: 0,
        primary_action_level: Some("hedge".to_string()),
        action_episode_id: Some(format!("{scenario_id}:hedge")),
        action_episode_phase: "primary".to_string(),
        protected_action_window: false,
    };
    let build_false_positive_row = |day: u32| ProbabilityTrainingRow {
        as_of_date: if day <= 30 {
            NaiveDate::from_ymd_opt(2020, 4, day).unwrap()
        } else {
            NaiveDate::from_ymd_opt(2020, 5, day - 30).unwrap()
        },
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("normal".to_string()),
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

    let mut rows = vec![
        build_positive_row("scenario_a", 8),
        build_positive_row("scenario_b", 10),
    ];
    rows.extend((1..=20).map(build_false_positive_row));

    let mut probabilities = vec![0.92, 0.89];
    probabilities.extend(std::iter::repeat_n(0.70, 20));

    let threshold = select_actionability_decision_threshold(&probabilities, &rows, 20);
    let summary = evaluate_actionability_summary(&probabilities, &rows, 20, threshold);

    assert!(threshold > 0.60);
    assert_eq!(summary.predicted_positive_count, 2);
    assert_eq!(summary.false_positive_count, 0);
    assert_eq!(summary.advance_warning_scenario_count, 2);
}

#[test]
fn actionability_threshold_selection_falls_back_to_precision_when_no_cutoff_passes_gate() {
    let build_positive_row = |scenario_id: &str| ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 3, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("calibration".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some(scenario_id.to_string()),
        scenario_family: Some("systemic_credit_banking_crisis".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: Some(8),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d: 0,
        label_60d: 0,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d: ProbabilityTrainingRegime::PreWarningBuffer,
        regime_60d: ProbabilityTrainingRegime::Normal,
        action_label_5d: 0,
        action_label_20d: 1,
        action_label_60d: 0,
        prepare_episode_label: 0,
        hedge_episode_label: 1,
        defend_episode_label: 0,
        primary_action_level: Some("hedge".to_string()),
        action_episode_id: Some(format!("{scenario_id}:hedge")),
        action_episode_phase: "primary".to_string(),
        protected_action_window: false,
    };
    let build_false_positive_row = |day: u32| ProbabilityTrainingRow {
        as_of_date: if day <= 30 {
            NaiveDate::from_ymd_opt(2020, 4, day).unwrap()
        } else {
            NaiveDate::from_ymd_opt(2020, 5, day - 30).unwrap()
        },
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("normal".to_string()),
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

    let mut rows = vec![
        build_positive_row("scenario_a"),
        build_positive_row("scenario_b"),
    ];
    rows.extend((1..=40).map(build_false_positive_row));

    let mut probabilities = vec![0.92, 0.20];
    probabilities.extend(std::iter::repeat_n(0.20, 20));
    probabilities.extend(std::iter::repeat_n(0.10, 20));

    let threshold = select_actionability_decision_threshold(&probabilities, &rows, 20);
    let summary = evaluate_actionability_summary(&probabilities, &rows, 20, threshold);

    assert!(threshold > 0.20);
    assert_eq!(summary.predicted_positive_count, 1);
    assert_eq!(summary.false_positive_count, 0);
    assert_eq!(summary.advance_warning_scenario_count, 1);
}

#[test]
fn actionability_threshold_selection_floors_prepare_cutoff_at_30pct() {
    let build_row = |scenario_id: Option<&str>, prepare_episode_label: u8| ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 3, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("calibration".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: scenario_id.map(str::to_string),
        scenario_family: scenario_id.map(|_| "systemic_credit_banking_crisis".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: scenario_id.map(|_| 45),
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
        action_label_60d: prepare_episode_label,
        prepare_episode_label,
        hedge_episode_label: 0,
        defend_episode_label: 0,
        primary_action_level: (prepare_episode_label > 0).then_some("prepare".to_string()),
        action_episode_id: scenario_id.map(|scenario| format!("{scenario}:prepare")),
        action_episode_phase: if prepare_episode_label > 0 {
            "primary".to_string()
        } else {
            "outside".to_string()
        },
        protected_action_window: false,
    };

    let mut rows = vec![
        build_row(Some("scenario_a"), 1),
        build_row(Some("scenario_b"), 1),
    ];
    rows.extend((0..20).map(|_| build_row(None, 0)));

    let mut probabilities = vec![0.12, 0.11];
    probabilities.extend(std::iter::repeat_n(0.10, 20));

    let threshold = select_actionability_decision_threshold(&probabilities, &rows, 60);

    assert_eq!(threshold, 0.30);
}

#[test]
fn actionability_feature_gate_keeps_fast_triggers_out_of_slow_structural_context() {
    let feature_names = vec![
        "overall_score".to_string(),
        "structural_score".to_string(),
        "trigger_score".to_string(),
        "external_dimension_score".to_string(),
        "us_vix_level".to_string(),
        "us_vix_change_20d".to_string(),
        "us_baa_10y_spread_change_20d".to_string(),
        "us_real_gdp_growth_level".to_string(),
        "us_recession_indicator".to_string(),
        "us_federal_debt_gdp_level".to_string(),
        "us_federal_deficit_gdp_level".to_string(),
        "us_household_debt_service_level".to_string(),
        "us_usdjpy_level".to_string(),
        "us_usdjpy_change_20d".to_string(),
        "interaction__structural_score__trigger_score".to_string(),
        "interaction__trigger_score__us_vix_level".to_string(),
        "interaction__trigger_score__us_usdjpy_change_20d".to_string(),
        "interaction__external_dimension_score__us_usdjpy_level".to_string(),
        "tail_pos__structural_score__52".to_string(),
        "tail_pos__trigger_score__50".to_string(),
        "tail_abs_pos__us_usdjpy_change_20d__4".to_string(),
        "family_proxy__macro_fiscal_fragility".to_string(),
        "family_proxy__banking_fragility".to_string(),
        "family_context__macro_fiscal_fragility__structural_score".to_string(),
        "family_context__macro_fiscal_fragility__trigger_score".to_string(),
        "family_context__systemic_credit__structural_score".to_string(),
        "family_context__systemic_credit__trigger_score".to_string(),
        "family_context__rate_shock__external_dimension_score".to_string(),
    ];

    let gated = crate::actionability::actionability_feature_names(&feature_names);

    assert!(gated.contains(&"us_vix_change_20d".to_string()));
    assert!(gated.contains(&"us_baa_10y_spread_change_20d".to_string()));
    assert!(gated.contains(&"us_usdjpy_change_20d".to_string()));
    assert!(gated.contains(&"interaction__trigger_score__us_vix_level".to_string()));
    assert!(gated.contains(&"interaction__trigger_score__us_usdjpy_change_20d".to_string()));
    assert!(gated.contains(&"tail_pos__trigger_score__50".to_string()));
    assert!(gated.contains(&"tail_abs_pos__us_usdjpy_change_20d__4".to_string()));
    assert!(gated.contains(&"family_context__systemic_credit__trigger_score".to_string()));
    assert!(gated.contains(&"family_context__rate_shock__external_dimension_score".to_string()));

    assert!(!gated.contains(&"overall_score".to_string()));
    assert!(!gated.contains(&"structural_score".to_string()));
    assert!(!gated.contains(&"trigger_score".to_string()));
    assert!(!gated.contains(&"external_dimension_score".to_string()));
    assert!(!gated.contains(&"us_vix_level".to_string()));
    assert!(!gated.contains(&"us_curve_10y2y_level".to_string()));
    assert!(!gated.contains(&"us_baa_10y_spread_level".to_string()));
    assert!(!gated.contains(&"us_fed_funds_level".to_string()));
    assert!(!gated.contains(&"us_nfci_level".to_string()));
    assert!(!gated.contains(&"us_stlfsi_level".to_string()));
    assert!(!gated.contains(&"us_real_gdp_growth_level".to_string()));
    assert!(!gated.contains(&"us_recession_indicator".to_string()));
    assert!(!gated.contains(&"us_federal_debt_gdp_level".to_string()));
    assert!(!gated.contains(&"us_federal_deficit_gdp_level".to_string()));
    assert!(!gated.contains(&"us_household_debt_service_level".to_string()));
    assert!(!gated.contains(&"us_usdjpy_level".to_string()));
    assert!(!gated.contains(&"interaction__structural_score__trigger_score".to_string()));
    assert!(!gated.contains(&"interaction__external_dimension_score__us_usdjpy_level".to_string()));
    assert!(!gated.contains(&"tail_pos__structural_score__52".to_string()));
    assert!(!gated.contains(&"family_proxy__macro_fiscal_fragility".to_string()));
    assert!(!gated.contains(&"family_proxy__banking_fragility".to_string()));
    assert!(
        !gated.contains(&"family_context__macro_fiscal_fragility__structural_score".to_string())
    );
    assert!(!gated.contains(&"family_context__macro_fiscal_fragility__trigger_score".to_string()));
    assert!(!gated.contains(&"family_context__systemic_credit__structural_score".to_string()));
}

#[test]
fn actionability_training_rows_keep_mandatory_unprotected_level_positive() {
    let row = actionability_episode_row(
        Some("mandatory"),
        false,
        ActionabilityLevel::Prepare,
        "prepare",
    );

    let rows = actionability_level_training_rows(&[row], ActionabilityLevel::Prepare);
    let prepared = &rows[0];

    assert_eq!(
        prepared.label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 60),
        1.0
    );
    assert_eq!(prepared.action_label_60d, 1);
    assert_eq!(prepared.primary_action_level.as_deref(), Some("prepare"));
    assert_eq!(
        prepared.action_episode_id.as_deref(),
        Some("scenario:prepare")
    );
    assert_eq!(prepared.action_episode_phase, "primary");
}

#[test]
fn actionability_training_rows_keep_unprotected_extension_level_positive() {
    let extension_row = actionability_episode_row(
        Some("extension_only"),
        false,
        ActionabilityLevel::Prepare,
        "prepare",
    );

    let rows = actionability_level_training_rows(&[extension_row], ActionabilityLevel::Prepare);
    let prepared = &rows[0];

    assert_eq!(
        prepared.label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 60),
        1.0
    );
    assert_eq!(prepared.action_label_60d, 1);
    assert_eq!(
        prepared.scenario_training_role.as_deref(),
        Some("extension_only")
    );
    assert_eq!(prepared.primary_action_level.as_deref(), Some("prepare"));
    assert_eq!(
        prepared.action_episode_id.as_deref(),
        Some("scenario:prepare")
    );
}

#[test]
fn actionability_training_rows_demote_unsupported_and_protected_level_positives() {
    let candidate_row = actionability_episode_row(
        Some("candidate_optional"),
        false,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    let protected_row = actionability_episode_row(
        Some("mandatory"),
        true,
        ActionabilityLevel::Prepare,
        "prepare",
    );

    let rows = actionability_level_training_rows(
        &[candidate_row, protected_row],
        ActionabilityLevel::Prepare,
    );

    for row in rows {
        assert_eq!(
            row.label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 60),
            0.0
        );
        assert_eq!(row.action_label_60d, 0);
        assert_eq!(row.prepare_episode_label, 0);
        assert_eq!(row.primary_action_level, None);
        assert_eq!(row.action_episode_id, None);
        assert_eq!(row.action_episode_phase, "outside");
    }
}

#[test]
fn actionability_trainability_diagnostic_reports_demoted_protected_positive_pressure() {
    let eligible = actionability_episode_row(
        Some("mandatory"),
        false,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    let mut protected_extension = actionability_episode_row(
        Some("extension_only"),
        true,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    protected_extension.as_of_date = NaiveDate::from_ymd_opt(2023, 3, 2).unwrap();
    let mut protected_mandatory = actionability_episode_row(
        Some("mandatory"),
        true,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    protected_mandatory.as_of_date = NaiveDate::from_ymd_opt(2023, 3, 3).unwrap();

    let diagnostic = actionability_trainability_diagnostic(
        "evaluation",
        ActionabilityLevel::Prepare,
        &[eligible, protected_extension, protected_mandatory],
    );

    assert_eq!(diagnostic.row_count, 3);
    assert_eq!(diagnostic.eligible_positive_rows, 1);
    assert_eq!(diagnostic.eligible_positive_episodes, 1);
    assert_eq!(diagnostic.eligible_positive_scenarios, 1);
    assert_eq!(diagnostic.demoted_protected_positive_rows, 2);
    assert_eq!(diagnostic.demoted_unsupported_positive_rows, 0);
    assert_eq!(
        diagnostic.eligible_positive_scenario_roles,
        vec!["scenario(mandatory)=1".to_string()]
    );
    assert_eq!(
        diagnostic.demoted_protected_positive_scenario_roles,
        vec![
            "scenario(extension_only)=1".to_string(),
            "scenario(mandatory)=1".to_string()
        ]
    );
    assert_eq!(
        diagnostic.demoted_protected_positive_episode_shapes,
        vec![
            "scenario(extension_only)/primary/prepare=1".to_string(),
            "scenario(mandatory)/primary/prepare=1".to_string()
        ]
    );
    assert!(diagnostic
        .demoted_unsupported_positive_scenario_roles
        .is_empty());
    assert!(diagnostic
        .demoted_unsupported_positive_episode_shapes
        .is_empty());
    assert!(diagnostic
        .issues
        .contains(&"insufficient_independent_eligible_episodes:1<4".to_string()));
    assert!(diagnostic
        .issues
        .contains(&"insufficient_eligible_scenario_diversity:1<3".to_string()));
    assert!(diagnostic
        .issues
        .contains(&"protected_positive_rows_dominate:2>1".to_string()));

    let blocking_issues = actionability_trainability_blocking_issues(&diagnostic);
    assert!(blocking_issues
        .iter()
        .any(|issue| issue.starts_with("insufficient_independent_eligible_episodes:")));
    assert!(blocking_issues
        .iter()
        .any(|issue| issue.starts_with("insufficient_eligible_scenario_diversity:")));
    assert!(!blocking_issues
        .iter()
        .any(|issue| issue.starts_with("protected_positive_rows_dominate:")));
}

#[test]
fn mixed_systemic_protected_primary_probe_can_explain_trainability_gap_without_changing_strict_rows(
) {
    let mut eligible = actionability_episode_row(
        Some("mandatory"),
        false,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    eligible.primary_scenario_id = Some("mandatory_credit".to_string());
    eligible.action_episode_id = Some("mandatory_credit:prepare".to_string());

    let mut protected_extension = actionability_episode_row(
        Some("extension_only"),
        true,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    protected_extension.as_of_date = NaiveDate::from_ymd_opt(2023, 3, 2).unwrap();
    protected_extension.primary_scenario_id = Some("funding_stress".to_string());
    protected_extension.scenario_family = Some("mixed_systemic_stress".to_string());
    protected_extension.action_episode_id = Some("funding_stress:prepare".to_string());

    let mut protected_candidate = actionability_episode_row(
        Some("candidate_optional"),
        true,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    protected_candidate.as_of_date = NaiveDate::from_ymd_opt(2023, 3, 3).unwrap();
    protected_candidate.primary_scenario_id = Some("dotcom_unwind".to_string());
    protected_candidate.scenario_family = Some("mixed_systemic_stress".to_string());
    protected_candidate.action_episode_id = Some("dotcom_unwind:prepare".to_string());

    let mut protected_extension_second = actionability_episode_row(
        Some("extension_only"),
        true,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    protected_extension_second.as_of_date = NaiveDate::from_ymd_opt(2023, 3, 4).unwrap();
    protected_extension_second.primary_scenario_id = Some("early_90s_banking".to_string());
    protected_extension_second.scenario_family = Some("mixed_systemic_stress".to_string());
    protected_extension_second.action_episode_id = Some("early_90s_banking:prepare".to_string());

    let rows = vec![
        eligible,
        protected_extension,
        protected_candidate,
        protected_extension_second,
    ];

    let strict = actionability_trainability_diagnostic("train", ActionabilityLevel::Prepare, &rows);
    assert_eq!(strict.eligible_positive_episodes, 1);
    assert_eq!(strict.demoted_protected_positive_rows, 3);
    assert!(actionability_trainability_blocking_issues(&strict)
        .iter()
        .any(|issue| issue.starts_with("insufficient_independent_eligible_episodes:")));

    let probe = actionability_trainability_diagnostic_for_policy(
        "train",
        ActionabilityLevel::Prepare,
        &rows,
        ActionabilityTrainabilityPolicy::MixedSystemicProtectedPrepareV1,
    );

    assert_eq!(probe.eligible_positive_rows, 4);
    assert_eq!(probe.eligible_positive_episodes, 4);
    assert_eq!(probe.eligible_positive_scenarios, 4);
    assert_eq!(probe.demoted_protected_positive_rows, 0);
    assert!(actionability_trainability_blocking_issues(&probe).is_empty());

    let strict_rows = actionability_level_training_rows(&rows, ActionabilityLevel::Prepare);
    assert_eq!(
        strict_rows
            .iter()
            .filter(
                |row| row.label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 60) >= 0.5
            )
            .count(),
        1
    );

    let mut protected_hedge = actionability_episode_row(
        Some("extension_only"),
        true,
        ActionabilityLevel::Hedge,
        "hedge",
    );
    protected_hedge.primary_scenario_id = Some("funding_stress".to_string());
    protected_hedge.scenario_family = Some("mixed_systemic_stress".to_string());
    protected_hedge.action_episode_id = Some("funding_stress:hedge".to_string());

    let hedge_probe = actionability_trainability_diagnostic_for_policy(
        "train",
        ActionabilityLevel::Hedge,
        &[protected_hedge],
        ActionabilityTrainabilityPolicy::MixedSystemicProtectedPrepareV1,
    );
    assert_eq!(hedge_probe.eligible_positive_rows, 0);
    assert_eq!(hedge_probe.demoted_protected_positive_rows, 1);
}

#[test]
fn actionability_training_rows_demote_only_the_current_level() {
    let row = actionability_episode_row(
        Some("candidate_optional"),
        false,
        ActionabilityLevel::Prepare,
        "prepare",
    );

    let rows = actionability_level_training_rows(&[row], ActionabilityLevel::Prepare);
    let demoted = &rows[0];

    assert_eq!(
        demoted.label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 60),
        0.0
    );
    assert_eq!(
        demoted.label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 20),
        1.0
    );
    assert_eq!(demoted.action_label_20d, 1);
    assert_eq!(demoted.hedge_episode_label, 1);
}

#[test]
fn actionability_training_rows_collapse_duplicate_outside_dates() {
    let first = actionability_outside_row("2020-03-18");
    let mut duplicate = actionability_outside_row("2020-03-18");
    duplicate.release_id = Some("aux_duplicate".to_string());

    let rows = actionability_level_training_rows(&[first, duplicate], ActionabilityLevel::Prepare);

    assert_eq!(rows.len(), 1);
    assert_eq!(
        rows[0].as_of_date,
        NaiveDate::from_ymd_opt(2020, 3, 18).unwrap()
    );
    assert_eq!(rows[0].primary_scenario_id, None);
}

#[test]
fn actionability_training_rows_reclassify_in_crisis_outside_as_late_context() {
    let mut row = actionability_outside_row("2020-03-18");
    row.regime_60d = ProbabilityTrainingRegime::InCrisis;

    let rows = actionability_level_training_rows(&[row], ActionabilityLevel::Prepare);
    let prepared = &rows[0];

    assert_eq!(
        prepared.label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 60),
        0.0
    );
    assert_eq!(prepared.prepare_episode_label, 0);
    assert_eq!(
        prepared.action_episode_id.as_deref(),
        Some("regime_context:prepare")
    );
    assert_eq!(prepared.action_episode_phase, "late_validation");
    assert_eq!(
        prepared.action_episode_phase_for_horizon(60),
        crate::ActionEpisodePhase::LateValidation
    );
}

#[test]
fn actionability_training_rows_reclassify_cooldown_outside_as_cooldown_context() {
    let mut row = actionability_outside_row("2020-05-04");
    row.primary_scenario_id = Some("scenario".to_string());
    row.regime_20d = ProbabilityTrainingRegime::PostCrisisCooldown;

    let rows = actionability_level_training_rows(&[row], ActionabilityLevel::Hedge);
    let hedged = &rows[0];

    assert_eq!(
        hedged.label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 20),
        0.0
    );
    assert_eq!(hedged.hedge_episode_label, 0);
    assert_eq!(hedged.action_episode_id.as_deref(), Some("scenario:hedge"));
    assert_eq!(hedged.action_episode_phase, "cooldown");
    assert_eq!(
        hedged.action_episode_phase_for_horizon(20),
        crate::ActionEpisodePhase::Cooldown
    );
}

#[test]
fn actionability_training_rows_keep_regime_context_over_same_date_normal_duplicate() {
    let ordinary = actionability_outside_row("2020-03-18");
    let mut in_crisis = actionability_outside_row("2020-03-18");
    in_crisis.regime_60d = ProbabilityTrainingRegime::InCrisis;

    let rows =
        actionability_level_training_rows(&[ordinary, in_crisis], ActionabilityLevel::Prepare);

    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].action_episode_phase, "late_validation");
    assert_eq!(
        rows[0].action_episode_phase_for_horizon(60),
        crate::ActionEpisodePhase::LateValidation
    );
}

#[test]
fn actionability_training_rows_keep_positive_over_same_date_outside_duplicate() {
    let positive = actionability_episode_row(
        Some("mandatory"),
        false,
        ActionabilityLevel::Prepare,
        "prepare",
    );
    let outside = actionability_outside_row("2023-03-01");

    let rows = actionability_level_training_rows(&[outside, positive], ActionabilityLevel::Prepare);

    assert_eq!(rows.len(), 1);
    assert_eq!(
        rows[0].label_for_horizon(ProbabilityTargetLabelMode::ActionEpisode, 60),
        1.0
    );
    assert_eq!(rows[0].primary_scenario_id.as_deref(), Some("scenario"));
    assert_eq!(rows[0].primary_action_level.as_deref(), Some("prepare"));
}

#[test]
fn runtime_fused_actionability_suppresses_raw_high_probability_without_context_support() {
    let rows = vec![actionability_outside_row("2024-01-10")];
    let probabilities = vec![0.90];
    let horizons = constant_horizons(0.01);

    let fused_scores = actionability_runtime_fused_scores(
        &probabilities,
        &rows,
        ActionabilityLevel::Hedge,
        0.30,
        &horizons,
    );
    let summary = evaluate_runtime_fused_actionability_summary(
        &probabilities,
        &rows,
        ActionabilityLevel::Hedge,
        20,
        0.30,
        &horizons,
    );

    assert_eq!(fused_scores, vec![0.0]);
    assert_eq!(summary.predicted_positive_count, 0);
}

#[test]
fn runtime_fused_actionability_keeps_supported_primary_action_window() {
    let mut row =
        actionability_episode_row(Some("mandatory"), false, ActionabilityLevel::Hedge, "hedge");
    row.features = runtime_supported_features();
    let rows = vec![row];
    let probabilities = vec![0.90];
    let horizons = constant_horizons(0.40);

    let summary = evaluate_runtime_fused_actionability_summary(
        &probabilities,
        &rows,
        ActionabilityLevel::Hedge,
        20,
        0.30,
        &horizons,
    );

    assert_eq!(summary.predicted_positive_count, 1);
    assert_eq!(summary.pre_start_hit_count, 1);
    assert_eq!(summary.advance_warning_scenario_count, 1);
    assert_eq!(summary.false_positive_count, 0);
}

#[test]
fn runtime_fused_actionability_selects_fused_threshold_instead_of_noise_floor() {
    let mut positive =
        actionability_episode_row(Some("mandatory"), false, ActionabilityLevel::Hedge, "hedge");
    positive.features = runtime_supported_features();

    let mut weak_context = actionability_outside_row("2024-01-10");
    weak_context.features = BTreeMap::from([
        ("structural_score".to_string(), 0.46),
        ("trigger_score".to_string(), 0.43),
        ("external_dimension_score".to_string(), 0.45),
    ]);

    let rows = vec![positive, weak_context];
    let probabilities = vec![0.90, 0.40];
    let horizons = constant_horizons(0.40);

    let summary = evaluate_runtime_fused_actionability_summary(
        &probabilities,
        &rows,
        ActionabilityLevel::Hedge,
        20,
        0.30,
        &horizons,
    );

    assert!(summary.threshold >= 0.05);
    assert_eq!(summary.predicted_positive_count, 1);
    assert_eq!(summary.pre_start_hit_count, 1);
    assert_eq!(summary.false_positive_count, 0);
}

#[test]
fn runtime_fused_actionability_tracks_supported_late_row_as_late_not_advance() {
    let mut row =
        actionability_episode_row(Some("mandatory"), false, ActionabilityLevel::Hedge, "hedge");
    row.features = runtime_supported_features();
    row.days_to_primary_crisis_start = Some(-2);
    row.hedge_episode_label = 0;
    row.action_label_20d = 0;
    row.primary_action_level = None;
    row.action_episode_phase = "late_validation".to_string();
    let rows = vec![row];
    let probabilities = vec![0.90];
    let horizons = constant_horizons(0.40);

    let summary = evaluate_runtime_fused_actionability_summary(
        &probabilities,
        &rows,
        ActionabilityLevel::Hedge,
        20,
        0.30,
        &horizons,
    );

    assert_eq!(summary.predicted_positive_count, 1);
    assert_eq!(summary.pre_start_hit_count, 0);
    assert_eq!(summary.post_start_hit_count, 1);
    assert_eq!(summary.advance_warning_scenario_count, 0);
    assert_eq!(summary.late_confirmation_scenario_count, 1);
}

#[test]
fn actionability_bundle_quality_gate_rejects_overbroad_low_precision_levels() {
    let bundle = ActionabilityBundle {
        model_version: "actionability_bundle_test".to_string(),
        calibration_version: "actionability_platt_test".to_string(),
        fusion_policy_version: "fusion_policy_test".to_string(),
        note: "test".to_string(),
        levels: vec![ActionabilityLevelBundle {
            level: ActionabilityLevel::Prepare,
            proxy_horizon_days: 60,
            target_label_mode: "action_window".to_string(),
            decision_threshold: 0.001,
            raw_model: LogisticProbabilityModel {
                intercept: 0.0,
                feature_transform: PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1.to_string(),
                feature_stats: Vec::new(),
                coefficients: Vec::new(),
            },
            calibration: None,
            evaluation: HorizonEvaluationSummary {
                sample_count: 2269,
                positive_rate: 0.033,
                brier_score: 0.0,
                log_loss: 0.0,
                ece: 0.0,
                precision_at_30pct: None,
                recall_at_30pct: None,
                regime_separation: None,
                role_regime_separation_summaries: Vec::new(),
                actionability: Some(ActionabilityEvaluationSummary {
                    threshold: 0.001,
                    predicted_positive_count: 1751,
                    actual_positive_count: 77,
                    advance_warning_scenario_count: 1,
                    precision_at_threshold: Some(0.038),
                    ..Default::default()
                }),
            },
        }],
    };

    let regressions = actionability_bundle_quality_regressions(&bundle);

    assert!(!regressions.is_empty());
    assert!(regressions
        .iter()
        .any(|item| item.contains("precision") || item.contains("predicted positives")));
    assert!(regressions
        .iter()
        .any(|item| item.contains("decision threshold")));
}

fn runtime_supported_features() -> BTreeMap<String, f64> {
    BTreeMap::from([
        ("structural_score".to_string(), 0.62),
        ("trigger_score".to_string(), 0.60),
        ("external_dimension_score".to_string(), 0.60),
    ])
}

fn constant_horizons(probability: f64) -> Vec<ProbabilityHorizonBundle> {
    [5_u32, 20_u32, 60_u32]
        .into_iter()
        .map(|horizon_days| constant_horizon(horizon_days, probability))
        .collect()
}

fn constant_horizon(horizon_days: u32, probability: f64) -> ProbabilityHorizonBundle {
    ProbabilityHorizonBundle {
        horizon_days,
        decision_threshold: Some(0.05),
        threshold_diagnostics: None,
        raw_model: LogisticProbabilityModel {
            intercept: logit(probability),
            feature_transform: PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1.to_string(),
            feature_stats: Vec::new(),
            coefficients: Vec::new(),
        },
        calibration: None,
        evaluation: HorizonEvaluationSummary {
            sample_count: 0,
            positive_rate: 0.0,
            brier_score: 0.0,
            log_loss: 0.0,
            ece: 0.0,
            precision_at_30pct: None,
            recall_at_30pct: None,
            regime_separation: None,
            role_regime_separation_summaries: Vec::new(),
            actionability: None,
        },
        family_overlays: Vec::new(),
        family_overlay_audits: Vec::new(),
    }
}

fn logit(probability: f64) -> f64 {
    let probability = probability.clamp(0.001, 0.999);
    (probability / (1.0 - probability)).ln()
}

fn actionability_episode_row(
    scenario_training_role: Option<&str>,
    protected_action_window: bool,
    primary_level: ActionabilityLevel,
    episode_suffix: &str,
) -> ProbabilityTrainingRow {
    let mut row = ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2023, 3, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("weeks".to_string()),
        split_name: Some("train".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some("scenario".to_string()),
        scenario_family: Some("systemic_credit_banking_crisis".to_string()),
        scenario_training_role: scenario_training_role.map(str::to_string),
        days_to_primary_crisis_start: Some(30),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d: 0,
        label_60d: 0,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d: ProbabilityTrainingRegime::PositiveWindow,
        regime_60d: ProbabilityTrainingRegime::PreWarningBuffer,
        action_label_5d: 0,
        action_label_20d: 1,
        action_label_60d: 1,
        prepare_episode_label: 1,
        hedge_episode_label: 1,
        defend_episode_label: 0,
        primary_action_level: Some(crate::actionability_level_text(primary_level).to_string()),
        action_episode_id: Some(format!("scenario:{episode_suffix}")),
        action_episode_phase: "primary".to_string(),
        protected_action_window,
    };

    match primary_level {
        ActionabilityLevel::Prepare => {}
        ActionabilityLevel::Hedge => {
            row.prepare_episode_label = 0;
            row.action_label_60d = 0;
        }
        ActionabilityLevel::Defend => {
            row.prepare_episode_label = 0;
            row.hedge_episode_label = 0;
            row.action_label_60d = 0;
            row.action_label_20d = 0;
            row.action_label_5d = 1;
            row.defend_episode_label = 1;
        }
    }

    row
}

fn actionability_outside_row(as_of_date: &str) -> ProbabilityTrainingRow {
    ProbabilityTrainingRow {
        as_of_date: NaiveDate::parse_from_str(as_of_date, "%Y-%m-%d").unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("weeks".to_string()),
        split_name: Some("evaluation".to_string()),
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
    }
}

#[test]
fn actionability_calibration_strategy_rejects_inverting_fit() {
    let build_row = |scenario_id: &str, lead_days: i64| ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 3, 1).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("calibration".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some(scenario_id.to_string()),
        scenario_family: Some("systemic_credit_banking_crisis".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: Some(lead_days),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d: 0,
        label_60d: 0,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d: ProbabilityTrainingRegime::PreWarningBuffer,
        regime_60d: ProbabilityTrainingRegime::Normal,
        action_label_5d: 0,
        action_label_20d: 1,
        action_label_60d: 0,
        prepare_episode_label: 0,
        hedge_episode_label: u8::from(lead_days > 0),
        defend_episode_label: 0,
        primary_action_level: (lead_days > 0).then_some("hedge".to_string()),
        action_episode_id: Some(format!("{scenario_id}:hedge")),
        action_episode_phase: if lead_days > 0 {
            "primary".to_string()
        } else {
            "late_validation".to_string()
        },
        protected_action_window: false,
    };
    let rows = vec![
        build_row("scenario_a", 8),
        build_row("scenario_a", -2),
        build_row("scenario_b", 10),
        build_row("scenario_b", -1),
    ];
    let raw_probabilities = vec![0.31, 0.28, 0.27, 0.24];
    let calibration_candidate = PlattCalibrationArtifact {
        alpha: -1.2,
        beta: -3.5,
        min_input: 0.24,
        max_input: 0.31,
    };

    let (calibration, evaluation_probabilities, threshold) =
        select_actionability_calibration_strategy(
            &raw_probabilities,
            &rows,
            &raw_probabilities,
            20,
            calibration_candidate,
        );

    assert!(calibration.is_none());
    assert_eq!(evaluation_probabilities, raw_probabilities);
    assert!(threshold >= 0.24);
}

#[test]
fn actionability_calibration_strategy_rejects_collapsing_zero_hit_fit() {
    let mut rows = vec![actionability_episode_row(
        Some("mandatory"),
        false,
        ActionabilityLevel::Hedge,
        "hedge",
    )];
    rows[0].primary_scenario_id = Some("positive_scenario".to_string());
    rows[0].days_to_primary_crisis_start = Some(8);

    for index in 0..20 {
        let mut row = actionability_episode_row(
            Some("candidate_optional"),
            false,
            ActionabilityLevel::Hedge,
            "hedge",
        );
        row.as_of_date = NaiveDate::from_ymd_opt(2024, 1, index + 1).unwrap();
        row.primary_scenario_id = None;
        row.days_to_primary_crisis_start = None;
        row.action_label_20d = 0;
        row.hedge_episode_label = 0;
        row.primary_action_level = None;
        row.action_episode_id = None;
        row.action_episode_phase = "outside".to_string();
        rows.push(row);
    }

    let mut raw_probabilities = vec![0.08];
    raw_probabilities.extend(std::iter::repeat_n(0.09, 20));
    let calibration_candidate = PlattCalibrationArtifact {
        alpha: 1.0,
        beta: -10.0,
        min_input: 0.08,
        max_input: 0.09,
    };

    let (calibration, evaluation_probabilities, threshold) =
        select_actionability_calibration_strategy(
            &raw_probabilities,
            &rows,
            &raw_probabilities,
            20,
            calibration_candidate,
        );

    assert!(calibration.is_none());
    assert_eq!(evaluation_probabilities, raw_probabilities);
    assert_eq!(threshold, 0.08);
}
