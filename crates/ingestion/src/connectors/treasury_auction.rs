use std::{collections::BTreeMap, time::Duration};

use chrono::{Datelike, NaiveDate, Utc};
use fc_domain::Observation;
use serde::{Deserialize, Serialize};
use url::Url;
use uuid::Uuid;

use crate::{
    http_client, Connector, ConnectorCapability, ConnectorError, FetchPlan, NormalizedBatch,
    RawPayload, SourceDescriptor,
};

/// External codes handled by this connector (mapped from indicator seeds).
pub const AUCTION_BID_TO_COVER_CODE: &str = "BID_TO_COVER_RATIO";
pub const AUCTION_TAIL_CODE: &str = "TAIL_BP";

const FISCALDATA_AUCTIONS_URL: &str =
    "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/od/auctions_query";
const FRED_GRAPH_CSV_BASE: &str = "https://fred.stlouisfed.org/graph/fredgraph.csv";
const FISCALDATA_PAGE_LIMIT: usize = 100;
const FISCALDATA_MAX_PAGES: usize = 400;
/// CMT series used as when-issued proxies for auction tails, keyed by the
/// exact FiscalData `security_term` value.
const TAIL_CMT_SERIES: [(&str, &str); 4] = [
    ("2-Year", "DGS2"),
    ("5-Year", "DGS5"),
    ("10-Year", "DGS10"),
    ("30-Year", "DGS30"),
];
/// Plausibility bounds for `high_yield` percent. FiscalData has occasional
/// junk rows (e.g. 26%); real history spans ~-1.1% (2021 negative yields) to
/// ~16% (1981 Volcker era), so anything outside (-3, 20) is skipped with a
/// warning.
const HIGH_YIELD_MIN: f64 = -3.0;
const HIGH_YIELD_MAX: f64 = 20.0;
/// A CMT proxy older than this many days before the auction is not usable.
const CMT_MAX_STALENESS_DAYS: i64 = 10;
/// Genuine auction tails are almost always within ~30bp (the observed
/// distribution has a clean gap between ~30bp and ~200bp). A |tail| beyond
/// this bound means the FiscalData `high_yield` row is anomalous, so the
/// observation is skipped rather than stored; beyond the extreme flag bound
/// (30bp) the observation is kept but flagged.
const TAIL_SKIP_BP: f64 = 50.0;
const TAIL_EXTREME_BP: f64 = 30.0;

#[derive(Debug, Clone)]
pub struct TreasuryAuctionConnector {
    client: reqwest::Client,
}

impl TreasuryAuctionConnector {
    pub fn new() -> Self {
        // .gov and FRED are directly reachable from this environment.
        Self {
            client: reqwest::Client::builder()
                .user_agent(http_client::user_agent())
                .http1_only()
                .no_proxy()
                .timeout(Duration::from_secs(30))
                .build()
                .expect("valid Treasury auction reqwest client"),
        }
    }

    fn build_auctions_page_url(&self, start: NaiveDate, page_number: usize) -> Url {
        let mut url = Url::parse(FISCALDATA_AUCTIONS_URL).expect("valid FiscalData URL");
        {
            let mut query = url.query_pairs_mut();
            // FiscalData filter syntax is `field:operator:value`.
            query.append_pair("filter", &format!("auction_date:gte:{start}"));
            query.append_pair("sort", "auction_date");
            query.append_pair("page[number]", &page_number.to_string());
            query.append_pair("page[limit]", &FISCALDATA_PAGE_LIMIT.to_string());
        }
        url
    }

    fn build_cmt_url(&self, series: &str, start: NaiveDate, end: NaiveDate) -> Url {
        let mut url = Url::parse(FRED_GRAPH_CSV_BASE).expect("valid FRED graph CSV URL");
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("id", series);
            query.append_pair("cosd", &(start - chrono::Duration::days(60)).to_string());
            query.append_pair("coed", &end.to_string());
        }
        url
    }

    async fn get_text(&self, url: Url, what: &str) -> Result<String, ConnectorError> {
        let response = self
            .client
            .get(url.clone())
            .send()
            .await
            .map_err(|error| ConnectorError::TemporaryNetwork(format!("{error:?}")))?;
        let status = response.status();
        if status.as_u16() == 429 {
            return Err(ConnectorError::RateLimited);
        }
        if !status.is_success() {
            if status.is_server_error() {
                return Err(ConnectorError::SourceUnavailable(format!(
                    "{what}: {status}"
                )));
            }
            return Err(ConnectorError::InvalidRequest(format!("{what}: {status}")));
        }
        response
            .text()
            .await
            .map_err(|error| ConnectorError::TemporaryNetwork(format!("{error:?}")))
    }
}

