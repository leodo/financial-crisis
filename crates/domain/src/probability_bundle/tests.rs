use std::collections::BTreeMap;

use super::*;

#[test]
fn interaction_tail_transform_appends_derived_features() {
    let base = FORMAL_PROBABILITY_BUNDLE_FEATURES
        .iter()
        .map(|feature| (*feature).to_string())
        .collect::<Vec<_>>();
    let expanded = probability_feature_names_for_transform(
        &base,
        PROBABILITY_FEATURE_TRANSFORM_INTERACTION_TAIL_V1,
    );

    assert!(expanded.len() > base.len());
    assert!(expanded.contains(&"interaction__overall_score__us_vix_level".to_string()));
    assert!(expanded.contains(&"tail_neg__us_curve_10y2y_level__0".to_string()));
    assert!(expanded.contains(
        &"interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y"
            .to_string()
    ));
}

#[test]
fn formal_probability_bundle_drops_credit_background_features() {
    // task-13 verdict: the 4 us_credit_* features leave the probability
    // bundle (they stay in the observation specs / dataset as a monitoring
    // background layer).
    for feature_name in [
        FEATURE_US_CREDIT_IG_OAS_PCTILE_EXPANDING,
        FEATURE_US_CREDIT_CCC_OAS_PCTILE_EXPANDING,
        FEATURE_US_CREDIT_IG_OAS_STRESS_REGIME,
        FEATURE_US_CREDIT_CCC_OAS_STRESS_REGIME,
    ] {
        assert!(
            !FORMAL_PROBABILITY_BUNDLE_FEATURES.contains(&feature_name),
            "{feature_name} must not be in the probability bundle"
        );
    }
}

#[test]
fn stage2_feature_variant_resolver_builds_ablation_arms() {
    // Default (None), explicit "production" (task-16 spelling), and the
    // "baseline" alias all resolve to the production list.
    let baseline = formal_probability_bundle_features_for_variant(None).unwrap();
    assert_eq!(
        baseline,
        FORMAL_PROBABILITY_BUNDLE_FEATURES.to_vec(),
        "None variant must resolve to the production baseline"
    );
    assert_eq!(
        formal_probability_bundle_features_for_variant(Some("production")).unwrap(),
        baseline
    );
    assert_eq!(
        formal_probability_bundle_features_for_variant(Some("baseline")).unwrap(),
        baseline
    );

    // Each phase-2 arm appends exactly its dimension's features.
    let move_arm = formal_probability_bundle_features_for_variant(Some("phase2_move")).unwrap();
    assert_eq!(move_arm.len(), baseline.len() + PHASE2_MOVE_FEATURES.len());
    for feature_name in PHASE2_MOVE_FEATURES {
        assert!(move_arm.contains(feature_name));
    }
    let bank_arm = formal_probability_bundle_features_for_variant(Some("phase2_bank")).unwrap();
    assert_eq!(
        bank_arm.len(),
        baseline.len() + PHASE2_BANK_RELATIVE_FEATURES.len()
    );
    for feature_name in PHASE2_BANK_RELATIVE_FEATURES {
        assert!(bank_arm.contains(feature_name));
    }
    // task-16: auction is now part of the production baseline, so the
    // phase2_auction arm resolves to the baseline itself.
    let auction_arm =
        formal_probability_bundle_features_for_variant(Some("phase2_auction")).unwrap();
    assert_eq!(auction_arm, baseline);
    for feature_name in PHASE2_AUCTION_FEATURES {
        assert!(baseline.contains(feature_name));
        assert!(auction_arm.contains(feature_name));
    }
    // phase2_all appends the remaining stage-2 groups (MOVE + BANK) on top of
    // the baseline; the auction group is already present in the baseline.
    let all_arm = formal_probability_bundle_features_for_variant(Some("phase2_all")).unwrap();
    assert_eq!(
        all_arm.len(),
        baseline.len() + PHASE2_MOVE_FEATURES.len() + PHASE2_BANK_RELATIVE_FEATURES.len()
    );
    for feature_name in PHASE2_FEATURES {
        assert!(all_arm.contains(feature_name));
    }

    // Unknown variants fail loudly instead of silently training the baseline.
    assert_eq!(
        formal_probability_bundle_features_for_variant(Some("phase2_typo")),
        None
    );
}

