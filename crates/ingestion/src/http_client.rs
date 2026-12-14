use std::{env, process::Command, str};

use url::Url;

use crate::ConnectorError;

// Some FRED/Akamai edges time out on custom project user agents in this environment.
const USER_AGENT: &str = "curl/8.14.1";

pub fn user_agent() -> &'static str {
    USER_AGENT
}

pub fn curl_get_text(url: &Url, max_time_seconds: u64) -> Result<String, ConnectorError> {
    let output = Command::new(curl_binary())
        .args([
            "--fail",
            "--location",
            "--silent",
            "--show-error",
            "--retry",
            "2",
            "--retry-delay",
            "2",
            "--retry-all-errors",
            "--connect-timeout",
            "20",
            "--max-time",
            &max_time_seconds.to_string(),
            "--noproxy",
            "*",
            "--compressed",
            "-A",
            USER_AGENT,
            url.as_str(),
        ])
        .output()
        .map_err(|error| {
            ConnectorError::TemporaryNetwork(format!("failed to start curl fallback: {error}"))
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(ConnectorError::TemporaryNetwork(format!(
            "curl fallback exited with {}: {}",
            output.status, stderr
        )));
    }

    String::from_utf8(output.stdout).map_err(|error| {
        ConnectorError::Parse(format!("curl fallback returned non-UTF-8: {error}"))
    })
}

fn curl_binary() -> &'static str {
    if cfg!(windows) {
        "curl.exe"
    } else {
        "curl"
    }
}

/// Returns the HTTPS proxy from the environment, if any (e.g. HTTPS_PROXY for
/// sources that are blocked from mainland China without a proxy).
pub fn proxy_from_env() -> Option<String> {
    ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]
        .iter()
        .filter_map(|name| env::var(name).ok())
        .find(|value| !value.trim().is_empty())
        .map(|value| value.trim().to_string())
}

/// Same as [curl_get_text] but routes through `proxy` when one is provided
/// (instead of forcing a direct connection) and lets the caller override the
/// user agent (some sources reject the default curl UA).
pub fn curl_get_text_via_proxy(
    url: &Url,
    max_time_seconds: u64,
    proxy: Option<&str>,
    user_agent: &str,
) -> Result<String, ConnectorError> {
    let mut command = Command::new(curl_binary());
    command.args([
        "--fail",
        "--location",
        "--silent",
        "--show-error",
        "--retry",
        "2",
        "--retry-delay",
        "2",
        "--retry-all-errors",
        "--connect-timeout",
        "20",
        "--max-time",
        &max_time_seconds.to_string(),
        "--compressed",
        "-A",
        user_agent,
    ]);
    match proxy {
        Some(proxy) => {
            command.arg("--proxy").arg(proxy);
        }
        None => {
            command.arg("--noproxy").arg("*");
        }
    }
    let output = command
        .arg(url.as_str())
        .output()
        .map_err(|error| {
            ConnectorError::TemporaryNetwork(format!("failed to start curl fallback: {error}"))
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(ConnectorError::TemporaryNetwork(format!(
            "curl fallback exited with {}: {}",
            output.status, stderr
        )));
    }

    String::from_utf8(output.stdout)
        .map_err(|error| ConnectorError::Parse(format!("curl fallback returned non-UTF-8: {error}")))
}