impl Default for TreasuryAuctionConnector {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait::async_trait]
impl Connector for TreasuryAuctionConnector {
    fn describe(&self) -> SourceDescriptor {
        SourceDescriptor {
            source_id: "treasury_auction".to_string(),
            display_name: "U.S. Treasury FiscalData auctions".to_string(),
            capabilities: vec![
                ConnectorCapability::Backfill,
                ConnectorCapability::Incremental,
                ConnectorCapability::ParseRaw,
                ConnectorCapability::Normalize,
            ],
            production_allowed: true,
            license_note: "Official U.S. Treasury FiscalData auctions_query API (no key). Auction tails are derived as (high_yield - when-issued CMT proxy) * 100 using FRED daily CMT series DGS2/DGS5/DGS10/DGS30; the CMT proxy is not the official when-issued yield."
                .to_string(),
        }
    }

    async fn fetch(&self, plan: &FetchPlan) -> Result<RawPayload, ConnectorError> {
        let metric = plan.external_code.as_deref().unwrap_or(&plan.target_id);
        if metric != AUCTION_BID_TO_COVER_CODE && metric != AUCTION_TAIL_CODE {
            return Err(ConnectorError::InvalidRequest(format!(
                "unsupported Treasury auction metric {metric}; expected {AUCTION_BID_TO_COVER_CODE} or {AUCTION_TAIL_CODE}"
            )));
        }
        let start = plan.requested_start.unwrap_or_else(|| {
            NaiveDate::from_ymd_opt(Utc::now().year() - 1, Utc::now().month(), 1)
                .expect("valid date")
        });
        let end = plan
            .requested_end
            .unwrap_or_else(|| Utc::now().date_naive());
        if start > end {
            return Err(ConnectorError::InvalidRequest(
                "requested_start must be on or before requested_end".to_string(),
            ));
        }

        // Page through FiscalData sorted ascending by auction_date; stop once a
        // page ends beyond the requested range (the server filter is `gte` only).
        // FiscalData answers out-of-range page numbers with 404 instead of an
        // empty page, so 404 means "exhausted", not an error.
        let mut auctions: Vec<AuctionRow> = Vec::new();
        let mut page_number = 1;
        loop {
            let url = self.build_auctions_page_url(start, page_number);
            let body = match self.get_text(url.clone(), "auctions_query").await {
                Ok(body) => body,
                Err(ConnectorError::InvalidRequest(message)) if message.contains("404") => break,
                Err(error) => return Err(error),
            };
            let page: AuctionsApiResponse = serde_json::from_str(&body).map_err(|error| {
                ConnectorError::SchemaChanged(format!("auctions_query page {page_number}: {error}"))
            })?;
            let rows = page.data;
            let last_beyond_end = rows.last().is_some_and(|row| {
                NaiveDate::parse_from_str(&row.auction_date, "%Y-%m-%d")
                    .is_ok_and(|date| date > end)
            });
            let exhausted = rows.is_empty() || last_beyond_end;
            auctions.extend(rows);
            if exhausted || page_number >= FISCALDATA_MAX_PAGES {
                break;
            }
            page_number += 1;
        }
        let request_url = format!(
            "auctions_query?filter=auction_date:gte:{start}&sort=auction_date&pages={page_number}"
        );

        // Tail metric needs when-issued CMT proxies; fetch them alongside so the
        // raw payload is self-contained and replayable.
        let mut cmt_series: BTreeMap<String, String> = BTreeMap::new();
        if metric == AUCTION_TAIL_CODE {
            for (_, series) in TAIL_CMT_SERIES {
                let url = self.build_cmt_url(series, start, end);
                let body = self.get_text(url, &format!("CMT {series}")).await?;
                cmt_series.insert(series.to_string(), body);
            }
        }

        let raw = AuctionRawPayload {
            metric: metric.to_string(),
            requested_start: start.to_string(),
            requested_end: end.to_string(),
            auctions,
            cmt_series,
        };
        let body = serde_json::to_string(&raw)
            .map_err(|error| ConnectorError::Parse(error.to_string()))?;

        Ok(RawPayload {
            raw_payload_id: Uuid::new_v4(),
            source_id: plan.source_id.clone(),
            dataset_id: plan.dataset_id.clone(),
            request_url,
            response_hash: simple_hash(&body),
            content_type: "application/json".to_string(),
            body,
            fetched_at: Utc::now(),
        })
    }