#[test]
fn formal_production_bundle_is_49_features_with_auction_and_without_monitoring_groups() {
    // task-16: the production bundle is the task-13 E4 base (47) plus the two
    // promoted auction features = 49. MOVE / bank stay monitoring-only and the
    // IG/CCC credit background features stay out of the bundle.
    let production = formal_probability_bundle_features_for_variant(None).unwrap();
    assert_eq!(production.len(), 49);
    assert_eq!(production, FORMAL_PROBABILITY_BUNDLE_FEATURES.to_vec());
    for feature_name in PHASE2_AUCTION_FEATURES {
        assert!(
            production.contains(feature_name),
            "{feature_name} must be in the production bundle"
        );
    }
    for feature_name in PHASE2_MOVE_FEATURES
        .iter()
        .chain(PHASE2_BANK_RELATIVE_FEATURES.iter())
    {
        assert!(
            !production.contains(feature_name),
            "{feature_name} must stay monitoring-only (not in the production bundle)"
        );
    }
    for feature_name in [
        FEATURE_US_CREDIT_IG_OAS_PCTILE_EXPANDING,
        FEATURE_US_CREDIT_CCC_OAS_PCTILE_EXPANDING,
        FEATURE_US_CREDIT_IG_OAS_STRESS_REGIME,
        FEATURE_US_CREDIT_CCC_OAS_STRESS_REGIME,
    ] {
        assert!(
            !production.contains(&feature_name),
            "{feature_name} must not be in the production bundle"
        );
    }
}

#[test]
fn formal_probability_features_include_systemic_trend_inputs() {
    for feature_name in [
        FEATURE_US_VIX_CHANGE_20D,
        FEATURE_US_CURVE_10Y2Y_CHANGE_20D,
        FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D,
        FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D,
        FEATURE_US_SOFR_EFFR_SPREAD_LEVEL,
        FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D,
        FEATURE_US_NFCI_CHANGE_20D,
        FEATURE_US_STLFSI_CHANGE_20D,
        FEATURE_US_REAL_GDP_GROWTH_LEVEL,
        FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y,
        FEATURE_US_RECESSION_INDICATOR,
        FEATURE_US_RECESSION_DURATION,
        FEATURE_US_FEDERAL_DEBT_GDP_LEVEL,
        FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y,
        FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_8Y,
        FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL,
        FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y,
        FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y,
        FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL,
        FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y,
        FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y,
        FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION,
        FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL,
        FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y,
        FEATURE_US_NFCI_PERCENTILE_10Y,
        FEATURE_US_STLFSI_PERCENTILE_10Y,
    ] {
        assert!(FORMAL_PROBABILITY_BUNDLE_FEATURES.contains(&feature_name));
    }
}

#[test]
fn family_conditional_transform_appends_family_features() {
    let base = FORMAL_PROBABILITY_BUNDLE_FEATURES
        .iter()
        .map(|feature| (*feature).to_string())
        .collect::<Vec<_>>();
    let expanded = probability_feature_names_for_transform(
        &base,
        PROBABILITY_FEATURE_TRANSFORM_FAMILY_CONDITIONAL_V1,
    );

    assert!(expanded.len() > base.len() + INTERACTION_TAIL_DERIVED_FEATURES.len());
    assert!(expanded.contains(&"interaction__overall_score__us_vix_level".to_string()));
    assert!(expanded.contains(&"family_proxy__systemic_credit".to_string()));
    assert!(expanded.contains(&"family_proxy__banking_fragility".to_string()));
    assert!(expanded.contains(&"family_proxy__banking_pre_event".to_string()));
    assert!(expanded.contains(&"family_context__banking_fragility__trigger_score".to_string()));
    assert!(expanded.contains(&"family_context__systemic_credit__trigger_score".to_string()));
    assert!(
        expanded.contains(&"family_context__systemic_credit__external_dimension_score".to_string())
    );
    assert!(expanded.contains(&"family_proxy__macro_fiscal_fragility".to_string()));
    assert!(expanded.contains(&"family_context__macro_fiscal_fragility__trigger_score".to_string()));
    assert!(expanded.contains(&"family_context__jpy_carry__external_dimension_score".to_string()));
}

