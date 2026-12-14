use std::time::Duration;

use chrono::{DateTime, NaiveDate, Utc};
use fc_domain::Observation;
use serde::Deserialize;
use url::Url;
use uuid::Uuid;

use crate::{
    http_client, Connector, ConnectorCapability, ConnectorError, FetchPlan, NormalizedBatch,
    RawPayload, SourceDescriptor,
};

/// Yahoo rejects the default curl UA from this environment, so the chart API
/// requires a browser-like user agent. Mainland China direct access returns
/// 403; the client picks up HTTPS_PROXY/HTTP_PROXY from the environment.
const YAHOO_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const YAHOO_CHART_BASE: &str = "https://query1.finance.yahoo.com/v8/finance/chart/";

#[derive(Debug, Clone)]
pub struct YahooChartConnector {
    client: reqwest::Client,
}

impl YahooChartConnector {
    pub fn new() -> Self {
        // Deliberately no `.no_proxy()`: Yahoo needs the environment proxy
        // (HTTPS_PROXY=http://127.0.0.1:7897) when running from mainland China.
        Self {
            client: reqwest::Client::builder()
                .user_agent(YAHOO_USER_AGENT)
                .http1_only()
                .timeout(Duration::from_secs(30))
                .build()
                .expect("valid Yahoo reqwest client"),
        }
    }

    pub fn build_chart_url(&self, symbol: &str, start: NaiveDate, end: NaiveDate) -> Url {
        let encoded_symbol: String = symbol
            .chars()
            .map(|c| match c {
                '^' => "%5E".to_string(),
                _ => c.to_string(),
            })
            .collect();
        let mut url = Url::parse(&format!("{YAHOO_CHART_BASE}{encoded_symbol}"))
            .expect("valid Yahoo chart URL");
        {
            let mut query = url.query_pairs_mut();
            query.append_pair(
                "period1",
                &start
                    .and_hms_opt(0, 0, 0)
                    .expect("valid midnight")
                    .and_utc()
                    .timestamp()
                    .to_string(),
            );
            query.append_pair(
                "period2",
                &(end + chrono::Duration::days(1))
                    .and_hms_opt(0, 0, 0)
                    .expect("valid midnight")
                    .and_utc()
                    .timestamp()
                    .to_string(),
            );
            query.append_pair("interval", "1d");
            query.append_pair("includePrePost", "false");
            query.append_pair("events", "div,splits");
        }
        url
    }
}

impl Default for YahooChartConnector {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait::async_trait]
impl Connector for YahooChartConnector {
    fn describe(&self) -> SourceDescriptor {
        SourceDescriptor {
            source_id: "yahoo".to_string(),
            display_name: "Yahoo Finance chart API".to_string(),
            capabilities: vec![
                ConnectorCapability::Backfill,
                ConnectorCapability::Incremental,
                ConnectorCapability::ParseRaw,
                ConnectorCapability::Normalize,
            ],
            production_allowed: true,
            license_note: "Unofficial Yahoo Finance v8 chart endpoint for indices and ETFs (ICE BofA MOVE via ^MOVE, KBE/KRE/XLF/SPY). Browser user agent required; mainland China access needs an HTTPS proxy. No vintage fields; cache locally."
                .to_string(),
        }
    }

