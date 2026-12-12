use std::collections::BTreeMap;

pub const FEATURE_OVERALL_SCORE: &str = "overall_score";
pub const FEATURE_EXTERNAL_SHOCK_SCORE: &str = "external_shock_score";
pub const FEATURE_HEURISTIC_P_5D: &str = "heuristic_p_5d";
pub const FEATURE_HEURISTIC_P_20D: &str = "heuristic_p_20d";
pub const FEATURE_HEURISTIC_P_60D: &str = "heuristic_p_60d";
pub const FEATURE_COVERAGE_SCORE: &str = "coverage_score";
pub const FEATURE_BUCKET_MONTHS_OR_HIGHER: &str = "bucket_months_or_higher";
pub const FEATURE_BUCKET_WEEKS_OR_HIGHER: &str = "bucket_weeks_or_higher";
pub const FEATURE_BUCKET_NOW: &str = "bucket_now";
pub const FEATURE_FRESHNESS_DELAYED_OR_WORSE: &str = "freshness_delayed_or_worse";
pub const FEATURE_FRESHNESS_STALE_OR_MISSING: &str = "freshness_stale_or_missing";
pub const FEATURE_STRUCTURAL_SCORE: &str = "structural_score";
pub const FEATURE_TRIGGER_SCORE: &str = "trigger_score";
pub const FEATURE_EXTERNAL_DIMENSION_SCORE: &str = "external_dimension_score";
pub const FEATURE_US_VIX_LEVEL: &str = "us_vix_level";
pub const FEATURE_US_VIX_CHANGE_5D: &str = "us_vix_change_5d";
pub const FEATURE_US_VIX_CHANGE_20D: &str = "us_vix_change_20d";
pub const FEATURE_US_CURVE_10Y2Y_LEVEL: &str = "us_curve_10y2y_level";
pub const FEATURE_US_CURVE_10Y2Y_CHANGE_20D: &str = "us_curve_10y2y_change_20d";
pub const FEATURE_US_BAA_10Y_SPREAD_LEVEL: &str = "us_baa_10y_spread_level";
pub const FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D: &str = "us_baa_10y_spread_change_20d";
pub const FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D: &str = "us_baa_10y_spread_acceleration_20d";
pub const FEATURE_US_FED_FUNDS_LEVEL: &str = "us_fed_funds_level";
pub const FEATURE_US_SOFR_EFFR_SPREAD_LEVEL: &str = "us_sofr_effr_spread_level";
pub const FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D: &str = "us_sofr_effr_spread_change_20d";
pub const FEATURE_US_NFCI_LEVEL: &str = "us_nfci_level";
pub const FEATURE_US_NFCI_CHANGE_20D: &str = "us_nfci_change_20d";
pub const FEATURE_US_STLFSI_LEVEL: &str = "us_stlfsi_level";
pub const FEATURE_US_STLFSI_CHANGE_20D: &str = "us_stlfsi_change_20d";
pub const FEATURE_US_UNEMPLOYMENT_LEVEL: &str = "us_unemployment_level";
pub const FEATURE_US_UNEMPLOYMENT_CHANGE_12M: &str = "us_unemployment_change_12m";
pub const FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M: &str = "us_unemployment_acceleration_6m";
pub const FEATURE_US_HOUSING_STARTS_LEVEL: &str = "us_housing_starts_level";
pub const FEATURE_US_REAL_GDP_GROWTH_LEVEL: &str = "us_real_gdp_growth_level";
pub const FEATURE_US_REAL_GDP_GROWTH_CHANGE_2Y: &str = "us_real_gdp_growth_change_2y";
pub const FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y: &str = "us_real_gdp_growth_deceleration_2y";
pub const FEATURE_US_RECESSION_INDICATOR: &str = "us_recession_indicator";
pub const FEATURE_US_RECESSION_DURATION: &str = "us_recession_duration";
pub const FEATURE_US_FEDERAL_DEBT_GDP_LEVEL: &str = "us_federal_debt_gdp_level";
pub const FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y: &str = "us_federal_debt_gdp_change_5y";
pub const FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_8Y: &str = "us_federal_debt_gdp_change_8y";
pub const FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL: &str = "us_federal_deficit_gdp_level";
pub const FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y: &str = "us_federal_deficit_gdp_impulse_3y";
pub const FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y: &str =
    "us_federal_deficit_gdp_rolling_sum_5y";