#[test]
fn family_hybrid_transform_reuses_family_feature_expansion() {
    let base = FORMAL_PROBABILITY_BUNDLE_FEATURES
        .iter()
        .map(|feature| (*feature).to_string())
        .collect::<Vec<_>>();
    let expanded = probability_feature_names_for_transform(
        &base,
        PROBABILITY_FEATURE_TRANSFORM_FAMILY_HYBRID_V1,
    );

    assert!(expanded.contains(&"interaction__overall_score__us_vix_level".to_string()));
    assert!(expanded.contains(&"family_proxy__rate_shock".to_string()));
}

#[test]
fn family_hybrid_60d_transform_keeps_only_banking_pre_event_family_feature() {
    let base = FORMAL_PROBABILITY_BUNDLE_FEATURES
        .iter()
        .map(|feature| (*feature).to_string())
        .collect::<Vec<_>>();
    let expanded = probability_feature_names_for_transform(
        &base,
        PROBABILITY_FEATURE_TRANSFORM_FAMILY_HYBRID_60D_V1,
    );

    assert!(expanded.contains(&"interaction__overall_score__us_vix_level".to_string()));
    assert!(expanded.contains(&"family_proxy__banking_pre_event".to_string()));
    assert!(!expanded.contains(&"family_proxy__systemic_credit".to_string()));
    assert!(!expanded.contains(&"family_context__systemic_credit__trigger_score".to_string()));
}

#[test]
fn derived_feature_resolver_handles_interactions_and_tail_features() {
    let mut features = BTreeMap::new();
    features.insert(FEATURE_OVERALL_SCORE.to_string(), 60.0);
    features.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 65.0);
    features.insert(FEATURE_US_VIX_LEVEL.to_string(), 28.0);
    features.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), -0.5);
    features.insert(FEATURE_US_USDJPY_LEVEL.to_string(), 160.0);
    features.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -6.0);
    features.insert(FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D.to_string(), 0.4);
    features.insert(FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_8Y.to_string(), 20.0);

    assert_eq!(
        resolve_probability_feature_value("interaction__overall_score__us_vix_level", &features),
        Some(1680.0)
    );
    assert_eq!(
        resolve_probability_feature_value("tail_pos__us_vix_level__24", &features),
        Some(4.0)
    );
    assert_eq!(
        resolve_probability_feature_value("tail_neg__us_curve_10y2y_level__0", &features),
        Some(0.5)
    );
    assert_eq!(
        resolve_probability_feature_value("tail_abs_pos__us_usdjpy_change_20d__4", &features),
        Some(2.0)
    );
    assert_eq!(
        resolve_probability_feature_value(
            "interaction__external_dimension_score__tail_pos__us_usdjpy_level__145",
            &features,
        ),
        Some(975.0)
    );
    assert_eq!(
        resolve_probability_feature_value(
            "interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y",
            &features,
        ),
        Some(8.0)
    );
}

