use std::{env, fs, path::PathBuf};

use axum::Json;
use serde_json::{json, Value};

/// 默认风险曲线文件路径。与 scripts/risk-curve.py 的 --out-json 默认值一致。
const DEFAULT_CURVE_PATH: &str = "data/risk-curve.json";

fn curve_path() -> PathBuf {
    env::var("FC_RISK_CURVE_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(DEFAULT_CURVE_PATH))
}

/// GET /api/assessment/history-curve
///
/// 读取由 scripts/risk-curve.py 生成的全历史风险曲线（1960 至今的月度评分、
/// 危机极点、当前位置与统计量）。文件缺失或解析失败时返回 available=false，
/// 前端据此优雅降级，不影响面板其余模块。
pub async fn history_curve() -> Json<Value> {
    let path = curve_path();
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("未找到风险曲线文件 {}（{err}）。请先运行 just risk-curve。", path.display()),
                "path": path.to_string_lossy(),
            }));
        }
    };

    let report: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("风险曲线文件解析失败：{err}"),
                "path": path.to_string_lossy(),
            }));
        }
    };

    Json(report)
}
