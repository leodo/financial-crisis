use crate::ProbabilityTargetLabelMode;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExpectedCoefficientSign {
    Positive,
    Negative,
}

#[derive(Debug, Clone, Copy)]
struct CoefficientBounds {
    min: Option<f64>,
    max: Option<f64>,
}

fn forward_crisis_expected_coefficient_sign(
    feature_name: &str,
    horizon_days: u32,
    label_mode: ProbabilityTargetLabelMode,
) -> Option<ExpectedCoefficientSign> {
    if label_mode == ProbabilityTargetLabelMode::ActionEpisode {
        return actionability_expected_coefficient_sign(feature_name);
    }

    if label_mode != ProbabilityTargetLabelMode::ForwardCrisis || horizon_days < 20 {
        return None;
    }

    if feature_name.starts_with("family_proxy__") || feature_name.starts_with("family_context__") {
        return Some(ExpectedCoefficientSign::Positive);
    }

    // 20d curve inversion: once inversion is entrenched, forcing that tail
    // nonnegative re-opens broad normal-window noise. Handle it through the
    // explicit coefficient bound below instead.
    if horizon_days == 20 && feature_name == "tail_neg__us_curve_10y2y_level__0" {
        return None;
    }

    // Derived tail sign constraints: apply to 20d only.
    //
    // At 60d, forcing tail features (tail_pos__, tail_neg__, interaction__)
    // to have nonnegative or nonpositive coefficients was a major cause of
    // cooldown bleed: high credit spread / STLFSI tails kept 60d probabilities
    // elevated during post-crisis normal periods, preventing the model from
    // distinguishing cooldown from positive-window regimes.
    //
    // Keeping these constraints only on 20d was validated as effective:
    // us_formal_family_hybrid_20260603T192249 (20d-only tails) vs extmix10
    // improved 20d positive_window hit rate from 40% to 80% while keeping
    // 60d false-positive hits at 0.
    //
    // Base feature sign constraints (overall_score, us_vix_level, etc.)
    // still apply at both 20d and 60d below.
    if horizon_days < 60 {
        // Derived tail and interaction feature sign constraints: 20d only.
        if let Some(base_feature_name) = derived_tail_base_feature_name(feature_name, "tail_pos__")
        {
            if matches!(
                forward_crisis_expected_base_coefficient_sign(base_feature_name),
                Some(ExpectedCoefficientSign::Positive)
            ) {
                return Some(ExpectedCoefficientSign::Positive);
            }
        }

        if let Some(base_feature_name) = derived_tail_base_feature_name(feature_name, "tail_neg__")
        {
            if matches!(
                forward_crisis_expected_base_coefficient_sign(base_feature_name),
                Some(ExpectedCoefficientSign::Negative)
            ) {
                return Some(ExpectedCoefficientSign::Positive);
            }
        }

        // Interaction features (interaction__*) semantically combine two base features.
        // At 20d they help capture nonlinear regime separation; at 60d they exaggerated
        // cooldown bleed by binding broad pressure scores together when separation is
        // already weaker. Keep them positively constrained only at 20d.
        match feature_name {
            "interaction__overall_score__us_vix_level"
            | "interaction__structural_score__trigger_score"
            | "interaction__trigger_score__us_vix_level"
            | "interaction__external_dimension_score__us_usdjpy_level"
            | "interaction__us_nfci_level__us_stlfsi_level"
            | "interaction__us_baa_10y_spread_level__us_vix_level" => {
                return Some(ExpectedCoefficientSign::Positive);
            }
            _ => {}
        }
    }

    forward_crisis_expected_base_coefficient_sign(feature_name)
}

fn actionability_expected_coefficient_sign(feature_name: &str) -> Option<ExpectedCoefficientSign> {
    if feature_name.starts_with("tail_") || feature_name.starts_with("interaction__") {
        return None;
    }

    forward_crisis_expected_base_coefficient_sign(feature_name)
}

