use std::collections::BTreeMap;

use chrono::{Datelike, NaiveDate};

use crate::observation_window::{
    observation_history_for_indicator, observation_value_difference_from_tail,
};
use crate::probability_bundle::{
    FEATURE_US_AUCTION_BID_TO_COVER_PCTILE_EXPANDING, FEATURE_US_AUCTION_TAIL_WEAK_STREAK,
    FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D, FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D,
    FEATURE_US_BAA_10Y_SPREAD_LEVEL, FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y,
    FEATURE_US_CREDIT_CCC_OAS_PCTILE_EXPANDING, FEATURE_US_CREDIT_CCC_OAS_STRESS_REGIME,
    FEATURE_US_CREDIT_IG_OAS_PCTILE_EXPANDING, FEATURE_US_CREDIT_IG_OAS_STRESS_REGIME,
    FEATURE_US_CURVE_10Y2Y_CHANGE_20D, FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL,
    FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION, FEATURE_US_CURVE_10Y2Y_LEVEL,
    FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y, FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_8Y,
    FEATURE_US_FEDERAL_DEBT_GDP_LEVEL, FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y,
    FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL, FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y,
    FEATURE_US_FED_FUNDS_LEVEL, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y,
    FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y,
    FEATURE_US_HOUSING_STARTS_LEVEL, FEATURE_US_KBE_SPY_RETURN_SPREAD_20D,
    FEATURE_US_KRE_SPY_RETURN_SPREAD_20D, FEATURE_US_MOVE_CHANGE_20D, FEATURE_US_MOVE_LEVEL,
    FEATURE_US_NFCI_CHANGE_20D, FEATURE_US_NFCI_LEVEL, FEATURE_US_NFCI_PERCENTILE_10Y,
    FEATURE_US_REAL_GDP_GROWTH_CHANGE_2Y, FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y,
    FEATURE_US_REAL_GDP_GROWTH_LEVEL, FEATURE_US_RECESSION_DURATION,
    FEATURE_US_RECESSION_INDICATOR, FEATURE_US_SAHM_RULE_BUILT,
    FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D, FEATURE_US_SOFR_EFFR_SPREAD_LEVEL,
    FEATURE_US_SOFR_IOER_SPREAD_LEVEL, FEATURE_US_STLFSI_CHANGE_20D, FEATURE_US_STLFSI_LEVEL,
    FEATURE_US_STLFSI_PERCENTILE_10Y, FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M,
    FEATURE_US_UNEMPLOYMENT_CHANGE_12M, FEATURE_US_UNEMPLOYMENT_LEVEL,
    FEATURE_US_USDJPY_CHANGE_20D, FEATURE_US_USDJPY_LEVEL, FEATURE_US_VIX_CHANGE_20D,
    FEATURE_US_VIX_CHANGE_5D, FEATURE_US_VIX_LEVEL, FEATURE_US_XLF_SPY_RETURN_SPREAD_20D,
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
    /// Spread where the "other" leg may come from either of two series:
    /// `other_indicator_id` first, falling back to `fallback_indicator_id`
    /// for dates where the primary other-series has no observation. Used for
    /// the IOER→IORB administered policy-rate splice (IOER ends 2021-07-28,
    /// IORB starts 2021-07-29) so SOFR minus the policy rate keeps real
    /// coverage across the handover instead of freezing at the last common
    /// date. On dates where both series report, the primary wins.
    SpreadLatestSpliced {
        other_indicator_id: &'static str,
        fallback_indicator_id: &'static str,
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
    SahmRuleFromMonthly {
        threshold: f64,
    },
    /// Percentile (0–100) of the latest value within its own full history up
    /// to `as_of_date` (expanding window, inclusive of the latest day; only
    /// observations with as_of_date ≤ as_of_date are used, so there is no
    /// look-ahead). `min_observations` guards degenerate early-history
    /// percentiles; `max_staleness_days` returns None once the newest
    /// observation is older than the guard, so background-layer series that
    /// stop being refreshed go stale instead of silently carrying forward.
    /// Resolved through `formal_observation_feature_value` (needs the as_of
    /// date for the staleness guard); the history-only entry point returns
    /// None for this variant.
    ExpandingPercentileRank {
        min_observations: usize,
        max_staleness_days: u32,
    },
    /// 1.0 when the expanding percentile of the latest value is at or above
    /// `threshold`, else 0.0. Same guards and resolution path as
    /// ExpandingPercentileRank.
    ExpandingStressRegimeFlag {
        threshold: f64,
        min_observations: usize,
        max_staleness_days: u32,
    },
    /// Lookback simple-return difference versus another indicator, in
    /// percentage points: (P_t/P_{t-L} − 1) − (Q_t/Q_{t-L} − 1), with both
    /// legs measured over the same calendar window (the other series must
    /// have observations at both dates). Used for bank/financial ETF
    /// relative strength vs SPY (e.g. KRE−SPY: the 2023 SVB window reads
    /// ≈ −28pp). Needs the as_of date for the series filter; the
    /// history-only entry point returns None for this variant.
    RelativeReturnSpreadFromTail {
        other_indicator_id: &'static str,
        lookback: usize,
    },
    /// Count of consecutive most-recent event observations whose value is
    /// above `threshold` (0 when the newest event does not satisfy the
    /// predicate, matching ConsecutiveAboveThresholdDuration). For
    /// event-type series (auction days, not a daily sequence) the streak is
    /// naturally forward-filled between events; `max_staleness_days` returns
    /// None once the newest event is older than the guard, so a source that
    /// stops refreshing goes stale instead of silently carrying the last
    /// streak forward. Needs the as_of date for the staleness guard; the
    /// history-only entry point returns None for this variant.
    EventStreakAboveThreshold {
        threshold: f64,
        max_staleness_days: u32,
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
        feature_name: FEATURE_US_SOFR_IOER_SPREAD_LEVEL,
        indicator_id: "us_liquidity_sofr",
        // IOER ends 2021-07-28 and IORB (the FRED continuation of the same
        // administered rate) starts 2021-07-29; splicing keeps the spread
        // continuously covered from the SOFR start (2018-04) onward.
        transform: FormalObservationFeatureTransform::SpreadLatestSpliced {
            other_indicator_id: "us_liquidity_ioer",
            fallback_indicator_id: "us_liquidity_iorb",
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_SAHM_RULE_BUILT,
        indicator_id: "us_macro_unemployment_rate",
        transform: FormalObservationFeatureTransform::SahmRuleFromMonthly { threshold: 0.5 },
    },
    // IG/CCC long-history background layer (task-5 Kaggle harvest; governance:
    // third-party flag, quality 70, background covariates only). The source
    // series stop at 2026-09-24; max_staleness_days=14 makes the features go
    // stale (None) shortly after the series ends instead of silently carrying
    // the last value forward. Business-day source series have gaps of at most
    // 3 days, so the guard never flickers on normal weekend/holiday cadence.
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_CREDIT_IG_OAS_PCTILE_EXPANDING,
        indicator_id: "us_credit_ig_oas_long_history",
        transform: FormalObservationFeatureTransform::ExpandingPercentileRank {
            min_observations: 250,
            max_staleness_days: 14,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_CREDIT_CCC_OAS_PCTILE_EXPANDING,
        indicator_id: "us_credit_ccc_oas_long_history",
        transform: FormalObservationFeatureTransform::ExpandingPercentileRank {
            min_observations: 250,
            max_staleness_days: 14,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_CREDIT_IG_OAS_STRESS_REGIME,
        indicator_id: "us_credit_ig_oas_long_history",
        transform: FormalObservationFeatureTransform::ExpandingStressRegimeFlag {
            threshold: 90.0,
            min_observations: 250,
            max_staleness_days: 14,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_CREDIT_CCC_OAS_STRESS_REGIME,
        indicator_id: "us_credit_ccc_oas_long_history",
        transform: FormalObservationFeatureTransform::ExpandingStressRegimeFlag {
            threshold: 90.0,
            min_observations: 250,
            max_staleness_days: 14,
        },
    },
    // Stage-2 dimensions (task-14; data from task-10/11/12). MOVE mirrors the
    // VIX level/change pattern on the treasury-implied-volatility series.
    // Bank relative strength uses a new same-window return-spread transform
    // (KRE/KBE/XLF minus SPY over 20 trading days). Auctions are event-type
    // series: bid-to-cover becomes an expanding-percentile demand measure and
    // the tail becomes a consecutive-weak-auction streak; both carry a
    // staleness guard (60 days — healthy inter-auction gaps are ≤ 8 days for
    // bid-to-cover and ≤ 41 days for tail, so the guard only fires when the
    // source stops refreshing, per the IG/CCC lesson).
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_MOVE_LEVEL,
        indicator_id: "us_rates_move_index",
        transform: FormalObservationFeatureTransform::Latest,
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_MOVE_CHANGE_20D,
        indicator_id: "us_rates_move_index",
        transform: FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_KRE_SPY_RETURN_SPREAD_20D,
        indicator_id: "us_market_kre_close",
        transform: FormalObservationFeatureTransform::RelativeReturnSpreadFromTail {
            other_indicator_id: "us_market_spy_close",
            lookback: 20,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_KBE_SPY_RETURN_SPREAD_20D,
        indicator_id: "us_market_kbe_close",
        transform: FormalObservationFeatureTransform::RelativeReturnSpreadFromTail {
            other_indicator_id: "us_market_spy_close",
            lookback: 20,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_XLF_SPY_RETURN_SPREAD_20D,
        indicator_id: "us_market_xlf_close",
        transform: FormalObservationFeatureTransform::RelativeReturnSpreadFromTail {
            other_indicator_id: "us_market_spy_close",
            lookback: 20,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_AUCTION_BID_TO_COVER_PCTILE_EXPANDING,
        indicator_id: "us_auction_bid_to_cover",
        transform: FormalObservationFeatureTransform::ExpandingPercentileRank {
            min_observations: 250,
            max_staleness_days: 60,
        },
    },
    FormalObservationFeatureSpec {
        feature_name: FEATURE_US_AUCTION_TAIL_WEAK_STREAK,
        indicator_id: "us_auction_tail_bp",
        transform: FormalObservationFeatureTransform::EventStreakAboveThreshold {
            threshold: 2.0,
            max_staleness_days: 60,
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
        FormalObservationFeatureTransform::SpreadLatestSpliced {
            other_indicator_id,
            fallback_indicator_id,
        } => {
            return observation_spread_history_with_fallback(
                observations,
                spec.indicator_id,
                other_indicator_id,
                fallback_indicator_id,
                as_of_date,
            )
            .last()
            .map(|(_, value)| *value);
        }
        FormalObservationFeatureTransform::ExpandingPercentileRank {
            min_observations,
            max_staleness_days,
        } => {
            let history =
                observation_history_for_indicator(observations, spec.indicator_id, as_of_date);
            return observation_value_expanding_percentile(
                &history,
                as_of_date,
                min_observations,
                max_staleness_days,
            );
        }
        FormalObservationFeatureTransform::ExpandingStressRegimeFlag {
            threshold,
            min_observations,
            max_staleness_days,
        } => {
            let history =
                observation_history_for_indicator(observations, spec.indicator_id, as_of_date);
            return observation_value_expanding_percentile(
                &history,
                as_of_date,
                min_observations,
                max_staleness_days,
            )
            .map(|percentile| if percentile >= threshold { 1.0 } else { 0.0 });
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
        FormalObservationFeatureTransform::RelativeReturnSpreadFromTail {
            other_indicator_id,
            lookback,
        } => {
            return observation_relative_return_spread_from_tail(
                observations,
                spec.indicator_id,
                other_indicator_id,
                as_of_date,
                lookback,
            );
        }
        FormalObservationFeatureTransform::EventStreakAboveThreshold {
            threshold,
            max_staleness_days,
        } => {
            let history =
                observation_history_for_indicator(observations, spec.indicator_id, as_of_date);
            return observation_value_event_streak_above_threshold(
                &history,
                as_of_date,
                threshold,
                max_staleness_days,
            );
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
        // These transforms need the as_of_date (series fallback and the
        // staleness guard); resolve them through formal_observation_feature_value.
        FormalObservationFeatureTransform::SpreadLatest { .. }
        | FormalObservationFeatureTransform::SpreadLatestSpliced { .. }
        | FormalObservationFeatureTransform::SpreadDifferenceFromTail { .. }
        | FormalObservationFeatureTransform::ExpandingPercentileRank { .. }
        | FormalObservationFeatureTransform::ExpandingStressRegimeFlag { .. }
        | FormalObservationFeatureTransform::RelativeReturnSpreadFromTail { .. }
        | FormalObservationFeatureTransform::EventStreakAboveThreshold { .. } => None,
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
        FormalObservationFeatureTransform::SahmRuleFromMonthly { threshold } => {
            observation_value_sahm_rule_from_monthly(history, threshold)
        }
    }
}

fn observation_value_sahm_rule_from_monthly(
    observations: &[&Observation],
    _threshold: f64,
) -> Option<f64> {
    // Sahm rule on monthly unemployment: value = MA3(latest) - min12(MA3 over
    // the 12 months strictly before the latest month, excl12). The earliest
    // excl12 month (latest-12) needs its own trailing 3-month window, so the
    // minimum history is 15 months (latest-14 .. latest). The trigger flag
    // (value > threshold) is applied by consumers; the feature carries the
    // raw gap in percentage points.
    let latest = observations.last()?;
    if observations.len() < 15 {
        return None;
    }
    let latest_month = (latest.as_of_date.year(), latest.as_of_date.month() as i32);
    let mut monthly_values: BTreeMap<(i32, i32), f64> = BTreeMap::new();
    for observation in observations {
        let month = (observation.as_of_date.year(), observation.as_of_date.month() as i32);
        if month > latest_month {
            continue;
        }
        monthly_values.insert(month, observation.value);
    }
    let moving_average = |month: (i32, i32)| -> Option<f64> {
        sahm_moving_average(&monthly_values, month)
    };
    let latest_ma3 = moving_average(latest_month)?;
    let mut min12: Option<f64> = None;
    // 12 months strictly before the latest month, excluding the latest month
    // itself (excl12), per the verified official Sahm caliber.
    for offset in 1..=12 {
        let total: i32 = latest_month.0 * 12 + (latest_month.1 - 1) - offset;
        let month: (i32, i32) = (total / 12, total % 12 + 1);
        if let Some(value) = moving_average(month) {
            min12 = Some(match min12 {
                Some(current) => current.min(value),
                None => value,
            });
        }
    }
    let min12 = min12?;
    Some(latest_ma3 - min12)
}

fn sahm_moving_average(
    monthly_values: &BTreeMap<(i32, i32), f64>,
    month: (i32, i32),
) -> Option<f64> {
    let (year, month_number) = month;
    let mut sum = 0.0;
    for offset in 0..3 {
        let total: i32 = year * 12 + (month_number - 1) - offset;
        let month_key: (i32, i32) = (total / 12, total % 12 + 1);
        sum += *monthly_values.get(&month_key)?;
    }
    Some(sum / 3.0)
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

fn observation_spread_history_with_fallback(
    observations: &[Observation],
    primary_indicator_id: &str,
    other_indicator_id: &str,
    fallback_indicator_id: &str,
    as_of_date: NaiveDate,
) -> Vec<(NaiveDate, f64)> {
    // Merge the two "other" series into one date->value map. On dates where
    // both series report, the primary (other_indicator_id) wins; otherwise any
    // report fills the slot. For the IOER→IORB splice the two series do not
    // overlap in time (IOER ends 2021-07-28, IORB starts 2021-07-29), so the
    // merge is exactly the continuous administered policy-rate series.
    let mut other_by_date: BTreeMap<NaiveDate, f64> = BTreeMap::new();
    for observation in observations.iter().filter(|observation| {
        observation.as_of_date <= as_of_date
            && (observation.indicator_id == other_indicator_id
                || observation.indicator_id == fallback_indicator_id)
    }) {
        let slot_occupied = other_by_date.contains_key(&observation.as_of_date);
        if observation.indicator_id == other_indicator_id || !slot_occupied {
            other_by_date.insert(observation.as_of_date, observation.value);
        }
    }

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

fn observation_relative_return_spread_from_tail(
    observations: &[Observation],
    primary_indicator_id: &str,
    other_indicator_id: &str,
    as_of_date: NaiveDate,
    lookback: usize,
) -> Option<f64> {
    // Both legs are matched on identical calendar dates. The primary leg
    // defines the window (its newest observation and the observation `lookback`
    // rows earlier — the same index convention as DifferenceFromTail), and the
    // other leg must have observations at both dates; any mismatch yields None
    // rather than a window-drifted value. Result: (primary simple return −
    // other simple return) × 100, in percentage points.
    let primary_history =
        observation_history_for_indicator(observations, primary_indicator_id, as_of_date);
    let latest = primary_history.last()?;
    let previous = primary_history
        .get(primary_history.len().checked_sub(lookback + 1)?)?;
    let other_by_date = observations
        .iter()
        .filter(|observation| {
            observation.indicator_id == other_indicator_id
                && observation.as_of_date <= as_of_date
        })
        .map(|observation| (observation.as_of_date, observation.value))
        .collect::<BTreeMap<_, _>>();
    let other_latest = *other_by_date.get(&latest.as_of_date)?;
    let other_previous = *other_by_date.get(&previous.as_of_date)?;
    let primary_return = latest.value / previous.value - 1.0;
    let other_return = other_latest / other_previous - 1.0;
    Some((primary_return - other_return) * 100.0)
}

fn observation_value_event_streak_above_threshold(
    observations: &[&Observation],
    as_of_date: NaiveDate,
    threshold: f64,
    max_staleness_days: u32,
) -> Option<f64> {
    // Consecutive-event streak ending at the newest observation (0 when the
    // newest event does not satisfy the predicate). Event-type series are
    // naturally forward-filled between events; once the newest event is older
    // than max_staleness_days the feature goes stale (None) instead of
    // carrying the last streak forward when the source stops refreshing.
    let latest = observations.last()?;
    let staleness_days = (as_of_date - latest.as_of_date).num_days();
    if staleness_days > max_staleness_days as i64 {
        return None;
    }
    let streak = observations
        .iter()
        .rev()
        .take_while(|observation| observation.value > threshold)
        .count();
    Some(streak as f64)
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

fn observation_value_expanding_percentile(
    observations: &[&Observation],
    as_of_date: NaiveDate,
    min_observations: usize,
    max_staleness_days: u32,
) -> Option<f64> {
    // Expanding window from the series start through as_of_date (the history
    // is already filtered to as_of_date <= as_of_date upstream, so there is no
    // look-ahead). The percentile is inclusive of the latest observation,
    // matching the PercentileRank convention. Once the newest observation is
    // older than max_staleness_days the feature goes stale (None) instead of
    // silently carrying the last value forward.
    let latest = observations.last()?;
    if observations.len() < min_observations {
        return None;
    }
    let staleness_days = (as_of_date - latest.as_of_date).num_days();
    if staleness_days > max_staleness_days as i64 {
        return None;
    }
    let less_or_equal = observations
        .iter()
        .filter(|observation| observation.value <= latest.value)
        .count();
    Some((less_or_equal as f64 / observations.len() as f64) * 100.0)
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
    use chrono::{Datelike, NaiveDate};

    use crate::{Frequency, Observation};

    use super::{
        formal_observation_feature_value, formal_observation_feature_value_from_history,
        FormalObservationFeatureSpec, FormalObservationFeatureTransform,
        FEATURE_US_AUCTION_BID_TO_COVER_PCTILE_EXPANDING, FEATURE_US_AUCTION_TAIL_WEAK_STREAK,
        FEATURE_US_BAA_10Y_SPREAD_ACCELERATION_20D, FEATURE_US_BAA_10Y_SPREAD_CHANGE_20D,
        FEATURE_US_BAA_10Y_SPREAD_PERCENTILE_10Y, FEATURE_US_CREDIT_CCC_OAS_PCTILE_EXPANDING,
        FEATURE_US_CREDIT_CCC_OAS_STRESS_REGIME, FEATURE_US_CREDIT_IG_OAS_PCTILE_EXPANDING,
        FEATURE_US_CREDIT_IG_OAS_STRESS_REGIME, FEATURE_US_CURVE_10Y2Y_CHANGE_20D,
        FEATURE_US_CURVE_10Y2Y_INVERSION_DEPTH_INTEGRAL, FEATURE_US_CURVE_10Y2Y_INVERSION_DURATION,
        FEATURE_US_FEDERAL_DEBT_GDP_CHANGE_5Y, FEATURE_US_FEDERAL_DEBT_GDP_LEVEL,
        FEATURE_US_FEDERAL_DEFICIT_GDP_IMPULSE_3Y, FEATURE_US_FEDERAL_DEFICIT_GDP_LEVEL,
        FEATURE_US_FEDERAL_DEFICIT_GDP_ROLLING_SUM_5Y, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_CHANGE_3Y,
        FEATURE_US_HOUSEHOLD_DEBT_SERVICE_LEVEL, FEATURE_US_HOUSEHOLD_DEBT_SERVICE_PERCENTILE_10Y,
        FEATURE_US_KBE_SPY_RETURN_SPREAD_20D, FEATURE_US_KRE_SPY_RETURN_SPREAD_20D,
        FEATURE_US_MOVE_CHANGE_20D, FEATURE_US_MOVE_LEVEL, FEATURE_US_NFCI_CHANGE_20D,
        FEATURE_US_NFCI_PERCENTILE_10Y, FEATURE_US_REAL_GDP_GROWTH_DECELERATION_2Y,
        FEATURE_US_REAL_GDP_GROWTH_LEVEL, FEATURE_US_RECESSION_DURATION,
        FEATURE_US_RECESSION_INDICATOR, FEATURE_US_SAHM_RULE_BUILT,
        FEATURE_US_SOFR_EFFR_SPREAD_CHANGE_20D, FEATURE_US_SOFR_EFFR_SPREAD_LEVEL,
        FEATURE_US_SOFR_IOER_SPREAD_LEVEL, FEATURE_US_STLFSI_CHANGE_20D,
        FEATURE_US_STLFSI_PERCENTILE_10Y, FEATURE_US_UNEMPLOYMENT_ACCELERATION_6M,
        FEATURE_US_UNEMPLOYMENT_CHANGE_12M, FEATURE_US_VIX_CHANGE_20D,
        FEATURE_US_VIX_CHANGE_5D, FEATURE_US_VIX_LEVEL, FEATURE_US_XLF_SPY_RETURN_SPREAD_20D,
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

    fn monthly_observation(indicator_id: &str, year: i32, month: u32, value: f64) -> Observation {
        Observation {
            indicator_id: indicator_id.to_string(),
            entity_id: "us".to_string(),
            as_of_date: NaiveDate::from_ymd_opt(year, month, 1).unwrap(),
            period_start: None,
            period_end: None,
            frequency: Frequency::Monthly,
            value,
            unit: "percent".to_string(),
            source_id: "test".to_string(),
            dataset_id: "test".to_string(),
            revision_time: None,
            publication_time: None,
            quality_score: 1.0,
            quality_flags: Vec::new(),
        }
    }

    fn dated_observation(
        indicator_id: &str,
        year: i32,
        month: u32,
        day: u32,
        value: f64,
    ) -> Observation {
        Observation {
            indicator_id: indicator_id.to_string(),
            entity_id: "us".to_string(),
            as_of_date: NaiveDate::from_ymd_opt(year, month, day).unwrap(),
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
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_SOFR_IOER_SPREAD_LEVEL
                && spec.indicator_id == "us_liquidity_sofr"
                && spec.transform
                    == FormalObservationFeatureTransform::SpreadLatestSpliced {
                        other_indicator_id: "us_liquidity_ioer",
                        fallback_indicator_id: "us_liquidity_iorb",
                    }
        }));
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_SAHM_RULE_BUILT
                && spec.indicator_id == "us_macro_unemployment_rate"
                && spec.transform
                    == FormalObservationFeatureTransform::SahmRuleFromMonthly { threshold: 0.5 }
        }));
        for (feature_name, indicator_id) in [
            (
                FEATURE_US_CREDIT_IG_OAS_PCTILE_EXPANDING,
                "us_credit_ig_oas_long_history",
            ),
            (
                FEATURE_US_CREDIT_CCC_OAS_PCTILE_EXPANDING,
                "us_credit_ccc_oas_long_history",
            ),
        ] {
            assert!(
                FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
                    spec.feature_name == feature_name
                        && spec.indicator_id == indicator_id
                        && spec.transform
                            == FormalObservationFeatureTransform::ExpandingPercentileRank {
                                min_observations: 250,
                                max_staleness_days: 14,
                            }
                }),
                "missing expanding percentile spec for {feature_name}"
            );
        }
        for (feature_name, indicator_id) in [
            (
                FEATURE_US_CREDIT_IG_OAS_STRESS_REGIME,
                "us_credit_ig_oas_long_history",
            ),
            (
                FEATURE_US_CREDIT_CCC_OAS_STRESS_REGIME,
                "us_credit_ccc_oas_long_history",
            ),
        ] {
            assert!(
                FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
                    spec.feature_name == feature_name
                        && spec.indicator_id == indicator_id
                        && spec.transform
                            == FormalObservationFeatureTransform::ExpandingStressRegimeFlag {
                                threshold: 90.0,
                                min_observations: 250,
                                max_staleness_days: 14,
                            }
                }),
                "missing expanding stress regime spec for {feature_name}"
            );
        }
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
    fn formal_observation_feature_value_resolves_sahm_rule_from_monthly() {
        // 27 monthly observations (2019-01..2021-03). Latest month MA3 = mean
        // (2021-01, 2021-02, 2021-03) = (4.2+4.3+4.4)/3 = 4.3.
        // excl12 min12 over the 12 months strictly before 2021-03
        // (2020-03..2021-02); each MA3 needs its own trailing window.
        // min MA3 = (3.6+3.7+3.8)/3 (2020-03 window: 2020-01..03) = 3.7.
        // Feature value = 4.3 - 3.7 = 0.6.
        let values = [
            (2019, 1, 3.2),
            (2019, 2, 3.3),
            (2019, 3, 3.4),
            (2019, 4, 3.4),
            (2019, 5, 3.5),
            (2019, 6, 3.5),
            (2019, 7, 3.6),
            (2019, 8, 3.6),
            (2019, 9, 3.6),
            (2019, 10, 3.6),
            (2019, 11, 3.6),
            (2019, 12, 3.5),
            (2020, 1, 3.6),
            (2020, 2, 3.7),
            (2020, 3, 3.8),
            (2020, 4, 3.8),
            (2020, 5, 3.8),
            (2020, 6, 3.9),
            (2020, 7, 3.9),
            (2020, 8, 3.9),
            (2020, 9, 3.9),
            (2020, 10, 3.9),
            (2020, 11, 3.9),
            (2020, 12, 4.0),
            (2021, 1, 4.2),
            (2021, 2, 4.3),
            (2021, 3, 4.4),
        ];
        let observations = values
            .iter()
            .map(|(year, month, value)| monthly_observation("unrate", *year, *month, *value))
            .collect::<Vec<_>>();
        let history = observations.iter().collect::<Vec<_>>();

        let value = formal_observation_feature_value_from_history(
            &history,
            FormalObservationFeatureTransform::SahmRuleFromMonthly { threshold: 0.5 },
        )
        .unwrap();
        assert!((value - 0.6).abs() < 1e-9, "value={value}");
        assert!(value > 0.5);

        // Too few months (14) -> None (earliest excl12 MA3 needs latest-14).
        let short = observations[..14].iter().collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value_from_history(
                &short,
                FormalObservationFeatureTransform::SahmRuleFromMonthly { threshold: 0.5 }
            ),
            None
        );
    }

    #[test]
    fn formal_observation_feature_value_resolves_sofr_ioer_spread_with_iorb_splice() {
        let mut observations = Vec::new();
        // 2019-09-17 repo spike window: SOFR 5.25 vs IOER 2.10 -> 315bp.
        observations.push(dated_observation("us_liquidity_ioer", 2019, 9, 17, 2.10));
        observations.push(dated_observation("us_liquidity_sofr", 2019, 9, 17, 5.25));
        // IOER-era tail: last common date 2021-07-28 (SOFR 0.05 vs IOER 0.15).
        observations.push(dated_observation("us_liquidity_ioer", 2021, 7, 28, 0.15));
        observations.push(dated_observation("us_liquidity_sofr", 2021, 7, 28, 0.05));
        // IORB continuation from 2021-07-29: the policy leg must fall back to
        // IORB instead of freezing at the 2021-07-28 spread.
        observations.push(dated_observation("us_liquidity_iorb", 2021, 7, 29, 0.15));
        observations.push(dated_observation("us_liquidity_sofr", 2021, 7, 29, 0.08));
        // Post-handover widening: 2024-07-15 SOFR 5.34 vs IORB 5.40.
        observations.push(dated_observation("us_liquidity_iorb", 2024, 7, 15, 5.40));
        observations.push(dated_observation("us_liquidity_sofr", 2024, 7, 15, 5.34));

        let spec = FormalObservationFeatureSpec {
            feature_name: FEATURE_US_SOFR_IOER_SPREAD_LEVEL,
            indicator_id: "us_liquidity_sofr",
            transform: FormalObservationFeatureTransform::SpreadLatestSpliced {
                other_indicator_id: "us_liquidity_ioer",
                fallback_indicator_id: "us_liquidity_iorb",
            },
        };
        let at = |date| formal_observation_feature_value(&observations, &spec, date).unwrap();

        // The 315bp window reproduces through the IOER leg.
        assert!(
            (at(NaiveDate::from_ymd_opt(2019, 9, 17).unwrap()) - 3.15).abs() < 1e-9
        );
        // Last IOER-era date.
        assert!((at(NaiveDate::from_ymd_opt(2021, 7, 28).unwrap()) + 0.10).abs() < 1e-9);
        // Handover date uses the IORB fallback leg (0.08 - 0.15 = -0.07).
        assert!(
            (at(NaiveDate::from_ymd_opt(2021, 7, 29).unwrap()) + 0.07).abs() < 1e-9,
            "handover must not freeze at the IOER-era value"
        );
        // Post-handover: real SOFR-IORB spread, not the frozen constant.
        assert!((at(NaiveDate::from_ymd_opt(2024, 7, 15).unwrap()) + 0.06).abs() < 1e-9);

        // Without any policy-rate leg the feature is None: no silent fallback
        // to a stale single-series date.
        let spec_without_policy = FormalObservationFeatureSpec {
            feature_name: FEATURE_US_SOFR_IOER_SPREAD_LEVEL,
            indicator_id: "us_liquidity_sofr",
            transform: FormalObservationFeatureTransform::SpreadLatestSpliced {
                other_indicator_id: "us_liquidity_ioer",
                fallback_indicator_id: "us_liquidity_iorb_absent",
            },
        };
        let softr_only = observations
            .iter()
            .filter(|observation| observation.indicator_id == "us_liquidity_sofr")
            .cloned()
            .chain([dated_observation("us_liquidity_sofr", 2026, 12, 10, 4.05)])
            .collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value(
                &softr_only,
                &spec_without_policy,
                NaiveDate::from_ymd_opt(2026, 12, 10).unwrap()
            ),
            None
        );
    }

    #[test]
    fn formal_observation_feature_value_resolves_expanding_percentile_and_staleness() {
        // 260 daily observations starting 2020-01-01 with values 1..=260,
        // standing in for a long-history background layer series.
        let start = NaiveDate::from_ymd_opt(2020, 1, 1).unwrap();
        let observations = (1..=260usize)
            .map(|index| {
                dated_observation(
                    "credit_background",
                    2020,
                    1,
                    1,
                    index as f64,
                )
            })
            .enumerate()
            .map(|(position, mut observation)| {
                observation.as_of_date = start + chrono::Duration::days(position as i64);
                observation
            })
            .collect::<Vec<_>>();
        let last_date = start + chrono::Duration::days(259);

        let percentile_spec = FormalObservationFeatureSpec {
            feature_name: FEATURE_US_CREDIT_IG_OAS_PCTILE_EXPANDING,
            indicator_id: "credit_background",
            transform: FormalObservationFeatureTransform::ExpandingPercentileRank {
                min_observations: 250,
                max_staleness_days: 14,
            },
        };
        let flag_spec = FormalObservationFeatureSpec {
            feature_name: FEATURE_US_CREDIT_IG_OAS_STRESS_REGIME,
            indicator_id: "credit_background",
            transform: FormalObservationFeatureTransform::ExpandingStressRegimeFlag {
                threshold: 90.0,
                min_observations: 250,
                max_staleness_days: 14,
            },
        };

        // Latest value is the max of its own history -> percentile 100, flag 1.
        assert_eq!(
            formal_observation_feature_value(&observations, &percentile_spec, last_date),
            Some(100.0)
        );
        assert_eq!(
            formal_observation_feature_value(&observations, &flag_spec, last_date),
            Some(1.0)
        );

        // No look-ahead: at observation 255 only the first 255 are visible
        // (latest = 255 = max so far -> 100); before the min_observations
        // guard (249 observations) -> None.
        let mid_date = start + chrono::Duration::days(254);
        assert_eq!(
            formal_observation_feature_value(&observations, &percentile_spec, mid_date),
            Some(100.0)
        );
        let guard_date = start + chrono::Duration::days(248);
        assert_eq!(
            formal_observation_feature_value(&observations, &percentile_spec, guard_date),
            None
        );

        // A latest value in the bottom decile of its own history -> low
        // percentile and flag 0.
        let low_latest = observations
            .iter()
            .cloned()
            .enumerate()
            .map(|(index, mut observation)| {
                if index == 259 {
                    observation.value = 15.0; // <= 10% of the history ranks below it
                }
                observation
            })
            .collect::<Vec<_>>();
        let percentile =
            formal_observation_feature_value(&low_latest, &percentile_spec, last_date).unwrap();
        assert!(percentile <= 10.0, "percentile={percentile}");
        assert_eq!(
            formal_observation_feature_value(&low_latest, &flag_spec, last_date),
            Some(0.0)
        );

        // Staleness guard: 15 days after the last observation -> None even
        // though the history is long enough; within the guard -> still valid.
        assert_eq!(
            formal_observation_feature_value(
                &observations,
                &percentile_spec,
                last_date + chrono::Duration::days(15)
            ),
            None
        );
        assert_eq!(
            formal_observation_feature_value(
                &observations,
                &percentile_spec,
                last_date + chrono::Duration::days(14)
            ),
            Some(100.0)
        );

        // The history-only entry point yields None for these transforms; they
        // resolve through the as_of-aware path.
        let history = observations.iter().collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::ExpandingPercentileRank {
                    min_observations: 250,
                    max_staleness_days: 14,
                }
            ),
            None
        );
        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::SpreadLatestSpliced {
                    other_indicator_id: "us_liquidity_ioer",
                    fallback_indicator_id: "us_liquidity_iorb",
                }
            ),
            None
        );
    }

    #[test]
    fn formal_observation_registry_contains_stage2_specs() {
        // MOVE mirrors the VIX level/change pattern on the treasury vol series.
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_MOVE_LEVEL
                && spec.indicator_id == "us_rates_move_index"
                && spec.transform == FormalObservationFeatureTransform::Latest
        }));
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_MOVE_CHANGE_20D
                && spec.indicator_id == "us_rates_move_index"
                && spec.transform
                    == FormalObservationFeatureTransform::DifferenceFromTail { lookback: 20 }
        }));
        // Bank relative strength: same-window return spread vs SPY.
        for (feature_name, indicator_id) in [
            (
                FEATURE_US_KRE_SPY_RETURN_SPREAD_20D,
                "us_market_kre_close",
            ),
            (
                FEATURE_US_KBE_SPY_RETURN_SPREAD_20D,
                "us_market_kbe_close",
            ),
            (
                FEATURE_US_XLF_SPY_RETURN_SPREAD_20D,
                "us_market_xlf_close",
            ),
        ] {
            assert!(
                FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
                    spec.feature_name == feature_name
                        && spec.indicator_id == indicator_id
                        && spec.transform
                            == FormalObservationFeatureTransform::RelativeReturnSpreadFromTail {
                                other_indicator_id: "us_market_spy_close",
                                lookback: 20,
                            }
                }),
                "missing stage-2 relative return spec for {feature_name}"
            );
        }
        // Auctions: event series made day-frequency safe with staleness guards.
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_AUCTION_BID_TO_COVER_PCTILE_EXPANDING
                && spec.indicator_id == "us_auction_bid_to_cover"
                && spec.transform
                    == FormalObservationFeatureTransform::ExpandingPercentileRank {
                        min_observations: 250,
                        max_staleness_days: 60,
                    }
        }));
        assert!(FORMAL_OBSERVATION_FEATURE_SPECS.iter().any(|spec| {
            spec.feature_name == FEATURE_US_AUCTION_TAIL_WEAK_STREAK
                && spec.indicator_id == "us_auction_tail_bp"
                && spec.transform
                    == FormalObservationFeatureTransform::EventStreakAboveThreshold {
                        threshold: 2.0,
                        max_staleness_days: 60,
                    }
        }));
    }

    #[test]
    fn formal_observation_feature_value_resolves_relative_return_spread() {
        // KRE −20% and SPY +5% over the same 21-observation window (lookback
        // 20) -> (−20 − 5) = −25 percentage points.
        let mut observations = Vec::new();
        for day in 1..=21u32 {
            observations.push(observation("us_market_kre_close", day, 100.0));
            observations.push(observation("us_market_spy_close", day, 200.0));
        }
        for observation in observations.iter_mut() {
            if observation.indicator_id == "us_market_kre_close" {
                observation.value = if observation.as_of_date.day() == 21 {
                    80.0
                } else {
                    100.0
                };
            } else if observation.as_of_date.day() == 21 {
                observation.value = 210.0;
            }
        }
        let spec = FormalObservationFeatureSpec {
            feature_name: FEATURE_US_KRE_SPY_RETURN_SPREAD_20D,
            indicator_id: "us_market_kre_close",
            transform: FormalObservationFeatureTransform::RelativeReturnSpreadFromTail {
                other_indicator_id: "us_market_spy_close",
                lookback: 20,
            },
        };
        let as_of = NaiveDate::from_ymd_opt(2026, 1, 21).unwrap();
        let value = formal_observation_feature_value(&observations, &spec, as_of).unwrap();
        assert!((value + 25.0).abs() < 1e-9, "value={value}");

        // The other leg missing one of the two window dates -> None (no
        // window drift): drop the SPY observation at the window start.
        let gap = observations
            .iter()
            .filter(|observation| {
                !(observation.indicator_id == "us_market_spy_close"
                    && observation.as_of_date.day() == 1)
            })
            .cloned()
            .collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value(&gap, &spec, as_of),
            None
        );

        // Insufficient primary history (< lookback + 1 observations) -> None.
        let short = observations
            .iter()
            .filter(|observation| observation.as_of_date.day() <= 20)
            .cloned()
            .collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value(&short, &spec, as_of),
            None
        );

        // The history-only entry point yields None; it resolves through the
        // as_of-aware path.
        let history = observations.iter().collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::RelativeReturnSpreadFromTail {
                    other_indicator_id: "us_market_spy_close",
                    lookback: 20,
                }
            ),
            None
        );
    }

    #[test]
    fn formal_observation_feature_value_resolves_event_streak_and_staleness() {
        // Auction-like event series (not a daily sequence): values 3.0, 1.0,
        // 2.5, 4.0 on consecutive days. With threshold 2.0 the streak ending
        // at the last event is 2 (4.0 and 2.5 above; 1.0 breaks it).
        let values = [3.0, 1.0, 2.5, 4.0];
        let observations = values
            .iter()
            .enumerate()
            .map(|(index, value)| observation("auction_tail", (index + 1) as u32, *value))
            .collect::<Vec<_>>();
        let spec = FormalObservationFeatureSpec {
            feature_name: FEATURE_US_AUCTION_TAIL_WEAK_STREAK,
            indicator_id: "auction_tail",
            transform: FormalObservationFeatureTransform::EventStreakAboveThreshold {
                threshold: 2.0,
                max_staleness_days: 60,
            },
        };
        let last_day = NaiveDate::from_ymd_opt(2026, 1, 4).unwrap();
        assert_eq!(
            formal_observation_feature_value(&observations, &spec, last_day),
            Some(2.0)
        );

        // Forward-fill between events: an as_of date with no new event keeps
        // the last streak while within the staleness guard.
        assert_eq!(
            formal_observation_feature_value(
                &observations,
                &spec,
                last_day + chrono::Duration::days(10)
            ),
            Some(2.0)
        );

        // Staleness guard: 61 days after the last event -> None; at exactly
        // 60 days -> still valid.
        assert_eq!(
            formal_observation_feature_value(
                &observations,
                &spec,
                last_day + chrono::Duration::days(61)
            ),
            None
        );
        assert_eq!(
            formal_observation_feature_value(
                &observations,
                &spec,
                last_day + chrono::Duration::days(60)
            ),
            Some(2.0)
        );

        // Newest event below the threshold -> streak 0 (not None).
        let calm = observations
            .iter()
            .cloned()
            .chain([observation("auction_tail", 5, 1.5)])
            .collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value(
                &calm,
                &spec,
                NaiveDate::from_ymd_opt(2026, 1, 5).unwrap()
            ),
            Some(0.0)
        );

        // The history-only entry point yields None; it resolves through the
        // as_of-aware path.
        let history = observations.iter().collect::<Vec<_>>();
        assert_eq!(
            formal_observation_feature_value_from_history(
                &history,
                FormalObservationFeatureTransform::EventStreakAboveThreshold {
                    threshold: 2.0,
                    max_staleness_days: 60,
                }
            ),
            None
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
