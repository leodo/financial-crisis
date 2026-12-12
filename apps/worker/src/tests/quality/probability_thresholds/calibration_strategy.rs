use super::*;

#[test]
fn probability_calibration_strategy_rejects_inverting_fit() {
    let raw_probabilities = vec![0.82, 0.71, 0.24, 0.11];
    let labels = vec![1.0, 1.0, 0.0, 0.0];
    let calibration_rows = vec![
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 5).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 6).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 20).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 21).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ),
    ];
    let calibration_row_refs = calibration_rows.iter().collect::<Vec<_>>();
    let evaluation_row_refs = calibration_rows.iter().collect::<Vec<_>>();
    let calibration_candidate = PlattCalibrationArtifact {
        alpha: -1.4,
        beta: -3.0,
        min_input: 0.11,
        max_input: 0.82,
    };

    let (calibration, evaluation_probabilities) =
        select_probability_calibration_strategy(ProbabilityCalibrationStrategyInput {
            calibration_raw_probabilities: &raw_probabilities,
            calibration_labels: &labels,
            calibration_rows: &calibration_row_refs,
            horizon_days: 20,
            label_mode: ProbabilityTargetLabelMode::ForwardCrisis,
            evaluation_raw_probabilities: &raw_probabilities,
            evaluation_rows: &evaluation_row_refs,
            calibration_candidate,
        });

    assert!(calibration.is_none());
    assert_eq!(evaluation_probabilities, raw_probabilities);
}

#[test]
fn probability_calibration_strategy_keeps_inverting_fit_for_reversed_raw_ranking() {
    let raw_probabilities = vec![0.11, 0.24, 0.71, 0.82];
    let labels = vec![1.0, 1.0, 0.0, 0.0];
    let calibration_rows = vec![
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 5).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 6).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 20).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 21).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ),
    ];
    let calibration_row_refs = calibration_rows.iter().collect::<Vec<_>>();
    let evaluation_row_refs = calibration_rows.iter().collect::<Vec<_>>();
    let calibration_candidate = fit_platt_calibration(&raw_probabilities, &labels);
    assert!(calibration_candidate.alpha < 0.0);

    let (calibration, evaluation_probabilities) =
        select_probability_calibration_strategy(ProbabilityCalibrationStrategyInput {
            calibration_raw_probabilities: &raw_probabilities,
            calibration_labels: &labels,
            calibration_rows: &calibration_row_refs,
            horizon_days: 20,
            label_mode: ProbabilityTargetLabelMode::ForwardCrisis,
            evaluation_raw_probabilities: &raw_probabilities,
            evaluation_rows: &evaluation_row_refs,
            calibration_candidate: calibration_candidate.clone(),
        });

    assert_eq!(
        calibration.as_ref().map(|artifact| artifact.alpha),
        Some(calibration_candidate.alpha)
    );
    assert_ne!(evaluation_probabilities, raw_probabilities);
    assert!(evaluation_probabilities[0] > evaluation_probabilities[2]);
}

#[test]
fn probability_calibration_strategy_keeps_raw_when_calibration_flattens_early_warning() {
    let calibration_rows = vec![
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 5).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 7).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 12).unwrap(),
            0,
            ProbabilityTrainingRegime::PreWarningBuffer,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 20).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 2, 3).unwrap(),
            0,
            ProbabilityTrainingRegime::InCrisis,
        ),
    ];
    let calibration_row_refs = calibration_rows.iter().collect::<Vec<_>>();
    let evaluation_row_refs = calibration_rows.iter().collect::<Vec<_>>();
    let raw_probabilities = vec![0.72, 0.68, 0.44, 0.12, 0.61];
    let labels = calibration_rows
        .iter()
        .map(|row| row.label_20d as f64)
        .collect::<Vec<_>>();
    let flattening_calibration = PlattCalibrationArtifact {
        alpha: 0.02,
        beta: -4.2,
        min_input: 0.12,
        max_input: 0.72,
    };

    let (calibration, evaluation_probabilities) =
        select_probability_calibration_strategy(ProbabilityCalibrationStrategyInput {
            calibration_raw_probabilities: &raw_probabilities,
            calibration_labels: &labels,
            calibration_rows: &calibration_row_refs,
            horizon_days: 20,
            label_mode: ProbabilityTargetLabelMode::ForwardCrisis,
            evaluation_raw_probabilities: &raw_probabilities,
            evaluation_rows: &evaluation_row_refs,
            calibration_candidate: flattening_calibration,
        });

    assert!(calibration.is_none());
    assert_eq!(evaluation_probabilities, raw_probabilities);
}

#[test]
fn probability_calibration_strategy_rejects_calibration_that_crushes_evaluation_regime_support() {
    let calibration_rows = vec![
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 5).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 6).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 20).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 1, 21).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ),
    ];
    let calibration_row_refs = calibration_rows.iter().collect::<Vec<_>>();
    let calibration_raw_probabilities = vec![0.11, 0.24, 0.71, 0.82];
    let calibration_labels = vec![1.0, 1.0, 0.0, 0.0];
    let calibration_candidate =
        fit_platt_calibration(&calibration_raw_probabilities, &calibration_labels);
    assert!(calibration_candidate.alpha < 0.0);

    let evaluation_rows = vec![
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 2, 1).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 2, 2).unwrap(),
            1,
            ProbabilityTrainingRegime::PositiveWindow,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 2, 3).unwrap(),
            0,
            ProbabilityTrainingRegime::PreWarningBuffer,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 2, 10).unwrap(),
            0,
            ProbabilityTrainingRegime::Normal,
        ),
        forward_crisis_row(
            NaiveDate::from_ymd_opt(2020, 2, 20).unwrap(),
            0,
            ProbabilityTrainingRegime::InCrisis,
        ),
    ];
    let evaluation_row_refs = evaluation_rows.iter().collect::<Vec<_>>();
    let evaluation_raw_probabilities = vec![0.91, 0.84, 0.58, 0.12, 0.79];

    let (calibration, evaluation_probabilities) =
        select_probability_calibration_strategy(ProbabilityCalibrationStrategyInput {
            calibration_raw_probabilities: &calibration_raw_probabilities,
            calibration_labels: &calibration_labels,
            calibration_rows: &calibration_row_refs,
            horizon_days: 60,
            label_mode: ProbabilityTargetLabelMode::ForwardCrisis,
            evaluation_raw_probabilities: &evaluation_raw_probabilities,
            evaluation_rows: &evaluation_row_refs,
            calibration_candidate,
        });

    assert!(calibration.is_none());
    assert_eq!(evaluation_probabilities, evaluation_raw_probabilities);
}