pub const FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL: &str = "us_household_debt_service_level";
pub const FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y: &str = "us_household_debt_service_change_3y";
pub const FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y: &str =
    "us_household_debt_service_percentile_10y";
pub const FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION: &str = "us_curve_10y2y_inversion_duration";
pub const FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL: &str =
    "us_curve_10y2y_inversion_depth_integral";
pub const FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y: &str = "us_baa_10y_spread_percentile_10y";
pub const FEATURE_US_NFCI_PERCENTILE_10Y: &str = "us_nfci_percentile_10y";
pub const FEATURE_US_STLFSI_PERCENTILE_10Y: &str = "us_stlfsi_percentile_10y";
pub const FEATURE_US_USDJPY_LEVEL: &str = "us_usdjpy_level";
pub const FEATURE_US_USDJPY_CHANGE_20D: &str = "us_usdjpy_change_20d";
pub const PROBABILITY_MODEL_FAMILY_LINEAR_V1: &str = "linear_v1";
pub const PROBABILITY_MODEL_FAMILY_INTERACTION_TAIL_V1: &str = "interaction_tail_v1";
pub const PROBABILITY_MODEL_FAMILY_FAMILY_CONDITIONAL_V1: &str = "family_conditional_v1";
pub const PROBABILITY_MODEL_FAMILY_FAMILY_HYBRID_V1: &str = "family_hybrid_v1";
pub const PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1: &str = "identity_v1";
pub const PROBABILITY_FEATURE_TRANSFORM_INTERACTION_TAIL_V1: &str = "interaction_tail_v1";
pub const PROBABILITY_FEATURE_TRANSFORM_FAMILY_CONDITIONAL_V1: &str = "family_conditional_v1";
pub const PROBABILITY_FEATURE_TRANSFORM_FAMILY_HYBRID_V1: &str = "family_hybrid_v1";
pub const PROBABILITY_FEATURE_TRANSFORM_FAMILY_HYBRID_60D_V1: &str = "family_hybrid_60d_v1";

pub const TRANSITIONAL_PROBABILITY_BUNDLE_FEATURES: &[&str] = &[
    FEATURE_OVERALL_SCORE,
    FEATURE_EXTERNAL_SHOCK_SCORE,
    FEATURE_HEURISTIC_P_5D,
    FEATURE_HEURISTIC_P_20D,
    FEATURE_HEURISTIC_P_60D,
    FEATURE_COVERAGE_SCORE,
    FEATURE_BUCKET_MONTHS_OR_HIGHER,
    FEATURE_BUCKET_WEEKS_OR_HIGHER,
    FEATURE_BUCKET_NOW,
    FEATURE_FRESHNESS_DELAYED_OR_WORSE,
    FEATURE_FRESHNESS_STALE_OR_MISSING,
];

pub const FORMAL_PROBABILITY_BUNDLE_FEATURES: &[&str] = &[
    FEATURE_OVERALL_SCORE,
    FEATURE_STRUCTURAL_SCORE,
    FEATURE_TRIGGER_SCORE,
    FEATURE_EXTERNAL_DIMENSION_SCORE,
    FEATURE_COVERAGE_SCORE,
    FEATURE_US_VIX_LEVEL,
    FEATURE_US_VIX_CHANGE_5D,
    FEATURE_US_VIX_CHANGE_20D,
    FEATURE_US_CURVE_10Y2Y_LEVEL,
    FEATURE_US_CURVE_10Y2Y_CHANGE_20D,
    FEATURE_US_BAA_10Y_SPREAD_LEVEL,
    FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D,
    FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D,
    FEATURE_US_FED_FUNDS_LEVEL,
    FEATURE_US_SOFR_EFFR_SPREAD_LEVEL,
    FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D,
    FEATURE_US_NFCI_LEVEL,
    FEATURE_US_NFCI_CHANGE_20D,
    FEATURE_US_STLFSI_LEVEL,
    FEATURE_US_STLFSI_CHANGE_20D,
    FEATURE_US_UNEMPLOYMENT_LEVEL,
    FEATURE_US_UNEMPLOYMENT_CHANGE_12M,
    FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M,
    FEATURE_US_HOUSING_STARTS_LEVEL,
    FEATURE_US_REAL_GDP_GROWTH_LEVEL,
    FEATURE_US_REAL_GDP_GROWTH_CHANGE_2Y,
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
    FEATURE_US_USDJPY_LEVEL,
    FEATURE_US_USDJPY_CHANGE_20D,
];

