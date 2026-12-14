use super::*;

#[test]
fn forward_crisis_raw_trend_family_caps_apply_on_supported_horizons() {
    let family_feature_names = vec![
        "us_housing_starts_level".to_string(),
        "us_vix_change_20d".to_string(),
        "us_vix_change_5d".to_string(),
        "us_nfci_change_20d".to_string(),
        "us_curve_10y2y_change_20d".to_string(),
        "us_fed_funds_level".to_string(),
        "us_unemployment_level".to_string(),
        "family_proxy__mixed_systemic".to_string(),
    ];
    let mut family_weights_20d = vec![-1.74, 0.94, 0.44, 1.04, -0.64, 1.40, 0.74, 0.04];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_20d,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_20d[0], -0.45);
    assert_eq!(family_weights_20d[1], 0.28);
    assert_eq!(family_weights_20d[2], 0.22);
    assert_eq!(family_weights_20d[3], 0.45);
    assert_eq!(family_weights_20d[4], -0.35);
    assert_eq!(family_weights_20d[5], 0.65);
    assert_eq!(family_weights_20d[6], 0.28);

    let mut family_weights_60d = vec![-1.74, 0.94, 0.44, 1.04, -0.64, 1.40, 0.74, 0.04];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_60d,
        &family_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    // 60d family-context bounds (constraints.rs): housing_starts min -0.40,
    // vix_change_20d max 0.24, unemployment max 0.30; features without a 60d
    // bound keep their raw weight. Updated 2026-12-14: the stale expectations
    // predated the 60d housing/unemployment bounds added with the audited
    // family-cap table.
    assert_eq!(family_weights_60d[0], -0.40);
    assert_eq!(family_weights_60d[1], 0.24);
    assert_eq!(family_weights_60d[2], 0.44);
    assert_eq!(family_weights_60d[3], 1.04);
    assert_eq!(family_weights_60d[4], -0.64);
    assert_eq!(family_weights_60d[5], 1.40);
    assert_eq!(family_weights_60d[6], 0.30);

    let plain_feature_names = vec![
        "us_housing_starts_level".to_string(),
        "us_vix_change_20d".to_string(),
        "us_nfci_change_20d".to_string(),
    ];
    let mut plain_weights_20d = vec![-1.74, 0.94, 1.04];
    crate::project_forward_crisis_sign_constraints(
        &mut plain_weights_20d,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(plain_weights_20d[0], -0.28);
    assert_eq!(plain_weights_20d[1], 0.94);
    assert_eq!(plain_weights_20d[2], 1.04);
}