fn forward_crisis_expected_base_coefficient_sign(
    feature_name: &str,
) -> Option<ExpectedCoefficientSign> {
    match feature_name {
        "overall_score"
        | "structural_score"
        | "trigger_score"
        | "external_dimension_score"
        | "us_vix_level"
        | "us_vix_change_5d"
        | "us_baa_10y_spread_level"
        | "us_fed_funds_level"
        | "us_nfci_level"
        | "us_stlfsi_level"
        | "us_unemployment_level"
        | "us_recession_indicator"
        | "us_federal_debt_gdp_level"
        | "us_household_debt_service_level" => Some(ExpectedCoefficientSign::Positive),
        "us_curve_10y2y_level"
        | "us_housing_starts_level"
        | "us_real_gdp_growth_level"
        | "us_federal_deficit_gdp_level" => Some(ExpectedCoefficientSign::Negative),
        _ => None,
    }
}

fn derived_tail_base_feature_name<'a>(feature_name: &'a str, prefix: &str) -> Option<&'a str> {
    let rest = feature_name.strip_prefix(prefix)?;
    let (base_feature_name, _) = rest.rsplit_once("__")?;
    Some(base_feature_name)
}

fn forward_crisis_sign_constraint_strength(
    horizon_days: u32,
    label_mode: ProbabilityTargetLabelMode,
) -> f64 {
    if label_mode == ProbabilityTargetLabelMode::ActionEpisode {
        return match horizon_days {
            5 => 0.50,
            20 => 0.55,
            60 => 0.60,
            _ => 0.0,
        };
    }

    if label_mode != ProbabilityTargetLabelMode::ForwardCrisis {
        return 0.0;
    }
    match horizon_days {
        20 => 0.55,
        60 => 0.70,
        _ => 0.0,
    }
}

