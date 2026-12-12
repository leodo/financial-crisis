use super::super::*;

fn snapshot(
    as_of_date: NaiveDate,
    overall_score: f64,
    overall_level: RiskLevel,
    structural_score: f64,
    trigger_score: f64,
) -> RiskSnapshot {
    RiskSnapshot {
        as_of_date,
        entity_id: "us".to_string(),
        market_scope: "financial_system".to_string(),
        overall_score,
        overall_level,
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
fn posture_guidance_emits_prepare_formal_probability_with_multi_context_support() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(2022, 9, 29).unwrap(),
        41.0,
        RiskLevel::Watch,
        56.0,
        36.0,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.01,
        p_20d: 0.55,
        p_60d: 0.72,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.72),
        None,
        None,
        0.55,
        &test_data_trust(QualityGrade::A),
        44.0,
        28.0,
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
        vec!["prepare_formal_probability".to_string()]
    );
    assert!(posture.blocker_codes.is_empty());
}

#[test]
fn posture_guidance_does_not_emit_prepare_formal_probability_without_support() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        52.0,
        RiskLevel::Watch,
        62.6,
        38.0,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.01,
        p_20d: 0.44,
        p_60d: 0.99,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.93),
        Some(&ActionabilityBlock {
            prepare: 0.16,
            hedge: 0.02,
            defend: 0.0,
        }),
        Some(&ActionabilityBlock {
            prepare: 0.16,
            hedge: 0.02,
            defend: 0.0,
        }),
        0.56,
        &test_data_trust(QualityGrade::A),
        40.0,
        34.0,
        &[],
        &quiet_jpy_carry(20.0),
        &quiet_event_assessment(30.0),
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
fn posture_guidance_keeps_structural_plateau_out_of_formal_probability() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(2022, 12, 9).unwrap(),
        54.1,
        RiskLevel::Stress,
        54.8,
        53.2,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.004,
        p_20d: 0.39,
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
        36.1,
        30.0,
        &[],
        &quiet_jpy_carry(20.0),
        &quiet_event_assessment(20.0),
        &neutral_preferences(),
        ProbabilityActionThresholds {
            prepare_p60d: 0.203,
            hedge_p20d: 0.06,
            defend_p5d: 0.99,
        },
    );

    assert_eq!(posture.posture, DecisionPosture::Normal);
    assert!(posture.trigger_codes.is_empty());
}

#[test]
fn posture_guidance_blocks_saturated_plateau_without_formal_confirmation() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(2024, 8, 2).unwrap(),
        49.3,
        RiskLevel::Stress,
        55.2,
        42.0,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.009,
        p_20d: 0.503,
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
}

#[test]
fn posture_guidance_blocks_saturated_continuity_without_formal_confirmation() {
    let snapshot = snapshot(
        NaiveDate::from_ymd_opt(2023, 8, 26).unwrap(),
        55.4,
        RiskLevel::Stress,
        63.4,
        45.6,
    );
    let probabilities = ProbabilityBlock {
        p_5d: 0.009,
        p_20d: 0.62,
        p_60d: 0.93,
    };
    let posture = build_posture_guidance(
        &snapshot,
        &probabilities,
        Some(0.93),
        Some(&ActionabilityBlock {
            prepare: 0.406,
            hedge: 0.16,
            defend: 0.0,
        }),
        Some(&ActionabilityBlock {
            prepare: 0.406,
            hedge: 0.16,
            defend: 0.0,
        }),
        0.56,
        &test_data_trust(QualityGrade::A),
        48.3,
        40.0,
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
}