pub const PROBABILITY_BUNDLE_FEATURES: &[&str] = TRANSITIONAL_PROBABILITY_BUNDLE_FEATURES;
pub const INTERACTION_TAIL_DERIVED_FEATURES: &[&str] = &[
    "interaction__overall_score__us_vix_level",
    "interaction__structural_score__trigger_score",
    "interaction__trigger_score__us_vix_level",
    "interaction__trigger_score__us_usdjpy_change_20d",
    "interaction__external_dimension_score__us_usdjpy_level",
    "interaction__us_curve_10y2y_level__us_fed_funds_level",
    "interaction__us_nfci_level__us_stlfsi_level",
    "interaction__us_baa_10y_spread_level__us_vix_level",
    "interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y",
    "tail_pos__us_vix_level__24",
    "tail_pos__us_vix_level__32",
    "tail_pos__us_baa_10y_spread_level__2",
    "tail_pos__us_stlfsi_level__1",
    "tail_pos__us_usdjpy_level__145",
    "tail_abs_pos__us_usdjpy_change_20d__4",
    "tail_neg__us_curve_10y2y_level__0",
    "tail_pos__overall_score__55",
    "tail_pos__structural_score__52",
    "tail_pos__trigger_score__50",
    "tail_pos__external_dimension_score__50",
];

pub const FAMILY_CONDITIONAL_DERIVED_FEATURES: &[&str] = &[
    "family_proxy__systemic_credit",
    "family_proxy__banking_fragility",
    "family_proxy__banking_pre_event",
    "family_proxy__mixed_systemic",
    "family_proxy__rate_shock",
    "family_proxy__acute_liquidity",
    "family_proxy__jpy_carry",
    "family_proxy__macro_fiscal_fragility",
    "family_proxy__imminent_stress",
    "family_context__banking_fragility__trigger_score",
    "family_context__systemic_credit__structural_score",
    "family_context__systemic_credit__trigger_score",
    "family_context__systemic_credit__external_dimension_score",
    "family_context__mixed_systemic__trigger_score",
    "family_context__rate_shock__external_dimension_score",
    "family_context__acute_liquidity__trigger_score",
    "family_context__jpy_carry__external_dimension_score",
    "family_context__macro_fiscal_fragility__trigger_score",
    "family_context__macro_fiscal_fragility__structural_score",
];

pub const FAMILY_HYBRID_60D_DERIVED_FEATURES: &[&str] = &["family_proxy__banking_pre_event"];

pub fn probability_feature_names_for_transform(
    base_feature_names: &[String],
    feature_transform: &str,
) -> Vec<String> {
    let mut names = base_feature_names.to_vec();
    if feature_transform == PROBABILITY_FEATURE_TRANSFORM_INTERACTION_TAIL_V1
        || feature_transform == PROBABILITY_FEATURE_TRANSFORM_FAMILY_CONDITIONAL_V1
        || feature_transform == PROBABILITY_FEATURE_TRANSFORM_FAMILY_HYBRID_V1
        || feature_transform == PROBABILITY_FEATURE_TRANSFORM_FAMILY_HYBRID_60D_V1
    {
        for feature_name in INTERACTION_TAIL_DERIVED_FEATURES {
            if !names.iter().any(|existing| existing == feature_name) {
                names.push((*feature_name).to_string());
            }
        }
    }
    if feature_transform == PROBABILITY_FEATURE_TRANSFORM_FAMILY_CONDITIONAL_V1
        || feature_transform == PROBABILITY_FEATURE_TRANSFORM_FAMILY_HYBRID_V1
    {
        for feature_name in FAMILY_CONDITIONAL_DERIVED_FEATURES {
            if !names.iter().any(|existing| existing == feature_name) {
                names.push((*feature_name).to_string());
            }
        }
    }
    if feature_transform == PROBABILITY_FEATURE_TRANSFORM_FAMILY_HYBRID_60D_V1 {
        for feature_name in FAMILY_HYBRID_60D_DERIVED_FEATURES {
            if !names.iter().any(|existing| existing == feature_name) {
                names.push((*feature_name).to_string());
            }
        }
    }
    names
}

