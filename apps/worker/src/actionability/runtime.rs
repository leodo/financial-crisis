use fc_domain::{
    ActionabilityEvaluationSummary, ActionabilityLevel, ProbabilityBlock, ProbabilityHorizonBundle,
};

const FORMAL_MAIN_PREPARE_P60D_THRESHOLD: f64 = 0.10;
const FORMAL_MAIN_HEDGE_P20D_THRESHOLD: f64 = 0.07;
const FORMAL_MAIN_DEFEND_P5D_THRESHOLD: f64 = 0.03;
const FORMAL_MAIN_RUNTIME_PREPARE_P60D_FLOOR: f64 = 0.12;
const FORMAL_MAIN_RUNTIME_HEDGE_P20D_FLOOR: f64 = 0.06;
const FORMAL_MAIN_RUNTIME_DEFEND_P5D_FLOOR: f64 = 0.05;
const FORMAL_MAIN_RUNTIME_PREPARE_P60D_CEILING: f64 = 0.568;
const FORMAL_MAIN_RUNTIME_HEDGE_P20D_CEILING: f64 = 0.282;

#[derive(Debug, Clone, Copy)]
struct RuntimeProbabilityActionThresholds {
    prepare_p60d: f64,
    hedge_p20d: f64,
    defend_p5d: f64,
}

impl RuntimeProbabilityActionThresholds {
    fn from_horizons(horizons: &[ProbabilityHorizonBundle]) -> Self {
        Self {
            prepare_p60d: runtime_horizon_threshold(
                horizons,
                60,
                FORMAL_MAIN_PREPARE_P60D_THRESHOLD,
                FORMAL_MAIN_RUNTIME_PREPARE_P60D_FLOOR,
                Some(FORMAL_MAIN_RUNTIME_PREPARE_P60D_CEILING),
            ),
            hedge_p20d: runtime_horizon_threshold(
                horizons,
                20,
                FORMAL_MAIN_HEDGE_P20D_THRESHOLD,
                FORMAL_MAIN_RUNTIME_HEDGE_P20D_FLOOR,
                Some(FORMAL_MAIN_RUNTIME_HEDGE_P20D_CEILING),
            ),
            defend_p5d: runtime_horizon_threshold(
                horizons,
                5,
                FORMAL_MAIN_DEFEND_P5D_THRESHOLD,
                FORMAL_MAIN_RUNTIME_DEFEND_P5D_FLOOR,
                None,
            ),
        }
    }

    fn severe_now_p20d(self) -> f64 {
        (self.hedge_p20d + 0.20).max(self.hedge_p20d * 2.0)
    }

    fn elevated_weeks_p60d(self) -> f64 {
        (self.prepare_p60d + 0.10).max(self.prepare_p60d * 1.6)
    }

    fn capital_preservation_p5d(self) -> f64 {
        (self.defend_p5d * 1.5).max(self.defend_p5d + 0.02)
    }
}

pub(crate) fn actionability_confidence_from_probability(
    probability: f64,
    decision_threshold: f64,
) -> f64 {
    let threshold = decision_threshold.clamp(0.01, 0.95);
    if probability <= threshold {
        return 0.0;
    }
    let normalized = ((probability - threshold) / (1.0 - threshold)).clamp(0.0, 1.0);
    normalized.powi(2)
}

pub(crate) fn actionability_runtime_fused_scores(
    probabilities: &[f64],
    rows: &[crate::ProbabilityTrainingRow],
    level: ActionabilityLevel,
    decision_threshold: f64,
    horizons: &[ProbabilityHorizonBundle],
) -> Vec<f64> {
    let thresholds = RuntimeProbabilityActionThresholds::from_horizons(horizons);
    probabilities
        .iter()
        .zip(rows)
        .map(|(probability, row)| {
            let confidence =
                actionability_confidence_from_probability(*probability, decision_threshold);
            fuse_actionability_confidence(level, confidence, row, horizons, thresholds)
        })
        .collect()
}

pub(crate) fn evaluate_runtime_fused_actionability_summary(
    probabilities: &[f64],
    rows: &[crate::ProbabilityTrainingRow],
    level: ActionabilityLevel,
    horizon_days: u32,
    decision_threshold: f64,
    horizons: &[ProbabilityHorizonBundle],
) -> ActionabilityEvaluationSummary {
    let fused_scores = actionability_runtime_fused_scores(
        probabilities,
        rows,
        level,
        decision_threshold,
        horizons,
    );
    let fused_threshold = super::threshold::select_actionability_decision_threshold(
        &fused_scores,
        rows,
        horizon_days,
    );
    super::summary::evaluate_actionability_summary(
        &fused_scores,
        rows,
        horizon_days,
        fused_threshold,
    )
}

