use super::super::*;

fn snapshot(
    as_of_date: NaiveDate,
    overall_score: f64,
    structural_score: f64,
    trigger_score: f64,
) -> RiskSnapshot {
    RiskSnapshot {
        as_of_date,
        entity_id: "us".to_string(),
        market_scope: "financial_system".to_string(),
        overall_score,
        overall_level: RiskLevel::Stress,
        structural_score,
        trigger_score,
        level_reason: "test".to_string(),
        dimensions: Vec::new(),
        top_contributors: Vec::new(),
        data_quality_summary: DataQualitySummary {
            overall_score: 90.0,
            grade: QualityGrade::A,
            stale_indicator_count: 0,
            low_quality_indicator_count: 0,
            prototype_source_count: 0,
            blocked_indicator_count: 0,
        },
        generated_at: Utc::now(),
        method_version: "test".to_string(),
    }
}

#[test]
fn posture_guidance_keeps_saturated_plateau_with_extreme_p20d_confirmation() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(1990, 8, 25).unwrap(),
        44.1,
        45.6,
        42.3,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.005,
        p_20d: 0.918,
        p_60d: 0.93,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.93),
        None,
        None,
        0.55,
        &test_data_trust(QualityGrade::A),
        34.5,
        38.0,
        &[],
        &quiet_jpy_carry(20.0),
        &quiet_event_assessment(20.0),
        &neutral_preferences(),
        ProbabilityActionThresholds {
            prepare_p60d: 0.12,
            hedge_p20d: 0.06,
            defend_p5d: 0.05,
        },
    );

    assert_eq!(posture.posture, DecisionPosture::Prepare);
    assert_eq!(
        posture.trigger_codes,
        vec!["prepare_probability_plateau".to_string()]
    );
}

#[test]
fn posture_guidance_emits_prepare_probability_plateau_for_long_window_high_probability_regime() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(1987, 8, 18).unwrap(),
        42.7,
        47.5,
        36.8,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.01,
        p_20d: 0.749,
        p_60d: 0.84,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.84),
        None,
        None,
        0.53,
        &test_data_trust(QualityGrade::A),
        42.7,
        38.0,
        &[],
        &quiet_jpy_carry(20.0),
        &quiet_event_assessment(20.0),
        &neutral_preferences(),
        ProbabilityActionThresholds {
            prepare_p60d: 0.12,
            hedge_p20d: 0.06,
            defend_p5d: 0.05,
        },
    );

    assert_eq!(posture.posture, DecisionPosture::Prepare);
    assert_eq!(
        posture.trigger_codes,
        vec![
            "prepare_formal_probability".to_string(),
            "prepare_probability_plateau".to_string()
        ]
    );
    assert!(posture.blocker_codes.is_empty());
}

#[test]
fn posture_guidance_emits_prepare_probability_plateau_for_relaxed_extreme_context() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(1987, 10, 8).unwrap(),
        42.4,
        44.5,
        35.8,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.03,
        p_20d: 0.689,
        p_60d: 0.852,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.852),
        None,
        None,
        0.52,
        &test_data_trust(QualityGrade::A),
        40.7,
        34.0,
        &[],
        &quiet_jpy_carry(20.0),
        &quiet_event_assessment(20.0),
        &neutral_preferences(),
        ProbabilityActionThresholds {
            prepare_p60d: 0.12,
            hedge_p20d: 0.06,
            defend_p5d: 0.05,
        },
    );

    assert_eq!(posture.posture, DecisionPosture::Prepare);
    assert_eq!(
        posture.trigger_codes,
        vec!["prepare_probability_plateau".to_string()]
    );
    assert!(posture.blocker_codes.is_empty());
}

#[test]
fn posture_guidance_uses_runtime_derived_plateau_p20d_floor() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(1998, 9, 3).unwrap(),
        55.0,
        59.6,
        49.3,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.138,
        p_20d: 0.393,
        p_60d: 0.718,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.718),
        Some(&ActionabilityBlock {
            prepare: 0.225,
            hedge: 0.056,
            defend: 0.005,
        }),
        Some(&ActionabilityBlock {
            prepare: 0.225,
            hedge: 0.056,
            defend: 0.005,
        }),
        0.55,
        &test_data_trust(QualityGrade::A),
        42.8,
        20.0,
        &[],
        &quiet_jpy_carry(20.0),
        &quiet_event_assessment(20.0),
        &neutral_preferences(),
        ProbabilityActionThresholds {
            prepare_p60d: 0.568,
            hedge_p20d: 0.282,
            defend_p5d: 0.05,
        },
    );

    assert_eq!(posture.posture, DecisionPosture::Prepare);
    assert_eq!(
        posture.trigger_codes,
        vec!["prepare_probability_plateau".to_string()]
    );
    assert!(posture.blocker_codes.is_empty());
}

#[test]
fn posture_guidance_blocks_low_actionability_probability_plateau_without_trigger_confirmation() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(2024, 8, 2).unwrap(),
        49.3,
        55.2,
        42.0,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.009,
        p_20d: 0.876,
        p_60d: 0.726,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.726),
        Some(&ActionabilityBlock {
            prepare: 0.177,
            hedge: 0.08,
            defend: 0.0,
        }),
        Some(&ActionabilityBlock {
            prepare: 0.177,
            hedge: 0.08,
            defend: 0.0,
        }),
        0.55,
        &test_data_trust(QualityGrade::A),
        56.0,
        34.0,
        &[],
        &quiet_jpy_carry(20.0),
        &quiet_event_assessment(20.0),
        &neutral_preferences(),
        ProbabilityActionThresholds {
            prepare_p60d: 0.12,
            hedge_p20d: 0.06,
            defend_p5d: 0.05,
        },
    );

    assert_eq!(posture.posture, DecisionPosture::Normal);
    assert!(posture.trigger_codes.is_empty());
    assert!(posture.blocker_codes.is_empty());
}

#[test]
fn posture_guidance_keeps_low_actionability_plateau_with_strong_trigger_confirmation() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(2022, 12, 23).unwrap(),
        57.5,
        57.5,
        57.9,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.01,
        p_20d: 0.899,
        p_60d: 0.838,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.838),
        Some(&ActionabilityBlock {
            prepare: 0.215,
            hedge: 0.18,
            defend: 0.0,
        }),
        Some(&ActionabilityBlock {
            prepare: 0.215,
            hedge: 0.18,
            defend: 0.0,
        }),
        0.55,
        &test_data_trust(QualityGrade::A),
        43.2,
        38.0,
        &[],
        &quiet_jpy_carry(20.0),
        &quiet_event_assessment(20.0),
        &neutral_preferences(),
        ProbabilityActionThresholds {
            prepare_p60d: 0.12,
            hedge_p20d: 0.06,
            defend_p5d: 0.05,
        },
    );

    assert_eq!(posture.posture, DecisionPosture::Prepare);
    assert!(posture
        .trigger_codes
        .iter()
        .any(|code| code == "prepare_probability_plateau"));
    assert!(posture.blocker_codes.is_empty());
}