pub fn resolve_probability_feature_value(
    feature_name: &str,
    features: &BTreeMap<String, f64>,
) -> Option<f64> {
    if let Some(value) = features.get(feature_name) {
        return Some(*value);
    }

    let parts = feature_name.split("__").collect::<Vec<_>>();
    if parts.first() == Some(&"interaction") && parts.len() > 2 {
        return resolve_interaction_feature_value(&parts[1..], features);
    }
    match parts.as_slice() {
        ["tail_pos", base, threshold] => {
            let value = resolve_probability_feature_value(base, features)?;
            let threshold = normalize_score_threshold(base, value, threshold.parse::<f64>().ok()?);
            Some((value - threshold).max(0.0))
        }
        ["tail_neg", base, threshold] => {
            let value = resolve_probability_feature_value(base, features)?;
            let threshold = normalize_score_threshold(base, value, threshold.parse::<f64>().ok()?);
            Some((threshold - value).max(0.0))
        }
        ["tail_abs_pos", base, threshold] => {
            let value = resolve_probability_feature_value(base, features)?;
            let threshold = normalize_score_threshold(base, value, threshold.parse::<f64>().ok()?);
            Some((value.abs() - threshold).max(0.0))
        }
        ["family_proxy", family] => resolve_family_proxy_value(family, features),
        ["family_context", family, base] => Some(
            resolve_family_proxy_value(family, features)?
                * resolve_probability_feature_value(base, features)?,
        ),
        _ => None,
    }
}

fn resolve_interaction_feature_value(
    parts: &[&str],
    features: &BTreeMap<String, f64>,
) -> Option<f64> {
    for split_index in 1..parts.len() {
        let left = parts[..split_index].join("__");
        let right = parts[split_index..].join("__");
        if let (Some(left_value), Some(right_value)) = (
            resolve_probability_feature_value(&left, features),
            resolve_probability_feature_value(&right, features),
        ) {
            return Some(left_value * right_value);
        }
    }
    None
}