    async fn fetch(&self, plan: &FetchPlan) -> Result<RawPayload, ConnectorError> {
        let symbol = plan.external_code.as_deref().unwrap_or(&plan.target_id);
        let start = plan
            .requested_start
            .unwrap_or_else(|| Utc::now().date_naive() - chrono::Duration::days(30));
        let end = plan
            .requested_end
            .unwrap_or_else(|| Utc::now().date_naive());
        if start > end {
            return Err(ConnectorError::InvalidRequest(
                "requested_start must be on or before requested_end".to_string(),
            ));
        }

        let url = self.build_chart_url(symbol, start, end);
        let response = self
            .client
            .get(url.clone())
            .send()
            .await
            .map_err(|error| ConnectorError::TemporaryNetwork(format!("{error:?}")));
        let body = match response {
            Ok(response) => {
                let status = response.status();
                if status.as_u16() == 429 {
                    return Err(ConnectorError::RateLimited);
                }
                if status.as_u16() == 401 || status.as_u16() == 403 {
                    // Yahoo answers 403 both for missing cookies and for direct
                    // mainland access; the curl fallback retries through the
                    // environment proxy before we give up.
                    match http_client::proxy_from_env() {
                        Some(proxy) => {
                            http_client::curl_get_text_via_proxy(
                                &url,
                                60,
                                Some(proxy.as_str()),
                                YAHOO_USER_AGENT,
                            )?
                        }
                        None => {
                            return Err(ConnectorError::AuthFailed);
                        }
                    }
                } else if status.is_server_error() {
                    return Err(ConnectorError::SourceUnavailable(status.to_string()));
                } else if !status.is_success() {
                    return Err(ConnectorError::InvalidRequest(status.to_string()));
                } else {
                    response
                        .text()
                        .await
                        .map_err(|error| ConnectorError::TemporaryNetwork(format!("{error:?}")))?
                }
            }
            Err(error) => {
                tracing::warn!(%error, symbol, "reqwest failed; falling back to curl via proxy");
                http_client::curl_get_text_via_proxy(
                    &url,
                    60,
                    http_client::proxy_from_env().as_deref(),
                    YAHOO_USER_AGENT,
                )?
            }
        };

        // Fail fast on HTML error pages instead of storing them as raw payloads.
        let parsed: YahooChartResponse = serde_json::from_str(&body)
            .map_err(|error| ConnectorError::SchemaChanged(format!("yahoo chart response: {error}")))?;
        if let Some(error) = parsed.chart.error.as_deref() {
            return Err(ConnectorError::SourceUnavailable(format!(
                "yahoo chart error for {symbol}: {error}"
            )));
        }
        if parsed.chart.result.is_none() {
            return Err(ConnectorError::SourceUnavailable(format!(
                "yahoo chart returned no result for {symbol}"
            )));
        }

        Ok(RawPayload {
            raw_payload_id: Uuid::new_v4(),
            source_id: plan.source_id.clone(),
            dataset_id: plan.dataset_id.clone(),
            request_url: url.to_string(),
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
        let parsed: YahooChartResponse = serde_json::from_str(&payload.body)
            .map_err(|error| ConnectorError::Parse(error.to_string()))?;
        let result = parsed
            .chart
            .result
            .and_then(|mut results| results.pop())
            .ok_or_else(|| ConnectorError::Parse("yahoo chart result empty".to_string()))?;
        let timestamps = result
            .timestamp
            .ok_or_else(|| ConnectorError::SchemaChanged("missing yahoo timestamps".to_string()))?;
        let closes = result
            .indicators
            .and_then(|indicators| indicators.quote)
            .and_then(|mut quotes| quotes.pop())
            .and_then(|quote| quote.close)
            .ok_or_else(|| {
                ConnectorError::SchemaChanged("missing yahoo quote.close".to_string())
            })?;
        if timestamps.len() != closes.len() {
            return Err(ConnectorError::SchemaChanged(format!(
                "yahoo timestamp/close length mismatch: {} vs {}",
                timestamps.len(),
                closes.len()
            )));
        }

        let symbol = plan.external_code.as_deref().unwrap_or(&plan.target_id);
        let unit = if symbol.starts_with('^') {
            "index"
        } else {
            "usd"
        };
        let mut observations = Vec::new();
        let mut null_count = 0_usize;
        for (timestamp, close) in timestamps.iter().zip(closes.iter()) {
            let Some(as_of_date) = DateTime::from_timestamp(*timestamp, 0).map(|date| date.date_naive()) else {
                continue;
            };
            if plan.requested_start.is_some_and(|start| as_of_date < start)
                || plan.requested_end.is_some_and(|end| as_of_date > end)
            {
                continue;
            }
            let Some(value) = *close else {
                // Explicit missing marker: null Yahoo days are skipped, never
                // zero-filled. The gap in as_of_date is the missing signal.
                null_count += 1;
                continue;
            };
            observations.push(Observation {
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
                quality_score: 90.0,
                quality_flags: vec![
                    "yahoo_chart_daily_close".to_string(),
                    format!("yahoo_symbol:{symbol}"),
                ],
            });
        }

        let mut warnings = Vec::new();
        if null_count > 0 {
            warnings.push(format!(
                "yahoo {symbol}: {null_count} null close day(s) skipped as explicit missing (not zero-filled)"
            ));
        }

        Ok(NormalizedBatch {
            raw_payload_id: payload.raw_payload_id,
            source_id: payload.source_id.clone(),
            dataset_id: payload.dataset_id.clone(),
            observations,
            warnings,
        })
    }
}

fn simple_hash(input: &str) -> String {
    let hash = input.as_bytes().iter().fold(0_u64, |acc, byte| {
        acc.wrapping_mul(31).wrapping_add(*byte as u64)
    });
    format!("{hash:x}")
}

#[derive(Debug, Deserialize)]
struct YahooChartResponse {
    chart: YahooChart,
}

#[derive(Debug, Deserialize)]
struct YahooChart {
    error: Option<String>,
    result: Option<Vec<YahooChartResult>>,
}

#[derive(Debug, Deserialize)]
struct YahooChartResult {
    #[allow(dead_code)]
    meta: Option<serde_json::Value>,
    timestamp: Option<Vec<i64>>,
    indicators: Option<YahooIndicators>,
}

#[derive(Debug, Deserialize)]
struct YahooIndicators {
    quote: Option<Vec<YahooQuote>>,
}

#[derive(Debug, Deserialize)]
struct YahooQuote {
    close: Option<Vec<Option<f64>>>,
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, Utc};
    use fc_domain::Frequency;
    use uuid::Uuid;

    use crate::{Connector, FetchPlan, RawPayload, RunMode};

    use super::YahooChartConnector;

    fn plan(symbol: &str) -> FetchPlan {
        FetchPlan {
            source_id: "yahoo".to_string(),
            dataset_id: "yahoo_chart_daily".to_string(),
            target_id: "test_indicator".to_string(),
            external_code: Some(symbol.to_string()),
            run_mode: RunMode::Backfill,
            requested_start: Some(NaiveDate::from_ymd_opt(2023, 3, 1).unwrap()),
            requested_end: Some(NaiveDate::from_ymd_opt(2023, 3, 31).unwrap()),
            frequency: Frequency::Daily,
        }
    }

    fn payload(body: &str) -> RawPayload {
        RawPayload {
            raw_payload_id: Uuid::new_v4(),
            source_id: "yahoo".to_string(),
            dataset_id: "yahoo_chart_daily".to_string(),
            request_url: "https://query1.finance.yahoo.com/v8/finance/chart/test".to_string(),
            response_hash: "hash".to_string(),
            content_type: "application/json".to_string(),
            body: body.to_string(),
            fetched_at: Utc::now(),
        }
    }

    #[test]
    fn builds_chart_url_with_epoch_range() {
        let connector = YahooChartConnector::new();
        let url = connector.build_chart_url(
            "^MOVE",
            NaiveDate::from_ymd_opt(2023, 3, 1).unwrap(),
            NaiveDate::from_ymd_opt(2023, 3, 31).unwrap(),
        );
        let text = url.as_str();
        assert!(text.contains("%5EMOVE"), "symbol must be percent-encoded: {text}");
        assert!(text.contains("interval=1d"), "{text}");
        assert!(text.contains("period1="), "{text}");
    }

    #[test]
    fn parses_daily_closes_and_skips_nulls_as_missing() {
        let connector = YahooChartConnector::new();
        let body = serde_json::json!({
            "chart": {
                "error": null,
                "result": [{
                    "meta": { "symbol": "^MOVE" },
                    "timestamp": [1677632400, 1677718800, 1677805200],
                    "indicators": {
                        "quote": [{ "close": [100.5, null, 101.25] }]
                    }
                }]
            }
        })
        .to_string();

        let batch = connector.parse(&plan("^MOVE"), &payload(&body)).unwrap();

        assert_eq!(batch.observations.len(), 2);
        assert!((batch.observations[0].value - 100.5).abs() < 1e-9);
        assert!((batch.observations[1].value - 101.25).abs() < 1e-9);
        assert_eq!(batch.observations[0].unit, "index");
        assert_eq!(batch.warnings.len(), 1);
        assert!(batch.warnings[0].contains("null"));
    }

    #[test]
    fn etf_closes_use_usd_unit() {
        let connector = YahooChartConnector::new();
        let body = serde_json::json!({
            "chart": {
                "error": null,
                "result": [{
                    "timestamp": [1677632400],
                    "indicators": { "quote": [{ "close": [55.5] }] }
                }]
            }
        })
        .to_string();

        let batch = connector.parse(&plan("KRE"), &payload(&body)).unwrap();

        assert_eq!(batch.observations.len(), 1);
        assert_eq!(batch.observations[0].unit, "usd");
    }

    #[test]
    fn parse_rejects_length_mismatch() {
        let connector = YahooChartConnector::new();
        let body = serde_json::json!({
            "chart": {
                "result": [{
                    "timestamp": [1677632400, 1677718800],
                    "indicators": { "quote": [{ "close": [1.0] }] }
                }]
            }
        })
        .to_string();

        let result = connector.parse(&plan("^MOVE"), &payload(&body));
        assert!(result.is_err());
    }
}