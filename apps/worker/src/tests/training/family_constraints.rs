use super::*;

#[test]
fn forward_crisis_rate_shock_family_caps_apply_on_20d_only() {
    let feature_names = vec![
        "family_context__rate_shock__external_dimension_score".to_string(),
        "family_proxy__rate_shock".to_string(),
    ];
    let mut weights_20d = vec![0.32, 0.14];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_20d,
        &feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(weights_20d[0], 0.12);
    assert_eq!(weights_20d[1], 0.06);

    let mut weights_60d = vec![0.32, 0.14];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_60d,
        &feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(weights_60d[0], 0.32);
    assert_eq!(weights_60d[1], 0.14);
}

#[test]
fn forward_crisis_jpy_carry_caps_apply_on_20d_only() {
    let feature_names = vec![
        "family_context__jpy_carry__external_dimension_score".to_string(),
        "family_proxy__jpy_carry".to_string(),
    ];
    let mut weights_20d = vec![0.24, 0.11];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_20d,
        &feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(weights_20d[0], 0.10);
    assert_eq!(weights_20d[1], 0.06);

    let mut weights_60d = vec![0.24, 0.11];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_60d,
        &feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(weights_60d[0], 0.24);
    assert_eq!(weights_60d[1], 0.11);
}

#[test]
fn forward_crisis_macro_fiscal_fragility_caps_keep_slow_context_auxiliary() {
    let feature_names = vec![
        "family_proxy__macro_fiscal_fragility".to_string(),
        "family_context__macro_fiscal_fragility__trigger_score".to_string(),
        "family_context__macro_fiscal_fragility__structural_score".to_string(),
        "us_real_gdp_growth_level".to_string(),
        "us_recession_indicator".to_string(),
        "us_federal_debt_gdp_level".to_string(),
        "us_federal_deficit_gdp_level".to_string(),
        "us_household_debt_service_level".to_string(),
    ];
    let mut weights_20d = vec![0.24, 0.38, 0.40, -0.40, 0.25, 0.30, -0.30, 0.31];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_20d,
        &feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(weights_20d[0], 0.10);
    assert_eq!(weights_20d[1], 0.16);
    assert_eq!(weights_20d[2], 0.18);
    assert_eq!(weights_20d[3], -0.18);
    assert_eq!(weights_20d[4], 0.10);
    assert_eq!(weights_20d[5], 0.12);
    assert_eq!(weights_20d[6], -0.12);
    assert_eq!(weights_20d[7], 0.14);

    let mut weights_60d = vec![0.24, 0.38, 0.40, -0.40, 0.25, 0.30, -0.30, 0.31];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_60d,
        &feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(
        weights_60d,
        vec![0.12, 0.18, 0.20, -0.14, 0.12, 0.16, -0.14, 0.18]
    );
}