fn forward_crisis_coefficient_bounds(
    feature_name: &str,
    horizon_days: u32,
    label_mode: ProbabilityTargetLabelMode,
    uses_family_context_features: bool,
) -> Option<CoefficientBounds> {
    if label_mode != ProbabilityTargetLabelMode::ForwardCrisis {
        return None;
    }

    match (horizon_days, feature_name) {
        // The 2026-06-04 joint audit showed that letting this tail drift negative
        // directly erodes regional-banks 20d continuity. Keep it nonnegative on
        // 20d and force any future refinement into more explicit protected-context
        // semantics instead of blunt raw suppression.
        (20, "tail_neg__us_curve_10y2y_level__0") => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.0),
        }),
        // rate_shock family features should stay as auxiliary context on 20d:
        // they helped recover regional-bank timing, but without a cap they also
        // over-lift non-crisis 2023-02 / 2023-07 windows.
        (20, "family_context__rate_shock__external_dimension_score") => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.12),
        }),
        (20, "family_proxy__rate_shock") => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.06),
        }),
        // jpy_carry is still proxy-only with no labeled primary scenarios in the current
        // formal dataset. Keep it as auxiliary context rather than a broad 20d driver.
        (20, "family_context__jpy_carry__external_dimension_score") => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.10),
        }),
        (20, "family_proxy__jpy_carry") => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.06),
        }),
        // This proxy is intentionally 60d-only. A direct 20d experiment on
        // 2026-07-04 coupled February false positives to the regional positive
        // window; keep short-horizon action timing on stricter family/context
        // features and reserve this band-limited pre-event signal for runtime
        // floor continuity.
        (5, "family_proxy__banking_pre_event") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.0),
            })
        }
        (20, "family_proxy__banking_pre_event") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.0),
            })
        }
        (60, "family_proxy__banking_pre_event") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.45),
            })
        }
        // Systemic-credit and mixed-systemic context must take over part of
        // the 20d signal from broad trigger/external scores. Otherwise the same
        // raw pressure score lifts true positive windows and February/July
        // false-positive windows together, leaving threshold policy no safe
        // room to move.
        (20, "family_proxy__systemic_credit") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.04),
                max: Some(0.18),
            })
        }
        (20, "family_proxy__banking_fragility") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.03),
                max: Some(0.28),
            })
        }
        (20, "family_context__banking_fragility__trigger_score")
            if uses_family_context_features =>
        {
            Some(CoefficientBounds {
                min: Some(0.03),
                max: Some(0.26),
            })
        }
        (20, "family_context__systemic_credit__structural_score")
            if uses_family_context_features =>
        {
            Some(CoefficientBounds {
                min: Some(0.04),
                max: Some(0.24),
            })
        }
        (20, "family_context__systemic_credit__trigger_score") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.06),
                max: Some(0.22),
            })
        }
        (20, "family_context__systemic_credit__external_dimension_score")
            if uses_family_context_features =>
        {
            Some(CoefficientBounds {
                min: Some(0.04),
                max: Some(0.18),
            })
        }
        (20, "family_proxy__mixed_systemic") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.04),
                max: Some(0.18),
            })
        }
        // Macro/fiscal fragility is a slow background condition. It should help
        // gate 60d structural risk and contextualize 20d warnings, but it must
        // not directly create short-horizon action without market or event
        // confirmation.
        (20, "family_proxy__macro_fiscal_fragility") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.10),
            })
        }
        (20, "family_context__macro_fiscal_fragility__trigger_score")
            if uses_family_context_features =>
        {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.16),
            })
        }
        (20, "family_context__macro_fiscal_fragility__structural_score")
            if uses_family_context_features =>
        {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.18),
            })
        }
        // The 2026-07-04 macrofragility candidate proved that slow macro/fiscal
        // variables are useful context but poor standalone 60d triggers: debt,
        // household debt service, and housing starts dominated the 60d head and
        // lengthened cooldown false positives. Keep this layer auxiliary until
        // it is confirmed by market, liquidity, credit, or family-specific
        // stress features.
        (60, "family_proxy__macro_fiscal_fragility") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.12),
            })
        }
        (60, "family_context__macro_fiscal_fragility__trigger_score")
            if uses_family_context_features =>
        {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.18),
            })
        }
        (60, "family_context__macro_fiscal_fragility__structural_score")
            if uses_family_context_features =>
        {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.20),
            })
        }
        (20, "family_context__mixed_systemic__trigger_score") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.08),
                max: Some(0.26),
            })
        }
        // Separation / candidate-screen audits on 2026-06-10 showed that broad
        // trigger and external-dimension scores were lifting 2023-02 / 2023-07
        // false-positive windows almost as much as the regional-banks positive
        // window. In family-hybrid heads, keep these strictly auxiliary instead
        // of letting them dominate generic 20d crisis probability.
        (20, "trigger_score") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.45),
        }),
        (20, "external_dimension_score") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.30),
            })
        }
        (20, "interaction__structural_score__trigger_score") if uses_family_context_features => {
            // The 2026-06-22 065928 candidate routed 20d normal-window and
            // cooldown lift through this broad nonlinear confirmation term.
            // Keep it useful, but below family/context-specific drivers.
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.55),
            })
        }
        // The broad-score caps must include their high-tail variants. The
        // 2026-06-10 021404 candidate obeyed trigger_score <= 0.65 but routed
        // the same generic pressure through tail_pos__trigger_score__50=1.20,
        // which preserved false-positive lift while collapsing regional-bank
        // continuity. Keep the tail auxiliary instead of letting it bypass the
        // base broad-score cap.
        (20, "tail_pos__trigger_score__50") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.18),
            })
        }
        // The 2026-06-22 contribution diagnostics showed the 60d family-hybrid
        // head again routing no-positive-main and normal-window pressure through
        // this generic trigger tail. Keep it available as auxiliary context, but
        // do not let it become the primary 60d driver.
        (60, "tail_pos__trigger_score__50") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.22),
            })
        }
        (20, "tail_pos__external_dimension_score__50") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.08),
            })
        }
        // Trend-feature audit on 2026-06-21 showed the 20d family-hybrid head
        // over-ranking broad market shock days in 2011/2015 as normal/cooldown
        // because slow housing weakness and raw VIX/NFCI changes dominated true
        // positive-window ranking. Keep these raw macro/trend inputs auxiliary
        // on 20d and leave sharper family/context semantics to carry action.
        (20, "us_housing_starts_level") => Some(CoefficientBounds {
            min: Some(if uses_family_context_features {
                -0.45
            } else {
                -0.28
            }),
            max: Some(0.0),
        }),
        // 2026-12-12 20d residual audit: slow fiscal/trend macro inputs were the
        // dominant normal-day probability inflators. us_federal_debt_gdp_change_8y
        // carries a systematically high z on normal days (p50≈2.9, p90≈6.5) while
        // contributing LESS on the positive window (p50≈1.7) and in crisis
        // (p50≈1.1) — a trend artifact, not a forward-crisis signal — so an
        // uncapped +1.42 weight saturated normal-day probability (1841/1911 normal
        // rows above the saturation contribution) and pushed normal_hit to 0.359.
        // us_federal_deficit_gdp_impulse_3y likewise reached |w|≈1.84 with normal
        // and pre-warning-buffer z≈3.5, over-pushing both tails. Cap both as
        // auxiliary background so acute 20d timing must come from market/family
        // confirmation rather than slow fiscal drift.
        (20, "us_federal_debt_gdp_change_8y") => Some(CoefficientBounds {
            min: Some(-0.9),
            max: Some(0.9),
        }),
        (20, "us_federal_deficit_gdp_impulse_3y") => Some(CoefficientBounds {
            min: Some(-1.0),
            max: Some(1.0),
        }),
        (20, "us_vix_change_20d") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.28),
        }),
        // Latest 60d candidates were dominated by isolated VIX acceleration on
        // normal shock days. Treat the raw 20d VIX move as context and leave
        // sustained warning semantics to family/scenario features.
        (60, "us_vix_change_20d") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.24),
        }),
        (20, "us_vix_change_5d") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.22),
        }),
        (20, "us_nfci_change_20d") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.45),
        }),
        (20, "us_curve_10y2y_change_20d") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(-0.35),
                max: Some(0.0),
            })
        }
        // A raw high-rate level is too broad for 20d action timing. The
        // 2026-07-01 161415 candidate restored regional-bank positive-window
        // probability, but July 2023 false positives worsened because
        // us_fed_funds_level became the dominant all-regime rate-shock driver.
        // Keep it available as context, but force acute timing to come from
        // family/context and market-stress confirmation.
        (20, "us_fed_funds_level") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.65),
        }),
        // Unemployment is a slow, lagging macro stress marker. The 2026-07-04
        // family-hybrid candidate learned a large 20d positive coefficient from
        // it, which helped positive windows but also transferred post-crisis
        // residual stress into runtime cooldown probability. Keep it auxiliary
        // on 20d family-context heads; sharper timing should come from forward
        // market stress and family-specific context.
        (20, "us_unemployment_level") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.28),
        }),
        (20, "us_real_gdp_growth_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(-0.18),
                max: Some(0.0),
            })
        }
        (20, "us_recession_indicator") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.10),
        }),
        (20, "us_federal_debt_gdp_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.12),
            })
        }
        (20, "us_federal_deficit_gdp_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(-0.12),
                max: Some(0.0),
            })
        }
        (20, "us_household_debt_service_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.14),
            })
        }
        (60, "us_unemployment_level") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.30),
        }),
        (60, "us_housing_starts_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(-0.40),
                max: Some(0.0),
            })
        }
        (60, "us_real_gdp_growth_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(-0.14),
                max: Some(0.0),
            })
        }
        (60, "us_recession_indicator") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.12),
        }),
        (60, "us_federal_debt_gdp_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.16),
            })
        }
        (60, "us_federal_deficit_gdp_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(-0.14),
                max: Some(0.0),
            })
        }
        (60, "us_household_debt_service_level") if uses_family_context_features => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.18),
            })
        }
        // The best current family-hybrid candidate keeps USDJPY level as a real
        // positive driver. The failed 064930 / 064040 branch only looked cleaner
        // because it pushed the base level down toward 0.22 while simultaneously
        // amplifying the external-dimension interaction, which then crushed true
        // positive continuity in regional-banks. Keep the base level in a narrower
        // positive band and prevent the interaction from expanding into a harsher
        // replacement for that base semantics.
        (20, "us_usdjpy_level") if uses_family_context_features => Some(CoefficientBounds {
            min: Some(0.30),
            max: Some(0.40),
        }),
        // High USDJPY is allowed to matter as carry-pressure context, but it must
        // not become a large negative suppressor that hides a possible unwind
        // setup. Keep short-horizon tails nonnegative; allow a bounded 60d
        // cooling role so high USDJPY alone does not turn normal carry windows
        // into banking pre-event probability.
        (5 | 20, "tail_pos__us_usdjpy_level__145") => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(match horizon_days {
                5 => 0.12,
                _ => 0.18,
            }),
        }),
        (60, "tail_pos__us_usdjpy_level__145") => Some(CoefficientBounds {
            min: Some(-0.45),
            max: Some(0.12),
        }),
        // USDJPY 20d change is a signed carry-speed feature: a positive move can
        // mean carry build-up, while a negative move can mean unwind. Do not let
        // this ambiguous signed feature become a strong suppressor or driver;
        // keep the directional semantics in the absolute-change tail and
        // jpy_carry family proxy instead.
        (5 | 20 | 60, "us_usdjpy_change_20d")
        | (5 | 20 | 60, "interaction__trigger_score__us_usdjpy_change_20d") => {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.0),
            })
        }
        (5 | 20, "tail_abs_pos__us_usdjpy_change_20d__4") => Some(CoefficientBounds {
            min: Some(0.0),
            max: Some(0.22),
        }),
        (60, "tail_abs_pos__us_usdjpy_change_20d__4") => Some(CoefficientBounds {
            min: Some(-0.35),
            max: Some(0.12),
        }),
        (20, "interaction__external_dimension_score__us_usdjpy_level")
            if uses_family_context_features =>
        {
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.58),
            })
        }
        (20, "interaction__trigger_score__us_vix_level") if uses_family_context_features => {
            // Latest separation audit showed this broad shock interaction lifts
            // February false-positive rows almost as much as the regional-bank
            // positive window. Preserve it as a nonlinear confirmation feature,
            // but keep it below family-specific drivers.
            Some(CoefficientBounds {
                min: Some(0.0),
                max: Some(0.16),
            })
        }
        (20, "us_curve_10y2y_level") => Some(CoefficientBounds {
            // The 2026-07-01 interaction-tail candidate lifted regional-bank
            // positive-window rows, but lifted February/July 2023 false-positive
            // windows just as much through raw curve inversion. Family-context
            // heads already keep this driver auxiliary; apply a stricter plain
            // formal cap so interaction-tail cannot turn curve level into an
            // all-window 20d trigger.
            min: Some(if uses_family_context_features {
                -0.72
            } else {
                -0.42
            }),
            max: None,
        }),
        (60, "us_curve_10y2y_level") => Some(CoefficientBounds {
            // After VIX / trigger-tail caps, the 60d head overfit persistent
            // curve inversion as a single all-regime driver. Keep inversion
            // directional, but prevent it from saturating normal/cooldown rows.
            min: Some(-1.80),
            max: None,
        }),
        (20, "interaction__us_curve_10y2y_level__us_fed_funds_level") => {
            // Separation audits showed that this interaction can be useful as
            // a stabilizing high-rate inversion offset, but the plain
            // interaction-tail head can also over-route generic 2023 rate-shock
            // windows through it. Keep a positive floor only when family context
            // exists so the negative normalized interaction can still suppress
            // generic high-rate inversion noise, but retain a cap so it cannot
            // become the whole 20d timing model.
            Some(CoefficientBounds {
                min: if uses_family_context_features {
                    Some(0.18)
                } else {
                    Some(0.0)
                },
                max: Some(if uses_family_context_features {
                    0.30
                } else {
                    0.24
                }),
            })
        }
        (60, "interaction__us_curve_10y2y_level__us_fed_funds_level") => {
            // 2026-06-22 diagnostics showed plain family-hybrid 60d heads routing
            // nearly all normal/cooldown tail probability through this broad
            // curve x policy-rate interaction. Keep it as auxiliary context, but
            // constrain both directions across formal feature sets so it cannot
            // bypass the raw 60d curve cap.
            Some(CoefficientBounds {
                min: Some(-0.80),
                max: Some(0.30),
            })
        }
        _ => None,
    }
}

