fn scalar_metric(baseline: f64, candidate: f64) -> crate::ReleaseReviewScalarMetric {
    crate::ReleaseReviewScalarMetric {
        baseline,
        candidate,
        delta: candidate - baseline,
    }
}

fn count_metric(baseline: u32, candidate: u32) -> crate::ReleaseReviewCountMetric {
    crate::ReleaseReviewCountMetric {
        baseline,
        candidate,
        delta: i64::from(candidate) - i64::from(baseline),
    }
}

fn coverage_catalog() -> crate::ReleaseReviewScenarioCoverageCatalogSummary {
    crate::ReleaseReviewScenarioCoverageCatalogSummary {
        catalog_id: "scenario_data_coverage_v1".to_string(),
        scenario_catalog_id: "scenario_v1_main".to_string(),
        market_scope: "financial_system".to_string(),
        source: "embedded:test".to_string(),
        warning: None,
        backtest_scenario_count: 2,
        covered_backtest_scenario_count: 2,
        focus_scenario_count: 2,
        covered_focus_scenario_count: 2,
        main_training_eligible_count: 1,
        extension_training_eligible_count: 1,
        protected_stress_eligible_count: 0,
        historical_analog_eligible_count: 1,
    }
}

fn actionability_review(enabled: bool) -> crate::ReleaseActionabilityReview {
    crate::ReleaseActionabilityReview {
        release_id: "candidate".to_string(),
        enabled,
        model_version: enabled.then(|| "actionability_bundle_test".to_string()),
        calibration_version: enabled.then(|| "actionability_platt_test".to_string()),
        fusion_policy_version: enabled.then(|| "fusion_policy_test".to_string()),
        levels: Vec::new(),
        guard_regressions: Vec::new(),
        guard_passed: true,
        note: if enabled {
            "actionability enabled for test".to_string()
        } else {
            "This release has no independent actionability head; release review only applies runtime guardrails.".to_string()
        },
    }
}

#[test]
fn trainability_assessment_rejects_current_data_when_precision_and_structural_gaps_remain() {
    let comparison = crate::ReleaseReviewComparisonSummary {
        timely_warning_rate: scalar_metric(0.10, 0.10),
        strict_actionable_point_count: count_metric(61, 75),
        runtime_floor_hit_count: count_metric(91, 90),
        actionable_precision: scalar_metric(0.794, 0.712),
        longest_false_positive_episode_days: count_metric(9, 11),
        current_p_5d: scalar_metric(0.01, 0.01),
        current_p_20d: scalar_metric(0.22, 0.20),
        current_p_60d: scalar_metric(0.58, 0.56),
        runtime_separation_summary: Vec::new(),
        backtest_scenarios: Vec::new(),
    };
    let workstreams = vec![crate::ReleaseReviewHistoricalAuditWorkstreamSummary {
        workstream: "prewarning_signal_gap".to_string(),
        scenario_count: 2,
        protected_count: 0,
        scenarios: vec!["dotcom_2000".to_string(), "rate_shock_2022".to_string()],
        scenario_families: vec!["equity_macro".to_string()],
        training_roles: vec!["extension".to_string()],
        baseline_gate_gap_profiles: Vec::new(),
        candidate_gate_gap_profiles: Vec::new(),
        gate_gap_point_counts: Vec::new(),
        suggested_review: "redesign pre-warning features".to_string(),
    }];
    let actions = vec![crate::ReleaseReviewHistoricalAuditActionSummary {
        workstream: "prewarning_signal_gap".to_string(),
        attribution: "baseline_shared_weakness".to_string(),
        action_type: "baseline_research_fix".to_string(),
        scenario_count: 2,
        protected_count: 0,
        recommendation: "add pre-warning labels and features".to_string(),
    }];
    let regressions =
        vec!["candidate failed probability and runtime release review guardrails".to_string()];

    let assessment = crate::build_release_review_trainability_assessment(
        &comparison,
        &actionability_review(false),
        &workstreams,
        &actions,
        &coverage_catalog(),
        &regressions,
    );

    assert_eq!(
        assessment.verdict,
        "no_go_current_data_requires_label_or_feature_redesign"
    );
    assert!(!assessment.merge_grade_signal_supported_by_current_data);
    assert!(assessment.needs_label_or_feature_redesign);
    assert!(assessment
        .no_go_reasons
        .contains(&"actionable_precision_material_regression".to_string()));
    assert!(assessment
        .no_go_reasons
        .contains(&"false_positive_episode_length_regression".to_string()));
    assert!(assessment
        .no_go_reasons
        .contains(&"runtime_floor_hits_exceed_strict_actionable_points".to_string()));
    assert!(assessment
        .no_go_reasons
        .contains(&"historical_audit_points_to_label_or_feature_gap".to_string()));
    assert!(assessment
        .no_go_reasons
        .contains(&"independent_actionability_head_absent".to_string()));
    assert!(assessment
        .next_actions
        .iter()
        .any(|action| action.contains("redesign labels/features")));
    assert!(assessment
        .next_actions
        .iter()
        .any(|action| action.contains("top_demoted_contributors")));
}

#[test]
fn trainability_assessment_rejects_candidate_without_independent_actionability_head() {
    let comparison = crate::ReleaseReviewComparisonSummary {
        timely_warning_rate: scalar_metric(0.80, 0.82),
        strict_actionable_point_count: count_metric(80, 80),
        runtime_floor_hit_count: count_metric(70, 70),
        actionable_precision: scalar_metric(0.82, 0.82),
        longest_false_positive_episode_days: count_metric(3, 3),
        current_p_5d: scalar_metric(0.01, 0.01),
        current_p_20d: scalar_metric(0.20, 0.20),
        current_p_60d: scalar_metric(0.50, 0.50),
        runtime_separation_summary: Vec::new(),
        backtest_scenarios: Vec::new(),
    };

    let assessment = crate::build_release_review_trainability_assessment(
        &comparison,
        &actionability_review(false),
        &[],
        &[],
        &coverage_catalog(),
        &[],
    );

    assert_eq!(
        assessment.verdict,
        "no_go_current_data_requires_label_or_feature_redesign"
    );
    assert!(!assessment.merge_grade_signal_supported_by_current_data);
    assert!(assessment.needs_label_or_feature_redesign);
    assert_eq!(
        assessment.no_go_reasons,
        vec!["independent_actionability_head_absent".to_string()]
    );
    assert!(assessment
        .evidence
        .iter()
        .any(|row| { row.signal == "candidate_actionability_head" && row.severity == "blocking" }));
}