#[test]
fn forward_crisis_macro_fiscal_60d_bound_gradient_pushes_slow_drivers_down() {
    let feature_names = vec![
        "family_proxy__macro_fiscal_fragility".to_string(),
        "family_context__macro_fiscal_fragility__trigger_score".to_string(),
        "family_context__macro_fiscal_fragility__structural_score".to_string(),
        "us_real_gdp_growth_level".to_string(),
        "us_recession_indicator".to_string(),
        "us_federal_debt_gdp_level".to_string(),
        "us_federal_deficit_gdp_level".to_string(),
        "us_household_debt_service_level".to_string(),
        "us_housing_starts_level".to_string(),
        "us_unemployment_level".to_string(),
    ];
    let weights = vec![
        0.54, 1.23, 0.49, -0.30, 0.62, 0.91, -1.69, 2.18, -2.55, 0.59,
    ];
    let mut gradients = vec![0.0; weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut gradients,
        &weights,
        &feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(gradients[0] > 0.0);
    assert!(gradients[1] > 0.0);
    assert!(gradients[2] > 0.0);
    assert!(gradients[3] < 0.0);
    assert!(gradients[4] > 0.0);
    assert!(gradients[5] > 0.0);
    assert!(gradients[6] < 0.0);
    assert!(gradients[7] > 0.0);
    assert!(gradients[8] < 0.0);
    assert!(gradients[9] > 0.0);
}

#[test]
fn forward_crisis_banking_pre_event_is_60d_only() {
    let feature_names = vec!["family_proxy__banking_pre_event".to_string()];

    let mut weights_5d = vec![0.30];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_5d,
        &feature_names,
        5,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(weights_5d[0], 0.0);

    let mut weights_20d = vec![0.30];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_20d,
        &feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(weights_20d[0], 0.0);

    let mut weights_60d = vec![0.72];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_60d,
        &feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(weights_60d[0], 0.45);

    let mut excessive_weights_60d = vec![1.20];
    crate::project_forward_crisis_sign_constraints(
        &mut excessive_weights_60d,
        &feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(excessive_weights_60d[0], 0.45);
}

#[test]
fn forward_crisis_broad_score_family_caps_only_apply_when_family_context_exists() {
    let family_feature_names = vec![
        "trigger_score".to_string(),
        "external_dimension_score".to_string(),
        "interaction__structural_score__trigger_score".to_string(),
        "tail_pos__trigger_score__50".to_string(),
        "tail_pos__external_dimension_score__50".to_string(),
        "family_proxy__systemic_credit".to_string(),
        "family_proxy__banking_fragility".to_string(),
        "family_context__banking_fragility__trigger_score".to_string(),
        "family_context__systemic_credit__structural_score".to_string(),
        "family_context__systemic_credit__trigger_score".to_string(),
        "family_context__systemic_credit__external_dimension_score".to_string(),
        "family_proxy__mixed_systemic".to_string(),
        "family_context__mixed_systemic__trigger_score".to_string(),
        "family_proxy__rate_shock".to_string(),
    ];
    let mut family_weights_20d = vec![
        0.90, 0.60, 1.20, 1.20, 0.40, 0.01, 0.01, 0.02, 0.02, 0.03, 0.02, 0.02, 0.03, 0.05,
    ];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_20d,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_20d[0], 0.45);
    assert_eq!(family_weights_20d[1], 0.30);
    assert_eq!(family_weights_20d[2], 0.55);
    assert_eq!(family_weights_20d[3], 0.18);
    assert_eq!(family_weights_20d[4], 0.08);
    assert_eq!(family_weights_20d[5], 0.04);
    assert_eq!(family_weights_20d[6], 0.03);
    assert_eq!(family_weights_20d[7], 0.03);
    assert_eq!(family_weights_20d[8], 0.04);
    assert_eq!(family_weights_20d[9], 0.06);
    assert_eq!(family_weights_20d[10], 0.04);
    assert_eq!(family_weights_20d[11], 0.04);
    assert_eq!(family_weights_20d[12], 0.08);
    assert_eq!(family_weights_20d[13], 0.05);

    let mut family_weights_60d = vec![
        0.90, 0.60, 1.20, 1.20, 0.40, 0.01, 0.01, 0.02, 0.02, 0.03, 0.02, 0.02, 0.03, 0.05,
    ];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_60d,
        &family_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_60d[0], 0.90);
    assert_eq!(family_weights_60d[1], 0.60);
    assert_eq!(family_weights_60d[2], 1.20);
    assert_eq!(family_weights_60d[3], 0.22);
    assert_eq!(family_weights_60d[4], 0.40);
    assert_eq!(family_weights_60d[5], 0.01);
    assert_eq!(family_weights_60d[6], 0.01);
    assert_eq!(family_weights_60d[7], 0.02);
    assert_eq!(family_weights_60d[8], 0.02);
    assert_eq!(family_weights_60d[9], 0.03);
    assert_eq!(family_weights_60d[10], 0.02);
    assert_eq!(family_weights_60d[11], 0.02);
    assert_eq!(family_weights_60d[12], 0.03);
    assert_eq!(family_weights_60d[13], 0.05);

    let plain_feature_names = vec![
        "trigger_score".to_string(),
        "external_dimension_score".to_string(),
        "interaction__structural_score__trigger_score".to_string(),
        "tail_pos__trigger_score__50".to_string(),
        "tail_pos__external_dimension_score__50".to_string(),
    ];
    let mut plain_weights_20d = vec![0.90, 0.60, 1.20, 1.20, 0.40];
    crate::project_forward_crisis_sign_constraints(
        &mut plain_weights_20d,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(plain_weights_20d[0], 0.90);
    assert_eq!(plain_weights_20d[1], 0.60);
    assert_eq!(plain_weights_20d[2], 1.20);
    assert_eq!(plain_weights_20d[3], 1.20);
    assert_eq!(plain_weights_20d[4], 0.40);
}

#[test]
fn forward_crisis_usdjpy_level_family_cap_only_applies_when_family_context_exists() {
    let family_feature_names = vec![
        "us_usdjpy_level".to_string(),
        "family_proxy__rate_shock".to_string(),
    ];
    let mut family_weights_20d = vec![0.20, 0.05];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_20d,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_20d[0], 0.30);
    assert_eq!(family_weights_20d[1], 0.05);

    let mut family_weights_60d = vec![0.20, 0.05];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_60d,
        &family_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_60d[0], 0.20);
    assert_eq!(family_weights_60d[1], 0.05);

    let plain_feature_names = vec!["us_usdjpy_level".to_string()];
    let mut plain_weights_20d = vec![0.20];
    crate::project_forward_crisis_sign_constraints(
        &mut plain_weights_20d,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(plain_weights_20d[0], 0.20);
}