    fn parse(
        &self,
        plan: &FetchPlan,
        payload: &RawPayload,
    ) -> Result<NormalizedBatch, ConnectorError> {
        let raw: AuctionRawPayload = serde_json::from_str(&payload.body)
            .map_err(|error| ConnectorError::Parse(error.to_string()))?;

        match raw.metric.as_str() {
            AUCTION_BID_TO_COVER_CODE => parse_bid_to_cover(plan, payload, &raw),
            AUCTION_TAIL_CODE => parse_tail(plan, payload, &raw),
            other => Err(ConnectorError::InvalidRequest(format!(
                "unsupported Treasury auction metric {other}"
            ))),
        }
    }
}

fn parse_bid_to_cover(
    plan: &FetchPlan,
    payload: &RawPayload,
    raw: &AuctionRawPayload,
) -> Result<NormalizedBatch, ConnectorError> {
    let mut by_date: BTreeMap<NaiveDate, Vec<f64>> = BTreeMap::new();
    let mut warnings = Vec::new();
    let mut skipped = 0_usize;

    for row in &raw.auctions {
        let as_of_date = parse_auction_date(&row.auction_date)?;
        if !in_range(plan, as_of_date) {
            continue;
        }
        match parse_fiscaldata_number(&row.bid_to_cover_ratio) {
            Some(value) if value > 0.0 => {
                by_date.entry(as_of_date).or_default().push(value);
            }
            _ => {
                skipped += 1;
                warnings.push(format!(
                    "auction {} ({}) has no usable bid_to_cover_ratio; skipped",
                    row.auction_date, row.security_term
                ));
            }
        }
    }

    let mut observations = Vec::new();
    for (as_of_date, values) in by_date {
        // Multiple auctions can land on the same day (e.g. a bill plus a note);
        // the daily observation is their mean.
        if values.len() > 1 {
            warnings.push(format!(
                "auction {} has {} auctions; bid-to-cover observation is their mean",
                as_of_date,
                values.len()
            ));
        }
        let mean = values.iter().sum::<f64>() / values.len() as f64;
        observations.push(observation(
            plan,
            payload,
            as_of_date,
            mean,
            "ratio",
            vec!["treasury_auction_bid_to_cover".to_string()],
        ));
    }

    if skipped > 0 {
        warnings.push(format!(
            "bid-to-cover: {skipped} auction row(s) skipped (null or non-positive bid_to_cover_ratio)"
        ));
    }

    Ok(batch(payload, observations, warnings))
}