#[test]
fn derived_feature_resolver_handles_family_conditional_features() {
    let mut features = BTreeMap::new();
    features.insert(FEATURE_OVERALL_SCORE.to_string(), 78.0);
    features.insert(FEATURE_STRUCTURAL_SCORE.to_string(), 80.0);
    features.insert(FEATURE_TRIGGER_SCORE.to_string(), 70.0);
    features.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 65.0);
    features.insert(FEATURE_US_VIX_LEVEL.to_string(), 44.0);
    features.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 5.0);
    features.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 5.5);
    features.insert(FEATURE_US_NFCI_LEVEL.to_string(), 1.0);
    features.insert(FEATURE_US_STLFSI_LEVEL.to_string(), 2.5);
    features.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), -1.0);
    features.insert(FEATURE_US_REAL_GDP_GROWTH_LEVEL.to_string(), -2.0);
    features.insert(FEATURE_US_RECESSION_INDICATOR.to_string(), 1.0);
    features.insert(FEATURE_US_FEDERAL_DEBT_GDP_LEVEL.to_string(), 120.0);
    features.insert(FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL.to_string(), -9.0);
    features.insert(FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL.to_string(), 12.0);
    features.insert(FEATURE_US_USDJPY_LEVEL.to_string(), 160.0);
    features.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -8.0);

    let systemic =
        resolve_probability_feature_value("family_proxy__systemic_credit", &features).unwrap();
    let mixed =
        resolve_probability_feature_value("family_proxy__mixed_systemic", &features).unwrap();
    let carry = resolve_probability_feature_value("family_proxy__jpy_carry", &features).unwrap();
    let macro_fiscal =
        resolve_probability_feature_value("family_proxy__macro_fiscal_fragility", &features)
            .unwrap();
    let carry_context = resolve_probability_feature_value(
        "family_context__jpy_carry__external_dimension_score",
        &features,
    )
    .unwrap();
    let systemic_trigger_context = resolve_probability_feature_value(
        "family_context__systemic_credit__trigger_score",
        &features,
    )
    .unwrap();
    let systemic_external_context = resolve_probability_feature_value(
        "family_context__systemic_credit__external_dimension_score",
        &features,
    )
    .unwrap();
    let macro_trigger_context = resolve_probability_feature_value(
        "family_context__macro_fiscal_fragility__trigger_score",
        &features,
    )
    .unwrap();

    assert!(systemic > 0.70 && systemic <= 1.0);
    assert!(mixed > 0.70 && mixed <= 1.0);
    assert!(carry > 0.35 && carry <= 1.0);
    assert!(macro_fiscal > 0.50 && macro_fiscal <= 1.0);
    assert!((carry_context - carry * 65.0).abs() < 1e-9);
    assert!((systemic_trigger_context - systemic * 70.0).abs() < 1e-9);
    assert!((systemic_external_context - systemic * 65.0).abs() < 1e-9);
    assert!((macro_trigger_context - macro_fiscal * 70.0).abs() < 1e-9);
}

#[test]
fn macro_fiscal_fragility_proxy_uses_slow_vulnerability_without_requiring_every_input() {
    let mut stressed_macro = BTreeMap::new();
    stressed_macro.insert(FEATURE_US_REAL_GDP_GROWTH_LEVEL.to_string(), -3.0);
    stressed_macro.insert(FEATURE_US_RECESSION_INDICATOR.to_string(), 1.0);
    stressed_macro.insert(FEATURE_US_FEDERAL_DEBT_GDP_LEVEL.to_string(), 125.0);
    stressed_macro.insert(FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL.to_string(), -10.0);
    stressed_macro.insert(FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL.to_string(), 12.0);
    stressed_macro.insert(FEATURE_US_HOUSING_STARTS_LEVEL.to_string(), 900.0);
    stressed_macro.insert(FEATURE_US_UNEMPLOYMENT_LEVEL.to_string(), 8.0);

    let mut benign_macro = BTreeMap::new();
    benign_macro.insert(FEATURE_US_REAL_GDP_GROWTH_LEVEL.to_string(), 3.0);
    benign_macro.insert(FEATURE_US_RECESSION_INDICATOR.to_string(), 0.0);
    benign_macro.insert(FEATURE_US_FEDERAL_DEBT_GDP_LEVEL.to_string(), 70.0);
    benign_macro.insert(FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL.to_string(), -1.0);
    benign_macro.insert(FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL.to_string(), 8.0);
    benign_macro.insert(FEATURE_US_HOUSING_STARTS_LEVEL.to_string(), 1600.0);
    benign_macro.insert(FEATURE_US_UNEMPLOYMENT_LEVEL.to_string(), 4.0);

    let mut partial_macro = BTreeMap::new();
    partial_macro.insert(FEATURE_US_FEDERAL_DEBT_GDP_LEVEL.to_string(), 130.0);

    let stressed =
        resolve_probability_feature_value("family_proxy__macro_fiscal_fragility", &stressed_macro)
            .unwrap();
    let benign =
        resolve_probability_feature_value("family_proxy__macro_fiscal_fragility", &benign_macro)
            .unwrap();
    let partial =
        resolve_probability_feature_value("family_proxy__macro_fiscal_fragility", &partial_macro)
            .unwrap();

    assert!(stressed > 0.60);
    assert_eq!(benign, 0.0);
    assert!(partial > 0.0 && partial < stressed);
}

