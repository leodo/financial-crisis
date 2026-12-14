use fc_domain::{Frequency, RiskDimension, RiskDirection};

use super::KaggleIndicatorSeed;

// Kaggle CC0 长历史背景层指标。external_code 概念不适用（无 API 系列代码，
// 数据来自一次性 CSV 下载，见 scripts/kaggle-credit-background-backfill.mjs）。
pub(super) fn kaggle_indicator_seeds() -> Vec<KaggleIndicatorSeed> {
    vec![
        KaggleIndicatorSeed {
            indicator_id: "us_credit_ig_oas_long_history",
            display_name: "IG 企业债 OAS（长历史背景）",
            dimension: RiskDimension::LeverageCredit,
            description: "美国投资级企业债 master OAS 长历史背景层（Kaggle CC0 第三方 harvest，1996 起日频，单位 bps）。与 FRED/ICE 官方口径（BAMLC0A0CM）重叠期存在系统性偏移且走势不完全同步，不能无缝拼接；仅作自身历史的分位/趋势/regime 背景，不作日频精确监控。",
            unit: "bps",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::HigherIsRiskier,
            quality_tier: "extended",
        },
        KaggleIndicatorSeed {
            indicator_id: "us_credit_ccc_oas_long_history",
            display_name: "CCC 及以下 OAS（长历史背景）",
            dimension: RiskDimension::LeverageCredit,
            description: "美国 CCC 及以下企业债 OAS 长历史背景层（Kaggle CC0 第三方 harvest，1996 起日频，单位 bps）。与 FRED/ICE 官方口径（BAMLH0A3HYC）重叠期存在系统性偏移且走势不完全同步，不能无缝拼接；仅作自身历史的分位/趋势/regime 背景，不作日频精确监控。",
            unit: "bps",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::HigherIsRiskier,
            quality_tier: "extended",
        },
    ]
}