#[test]
fn forward_crisis_usdjpy_tail_cap_keeps_high_level_tail_auxiliary() {
    let family_feature_names = vec![
        "tail_pos__us_usdjpy_level__145".to_string(),
        "family_proxy__jpy_carry".to_string(),
    ];
    let mut negative_tail_weights_5d = vec![-1.20, 0.03];
    crate::project_forward_crisis_sign_constraints(
        &mut negative_tail_weights_5d,
        &family_feature_names,
        5,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(negative_tail_weights_5d[0], 0.0);
    assert_eq!(negative_tail_weights_5d[1], 0.03);

    let mut excessive_tail_weights_5d = vec![0.40, 0.03];
    crate::project_forward_crisis_sign_constraints(
        &mut excessive_tail_weights_5d,
        &family_feature_names,
        5,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(excessive_tail_weights_5d[0], 0.12);
    assert_eq!(excessive_tail_weights_5d[1], 0.03);

    let mut negative_tail_weights = vec![-1.20, 0.03];
    crate::project_forward_crisis_sign_constraints(
        &mut negative_tail_weights,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(negative_tail_weights[0], 0.0);
    assert_eq!(negative_tail_weights[1], 0.03);

    let mut excessive_tail_weights = vec![0.40, 0.03];
    crate::project_forward_crisis_sign_constraints(
        &mut excessive_tail_weights,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(excessive_tail_weights[0], 0.18);
    assert_eq!(excessive_tail_weights[1], 0.03);

    let mut negative_tail_weights_60d = vec![-1.20, 0.03];
    crate::project_forward_crisis_sign_constraints(
        &mut negative_tail_weights_60d,
        &family_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(negative_tail_weights_60d[0], -0.45);
    assert_eq!(negative_tail_weights_60d[1], 0.03);

    let mut excessive_tail_weights_60d = vec![0.40, 0.03];
    crate::project_forward_crisis_sign_constraints(
        &mut excessive_tail_weights_60d,
        &family_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(excessive_tail_weights_60d[0], 0.12);
    assert_eq!(excessive_tail_weights_60d[1], 0.03);

    let plain_feature_names = vec!["tail_pos__us_usdjpy_level__145".to_string()];
    let mut plain_weights_20d = vec![-1.20];
    crate::project_forward_crisis_sign_constraints(
        &mut plain_weights_20d,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(plain_weights_20d[0], 0.0);

    let mut excessive_plain_weights_60d = vec![0.40];
    crate::project_forward_crisis_sign_constraints(
        &mut excessive_plain_weights_60d,
        &plain_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(excessive_plain_weights_60d[0], 0.12);
}

#[test]
fn forward_crisis_usdjpy_signed_change_is_neutralized_across_horizons() {
    let feature_names = vec![
        "us_usdjpy_change_20d".to_string(),
        "interaction__trigger_score__us_usdjpy_change_20d".to_string(),
        "tail_abs_pos__us_usdjpy_change_20d__4".to_string(),
    ];

    for horizon_days in [5, 20] {
        let mut weights = vec![-0.80, 0.40, 0.35];
        crate::project_forward_crisis_sign_constraints(
            &mut weights,
            &feature_names,
            horizon_days,
            ProbabilityTargetLabelMode::ForwardCrisis,
        );

        assert_eq!(weights[0], 0.0);
        assert_eq!(weights[1], 0.0);
        assert_eq!(weights[2], 0.22);
    }

    let mut weights_60d = vec![-0.80, 0.40, -0.80];
    crate::project_forward_crisis_sign_constraints(
        &mut weights_60d,
        &feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(weights_60d[0], 0.0);
    assert_eq!(weights_60d[1], 0.0);
    assert_eq!(weights_60d[2], -0.35);

    let mut excessive_weights_60d = vec![-0.80, 0.40, 0.35];
    crate::project_forward_crisis_sign_constraints(
        &mut excessive_weights_60d,
        &feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(excessive_weights_60d[0], 0.0);
    assert_eq!(excessive_weights_60d[1], 0.0);
    assert_eq!(excessive_weights_60d[2], 0.12);
}

#[test]
fn forward_crisis_usdjpy_interaction_family_cap_only_applies_when_family_context_exists() {
    let family_feature_names = vec![
        "interaction__external_dimension_score__us_usdjpy_level".to_string(),
        "family_proxy__jpy_carry".to_string(),
    ];
    let mut family_weights_20d = vec![0.72, 0.03];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_20d,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_20d[0], 0.58);
    assert_eq!(family_weights_20d[1], 0.03);

    let mut family_weights_60d = vec![0.72, 0.03];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights_60d,
        &family_feature_names,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights_60d[0], 0.72);
    assert_eq!(family_weights_60d[1], 0.03);

    let plain_feature_names =
        vec!["interaction__external_dimension_score__us_usdjpy_level".to_string()];
    let mut plain_weights_20d = vec![0.72];
    crate::project_forward_crisis_sign_constraints(
        &mut plain_weights_20d,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(plain_weights_20d[0], 0.72);
}

#[test]
fn forward_crisis_rate_shock_family_cap_gradient_pushes_excess_weight_down() {
    let feature_names = vec![
        "family_context__rate_shock__external_dimension_score".to_string(),
        "family_proxy__rate_shock".to_string(),
    ];
    let weights = vec![0.30, 0.12];
    let mut gradients = vec![0.0; weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut gradients,
        &weights,
        &feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(gradients[0] > 0.0);
    assert!(gradients[1] > 0.0);
}

#[test]
fn forward_crisis_jpy_carry_family_cap_gradient_pushes_excess_weight_down() {
    let feature_names = vec![
        "family_context__jpy_carry__external_dimension_score".to_string(),
        "family_proxy__jpy_carry".to_string(),
    ];
    let weights = vec![0.22, 0.09];
    let mut gradients = vec![0.0; weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut gradients,
        &weights,
        &feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(gradients[0] > 0.0);
    assert!(gradients[1] > 0.0);
}

#[test]
fn forward_crisis_broad_score_family_cap_gradient_only_activates_for_family_context_sets() {
    let family_feature_names = vec![
        "trigger_score".to_string(),
        "external_dimension_score".to_string(),
        "interaction__structural_score__trigger_score".to_string(),
        "tail_pos__trigger_score__50".to_string(),
        "tail_pos__external_dimension_score__50".to_string(),
        "family_proxy__systemic_credit".to_string(),
        "family_proxy__banking_fragility".to_string(),
        "family_context__banking_fragility__trigger_score".to_string(),
        "family_context__systemic_credit__structural_score".to_string(),
        "family_context__systemic_credit__trigger_score".to_string(),
        "family_context__systemic_credit__external_dimension_score".to_string(),
        "family_proxy__mixed_systemic".to_string(),
        "family_context__mixed_systemic__trigger_score".to_string(),
        "family_proxy__rate_shock".to_string(),
    ];
    let family_weights = vec![
        0.90, 0.60, 1.20, 1.20, 0.40, 0.01, 0.01, 0.02, 0.02, 0.03, 0.02, 0.02, 0.03, 0.05,
    ];
    let mut family_gradients = vec![0.0; family_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients,
        &family_weights,
        &family_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(family_gradients[0] > 0.0);
    assert!(family_gradients[1] > 0.0);
    assert!(family_gradients[2] > 0.0);
    assert!(family_gradients[3] > 0.0);
    assert!(family_gradients[4] > 0.0);
    assert!(family_gradients[5] < 0.0);
    assert!(family_gradients[6] < 0.0);
    assert!(family_gradients[7] < 0.0);
    assert!(family_gradients[8] < 0.0);
    assert!(family_gradients[9] < 0.0);
    assert!(family_gradients[10] < 0.0);
    assert!(family_gradients[11] < 0.0);
    assert!(family_gradients[12] < 0.0);
    assert_eq!(family_gradients[13], 0.0);

    let mut family_gradients_60d = vec![0.0; family_weights.len()];
    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients_60d,
        &family_weights,
        &family_feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(family_gradients_60d[0], 0.0);
    assert_eq!(family_gradients_60d[1], 0.0);
    assert_eq!(family_gradients_60d[2], 0.0);
    assert!(family_gradients_60d[3] > 0.0);
    assert_eq!(family_gradients_60d[4], 0.0);
    assert_eq!(family_gradients_60d[5], 0.0);
    assert_eq!(family_gradients_60d[6], 0.0);
    assert_eq!(family_gradients_60d[7], 0.0);
    assert_eq!(family_gradients_60d[8], 0.0);
    assert_eq!(family_gradients_60d[9], 0.0);
    assert_eq!(family_gradients_60d[10], 0.0);
    assert_eq!(family_gradients_60d[11], 0.0);
    assert_eq!(family_gradients_60d[12], 0.0);
    assert_eq!(family_gradients_60d[13], 0.0);

    let plain_feature_names = vec![
        "trigger_score".to_string(),
        "external_dimension_score".to_string(),
        "interaction__structural_score__trigger_score".to_string(),
        "tail_pos__trigger_score__50".to_string(),
        "tail_pos__external_dimension_score__50".to_string(),
    ];
    let plain_weights = vec![0.90, 0.60, 1.20, 1.20, 0.40];
    let mut plain_gradients = vec![0.0; plain_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut plain_gradients,
        &plain_weights,
        &plain_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(plain_gradients[0], 0.0);
    assert_eq!(plain_gradients[1], 0.0);
    assert_eq!(plain_gradients[2], 0.0);
    assert_eq!(plain_gradients[3], 0.0);
    assert_eq!(plain_gradients[4], 0.0);
}

#[test]
fn forward_crisis_trigger_vix_interaction_family_cap_keeps_broad_shock_auxiliary() {
    let family_feature_names = vec![
        "interaction__trigger_score__us_vix_level".to_string(),
        "family_proxy__mixed_systemic".to_string(),
    ];
    let mut family_weights = vec![0.55, 0.04];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights[0], 0.16);
    assert_eq!(family_weights[1], 0.04);

    let mut family_gradients = vec![0.0; family_weights.len()];
    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients,
        &[0.55, 0.04],
        &family_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert!(family_gradients[0] > 0.0);
    assert_eq!(family_gradients[1], 0.0);

    let plain_feature_names = vec!["interaction__trigger_score__us_vix_level".to_string()];
    let mut plain_weights = vec![0.55];
    crate::project_forward_crisis_sign_constraints(
        &mut plain_weights,
        &plain_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(plain_weights[0], 0.55);
}

#[test]
fn forward_crisis_banking_fragility_family_caps_allow_specific_regional_lift() {
    let family_feature_names = vec![
        "family_proxy__banking_fragility".to_string(),
        "family_context__banking_fragility__trigger_score".to_string(),
        "family_proxy__mixed_systemic".to_string(),
    ];
    let mut family_weights = vec![0.36, 0.34, 0.04];
    crate::project_forward_crisis_sign_constraints(
        &mut family_weights,
        &family_feature_names,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );
    assert_eq!(family_weights[0], 0.28);
    assert_eq!(family_weights[1], 0.26);
    assert_eq!(family_weights[2], 0.04);
}

#[test]
fn forward_crisis_raw_vix_60d_family_cap_gradient_only_activates_for_family_context_sets() {
    let family_feature_names = vec![
        "us_vix_change_20d".to_string(),
        "family_proxy__mixed_systemic".to_string(),
    ];
    let family_weights = vec![0.94, 0.04];
    let mut family_gradients = vec![0.0; family_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients,
        &family_weights,
        &family_feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(family_gradients[0] > 0.0);
    assert_eq!(family_gradients[1], 0.0);

    let plain_feature_names = vec!["us_vix_change_20d".to_string()];
    let plain_weights = vec![0.94];
    let mut plain_gradients = vec![0.0; plain_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut plain_gradients,
        &plain_weights,
        &plain_feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(plain_gradients[0], 0.0);
}

#[test]
fn forward_crisis_monotonic_interaction_sign_gradient_pushes_wrong_direction_up_at_20d() {
    let feature_names = vec![
        "interaction__overall_score__us_vix_level".to_string(),
        "interaction__us_baa_10y_spread_level__us_vix_level".to_string(),
    ];
    let weights = vec![-0.20, -0.60];
    let mut gradients = vec![0.0; weights.len()];

    // Interaction sign constraints apply at 20d.
    crate::apply_forward_crisis_sign_gradient(
        &mut gradients,
        &weights,
        &feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(gradients[0] < 0.0);
    assert!(gradients[1] < 0.0);
}

#[test]
fn forward_crisis_monotonic_interaction_sign_gradient_does_not_apply_at_60d() {
    let feature_names = vec![
        "interaction__overall_score__us_vix_level".to_string(),
        "interaction__us_baa_10y_spread_level__us_vix_level".to_string(),
    ];
    let weights = vec![-0.20, -0.60];
    let mut gradients = vec![0.0; weights.len()];

    // Interaction sign constraints intentionally removed at 60d (cooldown bleed fix).
    crate::apply_forward_crisis_sign_gradient(
        &mut gradients,
        &weights,
        &feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(gradients[0], 0.0);
    assert_eq!(gradients[1], 0.0);
}

#[test]
fn forward_crisis_usdjpy_level_family_cap_gradient_only_activates_for_family_context_sets() {
    let family_feature_names = vec![
        "us_usdjpy_level".to_string(),
        "family_proxy__rate_shock".to_string(),
    ];
    let family_weights = vec![0.48, 0.05];
    let mut family_gradients = vec![0.0; family_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients,
        &family_weights,
        &family_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(family_gradients[0] > 0.0);
    assert_eq!(family_gradients[1], 0.0);

    let plain_feature_names = vec!["us_usdjpy_level".to_string()];
    let plain_weights = vec![0.38];
    let mut plain_gradients = vec![0.0; plain_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut plain_gradients,
        &plain_weights,
        &plain_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(plain_gradients[0], 0.0);
}

#[test]
fn forward_crisis_usdjpy_tail_cap_gradient_applies_across_feature_sets() {
    let family_feature_names = vec![
        "tail_pos__us_usdjpy_level__145".to_string(),
        "family_proxy__jpy_carry".to_string(),
    ];
    let family_weights = vec![-1.20, 0.03];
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
    assert_eq!(family_gradients[1], 0.0);

    let family_weights_5d = vec![-1.20, 0.03];
    let mut family_gradients_5d = vec![0.0; family_weights_5d.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients_5d,
        &family_weights_5d,
        &family_feature_names,
        100.0,
        5,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(family_gradients_5d[0] < 0.0);
    assert_eq!(family_gradients_5d[1], 0.0);

    let family_weights_60d = vec![-1.20, 0.03];
    let mut family_gradients_60d = vec![0.0; family_weights_60d.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients_60d,
        &family_weights_60d,
        &family_feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(family_gradients_60d[0] < 0.0);
    assert_eq!(family_gradients_60d[1], 0.0);

    let plain_feature_names = vec!["tail_pos__us_usdjpy_level__145".to_string()];
    let plain_weights = vec![-1.20];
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
}

#[test]
fn forward_crisis_usdjpy_change_bounds_gradient_pushes_signed_features_to_neutral() {
    let feature_names = vec![
        "us_usdjpy_change_20d".to_string(),
        "interaction__trigger_score__us_usdjpy_change_20d".to_string(),
        "tail_abs_pos__us_usdjpy_change_20d__4".to_string(),
        "tail_abs_pos__us_usdjpy_change_20d__4".to_string(),
    ];
    let weights = vec![-0.50, 0.30, -0.10, 0.35];
    let mut gradients = vec![0.0; weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut gradients,
        &weights,
        &feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(gradients[0] < 0.0);
    assert!(gradients[1] > 0.0);
    assert!(gradients[2] < 0.0);
    assert!(gradients[3] > 0.0);

    let weights_60d = vec![-0.50, 0.30, -0.80, 0.35];
    let mut gradients_60d = vec![0.0; weights_60d.len()];
    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut gradients_60d,
        &weights_60d,
        &feature_names,
        100.0,
        60,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(gradients_60d[0] < 0.0);
    assert!(gradients_60d[1] > 0.0);
    assert!(gradients_60d[2] < 0.0);
    assert!(gradients_60d[3] > 0.0);
}

#[test]
fn forward_crisis_usdjpy_interaction_family_cap_gradient_only_activates_for_family_context_sets() {
    let family_feature_names = vec![
        "interaction__external_dimension_score__us_usdjpy_level".to_string(),
        "family_proxy__jpy_carry".to_string(),
    ];
    let family_weights = vec![0.72, 0.03];
    let mut family_gradients = vec![0.0; family_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut family_gradients,
        &family_weights,
        &family_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert!(family_gradients[0] > 0.0);
    assert_eq!(family_gradients[1], 0.0);

    let plain_feature_names =
        vec!["interaction__external_dimension_score__us_usdjpy_level".to_string()];
    let plain_weights = vec![0.72];
    let mut plain_gradients = vec![0.0; plain_weights.len()];

    crate::apply_forward_crisis_coefficient_bound_gradient(
        &mut plain_gradients,
        &plain_weights,
        &plain_feature_names,
        100.0,
        20,
        ProbabilityTargetLabelMode::ForwardCrisis,
    );

    assert_eq!(plain_gradients[0], 0.0);
}