fn fuse_actionability_confidence(
    level: ActionabilityLevel,
    confidence: f64,
    row: &crate::ProbabilityTrainingRow,
    horizons: &[ProbabilityHorizonBundle],
    thresholds: RuntimeProbabilityActionThresholds,
) -> f64 {
    if confidence <= 0.0 {
        return 0.0;
    }

    let probabilities = probability_block(horizons, row);
    let structural_score = score_feature(row, "structural_score");
    let trigger_score = score_feature(row, "trigger_score");
    let external_shock_score = score_feature(row, "external_dimension_score");

    let context_support = match level {
        ActionabilityLevel::Prepare => {
            0.55 * normalized_score_support(structural_score, 48.0, 62.0)
                + 0.25
                    * normalized_probability_support(
                        probabilities.p_60d,
                        thresholds.prepare_p60d,
                        thresholds.elevated_weeks_p60d(),
                    )
                + 0.20 * normalized_score_support(external_shock_score, 45.0, 60.0)
        }
        ActionabilityLevel::Hedge => {
            0.40 * normalized_score_support(trigger_score, 42.0, 60.0)
                + 0.25 * normalized_score_support(external_shock_score, 44.0, 58.0)
                + 0.20 * normalized_score_support(structural_score, 45.0, 58.0)
                + 0.15
                    * normalized_probability_support(
                        probabilities.p_20d,
                        thresholds.hedge_p20d,
                        thresholds.severe_now_p20d(),
                    )
        }
        ActionabilityLevel::Defend => {
            0.50 * normalized_score_support(trigger_score, 55.0, 68.0)
                + 0.20 * normalized_score_support(external_shock_score, 52.0, 65.0)
                + 0.15 * normalized_score_support(structural_score, 50.0, 62.0)
                + 0.15
                    * normalized_probability_support(
                        probabilities.p_5d,
                        thresholds.defend_p5d,
                        thresholds.capital_preservation_p5d(),
                    )
        }
    }
    .clamp(0.0, 1.0);

    crate::round3((confidence * context_support).clamp(0.0, 1.0))
}

fn probability_block(
    horizons: &[ProbabilityHorizonBundle],
    row: &crate::ProbabilityTrainingRow,
) -> ProbabilityBlock {
    ProbabilityBlock {
        p_5d: runtime_horizon_probability(horizons, row, 5),
        p_20d: runtime_horizon_probability(horizons, row, 20),
        p_60d: runtime_horizon_probability(horizons, row, 60),
    }
}

fn runtime_horizon_probability(
    horizons: &[ProbabilityHorizonBundle],
    row: &crate::ProbabilityTrainingRow,
    horizon_days: u32,
) -> f64 {
    horizons
        .iter()
        .find(|horizon| horizon.horizon_days == horizon_days)
        .map(|horizon| fc_domain::score_probability_horizon_bundle(horizon, &row.features))
        .map(|score| score.final_probability)
        .unwrap_or(0.0)
}

fn runtime_horizon_threshold(
    horizons: &[ProbabilityHorizonBundle],
    horizon_days: u32,
    fallback: f64,
    floor: f64,
    ceiling: Option<f64>,
) -> f64 {
    let threshold = horizons
        .iter()
        .find(|horizon| horizon.horizon_days == horizon_days)
        .and_then(|horizon| horizon.decision_threshold)
        .map(|threshold| threshold.clamp(0.001, 0.99))
        .unwrap_or(fallback);
    ceiling
        .map_or(threshold, |ceiling| threshold.min(ceiling))
        .max(floor)
}

fn score_feature(row: &crate::ProbabilityTrainingRow, name: &str) -> f64 {
    let value = row.features.get(name).copied().unwrap_or(0.0);
    if value.is_finite() && value <= 1.5 {
        value * 100.0
    } else {
        value
    }
}

fn normalized_score_support(value: f64, start: f64, full: f64) -> f64 {
    if full <= start {
        return f64::from(value >= full);
    }
    ((value - start) / (full - start)).clamp(0.0, 1.0)
}

fn normalized_probability_support(value: f64, threshold: f64, full: f64) -> f64 {
    if full <= threshold {
        return f64::from(value >= full);
    }
    ((value - threshold) / (full - threshold)).clamp(0.0, 1.0)
}
