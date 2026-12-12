use super::*;

#[test]
fn probability_decision_threshold_prefers_precision_over_low_cutoff_noise() {
    let probabilities = vec![0.82, 0.71, 0.24, 0.11, 0.09, 0.08];
    let labels = vec![1.0, 1.0, 0.0, 0.0, 0.0, 0.0];

    let threshold = select_probability_decision_threshold(&probabilities, &labels, 5);

    assert!(threshold >= 0.71);
}

#[test]
fn probability_decision_threshold_allows_low_calibrated_ranges() {
    let probabilities = vec![0.024, 0.021, 0.018, 0.007, 0.006, 0.005];
    let labels = vec![1.0, 1.0, 1.0, 0.0, 0.0, 0.0];

    let threshold = select_probability_decision_threshold(&probabilities, &labels, 60);

    assert!(threshold < 0.05);
    assert!(threshold >= 0.018);
}

#[test]
fn probability_decision_threshold_can_drop_below_one_percent() {
    let probabilities = vec![0.0086, 0.0082, 0.0079, 0.0034, 0.0028, 0.0021];
    let labels = vec![1.0, 1.0, 1.0, 0.0, 0.0, 0.0];

    let threshold = select_probability_decision_threshold(&probabilities, &labels, 20);

    assert!(threshold < 0.01);
    assert!(threshold >= 0.007);
}

#[test]
fn probability_decision_threshold_raises_cutoff_when_low_threshold_is_overbroad() {
    let probabilities = vec![0.38, 0.36, 0.35, 0.34, 0.33, 0.32, 0.31, 0.30, 0.29, 0.28];
    let labels = vec![1.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];

    let threshold = select_probability_decision_threshold(&probabilities, &labels, 20);

    assert!(threshold >= 0.35);
    assert!(threshold > 0.30);
}

#[test]
fn probability_decision_threshold_keeps_more_recall_for_60d_when_precision_tradeoff_is_small() {
    let probabilities = vec![0.45, 0.40, 0.35, 0.30, 0.25, 0.34, 0.28, 0.22, 0.18, 0.12];
    let labels = vec![1.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0];

    let threshold = select_probability_decision_threshold(&probabilities, &labels, 60);

    assert!(threshold <= 0.30);
    assert!(threshold >= 0.25);
}