fn forward_crisis_coefficient_bound_strength(
    horizon_days: u32,
    label_mode: ProbabilityTargetLabelMode,
) -> f64 {
    if label_mode != ProbabilityTargetLabelMode::ForwardCrisis {
        return 0.0;
    }
    match horizon_days {
        5 => 0.30,
        20 => 0.40,
        60 => 0.35,
        _ => 0.0,
    }
}

pub(crate) fn apply_forward_crisis_sign_gradient(
    weight_gradients: &mut [f64],
    weights: &[f64],
    feature_names: &[String],
    sample_weight_sum: f64,
    horizon_days: u32,
    label_mode: ProbabilityTargetLabelMode,
) {
    let strength = forward_crisis_sign_constraint_strength(horizon_days, label_mode);
    if strength <= 0.0 {
        return;
    }

    for ((gradient, weight), feature_name) in weight_gradients
        .iter_mut()
        .zip(weights.iter())
        .zip(feature_names.iter())
    {
        let Some(expected_sign) =
            forward_crisis_expected_coefficient_sign(feature_name, horizon_days, label_mode)
        else {
            continue;
        };
        let violates_sign = match expected_sign {
            ExpectedCoefficientSign::Positive => *weight < 0.0,
            ExpectedCoefficientSign::Negative => *weight > 0.0,
        };
        if violates_sign {
            *gradient += *weight * sample_weight_sum * strength;
        }
    }
}