#[test]
fn macro_fiscal_fragility_proxy_uses_derivative_and_integral_context() {
    let mut deteriorating_macro = BTreeMap::new();
    deteriorating_macro.insert(FEATURE_US_REAL_GDP_GROWTH_LEVEL.to_string(), 2.0);
    deteriorating_macro.insert(FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y.to_string(), 3.0);
    deteriorating_macro.insert(FEATURE_US_RECESSION_INDICATOR.to_string(), 0.0);
    deteriorating_macro.insert(FEATURE_US_RECESSION_DURATION.to_string(), 0.0);
    deteriorating_macro.insert(FEATURE_US_FEDERAL_DEBT_GDP_LEVEL.to_string(), 85.0);
    deteriorating_macro.insert(FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y.to_string(), 25.0);
    deteriorating_macro.insert(FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL.to_string(), -2.0);
    deteriorating_macro.insert(FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y.to_string(), 5.0);
    deteriorating_macro.insert(FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL.to_string(), 9.0);
    deteriorating_macro.insert(FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y.to_string(), 1.5);
    deteriorating_macro.insert(FEATURE_US_HOUSING_STARTS_LEVEL.to_string(), 1500.0);
    deteriorating_macro.insert(FEATURE_US_UNEMPLOYMENT_LEVEL.to_string(), 4.0);
    deteriorating_macro.insert(FEATURE_US_UNEMPLOYMENT_CHANGE_12M.to_string(), 1.0);
    deteriorating_macro.insert(FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION.to_string(), 160.0);
    deteriorating_macro.insert(
        FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL.to_string(),
        90.0,
    );
    deteriorating_macro.insert(FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y.to_string(), 90.0);

    let deteriorating = resolve_probability_feature_value(
        "family_proxy__macro_fiscal_fragility",
        &deteriorating_macro,
    )
    .unwrap();

    assert!(deteriorating > 0.35);
}

#[test]
fn banking_fragility_proxy_requires_band_limited_credit_and_market_confirmation() {
    let mut regional_features = BTreeMap::new();
    regional_features.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.563);
    regional_features.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 1.87);
    regional_features.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), -0.72);
    regional_features.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 4.58);
    regional_features.insert(FEATURE_US_NFCI_LEVEL.to_string(), -0.297);
    regional_features.insert(FEATURE_US_STLFSI_LEVEL.to_string(), -0.4713);
    regional_features.insert(FEATURE_US_VIX_LEVEL.to_string(), 22.87);

    let mut high_rate_external_only = BTreeMap::new();
    high_rate_external_only.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.42);
    high_rate_external_only.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 0.90);
    high_rate_external_only.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 1.91);
    high_rate_external_only.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), -0.83);
    high_rate_external_only.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 5.08);
    high_rate_external_only.insert(FEATURE_US_NFCI_LEVEL.to_string(), -0.238);
    high_rate_external_only.insert(FEATURE_US_STLFSI_LEVEL.to_string(), -0.7521);
    high_rate_external_only.insert(FEATURE_US_VIX_LEVEL.to_string(), 13.61);

    let regional =
        resolve_probability_feature_value("family_proxy__banking_fragility", &regional_features)
            .unwrap();
    let external_only = resolve_probability_feature_value(
        "family_proxy__banking_fragility",
        &high_rate_external_only,
    )
    .unwrap();

    assert!(regional > 0.05);
    assert_eq!(external_only, 0.0);
}