#[test]
fn forward_crisis_curve_caps_apply_to_60d_formal_heads() {
    let family_feature_names = vec![
        "us_curve_10y2y_level".to_string(),
        "interaction__us_curve_10y2y_level__us_fed_funds_level".to_string(),
        "family_proxy__rate_shock".to_string(),
    ];
    let mut family_weights_20d = vec![-0.90, 0.60, 0.05];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_20d,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_20d[0], -0.72);
    assert_eq!(family_weights_20d[1], 0.30);
    assert_eq!(family_weights_20d[2], 0.05);

    let mut low_interaction_family_weights_20d = vec![-0.60, 0.02, 0.05];
    crate::project_forward_crisis_sign_constraints(
        &mut low_interaction_family_weights_20d,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(low_interaction_family_weights_20d[0], -0.60);
    assert_eq!(low_interaction_family_weights_20d[1], 0.18);
    assert_eq!(low_interaction_family_weights_20d[2], 0.05);

    let mut family_weights_60d = vec![-3.00, 0.60, 0.05];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_60d,
        &family_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_60d[0], -1.80);
    assert_eq!(family_weights_60d[1], 0.30);
    assert_eq!(family_weights_60d[2], 0.05);

    let mut negative_interaction_family_weights_60d = vec![-0.60, -2.40, 0.05];
    crate::project_forward_crisis_sign_constraints(
        &mut negative_interaction_family_weights_60d,
        &family_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(negative_interaction_family_weights_60d[0], -0.60);
    assert_eq!(negative_interaction_family_weights_60d[1], -0.80);
    assert_eq!(negative_interaction_family_weights_60d[2], 0.05);

    let plain_feature_names = vec![
        "us_curve_10y2y_level".to_string(),
        "interaction__us_curve_10y2y_level__us_fed_funds_level".to_string(),
    ];
    let mut plain_weights_20d = vec![-0.90, 0.60];
    crate::project_forward_crisis_sign_constraints(
        &mut plain_weights_20d,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(plain_weights_20d[0], -0.42);
    assert_eq!(plain_weights_20d[1], 0.24);

    let mut low_interaction_plain_weights_20d = vec![-0.60, 0.02];
    crate::project_forward_crisis_sign_constraints(
        &mut low_interaction_plain_weights_20d,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(low_interaction_plain_weights_20d[0], -0.42);
    assert_eq!(low_interaction_plain_weights_20d[1], 0.02);

    let mut plain_weights_60d = vec![-3.00, 0.60];
    crate::project_forward_crisis_sign_constraints(
        &mut plain_weights_60d,
        &plain_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(plain_weights_60d[0], -1.80);
    assert_eq!(plain_weights_60d[1], 0.30);

    let mut negative_interaction_plain_weights_60d = vec![-0.60, -2.40];
    crate::project_forward_crisis_sign_constraints(
        &mut negative_interaction_plain_weights_60d,
        &plain_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(negative_interaction_plain_weights_60d[0], -0.60);
    assert_eq!(negative_interaction_plain_weights_60d[1], -0.80);
}

#[test]
fn forward_crisis_curve_cap_gradient_applies_to_60d_formal_heads() {
    let family_feature_names = vec![
        "us_curve_10y2y_level".to_string(),
        "interaction__us_curve_10y2y_level__us_fed_funds_level".to_string(),
        "family_proxy__rate_shock".to_string(),
    ];
    let family_weights = vec![-3.00, 0.60, 0.05];
    let mut family_gradients = vec![0.0; family_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients,
        &family_weights,
        &family_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(family_gradients[0] < 0.0);
    assert!(family_gradients[1] > 0.0);
    assert_eq!(family_gradients[2], 0.0);

    let low_interaction_family_weights = vec![-0.60, 0.02, 0.05];
    let mut low_interaction_family_gradients = vec![0.0; low_interaction_family_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut low_interaction_family_gradients,
        &low_interaction_family_weights,
        &family_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(low_interaction_family_gradients[0], 0.0);
    assert!(low_interaction_family_gradients[1] < 0.0);
    assert_eq!(low_interaction_family_gradients[2], 0.0);

    let mut family_gradients_60d = vec![0.0; family_weights.len()];
    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients_60d,
        &family_weights,
        &family_feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(family_gradients_60d[0] < 0.0);
    assert!(family_gradients_60d[1] > 0.0);
    assert_eq!(family_gradients_60d[2], 0.0);

    let low_interaction_family_weights_60d = vec![-0.60, 0.02, 0.05];
    let mut low_interaction_family_gradients_60d =
        vec![0.0; low_interaction_family_weights_60d.len()];
    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut low_interaction_family_gradients_60d,
        &low_interaction_family_weights_60d,
        &family_feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(low_interaction_family_gradients_60d[0], 0.0);
    assert_eq!(low_interaction_family_gradients_60d[1], 0.0);
    assert_eq!(low_interaction_family_gradients_60d[2], 0.0);

    let negative_interaction_family_weights_60d = vec![-0.60, -2.40, 0.05];
    let mut negative_interaction_family_gradients_60d =
        vec![0.0; negative_interaction_family_weights_60d.len()];
    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut negative_interaction_family_gradients_60d,
        &negative_interaction_family_weights_60d,
        &family_feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(negative_interaction_family_gradients_60d[0], 0.0);
    assert!(negative_interaction_family_gradients_60d[1] < 0.0);
    assert_eq!(negative_interaction_family_gradients_60d[2], 0.0);

    let plain_feature_names = vec![
        "us_curve_10y2y_level".to_string(),
        "interaction__us_curve_10y2y_level__us_fed_funds_level".to_string(),
        "us_housing_starts_level".to_string(),
    ];
    let plain_weights = vec![-3.00, 0.60, -0.60];
    let mut plain_gradients = vec![0.0; plain_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut plain_gradients,
        &plain_weights,
        &plain_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(plain_gradients[0] < 0.0);
    assert!(plain_gradients[1] > 0.0);
    assert!(plain_gradients[2] < 0.0);

    let mut projected_plain_weights = plain_weights.clone();
    crate::project_forward_crisis_sign_constraints(
        &mut projected_plain_weights,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(projected_plain_weights, vec![-0.42, 0.24, -0.28]);

    let mut plain_gradients_60d = vec![0.0; plain_weights.len()];
    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut plain_gradients_60d,
        &plain_weights,
        &plain_feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(plain_gradients_60d[0] < 0.0);
    assert!(plain_gradients_60d[1] > 0.0);
    assert_eq!(plain_gradients_60d[2], 0.0);

    let negative_interaction_plain_weights_60d = vec![-0.60, -2.40];
    let mut negative_interaction_plain_gradients_60d =
        vec![0.0; negative_interaction_plain_weights_60d.len()];
    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut negative_interaction_plain_gradients_60d,
        &negative_interaction_plain_weights_60d,
        &plain_feature_names[..2],
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(negative_interaction_plain_gradients_60d[0], 0.0);
    assert!(negative_interaction_plain_gradients_60d[1] < 0.0);
}
