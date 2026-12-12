use super::*;

#[test]
fn forward_crisis_negative_weights_and_calibration_scope_follow_regime() {
    let positive_row = ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 2, 20).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("weeks".to_string()),
        split_name: Some("calibration".to_string()),
        features: BTreeMap::new(),
        primary_scenario_id: Some("scenario_a".to_string()),
        scenario_family: Some("systemic_credit_banking_crisis".to_string()),
        scenario_training_role: None,
        days_to_primary_crisis_start: Some(10),
        primary_scenario_supports_5d: true,
        primary_scenario_supports_20d: true,
        primary_scenario_supports_60d: true,
        label_5d: 0,
        label_20d: 1,
        label_60d: 0,
        regime_5d: ProbabilityTrainingRegime::Normal,
        regime_20d: ProbabilityTrainingRegime::PositiveWindow,
        regime_60d: ProbabilityTrainingRegime::Normal,
        action_label_5d: 0,
        action_label_20d: 1,
        action_label_60d: 0,
        prepare_episode_label: 0,
        hedge_episode_label: 1,
        defend_episode_label: 0,
        primary_action_level: Some("hedge".to_string()),
        action_episode_id: Some("scenario_a:hedge".to_string()),
        action_episode_phase: "primary".to_string(),
        protected_action_window: false,
    };
    let mut normal_negative = positive_row.clone();
    normal_negative.label_20d = 0;
    normal_negative.regime_20d = ProbabilityTrainingRegime::Normal;
    normal_negative.primary_scenario_id = None;
    normal_negative.scenario_family = None;
    normal_negative.days_to_primary_crisis_start = None;
    let mut buffer_negative = normal_negative.clone();
    buffer_negative.primary_scenario_id = Some("scenario_a".to_string());
    buffer_negative.scenario_family = Some("systemic_credit_banking_crisis".to_string());
    buffer_negative.days_to_primary_crisis_start = Some(28);
    buffer_negative.regime_20d = ProbabilityTrainingRegime::PreWarningBuffer;
    buffer_negative.regime_60d = ProbabilityTrainingRegime::PreWarningBuffer;
    let mut crisis_negative = normal_negative.clone();
    crisis_negative.primary_scenario_id = Some("scenario_a".to_string());
    crisis_negative.scenario_family = Some("systemic_credit_banking_crisis".to_string());
    crisis_negative.days_to_primary_crisis_start = Some(-5);
    crisis_negative.regime_20d = ProbabilityTrainingRegime::InCrisis;
    crisis_negative.regime_60d = ProbabilityTrainingRegime::InCrisis;
    let mut cooldown_negative = normal_negative.clone();
    cooldown_negative.primary_scenario_id = Some("scenario_a".to_string());
    cooldown_negative.scenario_family = Some("systemic_credit_banking_crisis".to_string());
    cooldown_negative.days_to_primary_crisis_start = Some(-35);
    cooldown_negative.regime_20d = ProbabilityTrainingRegime::PostCrisisCooldown;
    cooldown_negative.regime_60d = ProbabilityTrainingRegime::PostCrisisCooldown;

    assert_eq!(
        negative_sample_weight(
            &normal_negative,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        1.10
    );
    assert_eq!(
        negative_sample_weight(
            &buffer_negative,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        0.70
    );
    assert_eq!(
        negative_sample_weight(
            &buffer_negative,
            60,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        0.60
    );
    assert_eq!(
        negative_sample_weight(
            &crisis_negative,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        1.25
    );
    assert_eq!(
        negative_sample_weight(
            &cooldown_negative,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        2.05
    );
    assert_eq!(
        negative_sample_weight(
            &cooldown_negative,
            60,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        2.20
    );
    let mut protected_negative = normal_negative.clone();
    protected_negative.primary_scenario_id = Some("scenario_protected".to_string());
    protected_negative.scenario_family = Some("mixed_systemic_stress".to_string());
    protected_negative.protected_action_window = true;
    assert_eq!(
        negative_sample_weight(
            &protected_negative,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        0.55
    );
    assert_eq!(
        negative_sample_weight(
            &protected_negative,
            60,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        0.65
    );
    let mut protected_cooldown_negative = protected_negative.clone();
    protected_cooldown_negative.action_episode_phase = "cooldown".to_string();
    assert_eq!(
        negative_sample_weight(
            &protected_cooldown_negative,
            20,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        2.05
    );
    assert_eq!(
        negative_sample_weight(
            &protected_cooldown_negative,
            60,
            ProbabilityTargetLabelMode::ForwardCrisis,
        ),
        2.15
    );
    assert_eq!(
        negative_sample_weight(
            &buffer_negative,
            20,
            ProbabilityTargetLabelMode::ActionWindow,
        ),
        0.75
    );
    assert_eq!(
        negative_sample_weight(
            &crisis_negative,
            20,
            ProbabilityTargetLabelMode::ActionWindow,
        ),
        1.70
    );
    assert_eq!(
        negative_sample_weight(
            &cooldown_negative,
            20,
            ProbabilityTargetLabelMode::ActionWindow,
        ),
        1.45
    );

    let calibration_rows = vec![
        positive_row.clone(),
        normal_negative.clone(),
        buffer_negative.clone(),
        crisis_negative.clone(),
    ];
    let selection = probability_calibration_selection_rows(
        &calibration_rows,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(selection.rows.len(), 4);
    assert!(!selection.used_full_split_fallback);
    assert_eq!(
        selection
            .rows
            .iter()
            .filter(|row| {
                row.label_20d > 0
                    || matches!(
                        row.regime_20d,
                        ProbabilityTrainingRegime::Normal
                            | ProbabilityTrainingRegime::PreWarningBuffer
                            | ProbabilityTrainingRegime::InCrisis
                    )
            })
            .count(),
        4
    );
    assert_eq!(
        forward_crisis_regime_sample_weight(20, ProbabilityTrainingRegime::PositiveWindow),
        8.0
    );
    assert_eq!(
        forward_crisis_regime_sample_weight(20, ProbabilityTrainingRegime::PostCrisisCooldown),
        1.70
    );
}

#[test]
fn action_episode_negative_weights_keep_other_protected_levels_hard() {
    let build_row =
        |primary_action_level: &str, action_episode_phase: &str, protected_action_window: bool| {
            ProbabilityTrainingRow {
                as_of_date: NaiveDate::from_ymd_opt(2022, 6, 1).unwrap(),
                market_scope: "financial_system".to_string(),
                release_id: None,
                probability_mode: Some("formal_bundle_v1".to_string()),
                freshness_status: Some("a".to_string()),
                time_to_risk_bucket: Some("weeks".to_string()),
                split_name: Some("train".to_string()),
                features: BTreeMap::new(),
                primary_scenario_id: Some("protected_context".to_string()),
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
                action_label_20d: u8::from(primary_action_level == "hedge"),
                action_label_60d: u8::from(primary_action_level == "prepare"),
                prepare_episode_label: u8::from(primary_action_level == "prepare"),
                hedge_episode_label: u8::from(primary_action_level == "hedge"),
                defend_episode_label: 0,
                primary_action_level: Some(primary_action_level.to_string()),
                action_episode_id: Some(format!("protected_context:{primary_action_level}")),
                action_episode_phase: action_episode_phase.to_string(),
                protected_action_window,
            }
        };

    let protected_hedge_primary = build_row("hedge", "primary", true);
    assert_eq!(
        negative_sample_weight(
            &protected_hedge_primary,
            60,
            ProbabilityTargetLabelMode::ActionEpisode,
        ),
        1.35
    );

    let mut protected_prepare_cooldown = build_row("prepare", "cooldown", true);
    protected_prepare_cooldown.action_label_60d = 0;
    protected_prepare_cooldown.prepare_episode_label = 0;
    assert_eq!(
        negative_sample_weight(
            &protected_prepare_cooldown,
            60,
            ProbabilityTargetLabelMode::ActionEpisode,
        ),
        0.85
    );
}

#[test]
fn action_episode_negative_weights_lift_high_stress_outside_rows() {
    let build_row = |features: BTreeMap<String, f64>| ProbabilityTrainingRow {
        as_of_date: NaiveDate::from_ymd_opt(2020, 3, 18).unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("a".to_string()),
        time_to_risk_bucket: Some("weeks".to_string()),
        split_name: Some("train".to_string()),
        features,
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
    let ordinary = build_row(BTreeMap::new());
    let mut high_stress_features = BTreeMap::new();
    high_stress_features.insert("us_vix_change_20d".to_string(), 62.0);
    high_stress_features.insert("us_nfci_change_20d".to_string(), 0.58);
    high_stress_features.insert("us_stlfsi_change_20d".to_string(), 3.64);
    let high_stress = build_row(high_stress_features);

    assert_eq!(
        negative_sample_weight(&ordinary, 60, ProbabilityTargetLabelMode::ActionEpisode),
        1.0
    );
    assert_eq!(
        negative_sample_weight(&high_stress, 60, ProbabilityTargetLabelMode::ActionEpisode),
        2.75
    );
    assert_eq!(
        negative_sample_weight(&high_stress, 20, ProbabilityTargetLabelMode::ActionEpisode),
        3.00
    );
    assert_eq!(
        negative_sample_weight(&high_stress, 5, ProbabilityTargetLabelMode::ActionEpisode),
        3.25
    );
}
