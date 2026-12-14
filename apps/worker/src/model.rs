use crate::{
    resolve_probability_feature_value, LogisticProbabilityModel, ProbabilityCoefficient,
    ProbabilityFeatureStat, ProbabilityTargetLabelMode, ProbabilityTrainingRow,
    PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1, PROBABILITY_FEATURE_TRANSFORM_INTERACTION_TAIL_V1,
};

mod calibration;
mod constraints;
mod regime;
mod weighting;

pub(crate) use calibration::{
    evaluate_probabilities, fit_platt_calibration, score_logistic_model_for_dataset,
};
pub(crate) use constraints::{
    apply_forward_crisis_coefficient_bound_gradient, apply_forward_crisis_sign_gradient,
    project_forward_crisis_sign_constraints,
};
pub(crate) use regime::{
    apply_regime_pairwise_gradient, forward_crisis_regime_pairwise_targets, RegimePairwiseTarget,
};
use weighting::horizon_positive_class_weight;
pub(crate) use weighting::{
    forward_crisis_has_episode_native_objective,
    forward_crisis_is_protected_no_positive_main_episode_row,
    forward_crisis_positive_sample_weight, logistic_sample_weights, negative_sample_weight,
    positive_sample_action_weight, probability_training_target_label,
};
#[cfg(test)]
pub(crate) use weighting::{forward_crisis_regime_sample_weight, logistic_sample_weight};

pub(crate) fn fit_logistic_model(
    rows: &[ProbabilityTrainingRow],
    feature_names: &[String],
    horizon_days: u32,
    label_mode: ProbabilityTargetLabelMode,
    episode_balanced: bool,
) -> LogisticProbabilityModel {
    let uses_interaction_tail = feature_names.iter().any(|feature_name| {
        feature_name.contains("interaction__") || feature_name.contains("tail_")
    });
    let feature_stats = feature_names
        .iter()
        .map(|feature| build_feature_stat(rows, feature))
        .collect::<Vec<_>>();
    let regime_pairwise_targets: Vec<RegimePairwiseTarget> = forward_crisis_regime_pairwise_targets(
        rows,
        &feature_stats,
        horizon_days,
        label_mode,
        uses_interaction_tail,
    );
    let positive_class_weight = horizon_positive_class_weight(rows, horizon_days, label_mode);
    let mut weights = vec![0.0; feature_names.len()];
    let learning_rate = 0.25;
    let l2 = 0.01;
    let normalized_rows = rows
        .iter()
        .map(|row| normalized_features(row, &feature_stats))
        .collect::<Vec<_>>();
    let labels = rows
        .iter()
        .map(|row| probability_training_target_label(row, horizon_days, label_mode))
        .collect::<Vec<_>>();
    let sample_weights = logistic_sample_weights(
        rows,
        horizon_days,
        positive_class_weight,
        label_mode,
        episode_balanced,
    );
    let mut intercept = initial_intercept(&labels, &sample_weights);
    let sample_weight_sum = sample_weights.iter().copied().sum::<f64>().max(1.0);

    for _ in 0..600 {
        let mut intercept_gradient = 0.0;
        let mut weight_gradients = vec![0.0; weights.len()];
        for ((normalized, label), sample_weight) in normalized_rows
            .iter()
            .zip(labels.iter())
            .zip(sample_weights.iter())
        {
            let prediction = sigmoid(intercept + dot(&weights, normalized.as_slice()));
            let error = (prediction - *label) * *sample_weight;
            intercept_gradient += error;
            for (index, value) in normalized.iter().enumerate() {
                weight_gradients[index] += error * value;
            }
        }
        apply_forward_crisis_sign_gradient(
            &mut weight_gradients,
            &weights,
            feature_names,
            sample_weight_sum,
            horizon_days,
            label_mode,
        );
        apply_forward_crisis_coefficient_bound_gradient(
            &mut weight_gradients,
            &weights,
            feature_names,
            sample_weight_sum,
            horizon_days,
            label_mode,
        );
        apply_regime_pairwise_gradient(
            &mut weight_gradients,
            &weights,
            &regime_pairwise_targets,
            sample_weight_sum,
            horizon_days,
            uses_interaction_tail,
        );
        intercept -= learning_rate * intercept_gradient / sample_weight_sum;
        for (index, weight) in weights.iter_mut().enumerate() {
            *weight -=
                learning_rate * ((weight_gradients[index] / sample_weight_sum) + l2 * *weight);
        }
        project_forward_crisis_sign_constraints(
            &mut weights,
            feature_names,
            horizon_days,
            label_mode,
        );
    }

    LogisticProbabilityModel {
        intercept,
        feature_transform: if uses_interaction_tail {
            PROBABILITY_FEATURE_TRANSFORM_INTERACTION_TAIL_V1.to_string()
        } else {
            PROBABILITY_FEATURE_TRANSFORM_IDENTITY_V1.to_string()
        },
        feature_stats: feature_stats.clone(),
        coefficients: feature_names
            .iter()
            .zip(weights)
            .map(|(feature, weight)| ProbabilityCoefficient {
                name: feature.clone(),
                weight,
            })
            .collect(),
    }
}