fn resolve_family_proxy_value(family: &str, features: &BTreeMap<String, f64>) -> Option<f64> {
    match family {
        "systemic_credit" => Some(
            0.35 * scaled_tail_pos(features, FEATURE_US_BAA_10Y_SPREAD_LEVEL, 2.0, 3.0)?
                + 0.25 * scaled_tail_pos(features, FEATURE_US_STLFSI_LEVEL, 1.0, 3.0)?
                + 0.20 * scaled_tail_pos(features, FEATURE_US_NFCI_LEVEL, 0.25, 1.5)?
                + 0.20 * scaled_tail_pos(features, FEATURE_STRUCTURAL_SCORE, 52.0, 28.0)?,
        ),
        "banking_fragility" => {
            let credit_band = band_pass(features, FEATURE_US_BAA_10Y_SPREAD_LEVEL, 1.90, 0.16)?;
            let vix_tail = scaled_tail_pos(features, FEATURE_US_VIX_LEVEL, 19.8, 6.0)?;
            let trigger_tail = scaled_tail_pos(features, FEATURE_TRIGGER_SCORE, 50.0, 15.0)?;
            let curve_tail = scaled_tail_neg(features, FEATURE_US_CURVE_10Y2Y_LEVEL, -0.65, 0.55)?;
            let funding_tail = scaled_tail_pos(features, FEATURE_US_FED_FUNDS_LEVEL, 4.25, 1.0)?;
            let nfci_stress = scaled_tail_pos(features, FEATURE_US_NFCI_LEVEL, 0.0, 0.6)?;
            let stlfsi_stress = scaled_tail_pos(features, FEATURE_US_STLFSI_LEVEL, 0.25, 1.2)?;
            let calm_financial_stress = (1.0 - nfci_stress).min(1.0 - stlfsi_stress);
            let rate_context = 0.5 * curve_tail + 0.5 * funding_tail;
            Some(
                (credit_band
                    * vix_tail
                    * (0.65 + 0.35 * trigger_tail)
                    * rate_context
                    * calm_financial_stress)
                    .clamp(0.0, 1.0),
            )
        }
        "banking_pre_event" => {
            let credit_band = band_pass(features, FEATURE_US_BAA_10Y_SPREAD_LEVEL, 1.82, 0.14)?;
            let vix_confirmation = scaled_tail_pos(features, FEATURE_US_VIX_LEVEL, 17.8, 3.0)?;
            let trigger_tail = scaled_tail_pos(features, FEATURE_TRIGGER_SCORE, 42.0, 15.0)?;
            let curve_tail = scaled_tail_neg(features, FEATURE_US_CURVE_10Y2Y_LEVEL, -0.65, 0.55)?;
            let funding_tail = scaled_tail_pos(features, FEATURE_US_FED_FUNDS_LEVEL, 4.25, 1.0)?;
            let nfci_stress = scaled_tail_pos(features, FEATURE_US_NFCI_LEVEL, 0.0, 0.6)?;
            let stlfsi_stress = scaled_tail_pos(features, FEATURE_US_STLFSI_LEVEL, 0.25, 1.2)?;
            let calm_financial_stress = (1.0 - nfci_stress).min(1.0 - stlfsi_stress);
            let calm_fx_unwind =
                1.0 - scaled_tail_abs(features, FEATURE_US_USDJPY_CHANGE_20D, 4.0, 2.0)?;
            let rate_context = 0.5 * curve_tail + 0.5 * funding_tail;
            Some(
                (credit_band
                    * vix_confirmation
                    * (0.55 + 0.45 * trigger_tail)
                    * rate_context
                    * calm_financial_stress
                    * calm_fx_unwind)
                    .clamp(0.0, 1.0),
            )
        }
        "mixed_systemic" => {
            let trigger_tail = scaled_tail_pos(features, FEATURE_TRIGGER_SCORE, 42.0, 28.0)?;
            let overall_tail = scaled_tail_pos(features, FEATURE_OVERALL_SCORE, 48.0, 30.0)?;
            let external_tail =
                scaled_tail_pos(features, FEATURE_EXTERNAL_DIMENSION_SCORE, 45.0, 30.0)?;
            let vix_tail = scaled_tail_pos(features, FEATURE_US_VIX_LEVEL, 20.0, 18.0)?;
            let credit_tail = scaled_tail_pos(features, FEATURE_US_BAA_10Y_SPREAD_LEVEL, 1.4, 2.0)?;
            let curve_tail = scaled_tail_neg(features, FEATURE_US_CURVE_10Y2Y_LEVEL, 0.15, 1.6)?;
            let nfci_tail = scaled_tail_pos(features, FEATURE_US_NFCI_LEVEL, 0.10, 0.9)?;
            let usdjpy_change_tail =
                scaled_tail_abs(features, FEATURE_US_USDJPY_CHANGE_20D, 2.5, 6.0)?;
            let chronic_pressure = credit_tail.max(curve_tail).max(nfci_tail);
            let external_confirmation = external_tail.max(usdjpy_change_tail);
            let risk_confirmation = trigger_tail.max(vix_tail).max(external_confirmation);
            let chronic_confirmation = chronic_pressure * (0.30 + 0.70 * risk_confirmation);
            let broad_context = overall_tail * (0.25 + 0.75 * chronic_pressure);
            Some(
                (0.50 * chronic_confirmation
                    + 0.20 * chronic_pressure
                    + 0.15 * broad_context
                    + 0.10 * trigger_tail * chronic_pressure
                    + 0.05 * external_confirmation * chronic_pressure)
                    .clamp(0.0, 1.0),
            )
        }
        "macro_fiscal_fragility" => {
            let growth_slump =
                scaled_tail_neg(features, FEATURE_US_REAL_GDP_GROWTH_LEVEL, 1.0, 4.0)
                    .unwrap_or(0.0);
            let growth_deceleration = scaled_tail_pos(
                features,
                FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y,
                1.0,
                4.0,
            )
            .unwrap_or(0.0);
            let recession_state =
                scaled_tail_pos(features, FEATURE_US_RECESSION_INDICATOR, 0.5, 0.5).unwrap_or(0.0);
            let recession_duration =
                scaled_tail_pos(features, FEATURE_US_RECESSION_DURATION, 1.0, 8.0).unwrap_or(0.0);
            let debt_tail =
                scaled_tail_pos(features, FEATURE_US_FEDERAL_DEBT_GDP_LEVEL, 90.0, 40.0)
                    .unwrap_or(0.0);
            let debt_accumulation =
                scaled_tail_pos(features, FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y, 10.0, 30.0)
                    .unwrap_or(0.0)
                    .max(
                        scaled_tail_pos(
                            features,
                            FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_8Y,
                            15.0,
                            45.0,
                        )
                        .unwrap_or(0.0),
                    );
            let deficit_tail =
                scaled_tail_neg(features, FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL, -4.0, 8.0)
                    .unwrap_or(0.0);
            let deficit_impulse = scaled_tail_pos(
                features,
                FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y,
                2.0,
                8.0,
            )
            .unwrap_or(0.0)
            .max(
                scaled_tail_neg(
                    features,
                    FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y,
                    -15.0,
                    30.0,
                )
                .unwrap_or(0.0),
            );
            let debt_service_tail =
                scaled_tail_pos(features, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL, 10.0, 4.0)
                    .unwrap_or(0.0);
            let household_deterioration = scaled_tail_pos(
                features,
                FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y,
                0.5,
                2.0,
            )
            .unwrap_or(0.0)
            .max(
                scaled_tail_pos(
                    features,
                    FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y,
                    75.0,
                    25.0,
                )
                .unwrap_or(0.0),
            );
            let housing_tail =
                scaled_tail_neg(features, FEATURE_US_HOUSING_STARTS_LEVEL, 1300.0, 700.0)
                    .unwrap_or(0.0);
            let unemployment_tail =
                scaled_tail_pos(features, FEATURE_US_UNEMPLOYMENT_LEVEL, 5.0, 5.0).unwrap_or(0.0);
            let unemployment_deterioration =
                scaled_tail_pos(features, FEATURE_US_UNEMPLOYMENT_CHANGE_12M, 0.5, 3.0)
                    .unwrap_or(0.0)
                    .max(
                        scaled_tail_pos(
                            features,
                            FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M,
                            0.25,
                            2.0,
                        )
                        .unwrap_or(0.0),
                    );
            let curve_integral = scaled_tail_pos(
                features,
                FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL,
                20.0,
                180.0,
            )
            .unwrap_or(0.0)
            .max(
                scaled_tail_pos(
                    features,
                    FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION,
                    60.0,
                    260.0,
                )
                .unwrap_or(0.0),
            );
            let credit_conditions = scaled_tail_pos(
                features,
                FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y,
                75.0,
                25.0,
            )
            .unwrap_or(0.0)
            .max(
                scaled_tail_pos(features, FEATURE_US_NFCI_PERCENTILE_10Y, 75.0, 25.0)
                    .unwrap_or(0.0),
            )
            .max(
                scaled_tail_pos(features, FEATURE_US_STLFSI_PERCENTILE_10Y, 75.0, 25.0)
                    .unwrap_or(0.0),
            );
            let cycle_pressure = growth_slump
                .max(growth_deceleration)
                .max(recession_state)
                .max(recession_duration);
            let fiscal_pressure = debt_tail
                .max(debt_accumulation)
                .max(deficit_tail)
                .max(deficit_impulse);
            let household_pressure = debt_service_tail
                .max(household_deterioration)
                .max(housing_tail);
            Some(
                (0.26 * cycle_pressure
                    + 0.24 * fiscal_pressure
                    + 0.18 * household_pressure
                    + 0.16 * unemployment_tail.max(unemployment_deterioration)
                    + 0.16 * curve_integral.max(credit_conditions))
                .clamp(0.0, 1.0),
            )
        }
        "rate_shock" => Some(
            0.35 * scaled_tail_pos(features, FEATURE_US_FED_FUNDS_LEVEL, 4.0, 3.0)?
                + 0.35 * scaled_tail_neg(features, FEATURE_US_CURVE_10Y2Y_LEVEL, 0.0, 2.0)?
                + 0.15 * scaled_tail_pos(features, FEATURE_EXTERNAL_DIMENSION_SCORE, 50.0, 35.0)?
                + 0.15 * scaled_tail_abs(features, FEATURE_US_USDJPY_CHANGE_20D, 4.0, 8.0)?,
        ),
        "acute_liquidity" => Some(
            0.55 * scaled_tail_pos(features, FEATURE_US_VIX_LEVEL, 32.0, 20.0)?
                + 0.45 * scaled_tail_pos(features, FEATURE_US_STLFSI_LEVEL, 1.0, 3.0)?,
        ),
        "jpy_carry" => {
            let level_tail = scaled_tail_pos(features, FEATURE_US_USDJPY_LEVEL, 145.0, 20.0)?;
            let change_tail = scaled_tail_abs(features, FEATURE_US_USDJPY_CHANGE_20D, 4.0, 8.0)?;
            let strict_funding_tail =
                scaled_tail_pos(features, FEATURE_US_FED_FUNDS_LEVEL, 5.5, 2.5)?;
            let external_tail =
                scaled_tail_pos(features, FEATURE_EXTERNAL_DIMENSION_SCORE, 50.0, 35.0)?;
            let credit_tail =
                scaled_tail_pos(features, FEATURE_US_BAA_10Y_SPREAD_LEVEL, 2.0, 2.0).unwrap_or(0.0);
            let liquidity_tail = scaled_tail_pos(features, FEATURE_US_STLFSI_LEVEL, 0.5, 2.0)
                .unwrap_or(0.0)
                .max(scaled_tail_pos(features, FEATURE_US_NFCI_LEVEL, 0.25, 1.0).unwrap_or(0.0));
            let vix_tail =
                scaled_tail_pos(features, FEATURE_US_VIX_LEVEL, 25.0, 20.0).unwrap_or(0.0);
            let structural_tail =
                scaled_tail_pos(features, FEATURE_STRUCTURAL_SCORE, 60.0, 25.0).unwrap_or(0.0);
            let trigger_tail =
                scaled_tail_pos(features, FEATURE_TRIGGER_SCORE, 55.0, 30.0).unwrap_or(0.0);
            let market_context_tail = vix_tail.max(trigger_tail) * structural_tail;
            let systemic_confirmation = strict_funding_tail
                .max(credit_tail)
                .max(liquidity_tail)
                .max(market_context_tail);
            Some(
                (0.65 * change_tail * systemic_confirmation
                    + 0.20 * external_tail * systemic_confirmation
                    + 0.10 * strict_funding_tail * change_tail
                    + 0.05 * level_tail * change_tail * systemic_confirmation)
                    .clamp(0.0, 1.0),
            )
        }
        "imminent_stress" => {
            // Composite "imminent stress" proxy (bottleneck #2 fix, owner option
            // 甲·特征放大). The 20d positive window is data-scarce (~78 rows), so
            // the raw model spreads its coefficients across weak free features
            // instead of the strong signals. This proxy folds the strongest 20d
            // separation features into one well-separated input, weighted toward
            // the three strongest (trigger_score, overall_score, nfci percentile;
            // 0.70 combined) and supported by curve inversion, STLFSI percentile,
            // and BAA spread widening. Free feature: not in the expected-sign
            // list, so no sign constraint applies. trigger/overall are required
            // (`?`, always present as core scores); supporting signals degrade to
            // 0.0 when absent so every scarce row still receives a value.
            let trigger_tail = scaled_tail_pos(features, FEATURE_TRIGGER_SCORE, 42.0, 15.0)?;
            let overall_tail = scaled_tail_pos(features, FEATURE_OVERALL_SCORE, 50.0, 12.0)?;
            let nfci_tail =
                scaled_tail_pos(features, FEATURE_US_NFCI_PERCENTILE_10Y, 60.0, 25.0)
                    .unwrap_or(0.0);
            let curve_tail =
                scaled_tail_neg(features, FEATURE_US_CURVE_10Y2Y_LEVEL, -0.3, 0.8).unwrap_or(0.0);
            let stlfsi_tail =
                scaled_tail_pos(features, FEATURE_US_STLFSI_PERCENTILE_10Y, 35.0, 20.0)
                    .unwrap_or(0.0);
            let credit_change_tail =
                scaled_tail_pos(features, FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D, 0.05, 0.15)
                    .unwrap_or(0.0);
            Some(
                (0.28 * trigger_tail
                    + 0.22 * overall_tail
                    + 0.20 * nfci_tail
                    + 0.12 * curve_tail
                    + 0.10 * stlfsi_tail
                    + 0.08 * credit_change_tail)
                    .clamp(0.0, 1.0),
            )
        }
        _ => None,
    }
}