fn parse_tail(
    plan: &FetchPlan,
    payload: &RawPayload,
    raw: &AuctionRawPayload,
) -> Result<NormalizedBatch, ConnectorError> {
    let cmt_series = load_cmt_series(&raw.cmt_series)?;
    let mut by_date: BTreeMap<NaiveDate, Vec<(f64, String, bool)>> = BTreeMap::new();
    let mut warnings = Vec::new();

    for row in &raw.auctions {
        let as_of_date = parse_auction_date(&row.auction_date)?;
        if !in_range(plan, as_of_date) {
            continue;
        }
        let Some(series) = TAIL_CMT_SERIES
            .iter()
            .find(|(term, _)| term.eq_ignore_ascii_case(&row.security_term))
            .map(|(_, series)| *series)
        else {
            // Bills, FRNs, TIPS, and other tenors have no CMT proxy in scope.
            continue;
        };
        if !row.security_type.eq_ignore_ascii_case("Note")
            && !row.security_type.eq_ignore_ascii_case("Bond")
        {
            continue;
        }
        let Some(high_yield) = parse_fiscaldata_number(&row.high_yield) else {
            warnings.push(format!(
                "auction {} ({}) has no high_yield; tail skipped",
                row.auction_date, row.security_term
            ));
            continue;
        };
        if !(HIGH_YIELD_MIN..=HIGH_YIELD_MAX).contains(&high_yield) {
            warnings.push(format!(
                "auction {} ({}) high_yield {high_yield} outside plausible range; tail skipped",
                row.auction_date, row.security_term
            ));
            continue;
        }
        let Some(cmt) = cmt_on_or_before(&cmt_series, series, as_of_date) else {
            warnings.push(format!(
                "no {series} CMT value on or before {} within {CMT_MAX_STALENESS_DAYS}d; tail skipped",
                row.auction_date
            ));
            continue;
        };
        let tail_bp = (high_yield - cmt) * 100.0;
        if tail_bp.abs() > TAIL_SKIP_BP {
            warnings.push(format!(
                "auction {} ({}) implies tail {tail_bp:.1}bp beyond {TAIL_SKIP_BP}bp; high_yield row treated as anomalous and skipped",
                row.auction_date, row.security_term
            ));
            continue;
        }
        let extreme = tail_bp.abs() > TAIL_EXTREME_BP;
        by_date
            .entry(as_of_date)
            .or_default()
            .push((tail_bp, series.to_string(), extreme));
    }

    let mut observations = Vec::new();
    for (as_of_date, values) in by_date {
        if values.len() > 1 {
            warnings.push(format!(
                "auction {} has {} eligible auctions; tail observation is their mean",
                as_of_date,
                values.len()
            ));
        }
        let mean = values.iter().map(|(value, _, _)| *value).sum::<f64>() / values.len() as f64;
        let mut quality_flags = vec![
            "treasury_auction_tail".to_string(),
            "treasury_auction_tail_vs_cmt_proxy".to_string(),
            format!(
                "treasury_auction_tail_cmt:{}",
                values
                    .first()
                    .map(|(_, series, _)| series.as_str())
                    .unwrap_or("unknown")
            ),
        ];
        if values.iter().any(|(_, _, extreme)| *extreme) {
            quality_flags.push("treasury_auction_tail_extreme".to_string());
        }
        observations.push(observation(
            plan,
            payload,
            as_of_date,
            mean,
            "bp",
            quality_flags,
        ));
    }

    Ok(batch(payload, observations, warnings))
}

fn observation(
    plan: &FetchPlan,
    payload: &RawPayload,
    as_of_date: NaiveDate,
    value: f64,
    unit: &str,
    mut quality_flags: Vec<String>,
) -> Observation {
    quality_flags.push(format!(
        "treasury_auction_metric:{}",
        plan.external_code.as_deref().unwrap_or(&plan.target_id)
    ));
    Observation {
        indicator_id: plan.target_id.clone(),
        entity_id: "us".to_string(),
        as_of_date,
        period_start: Some(as_of_date),
        period_end: Some(as_of_date),
        frequency: plan.frequency,
        value,
        unit: unit.to_string(),
        source_id: payload.source_id.clone(),
        dataset_id: payload.dataset_id.clone(),
        revision_time: None,
        publication_time: Some(payload.fetched_at),
        quality_score: 95.0,
        quality_flags,
    }
}

fn batch(
    payload: &RawPayload,
    observations: Vec<Observation>,
    warnings: Vec<String>,
) -> NormalizedBatch {
    NormalizedBatch {
        raw_payload_id: payload.raw_payload_id,
        source_id: payload.source_id.clone(),
        dataset_id: payload.dataset_id.clone(),
        observations,
        warnings,
    }
}

fn in_range(plan: &FetchPlan, date: NaiveDate) -> bool {
    !(plan.requested_start.is_some_and(|start| date < start)
        || plan.requested_end.is_some_and(|end| date > end))
}

fn parse_auction_date(text: &str) -> Result<NaiveDate, ConnectorError> {
    // record_date differs from auction_date on some rows; we key on auction_date.
    NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .map_err(|error| ConnectorError::Parse(format!("invalid auction_date {text}: {error}")))
}

/// FiscalData encodes missing numerics as the literal string "null".
/// NOTE: the TAAPS migration may rename fields (e.g. high_yield); if so, add
/// serde aliases here rather than changing indicator external codes.
fn parse_fiscaldata_number(text: &str) -> Option<f64> {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("null") {
        return None;
    }
    trimmed.parse::<f64>().ok()
}

