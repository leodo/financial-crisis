use std::{env, fs, path::PathBuf};

use axum::Json;
use serde_json::{json, Value};

/// 默认条件基率文件路径。与 scripts/conditional-base-rates.py 的 --out-json 默认值一致。
const DEFAULT_BASE_RATES_PATH: &str = "data/conditional-base-rates.json";

fn base_rates_path() -> PathBuf {
    env::var("FC_CONDITIONAL_BASE_RATES_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(DEFAULT_BASE_RATES_PATH))
}

/// GET /api/assessment/conditional-base-rates
///
/// 读取由 scripts/conditional-base-rates.py 生成的条件基率工件（当前状态桶的
/// 历史结果分布 + held-out 校准检查）。文件缺失或解析失败时返回 available=false。
/// 基率是历史分布，不是点预测。
pub async fn conditional_base_rates() -> Json<Value> {
    let path = base_rates_path();
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("未找到条件基率文件 {}（{err}）。请先运行 just conditional-base-rates。", path.display()),
                "path": path.to_string_lossy(),
            }));
        }
    };

    let report: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("条件基率文件解析失败：{err}"),
                "path": path.to_string_lossy(),
            }));
        }
    };

    Json(report)
}
