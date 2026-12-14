use fc_domain::{Frequency, RiskDimension, RiskDirection};

use super::TreasuryAuctionIndicatorSeed;

pub(super) fn treasury_auction_indicator_seeds() -> Vec<TreasuryAuctionIndicatorSeed> {
    vec![
        TreasuryAuctionIndicatorSeed {
            indicator_id: "us_auction_bid_to_cover",
            display_name: "国债拍卖 bid-to-cover 比率",
            dimension: RiskDimension::BankingSystem,
            description: "美国国债拍卖投标覆盖倍数（FiscalData auctions_query，同日多场拍卖取均值）。连续弱拍卖（低 bid-to-cover）是抵押品信心信号。",
            unit: "ratio",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::LowerIsRiskier,
            external_code: "BID_TO_COVER_RATIO",
            quality_tier: "core",
            priority: 10,
        },
        TreasuryAuctionIndicatorSeed {
            indicator_id: "us_auction_tail_bp",
            display_name: "国债拍卖尾差（bp）",
            dimension: RiskDimension::BankingSystem,
            description: "拍卖尾差 = (high_yield − when-issued CMT 代理) × 100，仅 2/5/10/30 年 Note/Bond；CMT 代理用 FRED DGS2/DGS5/DGS10/DGS30 拍卖日前最近有效值，非官方 when-issued 收益率。持续为正且走阔代表拍卖需求弱。",
            unit: "bp",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::HigherIsRiskier,
            external_code: "TAIL_BP",
            quality_tier: "extended",
            priority: 10,
        },
    ]
}