fn load_cmt_series(
    cmt_series: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, BTreeMap<NaiveDate, f64>>, ConnectorError> {
    let mut parsed: BTreeMap<String, BTreeMap<NaiveDate, f64>> = BTreeMap::new();
    for (series, body) in cmt_series {
        let mut reader = csv::ReaderBuilder::new()
            .flexible(true)
            .from_reader(body.as_bytes());
        let headers = reader
            .headers()
            .map_err(|error| ConnectorError::Parse(error.to_string()))?
            .clone();
        let date_index = headers
            .iter()
            .position(|header| header == "observation_date")
            .ok_or_else(|| {
                ConnectorError::SchemaChanged(format!("missing observation_date for {series}"))
            })?;
        let value_index = headers
            .iter()
            .position(|header| header.eq_ignore_ascii_case(series))
            .ok_or_else(|| {
                ConnectorError::SchemaChanged(format!("missing value column for {series}"))
            })?;
        let mut values: BTreeMap<NaiveDate, f64> = BTreeMap::new();
        for record in reader.records() {
            let record = record.map_err(|error| ConnectorError::Parse(error.to_string()))?;
            let Some(date_text) = record.get(date_index) else {
                continue;
            };
            let Ok(date) = NaiveDate::parse_from_str(date_text, "%Y-%m-%d") else {
                continue;
            };
            let raw_value = record.get(value_index).unwrap_or("").trim();
            if raw_value.is_empty() || raw_value == "." {
                continue;
            }
            if let Ok(value) = raw_value.parse::<f64>() {
                values.insert(date, value);
            }
        }
        parsed.insert(series.clone(), values);
    }
    Ok(parsed)
}

fn cmt_on_or_before(
    cmt_series: &BTreeMap<String, BTreeMap<NaiveDate, f64>>,
    series: &str,
    as_of_date: NaiveDate,
) -> Option<f64> {
    let values = cmt_series.get(series)?;
    let (date, value) = values.range(..=as_of_date).next_back()?;
    if (as_of_date - *date).num_days() > CMT_MAX_STALENESS_DAYS {
        return None;
    }
    Some(*value)
}

fn simple_hash(input: &str) -> String {
    let hash = input.as_bytes().iter().fold(0_u64, |acc, byte| {
        acc.wrapping_mul(31).wrapping_add(*byte as u64)
    });
    format!("{hash:x}")
}

#[derive(Debug, Deserialize)]
struct AuctionsApiResponse {
    data: Vec<AuctionRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AuctionRow {
    auction_date: String,
    security_type: String,
    security_term: String,
    bid_to_cover_ratio: String,
    high_yield: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct AuctionRawPayload {
    metric: String,
    requested_start: String,
    requested_end: String,
    auctions: Vec<AuctionRow>,
    cmt_series: BTreeMap<String, String>,
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, Utc};
    use fc_domain::Frequency;
    use uuid::Uuid;

    use crate::{Connector, FetchPlan, RawPayload, RunMode};

    use super::{TreasuryAuctionConnector, AUCTION_BID_TO_COVER_CODE, AUCTION_TAIL_CODE};

    fn plan(metric: &str) -> FetchPlan {
        FetchPlan {
            source_id: "treasury_auction".to_string(),
            dataset_id: "treasury_auction_results".to_string(),
            target_id: format!("us_auction_{metric}"),
            external_code: Some(metric.to_string()),
            run_mode: RunMode::Backfill,
            requested_start: Some(NaiveDate::from_ymd_opt(2008, 10, 1).unwrap()),
            requested_end: Some(NaiveDate::from_ymd_opt(2008, 10, 31).unwrap()),
            frequency: Frequency::Daily,
        }
    }

    fn payload(body: &str) -> RawPayload {
        RawPayload {
            raw_payload_id: Uuid::new_v4(),
            source_id: "treasury_auction".to_string(),
            dataset_id: "treasury_auction_results".to_string(),
            request_url: "auctions_query".to_string(),
            response_hash: "hash".to_string(),
            content_type: "application/json".to_string(),
            body: body.to_string(),
            fetched_at: Utc::now(),
        }
    }

    fn raw_body(metric: &str, cmt: Option<(&str, &str)>) -> String {
        let cmt_series = match cmt {
            Some((series, body)) => {
                let mut map = std::collections::BTreeMap::new();
                map.insert(series.to_string(), body.to_string());
                map
            }
            None => std::collections::BTreeMap::new(),
        };
        serde_json::to_string(&serde_json::json!({
            "metric": metric,
            "requested_start": "2008-10-01",
            "requested_end": "2008-10-31",
            "auctions": [
                {
                    "auction_date": "2008-10-28",
                    "security_type": "Note",
                    "security_term": "2-Year",
                    "bid_to_cover_ratio": "2.49",
                    "high_yield": "1.60"
                },
                {
                    "auction_date": "2008-10-28",
                    "security_type": "Bill",
                    "security_term": "4-Week",
                    "bid_to_cover_ratio": "2.78",
                    "high_yield": "null"
                }
            ],
            "cmt_series": cmt_series
        }))
        .unwrap()
    }

    #[test]
    fn parses_bid_to_cover_and_averages_same_day_auctions() {
        let connector = TreasuryAuctionConnector::new();
        let batch = connector
            .parse(
                &plan(AUCTION_BID_TO_COVER_CODE),
                &payload(&raw_body(AUCTION_BID_TO_COVER_CODE, None)),
            )
            .unwrap();

        assert_eq!(batch.observations.len(), 1);
        let expected = (2.49 + 2.78) / 2.0;
        assert!((batch.observations[0].value - expected).abs() < 1e-9);
        assert_eq!(batch.observations[0].unit, "ratio");
        assert!(batch
            .warnings
            .iter()
            .any(|warning| warning.contains("mean")));
    }

    #[test]
    fn computes_tail_against_cmt_proxy() {
        let connector = TreasuryAuctionConnector::new();
        let cmt = (
            "DGS2",
            "observation_date,DGS2\n2008-10-24,1.30\n2008-10-27,1.25\n2008-10-28,.\n",
        );
        let batch = connector
            .parse(
                &plan(AUCTION_TAIL_CODE),
                &payload(&raw_body(AUCTION_TAIL_CODE, Some(cmt))),
            )
            .unwrap();

        assert_eq!(batch.observations.len(), 1);
        // (1.60 - 1.25) * 100 = 35 bp; the 2008-10-28 CMT cell is missing,
        // so the 2008-10-27 value is the fallback. 35bp is beyond the 30bp
        // extreme bound but within the 50bp skip bound, so it is stored
        // with the extreme flag.
        assert!((batch.observations[0].value - 35.0).abs() < 1e-9);
        assert_eq!(batch.observations[0].unit, "bp");
        assert!(batch.observations[0]
            .quality_flags
            .contains(&"treasury_auction_tail_extreme".to_string()));
    }

    #[test]
    fn tail_skips_anomalous_implied_values() {
        let connector = TreasuryAuctionConnector::new();
        let cmt = ("DGS2", "observation_date,DGS2\n2008-10-27,0.90\n");
        // high_yield 1.60 vs CMT 0.90 implies 70bp, beyond the 50bp skip
        // bound: the high_yield row is treated as anomalous.
        let batch = connector
            .parse(
                &plan(AUCTION_TAIL_CODE),
                &payload(&raw_body(AUCTION_TAIL_CODE, Some(cmt))),
            )
            .unwrap();
        assert!(batch.observations.is_empty());
        assert!(batch
            .warnings
            .iter()
            .any(|warning| warning.contains("anomalous")));
    }

    #[test]
    fn tail_skips_implausible_high_yield() {
        let connector = TreasuryAuctionConnector::new();
        let body = serde_json::to_string(&serde_json::json!({
            "metric": AUCTION_TAIL_CODE,
            "requested_start": "2008-10-01",
            "requested_end": "2008-10-31",
            "auctions": [{
                "auction_date": "2008-10-28",
                "security_type": "Note",
                "security_term": "2-Year",
                "bid_to_cover_ratio": "2.49",
                "high_yield": "26.0"
            }],
            "cmt_series": {}
        }))
        .unwrap();
        let batch = connector
            .parse(&plan(AUCTION_TAIL_CODE), &payload(&body))
            .unwrap();
        assert!(batch.observations.is_empty());
        assert!(batch
            .warnings
            .iter()
            .any(|warning| warning.contains("plausible")));
    }

    #[test]
    fn rejects_unknown_metric() {
        let connector = TreasuryAuctionConnector::new();
        let result = connector.parse(
            &plan("SOMETHING_ELSE"),
            &payload(&raw_body("SOMETHING_ELSE", None)),
        );
        assert!(result.is_err());
    }
}
