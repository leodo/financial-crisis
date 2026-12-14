//! Task-13 regression tests: normalization statistics for features that start
//! after the training split begins must not treat missing values as observed 0.

use std::collections::BTreeMap;

use chrono::NaiveDate;

use crate::{
    build_feature_stat, normalized_features, ProbabilityTrainingRegime, ProbabilityTrainingRow,
};

fn row_with_features(date: &str, features: Vec<(&str, f64)>) -> ProbabilityTrainingRow {
    let mut feature_map = BTreeMap::new();
    for (name, value) in features {
        feature_map.insert(name.to_string(), value);
    }
    ProbabilityTrainingRow {
        as_of_date: NaiveDate::parse_from_str(date, "%Y-%m-%d").unwrap(),
        market_scope: "financial_system".to_string(),
        release_id: None,
        probability_mode: Some("formal_bundle_v1".to_string()),
        freshness_status: Some("fresh".to_string()),
        time_to_risk_bucket: None,
        split_name: Some("train".to_string()),
        features: feature_map,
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
fn build_feature_stat_excludes_missing_rows_from_mean_and_std() {
    // Late-starting feature (e.g. IG/CCC expanding percentile): rows before
    // the feature start date simply lack the key. The old code counted those
    // as 0, pulling the mean toward 0 and inflating the std.
    let rows = vec![
        row_with_features("1995-01-03", vec![]),
        row_with_features("1996-01-02", vec![]),
        row_with_features("2020-01-02", vec![("credit_pctile", 80.0)]),
        row_with_features("2020-01-03", vec![("credit_pctile", 100.0)]),
    ];

    let stat = build_feature_stat(&rows, "credit_pctile");

    assert!((stat.mean - 90.0).abs() < 1e-9, "mean={}", stat.mean);
    assert!(
        (stat.std_dev - 10.0).abs() < 1e-9,
        "std_dev={}",
        stat.std_dev
    );
    assert!(
        (stat.fill_value - 90.0).abs() < 1e-9,
        "fill_value={}",
        stat.fill_value
    );
}

#[test]
fn build_feature_stat_full_coverage_is_unaffected_by_missing_row_fix() {
    // Zero-perturbation check: a fully covered feature must produce the
    // classic mean/std over all rows (identical to the old formula).
    let rows = vec![
        row_with_features("2020-01-02", vec![("vix", 20.0)]),
        row_with_features("2020-01-03", vec![("vix", 40.0)]),
        row_with_features("2020-01-06", vec![("vix", 60.0)]),
    ];

    let stat = build_feature_stat(&rows, "vix");

    assert!((stat.mean - 40.0).abs() < 1e-9);
    // population std of [20, 40, 60] = sqrt(800/3)
    let expected = (800.0f64 / 3.0).sqrt();
    assert!((stat.std_dev - expected).abs() < 1e-9);
    assert!((stat.fill_value - 40.0).abs() < 1e-9);
}

#[test]
fn build_feature_stat_all_missing_is_neutral_zero() {
    // Degenerate case: no row observes the feature. Neutral mean-0/z-0
    // behavior, matching the old all-zeros path.
    let rows = vec![
        row_with_features("2020-01-02", vec![]),
        row_with_features("2020-01-03", vec![]),
    ];

    let stat = build_feature_stat(&rows, "never_observed");

    assert_eq!(stat.mean, 0.0);
    assert_eq!(stat.fill_value, 0.0);
    assert!(stat.std_dev > 0.0);

    let normalized = normalized_features(&rows[0], &[stat]);
    assert_eq!(normalized, vec![0.0]);
}

#[test]
fn normalized_features_mask_missing_rows_at_observed_mean() {
    // Missing rows must normalize to z=0 (neutral, feature contributes no
    // gradient on those rows) against the *observed* mean, not a 0-polluted
    // one; observed rows keep their true z-score.
    let rows = vec![
        row_with_features("1995-01-03", vec![]),
        row_with_features("2020-01-02", vec![("credit_pctile", 80.0)]),
        row_with_features("2020-01-03", vec![("credit_pctile", 100.0)]),
    ];
    let stat = build_feature_stat(&rows, "credit_pctile");

    let missing_row_normalized = normalized_features(&rows[0], &[stat.clone()]);
    let observed_low = normalized_features(&rows[1], &[stat.clone()]);
    let observed_high = normalized_features(&rows[2], &[stat.clone()]);

    assert_eq!(missing_row_normalized, vec![0.0]);
    assert!((observed_low[0] - (-1.0)).abs() < 1e-9);
    assert!((observed_high[0] - 1.0).abs() < 1e-9);
}