#[test]
fn banking_pre_event_proxy_keeps_early_vix_confirmation_but_rejects_calm_july_rates() {
    let mut regional_pre_event = BTreeMap::new();
    regional_pre_event.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.497);
    regional_pre_event.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 1.79);
    regional_pre_event.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), -0.89);
    regional_pre_event.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 4.57);
    regional_pre_event.insert(FEATURE_US_NFCI_LEVEL.to_string(), -0.272);
    regional_pre_event.insert(FEATURE_US_STLFSI_LEVEL.to_string(), -0.2327);
    regional_pre_event.insert(FEATURE_US_VIX_LEVEL.to_string(), 18.49);
    regional_pre_event.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -1.0);

    let mut calm_rate_shock = BTreeMap::new();
    calm_rate_shock.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.427);
    calm_rate_shock.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 1.86);
    calm_rate_shock.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), -1.06);
    calm_rate_shock.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 5.08);
    calm_rate_shock.insert(FEATURE_US_NFCI_LEVEL.to_string(), -0.238);
    calm_rate_shock.insert(FEATURE_US_STLFSI_LEVEL.to_string(), -0.7521);
    calm_rate_shock.insert(FEATURE_US_VIX_LEVEL.to_string(), 13.61);
    calm_rate_shock.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -1.0);

    let mut carry_unwind = BTreeMap::new();
    carry_unwind.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.37);
    carry_unwind.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 1.85);
    carry_unwind.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), -0.11);
    carry_unwind.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 5.33);
    carry_unwind.insert(FEATURE_US_NFCI_LEVEL.to_string(), -0.36);
    carry_unwind.insert(FEATURE_US_STLFSI_LEVEL.to_string(), -0.34);
    carry_unwind.insert(FEATURE_US_VIX_LEVEL.to_string(), 38.57);
    carry_unwind.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -16.82);

    let mut moderate_carry_unwind = carry_unwind.clone();
    moderate_carry_unwind.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -7.39);

    let regional =
        resolve_probability_feature_value("family_proxy__banking_pre_event", &regional_pre_event)
            .unwrap();
    let calm =
        resolve_probability_feature_value("family_proxy__banking_pre_event", &calm_rate_shock)
            .unwrap();
    let unwind =
        resolve_probability_feature_value("family_proxy__banking_pre_event", &carry_unwind)
            .unwrap();
    let moderate_unwind = resolve_probability_feature_value(
        "family_proxy__banking_pre_event",
        &moderate_carry_unwind,
    )
    .unwrap();

    assert!(regional > 0.05);
    assert_eq!(calm, 0.0);
    assert_eq!(unwind, 0.0);
    assert_eq!(moderate_unwind, 0.0);
}

#[test]
fn jpy_carry_proxy_requires_change_or_external_confirmation() {
    let mut features = BTreeMap::new();
    features.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 40.0);
    features.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 5.5);
    features.insert(FEATURE_US_USDJPY_LEVEL.to_string(), 160.0);
    features.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -1.0);

    let carry = resolve_probability_feature_value("family_proxy__jpy_carry", &features).unwrap();

    assert!(carry < 0.20);
}

#[test]
fn jpy_carry_proxy_keeps_high_funding_unwind_pressure() {
    let mut features = BTreeMap::new();
    features.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 0.94);
    features.insert(FEATURE_STRUCTURAL_SCORE.to_string(), 0.46);
    features.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.34);
    features.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 1.86);
    features.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 6.84);
    features.insert(FEATURE_US_USDJPY_LEVEL.to_string(), 141.83);
    features.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -10.27);

    let carry = resolve_probability_feature_value("family_proxy__jpy_carry", &features).unwrap();

    assert!(carry >= 0.38);
}

#[test]
fn jpy_carry_proxy_suppresses_ordinary_fx_spike_without_systemic_confirmation() {
    let mut features = BTreeMap::new();
    features.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 0.94);
    features.insert(FEATURE_STRUCTURAL_SCORE.to_string(), 0.68);
    features.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.43);
    features.insert(FEATURE_US_VIX_LEVEL.to_string(), 38.57);
    features.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 1.85);
    features.insert(FEATURE_US_STLFSI_LEVEL.to_string(), -0.34);
    features.insert(FEATURE_US_NFCI_LEVEL.to_string(), -0.36);
    features.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 5.33);
    features.insert(FEATURE_US_USDJPY_LEVEL.to_string(), 143.95);
    features.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -16.82);

    let carry = resolve_probability_feature_value("family_proxy__jpy_carry", &features).unwrap();

    assert!(carry < 0.38);
}

#[test]
fn mixed_systemic_proxy_requires_chronic_pressure_anchor() {
    let mut features = BTreeMap::new();
    features.insert(FEATURE_OVERALL_SCORE.to_string(), 78.0);
    features.insert(FEATURE_TRIGGER_SCORE.to_string(), 74.0);
    features.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 70.0);
    features.insert(FEATURE_US_VIX_LEVEL.to_string(), 34.0);
    features.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 1.1);
    features.insert(FEATURE_US_NFCI_LEVEL.to_string(), 0.0);
    features.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), 0.6);
    features.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), 0.5);

    let mixed =
        resolve_probability_feature_value("family_proxy__mixed_systemic", &features).unwrap();

    assert!(mixed < 0.20);
}