pub(crate) fn build_feature_stat(
    rows: &[ProbabilityTrainingRow],
    feature_name: &str,
) -> ProbabilityFeatureStat {
    // Task-13 fix: a missing feature value is *absence of data*, not an
    // observed 0. Features that start after the training split begins (IG/CCC
    // expanding percentiles from 1997-12, SOFR-based spreads from 2018-04,
    // MOVE/bank-equity/auction series, staleness-guarded values) left rows
    // without the key; counting those as 0 pulled the mean toward 0 and
    // inflated the variance (e.g. IG pctile mean 27.4/std 35.6 instead of
    // ~55/~31.6). Compute mean/std over observed values only. Rows without an
    // observation keep receiving `fill_value` (= observed mean, z=0) in
    // `normalized_features`, so the feature stays neutral on those rows
    // instead of dragging the normalization statistics of the whole bundle.
    // Features with full coverage are bit-for-bit unaffected.
    let observed = rows
        .iter()
        .filter_map(|row| resolve_probability_feature_value(feature_name, &row.features))
        .collect::<Vec<_>>();
    let (mean, std_dev) = if observed.is_empty() {
        // Degenerate case: no row observes the feature. Keep the neutral
        // mean-0/z-0 behavior of the old all-zeros path (old std was 1e-6,
        // which normalized to z=0 for every row as well).
        (0.0, 1.0)
    } else {
        let mean = observed.iter().sum::<f64>() / observed.len() as f64;
        let variance = observed
            .iter()
            .map(|value| {
                let diff = value - mean;
                diff * diff
            })
            .sum::<f64>()
            / observed.len() as f64;
        (mean, variance.sqrt().max(1e-6))
    };
    ProbabilityFeatureStat {
        name: feature_name.to_string(),
        mean,
        std_dev,
        fill_value: mean,
    }
}

fn initial_intercept(labels: &[f64], sample_weights: &[f64]) -> f64 {
    let weighted_positive = labels
        .iter()
        .zip(sample_weights)
        .map(|(label, weight)| label * weight)
        .sum::<f64>();
    let weighted_total = sample_weights.iter().sum::<f64>().max(1.0);
    let positive_rate = weighted_positive / weighted_total;
    let clipped = positive_rate.clamp(0.01, 0.99);
    (clipped / (1.0 - clipped)).ln()
}

pub(crate) fn normalized_features(
    row: &ProbabilityTrainingRow,
    feature_stats: &[ProbabilityFeatureStat],
) -> Vec<f64> {
    const Z_SCORE_CLIP: f64 = 5.0;
    feature_stats
        .iter()
        .map(|stat| {
            let value = resolve_probability_feature_value(&stat.name, &row.features)
                .unwrap_or(stat.fill_value);
            let z = (value - stat.mean) / stat.std_dev.max(1e-6);
            z.clamp(-Z_SCORE_CLIP, Z_SCORE_CLIP)
        })
        .collect()
}

fn dot(left: &[f64], right: &[f64]) -> f64 {
    left.iter().zip(right).map(|(l, r)| l * r).sum()
}

fn sigmoid(value: f64) -> f64 {
    1.0 / (1.0 + (-value).exp())
}