fn scaled_tail_pos(
    features: &BTreeMap<String, f64>,
    feature_name: &str,
    threshold: f64,
    scale: f64,
) -> Option<f64> {
    let value = resolve_probability_feature_value(feature_name, features)?;
    let threshold = normalize_score_threshold(feature_name, value, threshold);
    let scale = normalize_score_scale(feature_name, value, scale);
    Some(((value - threshold) / scale.max(1e-6)).clamp(0.0, 1.0))
}

fn scaled_tail_neg(
    features: &BTreeMap<String, f64>,
    feature_name: &str,
    threshold: f64,
    scale: f64,
) -> Option<f64> {
    let value = resolve_probability_feature_value(feature_name, features)?;
    let threshold = normalize_score_threshold(feature_name, value, threshold);
    let scale = normalize_score_scale(feature_name, value, scale);
    Some(((threshold - value) / scale.max(1e-6)).clamp(0.0, 1.0))
}

fn scaled_tail_abs(
    features: &BTreeMap<String, f64>,
    feature_name: &str,
    threshold: f64,
    scale: f64,
) -> Option<f64> {
    let value = resolve_probability_feature_value(feature_name, features)?;
    let threshold = normalize_score_threshold(feature_name, value, threshold);
    let scale = normalize_score_scale(feature_name, value, scale);
    Some(((value.abs() - threshold) / scale.max(1e-6)).clamp(0.0, 1.0))
}