#[test]
fn score_tail_features_support_normalized_score_inputs() {
    let mut features = BTreeMap::new();
    features.insert(FEATURE_OVERALL_SCORE.to_string(), 0.60);
    features.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.58);

    let overall_tail =
        resolve_probability_feature_value("tail_pos__overall_score__55", &features).unwrap();
    let trigger_tail =
        resolve_probability_feature_value("tail_pos__trigger_score__50", &features).unwrap();

    assert!((overall_tail - 0.05).abs() < 1e-9);
    assert!((trigger_tail - 0.08).abs() < 1e-9);
}

#[test]
fn mixed_systemic_proxy_supports_normalized_score_inputs() {
    let mut features = BTreeMap::new();
    features.insert(FEATURE_OVERALL_SCORE.to_string(), 0.52);
    features.insert(FEATURE_TRIGGER_SCORE.to_string(), 0.23);
    features.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 0.53);
    features.insert(FEATURE_US_VIX_LEVEL.to_string(), 18.49);
    features.insert(FEATURE_US_BAA_10Y_SPREAD_LEVEL.to_string(), 2.75);
    features.insert(FEATURE_US_CURVE_10Y2Y_LEVEL.to_string(), 2.58);
    features.insert(FEATURE_US_NFCI_LEVEL.to_string(), -0.546);
    features.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), 2.51);

    let mixed =
        resolve_probability_feature_value("family_proxy__mixed_systemic", &features).unwrap();

    assert!(mixed > 0.30 && mixed <= 1.0);
}

#[test]
fn shared_probability_scorer_uses_stats_and_fill_values() {
    let model = LogisticProbabilityModel {
        intercept: 0.5,
        feature_transform: PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1.to_string(),
        feature_stats: vec![
            ProbabilityFeatureStat {
                name: FEATURE_OVERALL_SCORE.to_string(),
                mean: 50.0,
                std_dev: 10.0,
                fill_value: 42.0,
            },
            ProbabilityFeatureStat {
                name: FEATURE_US_VIX_LEVEL.to_string(),
                mean: 20.0,
                std_dev: 5.0,
                fill_value: 18.0,
            },
        ],
        coefficients: vec![
            ProbabilityCoefficient {
                name: FEATURE_OVERALL_SCORE.to_string(),
                weight: 0.4,
            },
            ProbabilityCoefficient {
                name: FEATURE_US_VIX_LEVEL.to_string(),
                weight: 0.2,
            },
        ],
    };
    let mut features = BTreeMap::new();
    features.insert(FEATURE_OVERALL_SCORE.to_string(), 60.0);

    let probability = score_logistic_probability_model(&model, &features);

    assert!(probability > 0.69 && probability < 0.70);
}

#[test]
fn shared_probability_scorer_exposes_feature_contributions() {
    let model = LogisticProbabilityModel {
        intercept: 0.5,
        feature_transform: PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1.to_string(),
        feature_stats: vec![
            ProbabilityFeatureStat {
                name: FEATURE_OVERALL_SCORE.to_string(),
                mean: 50.0,
                std_dev: 10.0,
                fill_value: 42.0,
            },
            ProbabilityFeatureStat {
                name: FEATURE_US_VIX_LEVEL.to_string(),
                mean: 20.0,
                std_dev: 5.0,
                fill_value: 18.0,
            },
        ],
        coefficients: vec![
            ProbabilityCoefficient {
                name: FEATURE_OVERALL_SCORE.to_string(),
                weight: 0.4,
            },
            ProbabilityCoefficient {
                name: FEATURE_US_VIX_LEVEL.to_string(),
                weight: 0.2,
            },
        ],
    };
    let mut features = BTreeMap::new();
    features.insert(FEATURE_OVERALL_SCORE.to_string(), 60.0);

    let diagnostics = score_logistic_probability_model_with_diagnostics(&model, &features);

    assert_eq!(diagnostics.feature_contributions.len(), 2);
    assert_eq!(
        diagnostics.feature_contributions[0].name,
        FEATURE_OVERALL_SCORE
    );
    assert!((diagnostics.feature_contributions[0].contribution - 0.4).abs() < 1e-12);
    assert_eq!(
        diagnostics.feature_contributions[1].name,
        FEATURE_US_VIX_LEVEL
    );
    assert!((diagnostics.feature_contributions[1].raw_value - 18.0).abs() < 1e-12);
    let contribution_sum = diagnostics
        .feature_contributions
        .iter()
        .map(|item| item.contribution)
        .sum::<f64>();
    assert!((diagnostics.linear_score - (diagnostics.intercept + contribution_sum)).abs() < 1e-12);
    assert!(
        (diagnostics.probability - score_logistic_probability_model(&model, &features)).abs()
            < 1e-12
    );
}

