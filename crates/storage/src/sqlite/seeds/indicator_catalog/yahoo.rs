use fc_domain::{Frequency, RiskDimension, RiskDirection};

use super::YahooIndicatorSeed;

pub(super) fn yahoo_indicator_seeds() -> Vec<YahooIndicatorSeed> {
    vec![
        YahooIndicatorSeed {
            indicator_id: "us_rates_move_index",
            display_name: "国债隐含波动率 MOVE 指数",
            dimension: RiskDimension::MarketStress,
            description: "ICE BofA MOVE Index（Yahoo ^MOVE），美国国债隐含波动率（债市 VIX），补齐系统缺失的国债波动率维度。Yahoo meta longName 错挂为 Northern Trust iBoxx，以数值口径为准；null 日显式缺失不填 0。",
            unit: "index",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::HigherIsRiskier,
            external_code: "^MOVE",
            priority: 10,
        },
        YahooIndicatorSeed {
            indicator_id: "us_market_kbe_close",
            display_name: "银行 ETF（KBE）收盘价",
            dimension: RiskDimension::BankingSystem,
            description: "SPDR S&P Bank ETF（KBE）日频收盘价，银行板块市场定价维度。",
            unit: "usd",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::TwoSided,
            external_code: "KBE",
            priority: 20,
        },
        YahooIndicatorSeed {
            indicator_id: "us_market_kre_close",
            display_name: "区域银行 ETF（KRE）收盘价",
            dimension: RiskDimension::BankingSystem,
            description: "SPDR S&P Regional Banking ETF（KRE）日频收盘价，区域银行市场定价维度，对 2023 区域银行危机直接相关。",
            unit: "usd",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::TwoSided,
            external_code: "KRE",
            priority: 20,
        },
        YahooIndicatorSeed {
            indicator_id: "us_market_xlf_close",
            display_name: "金融板块 ETF（XLF）收盘价",
            dimension: RiskDimension::MarketStress,
            description: "Financial Select Sector SPDR Fund（XLF）日频收盘价，金融机构板块市场定价维度。",
            unit: "usd",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::TwoSided,
            external_code: "XLF",
            priority: 20,
        },
        YahooIndicatorSeed {
            indicator_id: "us_market_spy_close",
            display_name: "标普 500 ETF（SPY）收盘价",
            dimension: RiskDimension::MarketStress,
            description: "SPDR S&P 500 ETF Trust（SPY）日频收盘价，作为银行股相对表现的大盘基准。",
            unit: "usd",
            frequency: Frequency::Daily,
            risk_direction: RiskDirection::TwoSided,
            external_code: "SPY",
            priority: 20,
        },
    ]
}