fn band_pass(
    features: &BTreeMap<String, f64>,
    feature_name: &str,
    center: f64,
    half_width: f64,
) -> Option<f64> {
    let value = resolve_probability_feature_value(feature_name, features)?;
    Some((1.0 - (value - center).abs() / half_width.max(1e-6)).clamp(0.0, 1.0))
}

fn normalize_score_threshold(feature_name: &str, feature_value: f64, threshold: f64) -> f64 {
    if uses_normalized_score_units(feature_name)
        && feature_value.abs() <= 1.0
        && threshold.abs() > 1.0
    {
        threshold / 100.0
    } else {
        threshold
    }
}

fn normalize_score_scale(feature_name: &str, feature_value: f64, scale: f64) -> f64 {
    if uses_normalized_score_units(feature_name) && feature_value.abs() <= 1.0 && scale.abs() > 1.0
    {
        scale / 100.0
    } else {
        scale
    }
}

fn uses_normalized_score_units(feature_name: &str) -> bool {
    matches!(
        feature_name,
        FEATURE_OVERALL_SCORE
            | FEATURE_STRUCTURAL_SCORE
            | FEATURE_TRIGGER_SCORE
            | FEATURE_EXTERNAL_DIMENSION_SCORE
            | FEATURE_EXTERNAL_SHOCK_SCORE
    )
}