pub(crate) fn apply_forward_crisis_coefficient_bound_gradient(
    weight_gradients: &mut [f64],
    weights: &[f64],
    feature_names: &[String],
    sample_weight_sum: f64,
    horizon_days: u32,
    label_mode: ProbabilityTargetLabelMode,
) {
    let strength = forward_crisis_coefficient_bound_strength(horizon_days, label_mode);
    if strength <= 0.0 {
        return;
    }
    let uses_family_context_features = feature_names.iter().any(|feature_name| {
        feature_name.starts_with("family_proxy__") || feature_name.starts_with("family_context__")
    });

    for ((gradient, weight), feature_name) in weight_gradients
        .iter_mut()
        .zip(weights.iter())
        .zip(feature_names.iter())
    {
        let Some(bounds) = forward_crisis_coefficient_bounds(
            feature_name,
            horizon_days,
            label_mode,
            uses_family_context_features,
        ) else {
            continue;
        };

        if let Some(min) = bounds.min {
            if *weight < min {
                *gradient += (*weight - min) * sample_weight_sum * strength;
            }
        }
        if let Some(max) = bounds.max {
            if *weight > max {
                *gradient += (*weight - max) * sample_weight_sum * strength;
            }
        }
    }
}

pub(crate) fn project_forward_crisis_sign_constraints(
    weights: &mut [f64],
    feature_names: &[String],
    horizon_days: u32,
    label_mode: ProbabilityTargetLabelMode,
) {
    let sign_strength = forward_crisis_sign_constraint_strength(horizon_days, label_mode);
    if sign_strength <= 0.0 && label_mode != ProbabilityTargetLabelMode::ForwardCrisis {
        return;
    }
    let uses_family_context_features = feature_names.iter().any(|feature_name| {
        feature_name.starts_with("family_proxy__") || feature_name.starts_with("family_context__")
    });

    for (weight, feature_name) in weights.iter_mut().zip(feature_names.iter()) {
        if sign_strength > 0.0 {
            if let Some(expected_sign) =
                forward_crisis_expected_coefficient_sign(feature_name, horizon_days, label_mode)
            {
                match expected_sign {
                    ExpectedCoefficientSign::Positive if *weight < 0.0 => *weight = 0.0,
                    ExpectedCoefficientSign::Negative if *weight > 0.0 => *weight = 0.0,
                    _ => {}
                }
            }
        }

        if let Some(bounds) = forward_crisis_coefficient_bounds(
            feature_name,
            horizon_days,
            label_mode,
            uses_family_context_features,
        ) {
            if let Some(min) = bounds.min {
                if *weight < min {
                    *weight = min;
                }
            }
            if let Some(max) = bounds.max {
                if *weight > max {
                    *weight = max;
                }
            }
        }
    }
}