#[test]
fn horizon_bundle_score_without_overlays_matches_base_probability() {
    let horizon = ProbabilityHorizonBundle {
        horizon_days: 60,
        decision_threshold: None,
        threshold_diagnostics: None,
        raw_model: LogisticProbabilityModel {
            intercept: 0.0,
            feature_transform: PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1.to_string(),
            feature_stats: Vec::new(),
            coefficients: Vec::new(),
        },
        calibration: None,
        evaluation: HorizonEvaluationSummary::default(),
        family_overlays: Vec::new(),
        family_overlay_audits: Vec::new(),
    };
    let features = BTreeMap::new();

    let score = score_probability_horizon_bundle(&horizon, &features);

    assert_eq!(score.raw_probability, 0.5);
    assert_eq!(score.calibrated_probability, 0.5);
    assert_eq!(score.final_probability, 0.5);
    assert!(score.overlay_contributions.is_empty());
}

#[test]
fn horizon_bundle_score_blends_family_overlay_when_gate_is_visible() {
    let base_model = LogisticProbabilityModel {
        intercept: 0.0,
        feature_transform: PROBABILITY_FEATURE_TRANSFORM_FAMILY_CONDITIONAL_V1.to_string(),
        feature_stats: Vec::new(),
        coefficients: Vec::new(),
    };
    let overlay_model = LogisticProbabilityModel {
        intercept: 2.0,
        feature_transform: PROBABILITY_FEATURE_TRANSFORM_FAMILY_CONDITIONAL_V1.to_string(),
        feature_stats: Vec::new(),
        coefficients: Vec::new(),
    };
    let horizon = ProbabilityHorizonBundle {
        horizon_days: 60,
        decision_threshold: None,
        threshold_diagnostics: None,
        raw_model: base_model,
        calibration: None,
        evaluation: HorizonEvaluationSummary::default(),
        family_overlays: vec![ProbabilityFamilyOverlayBundle {
            family_id: "jpy_carry".to_string(),
            gate_feature: "family_proxy__jpy_carry".to_string(),
            gate_threshold: 0.2,
            gate_slope: 8.0,
            blend_weight: 0.4,
            raw_model: overlay_model,
            calibration: None,
            decision_threshold: None,
            evaluation: None,
            note: "test overlay".to_string(),
        }],
        family_overlay_audits: Vec::new(),
    };
    let mut features = BTreeMap::new();
    features.insert(FEATURE_US_USDJPY_LEVEL.to_string(), 160.0);
    features.insert(FEATURE_US_USDJPY_CHANGE_20D.to_string(), -8.0);
    features.insert(FEATURE_US_FED_FUNDS_LEVEL.to_string(), 5.5);
    features.insert(FEATURE_EXTERNAL_DIMENSION_SCORE.to_string(), 65.0);

    let score = score_probability_horizon_bundle(&horizon, &features);

    assert!(score.final_probability > score.calibrated_probability);
    assert_eq!(score.overlay_contributions.len(), 1);
    assert_eq!(score.overlay_contributions[0].family_id, "jpy_carry");
    assert!(score.overlay_contributions[0].blend > 0.0);
}

#[test]
fn shared_platt_calibration_clips_to_input_bounds() {
    let calibration = PlattCalibrationArtifact {
        alpha: 2.0,
        beta: -1.0,
        min_input: 0.2,
        max_input: 0.8,
    };

    let below = apply_platt_probability_calibration(0.05, &calibration);
    let at_min = apply_platt_probability_calibration(0.2, &calibration);
    let above = apply_platt_probability_calibration(0.95, &calibration);
    let at_max = apply_platt_probability_calibration(0.8, &calibration);

    assert!((below - at_min).abs() < 1e-12);
    assert!((above - at_max).abs() < 1e-12);
}
