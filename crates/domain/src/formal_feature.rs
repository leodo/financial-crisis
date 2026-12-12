use std::collections::BTreeMap;

use chrono::NaiveDate;

use crate::observation_window::{
    observation_history_for_indicator, observation_value_difference_from_tail,
};
use crate::probability_bundle::{
    FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D, FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D,
    FEATURE_US_BAA_10Y_SPREAD_LEVEL, FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y,
    FEATURE_US_CURVE_10Y2Y_CHANGE_20D, FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL,
    FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION, FEATURE_US_CURVE_10Y2Y_LEVEL,
    FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y, FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_8Y,
    FEATURE_US_FEDERAL_DEBT_GDP_LEVEL, FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y,
    FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL, FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y,
    FEATURE_US_FED_FUNDS_LEVEL, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y,
    FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y,
    FEATURE_US_HOUSING_STARTS_LEVEL, FEATURE_US_NFCI_CHANGE_20D, FEATURE_US_NFCI_LEVEL,
    FEATURE_US_NFCI_PERCENTILE_10Y, FEATURE_US_REAL_GDP_GROWTH_CHANGE_2Y,
    FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y, FEATURE_US_REAL_GDP_GROWTH_LEVEL,
    FEATURE_US_RECESSION_DURATION, FEATURE_US_RECESSION_INDICATOR,
    FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D, FEATURE_US_SOFR_EFFR_SPREAD_LEVEL,
    FEATURE_US_STLFSI_CHANGE_20D, FEATURE_US_STLFSI_LEVEL, FEATURE_US_STLFSI_PERCENTILE_10Y,
    FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M, FEATURE_US_UNEMPLOYMENT_CHANGE_12M,
    FEATURE_US_UNEMPLOYMENT_LEVEL, FEATURE_US_USDJPY_CHANGE_20D, FEATURE_US_USDJPY_LEVEL,
    FEATURE_US_VIX_CHANGE_20D, FEATURE_US_VIX_CHANGE_5D, FEATURE_US_VIX_LEVEL,
};
use crate::Observation;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum FormalObservationFeatureTransform {
    Latest,
    DifferenceFromTail {
        lookback: usize,
    },
    DropFromTail {
        lookback: usize,
    },
    DifferenceAcceleration {
        lookback: usize,
    },
    SpreadLatest {
        other_indicator_id: &'static str,
    },
    SpreadDifferenceFromTail {
        other_indicator_id: &'static str,
        lookback: usize,
    },
    RollingSumFromTail {
        lookback: usize,
    },
    PercentileRank {
        lookback: usize,
    },
    ConsecutiveAboveThresholdDuration {
        threshold: f64,
    },
    ConsecutiveBelowThresholdDuration {
        threshold: f64,
    },
    ConsecutiveBelowThresholdDepthIntegral {
        threshold: f64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FormalObservationFeatureSpec {
    pub feature_name: &'static str,
    pub indicator_id: &'static str,
    pub transform: FormalObservationFeatureTransform,
}

pub const FORMAL_OBSERVATION_FEATURE_SPECS: &[FormalObservationFeatureSpec] = &[
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_VIX_LEVEL,
        indicator_id: "us_market_vix_close",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_VIX_CHANGE_5D,
        indicator_id: "us_market_vix_close",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 5 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_VIX_CHANGE_20D,
        indicator_id: "us_market_vix_close",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_CURVE_10Y2Y_LEVEL,
        indicator_id: "us_rates_yield_curve_10y2y",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_CURVE_10Y2Y_CHANGE_20D,
        indicator_id: "us_rates_yield_curve_10y2y",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION,
        indicator_id: "us_rates_yield_curve_10y2y",
        transform: FormalObservationFeatureTransform::ConsecutiveBelowThresholdDuration {
            threshold: 0.0,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL,
        indicator_id: "us_rates_yield_curve_10y2y",
        transform: FormalObservationFeatureTransform::ConsecutiveBelowThresholdDepthIntegral {
            threshold: 0.0,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_BAA_10Y_SPREAD_LEVEL,
        indicator_id: "us_credit_baa_10y_spread",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D,
        indicator_id: "us_credit_baa_10y_spread",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D,
        indicator_id: "us_credit_baa_10y_spread",
        transform: FormalObservationFeatureTransform::DifferenceAcceleration { lookback: 20 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y,
        indicator_id: "us_credit_baa_10y_spread",
        transform: FormalObservationFeatureTransform::PercentileRank { lookback: 2520 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_FED_FUNDS_LEVEL,
        indicator_id: "us_liquidity_effr",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_SOFR_EFFR_SPREAD_LEVEL,
        indicator_id: "us_liquidity_sofr",
        transform: FormalObservationFeatureTransform::SpreadLatest {
            other_indicator_id: "us_liquidity_effr",
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D,
        indicator_id: "us_liquidity_sofr",
        transform: FormalObservationFeatureTransform::SpreadDifferenceFromTail {
            other_indicator_id: "us_liquidity_effr",
            lookback: 20,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_NFCI_LEVEL,
        indicator_id: "us_liquidity_national_financial_conditions",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_NFCI_CHANGE_20D,
        indicator_id: "us_liquidity_national_financial_conditions",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_NFCI_PERCENTILE_10Y,
        indicator_id: "us_liquidity_national_financial_conditions",
        transform: FormalObservationFeatureTransform::PercentileRank { lookback: 520 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_STLFSI_LEVEL,
        indicator_id: "us_liquidity_financial_stress_stl",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_STLFSI_CHANGE_20D,
        indicator_id: "us_liquidity_financial_stress_stl",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_STLFSI_PERCENTILE_10Y,
        indicator_id: "us_liquidity_financial_stress_stl",
        transform: FormalObservationFeatureTransform::PercentileRank { lookback: 520 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_UNEMPLOYMENT_LEVEL,
        indicator_id: "us_macro_unemployment_rate",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_UNEMPLOYMENT_CHANGE_12M,
        indicator_id: "us_macro_unemployment_rate",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 12 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M,
        indicator_id: "us_macro_unemployment_rate",
        transform: FormalObservationFeatureTransform::DifferenceAcceleration { lookback: 6 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_HOUSING_STARTS_LEVEL,
        indicator_id: "us_real_estate_housing_starts",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_REAL_GDP_GROWTH_LEVEL,
        indicator_id: "us_macro_real_gdp_growth",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_REAL_GDP_GROWTH_CHANGE_2Y,
        indicator_id: "us_macro_real_gdp_growth",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 8 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y,
        indicator_id: "us_macro_real_gdp_growth",
        transform: FormalObservationFeatureTransform::DropFromTail { lookback: 8 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_RECESSION_INDICATOR,
        indicator_id: "us_macro_recession_indicator",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_RECESSION_DURATION,
        indicator_id: "us_macro_recession_indicator",
        transform: FormalObservationFeatureTransform::ConsecutiveAboveThresholdDuration {
            threshold: 0.5,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_FEDERAL_DEBT_GDP_LEVEL,
        indicator_id: "us_fiscal_federal_debt_gdp",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y,
        indicator_id: "us_fiscal_federal_debt_gdp",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_8Y,
        indicator_id: "us_fiscal_federal_debt_gdp",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 32 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL,
        indicator_id: "us_fiscal_federal_deficit_gdp",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y,
        indicator_id: "us_fiscal_federal_deficit_gdp",
        transform: FormalObservationFeatureTransform::DropFromTail { lookback: 3 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y,
        indicator_id: "us_fiscal_federal_deficit_gdp",
        transform: FormalObservationFeatureTransform::RollingSumFromTail { lookback: 5 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL,
        indicator_id: "us_household_debt_service_ratio",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y,
        indicator_id: "us_household_debt_service_ratio",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 12 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y,
        indicator_id: "us_household_debt_service_ratio",
        transform: FormalObservationFeatureTransform::PercentileRank { lookback: 40 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_USDJPY_LEVEL,
        indicator_id: "us_external_usdjpy_level",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_USDJPY_CHANGE_20D,
        indicator_id: "us_external_usdjpy_level",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
    },
];

pub fn formal_observation_feature_value(
    observations: &[Observation],
    spec: &FormalObservationFeatureSpec,
    as_of_date: NaiveDate,
) -> Option<f64> {
    match spec.transform {
        FormalObservationFeatureTransform::SpreadLatest { other_indicator_id } => {
            return observation_spread_history_for_indicators(
                observations,
                spec.indicator_id,
                other_indicator_id,
                as_of_date,
            )
            .last()
            .map(|(_, value)| *value);
        }
        FormalObservationFeatureTransform::SpreadDifferenceFromTail {
            other_indicator_id,
            lookback,
        } => {
            let spread_history = observation_spread_history_for_indicators(
                observations,
                spec.indicator_id,
                other_indicator_id,
                as_of_date,
            );
            return observation_spread_difference_from_tail(&spread_history, lookback);
        }
        _ => {}
    }
    let history = observation_history_for_indicator(observations, spec.indicator_id, as_of_date);
    formal_observation_feature_value_from_history(&history, spec.transform)
}

pub fn formal_observation_feature_value_from_history(
    history: &[&Observation],
    transform: FormalObservationFeatureTransform,
) -> Option<f64> {
    match transform {
        FormalObservationFeatureTransform::Latest => {
            history.last().map(|observation| observation.value)
        }
        FormalObservationFeatureTransform::DifferenceFromTail { lookback } => {
            observation_value_difference_from_tail(history, lookback)
        }
        FormalObservationFeatureTransform::DropFromTail { lookback } => {
            observation_value_drop_from_tail(history, lookback)
        }
        FormalObservationFeatureTransform::DifferenceAcceleration { lookback } => {
            observation_value_difference_acceleration(history, lookback)
        }
        FormalObservationFeatureTransform::SpreadLatest { .. }
        | FormalObservationFeatureTransform::SpreadDifferenceFromTail { .. } => None,
        FormalObservationFeatureTransform::RollingSumFromTail { lookback } => {
            observation_value_rolling_sum_from_tail(history, lookback)
        }
        FormalObservationFeatureTransform::PercentileRank { lookback } => {
            observation_value_percentile_rank_from_tail(history, lookback)
        }
        FormalObservationFeatureTransform::ConsecutiveAboveThresholdDuration { threshold } => {
            observation_value_consecutive_threshold_duration(history, |value| value > threshold)
        }
        FormalObservationFeatureTransform::ConsecutiveBelowThresholdDuration { threshold } => {
            observation_value_consecutive_threshold_duration(history, |value| value < threshold)
        }
        FormalObservationFeatureTransform::ConsecutiveBelowThresholdDepthIntegral { threshold } => {
            observation_value_consecutive_below_threshold_depth_integral(history, threshold)
        }
    }
}

fn observation_value_drop_from_tail(observations: &[&Observation], lookback: usize) -> Option<f64> {
    observation_value_difference_from_tail(observations, lookback).map(|value| -value)
}

fn observation_value_difference_acceleration(
    observations: &[&Observation],
    lookback: usize,
) -> Option<f64> {
    let latest = observations.last()?;
    let previous_index = observations.len().checked_sub(lookback + 1)?;
    let previous = observations.get(previous_index)?;
    let earlier_index = observations.len().checked_sub((lookback * 2) + 1)?;
    let earlier = observations.get(earlier_index)?;
    Some((latest.value - previous.value) - (previous.value - earlier.value))
}

fn observation_spread_history_for_indicators(
    observations: &[Observation],
    primary_indicator_id: &str,
    other_indicator_id: &str,
    as_of_date: NaiveDate,
) -> Vec<(NaiveDate, f64)> {
    let other_by_date = observations
        .iter()
        .filter(|observation| {
            observation.indicator_id == other_indicator_id && observation.as_of_date <= as_of_date
        })
        .map(|observation| (observation.as_of_date, observation.value))
        .collect::<BTreeMap<_, _>>();

    let mut spread_history = observations
        .iter()
        .filter(|observation| {
            observation.indicator_id == primary_indicator_id
                && observation.as_of_date <= as_of_date
                && other_by_date.contains_key(&observation.as_of_date)
        })
        .map(|observation| {
            (
                observation.as_of_date,
                observation.value - other_by_date[&observation.as_of_date],
            )
        })
        .collect::<Vec<_>>();
    spread_history.sort_by_key(|(as_of_date, _)| *as_of_date);
    spread_history
}

fn observation_spread_difference_from_tail(
    spread_history: &[(NaiveDate, f64)],
    lookback: usize,
) -> Option<f64> {
    let latest = spread_history.last()?.1;
    let previous_index = spread_history.len().checked_sub(lookback + 1)?;
    let previous = spread_history.get(previous_index)?.1;
    Some(latest - previous)
}

fn observation_value_rolling_sum_from_tail(
    observations: &[&Observation],
    lookback: usize,
) -> Option<f64> {
    let start = observations.len().checked_sub(lookback)?;
    Some(
        observations[start..]
            .iter()
            .map(|observation| observation.value)
            .sum(),
    )
}

fn observation_value_percentile_rank_from_tail(
    observations: &[&Observation],
    lookback: usize,
) -> Option<f64> {
    let latest = observations.last()?.value;
    let start = observations.len().checked_sub(lookback)?;
    let window = &observations[start..];
    if window.is_empty() {
        return None;
    }
    let less_or_equal = window
        .iter()
        .filter(|observation| observation.value <= latest)
        .count();
    Some((less_or_equal as f64 / window.len() as f64) * 100.0)
}

fn observation_value_consecutive_threshold_duration<F>(
    observations: &[&Observation],
    predicate: F,
) -> Option<f64>
where
    F: Fn(f64) -> bool,
{
    let latest = observations.last()?;
    if !predicate(latest.value) {
        return Some(0.0);
    }
    Some(
        observations
            .iter()
            .rev()
            .take_while(|observation| predicate(observation.value))
            .count() as f64,
    )
}

fn observation_value_consecutive_below_threshold_depth_integral(
    observations: &[&Observation],
    threshold: f64,
) -> Option<f64> {
    let latest = observations.last()?;
    if latest.value >= threshold {
        return Some(0.0);
    }
    Some(
        observations
            .iter()
            .rev()
            .take_while(|observation| observation.value < threshold)
            .map(|observation| threshold - observation.value)
            .sum(),
    )
}

#[cfg(test)]
mod tests {
    use chrono::NaiveDate;

    use crate::{Frequency, Observation};

    use super::{
        formal_observation_feature_value, formal_observation_feature_value_from_history,
        FormalObservationFeatureSpec, FormalObservationFeatureTransform,
        FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D, FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D,
        FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y, FEATURE_US_CURVE_10Y2Y_CHANGE_20D,
        FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL, FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION,
        FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y, FEATURE_US_FEDERAL_DEBT_GDP_LEVEL,
        FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y, FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL,
        FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y,
        FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y,
        FEATURE_US_NFCI_CHANGE_20D, FEATURE_US_NFCI_PERCENTILE_10Y,
        FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y, FEATURE_US_REAL_GDP_GROWTH_LEVEL,
        FEATURE_US_RECESSION_DURATION, FEATURE_US_RECESSION_INDICATOR,
        FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D, FEATURE_US_SOFR_EFFR_SPREAD_LEVEL,
        FEATURE_US_STLFSI_CHANGE_20D, FEATURE_US_STLFSI_PERCENTILE_10Y,
        FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M, FEATURE_US_UNEMPLOYMENT_CHANGE_12M,
        FEATURE_US_VIX_CHANGE_20D, FEATURE_US_VIX_CHANGE_5D, FEATURE_US_VIX_LEVEL,
        FORMAL_OBSERVATION_FEATURE_SPECS,
    };

    fn observation(indicator_id: &str, day: u32, value: f64) -> Observation {
        Observation {
            indicator_id: indicator_id.to_string(),
            entity_id: "us".to_string(),
            as_of_date: NaiveDate::from_ymd_opt(2026, 1, 1).unwrap()
                + chrono::Duration::days((day - 1) as i64),
            period_start: None,
            period_end: None,
            frequency: Frequency::Daily,
            value,
            unit: "index".to_string(),
            source_id: "test".to_string(),
            dataset_id: "test".to_string(),
            revision_time: None,
            publication_time: None,
            quality_score: 1.0,
            quality_flags: Vec::new(),
        }
    }

    #[test]
    fn formal_observation_registry_contains_level_and_tail_specs() {
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_VIX_LEVEL
                && spec.indicator_id == "us_market_vix_close"
                && spec.transform == FormalObservationFeatureTransform::Latest
        }));
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_VIX_CHANGE_5D
                && spec.indicator_id == "us_market_vix_close"
                && spec.transform
                    == FormalObservationFeatureTransform::DifferenceFromTail { lookback: 5 }
        }));
        for feature_name in [
            FEATURE_US_VIX_CHANGE_20D,
            FEATURE_US_CURVE_10Y2Y_CHANGE_20D,
            FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D,
            FEATURE_US_NFCI_CHANGE_20D,
            FEATURE_US_STLFSI_CHANGE_20D,
        ] {
            assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
                spec.feature_name == feature_name
                    && spec.transform
                        == FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 }
            }));
        }
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D
                && spec.indicator_id == "us_credit_baa_10y_spread"
                && spec.transform
                    == FormalObservationFeatureTransform::DifferenceAcceleration { lookback: 20 }
        }));
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_SOFR_EFFR_SPREAD_LEVEL
                && spec.indicator_id == "us_liquidity_sofr"
                && spec.transform
                    == FormalObservationFeatureTransform::SpreadLatest {
                        other_indicator_id: "us_liquidity_effr",
                    }
        }));
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D
                && spec.indicator_id == "us_liquidity_sofr"
                && spec.transform
                    == FormalObservationFeatureTransform::SpreadDifferenceFromTail {
                        other_indicator_id: "us_liquidity_effr",
                        lookback: 20,
                    }
        }));
        for (feature_name, indicator_id) in [
            (FEATURE_US_REAL_GDP_GROWTH_LEVEL, "us_macro_real_gdp_growth"),
            (
                FEATURE_US_RECESSION_INDICATOR,
                "us_macro_recession_indicator",
            ),
            (
                FEATURE_US_FEDERAL_DEBT_GDP_LEVEL,
                "us_fiscal_federal_debt_gdp",
            ),
            (
                FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL,
                "us_fiscal_federal_deficit_gdp",
            ),
            (
                FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL,
                "us_household_debt_service_ratio",
            ),
        ] {
            assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
                spec.feature_name == feature_name
                    && spec.indicator_id == indicator_id
                    && spec.transform == FormalObservationFeatureTransform::Latest
            }));
        }
        for feature_name in [
            FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y,
            FEATURE_US_UNEMPLOYMENT_CHANGE_12M,
            FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M,
            FEATURE_US_RECESSION_DURATION,
            FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y,
            FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y,
            FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y,
            FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y,
            FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION,
            FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL,
            FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y,
            FEATURE_US_NFCI_PERCENTILE_10Y,
            FEATURE_US_STLFSI_PERCENTILE_10Y,
        ] {
            assert!(
                FORMAL_OBSERVATION_FEATURE_SPECS
                    .iter()
                    .any(|spec| spec.feature_name == feature_name),
                "missing formal macro-prior feature spec for {feature_name}"
            );
        }
    }

    #[test]
    fn formal_observation_registry_uses_frequency_aware_percentile_lookbacks() {
        for (feature_name, expected_lookback) in [
            (FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y, 2520),
            (FEATURE_US_NFCI_PERCENTILE_10Y, 520),
            (FEATURE_US_STLFSI_PERCENTILE_10Y, 520),
            (FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y, 40),
        ] {
            assert!(
                FORMAL_OBSERVATION_FEATURE_SPECS
                    .iter()
                    .any(|spec| spec.feature_name == feature_name
                        && spec.transform
                            == FormalObservationFeatureTransform::PercentileRank {
                                lookback: expected_lookback
                            }),
                "unexpected percentile lookback for {feature_name}"
            );
        }
    }

    #[test]
    fn formal_observation_registry_uses_frequency_aware_macro_lookbacks() {
        for (feature_name, expected_transform) in [
            (
                FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y,
                FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
            ),
            (
                FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y,
                FormalObservationFeatureTransform::DropFromTail { lookback: 3 },
            ),
            (
                FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y,
                FormalObservationFeatureTransform::RollingSumFromTail { lookback: 5 },
            ),
        ] {
            assert!(
                FORMAL_OBSERVATION_FEATURE_SPECS
                    .iter()
                    .any(|spec| spec.feature_name == feature_name
                        && spec.transform == expected_transform),
                "unexpected macro lookback for {feature_name}"
            );
        }
    }

    #[test]
    fn formal_observation_feature_value_resolves_latest_and_tail_change() {
        let observations = vec![
            observation("vix", 1, 10.0),
            observation("vix", 2, 14.0),
            observation("vix", 3, 18.0),
        ];
        let latest = FormalObservationFeatureSpec {
            feature_name: "vix_level",
            indicator_id: "vix",
            transform: FormalObservationFeatureTransform::Latest,
        };
        let change = FormalObservationFeatureSpec {
            feature_name: "vix_change_2d",
            indicator_id: "vix",
            transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 2 },
        };

        assert_eq!(
            formal_observation_feature_value(
                &observations,
                &latest,
                NaiveDate::from_ymd_opt(2026, 1, 3).unwrap()
            ),
            Some(18.0)
        );
        assert_eq!(
            formal_observation_feature_value(
                &observations,
                &change,
                NaiveDate::from_ymd_opt(2026, 1, 3).unwrap()
            ),
            Some(8.0)
        );
    }

    #[test]
    fn formal_observation_feature_value_from_history_requires_full_lookback() {
        let observations = vec![observation("vix", 1, 10.0), observation("vix", 2, 12.0)];
        let history = observations.iter().collect::<Vec<_>>();

        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::DifferenceFromTail { lookback: 2 }
            ),
            None
        );
    }

    #[test]
    fn formal_observation_feature_value_resolves_macro_prior_derivatives() {
        let observations = (1..=13)
            .map(|day| observation("macro", day, day as f64))
            .collect::<Vec<_>>();
        let history = observations.iter().collect::<Vec<_>>();

        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::DropFromTail { lookback: 12 }
            ),
            Some(-12.0)
        );
        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::DifferenceAcceleration { lookback: 6 }
            ),
            Some(0.0)
        );
        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::RollingSumFromTail { lookback: 3 }
            ),
            Some(36.0)
        );
        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::PercentileRank { lookback: 10 }
            ),
            Some(100.0)
        );
    }

    #[test]
    fn formal_observation_feature_value_resolves_credit_spread_acceleration() {
        let observations = (1..=41)
            .map(|day| {
                let value = if day <= 21 {
                    (day - 1) as f64 * 0.01
                } else {
                    0.20 + ((day - 21) as f64 * 0.03)
                };
                observation("baa", day, value)
            })
            .collect::<Vec<_>>();
        let history = observations.iter().collect::<Vec<_>>();

        let acceleration = formal_observation_feature_value_from_history(
            &history,
            FormalObservationFeatureTransform::DifferenceAcceleration { lookback: 20 },
        )
        .unwrap();
        assert!((acceleration - 0.4).abs() < 1e-9);
    }

    #[test]
    fn formal_observation_feature_value_resolves_cross_indicator_spread() {
        let mut observations = Vec::new();
        for day in 1..=21 {
            observations.push(observation("us_liquidity_effr", day, 5.0));
            observations.push(observation(
                "us_liquidity_sofr",
                day,
                if day == 1 { 5.03 } else { 5.25 },
            ));
        }
        observations.push(observation("us_liquidity_sofr", 22, 6.0));

        let level = FormalObservationFeatureSpec {
            feature_name: FEATURE_US_SOFR_EFFR_SPREAD_LEVEL,
            indicator_id: "us_liquidity_sofr",
            transform: FormalObservationFeatureTransform::SpreadLatest {
                other_indicator_id: "us_liquidity_effr",
            },
        };
        let change = FormalObservationFeatureSpec {
            feature_name: FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D,
            indicator_id: "us_liquidity_sofr",
            transform: FormalObservationFeatureTransform::SpreadDifferenceFromTail {
                other_indicator_id: "us_liquidity_effr",
                lookback: 20,
            },
        };
        let as_of_date = NaiveDate::from_ymd_opt(2026, 1, 22).unwrap();

        assert_eq!(
            formal_observation_feature_value(&observations, &level, as_of_date),
            Some(0.25)
        );
        assert!(
            (formal_observation_feature_value(&observations, &change, as_of_date).unwrap() - 0.22)
                .abs()
                < 1e-9
        );
    }

    #[test]
    fn formal_observation_feature_value_resolves_duration_and_integral() {
        let values = [0.2, -0.1, -0.3, -0.5];
        let observations = values
            .iter()
            .enumerate()
            .map(|(index, value)| observation("curve", (index + 1) as u32, *value))
            .collect::<Vec<_>>();
        let history = observations.iter().collect::<Vec<_>>();

        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::ConsecutiveBelowThresholdDuration {
                    threshold: 0.0
                }
            ),
            Some(3.0)
        );
        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::ConsecutiveBelowThresholdDepthIntegral {
                    threshold: 0.0
                }
            ),
            Some(0.9)
        );

        let recession_values = [0.0, 1.0, 1.0, 1.0];
        let recession_observations = recession_values
            .iter()
            .enumerate()
            .map(|(index, value)| observation("recession", (index + 1) as u32, *value))
            .collect::<Vec<_>>();
        let recession_history = recession_observations.iter().collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value_from_history(
                &recession_history,
                FormalObservationFeatureTransform::ConsecutiveAboveThresholdDuration {
                    threshold: 0.5
                }
            ),
            Some(3.0)
        );
    }
}
