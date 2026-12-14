use std::env;

use anyhow::{bail, Context, Result};
use fc_ingestion::{
    BojConnector, BojDataset, Connector, FredConnector, FredGraphCsvConnector,
    TreasuryAuctionConnector, TreasuryYieldCurveConnector, WorldBankConnector,
    YahooChartConnector,
};
use fc_storage::{
    BOJ_FX_DATASET_ID, BOJ_MONEY_MARKET_DATASET_ID, FRED_DATASET_ID,
    TREASURY_AUCTION_DATASET_ID, TREASURY_YIELD_DATASET_ID, WORLD_BANK_DATASET_ID,
    YAHOO_CHART_DATASET_ID,
};

use super::super::options::{
    BackfillOptions, BojBackfillOptions, FredBackfillMode, FredBackfillOptions,
};
use super::shared::{backfill_mappings, open_seeded_store};

pub(crate) async fn backfill_fred_with_options(options: FredBackfillOptions) -> Result<()> {
    let store = open_seeded_store().await?;

    let fred_mode = options.fred_mode;
    let connector: Box<dyn Connector> = match fred_mode {
        FredBackfillMode::GraphCsv => Box::new(FredGraphCsvConnector::new()),
        FredBackfillMode::Api => {
            let api_key = env::var("FRED_API_KEY")
                .context("FRED_API_KEY is required only when using `backfill fred --api`.")?;
            Box::new(FredConnector::new(Some(api_key)))
        }
    };
    let mappings = store.load_fred_mappings().await?;
    if mappings.is_empty() {
        bail!("no FRED mappings found; run `just db-seed` first");
    }

    let backfill_options = if matches!(fred_mode, FredBackfillMode::GraphCsv) {
        options.options.with_default_chunk_days(366)
    } else {
        options.options
    };
    backfill_mappings(
        connector.as_ref(),
        mappings,
        FRED_DATASET_ID,
        backfill_options,
        "FRED",
    )
    .await
}

pub(crate) async fn backfill_treasury_yield_with_options(options: BackfillOptions) -> Result<()> {
    let store = open_seeded_store().await?;
    let mappings = store.load_treasury_yield_mappings().await?;
    if mappings.is_empty() {
        bail!("no Treasury yield mappings found; run `just db-seed` first");
    }

    let connector = TreasuryYieldCurveConnector::new();
    backfill_mappings(
        &connector,
        mappings,
        TREASURY_YIELD_DATASET_ID,
        options,
        "Treasury yield",
    )
    .await
}

pub(crate) async fn backfill_treasury_auction_with_options(options: BackfillOptions) -> Result<()> {
    let store = open_seeded_store().await?;
    let mappings = store.load_treasury_auction_mappings().await?;
    if mappings.is_empty() {
        bail!("no Treasury auction mappings found; run `just db-seed` first");
    }

    let connector = TreasuryAuctionConnector::new();
    backfill_mappings(
        &connector,
        mappings,
        TREASURY_AUCTION_DATASET_ID,
        options.with_default_chunk_days(1_826),
        "Treasury auction",
    )
    .await
}

pub(crate) async fn backfill_yahoo_with_options(options: BackfillOptions) -> Result<()> {
    let store = open_seeded_store().await?;
    let mappings = store.load_yahoo_mappings().await?;
    if mappings.is_empty() {
        bail!("no Yahoo mappings found; run `just db-seed` first");
    }

    let connector = YahooChartConnector::new();
    backfill_mappings(
        &connector,
        mappings,
        YAHOO_CHART_DATASET_ID,
        options.with_default_chunk_days(3_650),
        "Yahoo chart",
    )
    .await
}

pub(crate) async fn backfill_world_bank_with_options(options: BackfillOptions) -> Result<()> {
    let store = open_seeded_store().await?;
    let mappings = store.load_world_bank_mappings().await?;
    if mappings.is_empty() {
        bail!("no World Bank mappings found; run `just db-seed` first");
    }

    let connector = WorldBankConnector::new();
    backfill_mappings(
        &connector,
        mappings,
        WORLD_BANK_DATASET_ID,
        options,
        "World Bank",
    )
    .await
}

pub(crate) async fn backfill_jpy_carry_with_options(options: BackfillOptions) -> Result<()> {
    let store = open_seeded_store().await?;
    let mappings = store.load_jpy_carry_mappings().await?;
    if mappings.is_empty() {
        bail!("no JPY carry mappings found; run `just db-seed` first");
    }

    let boj_mappings = mappings
        .iter()
        .filter(|mapping| mapping.external_code.starts_with("FXER"))
        .cloned()
        .collect::<Vec<_>>();
    if !boj_mappings.is_empty() {
        let connector = BojConnector::fx_daily();
        if backfill_mappings(
            &connector,
            boj_mappings,
            BOJ_FX_DATASET_ID,
            options.clone(),
            "JPY carry (BOJ)",
        )
        .await
        .is_ok()
        {
            return Ok(());
        }
        tracing::warn!("BOJ FX backfill failed, falling back to FRED graph CSV");
    }

    let fred_mappings = mappings
        .into_iter()
        .filter(|mapping| mapping.external_code == "DEXJPUS")
        .collect::<Vec<_>>();
    if fred_mappings.is_empty() {
        bail!("no FRED fallback mappings found for JPY carry");
    }
    let connector = FredGraphCsvConnector::new();
    backfill_mappings(
        &connector,
        fred_mappings,
        FRED_DATASET_ID,
        options,
        "JPY carry (FRED fallback)",
    )
    .await
}

pub(crate) async fn backfill_boj_with_options(options: BojBackfillOptions) -> Result<()> {
    let store = open_seeded_store().await?;

    match options.dataset {
        BojDataset::FxDaily => {
            let mappings = store.load_jpy_carry_mappings().await?;
            let mappings = mappings
                .into_iter()
                .filter(|mapping| mapping.external_code.starts_with("FXER"))
                .collect::<Vec<_>>();
            if mappings.is_empty() {
                bail!("no BOJ FX mappings found; run `just db-seed` first");
            }
            let connector = BojConnector::fx_daily();
            backfill_mappings(
                &connector,
                mappings,
                BOJ_FX_DATASET_ID,
                options.options,
                "BOJ FX daily",
            )
            .await
        }
        BojDataset::MoneyMarketRates => {
            let mappings = store.load_boj_money_market_mappings().await?;
            if mappings.is_empty() {
                bail!("no BOJ money market mappings found; run `just db-seed` first");
            }
            let connector = BojConnector::money_market_rates();
            backfill_mappings(
                &connector,
                mappings,
                BOJ_MONEY_MARKET_DATASET_ID,
                options.options,
                "BOJ money market rates",
            )
            .await
        }
    }
}
