use std::{env, fs, path::PathBuf};

use axum::Json;
use serde_json::{json, Value};

/// 默认压力广度文件路径。与 scripts/stress-breadth.py 的 --out-json 默认值一致。
const DEFAULT_BREADTH_PATH: &str = "data/stress-breadth.json";

fn breadth_path() -> PathBuf {
    env::var("FC_STRESS_BREADTH_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(DEFAULT_BREADTH_PATH))
}

/// GET /api/assessment/stress-breadth
///
/// 读取由 scripts/stress-breadth.py 生成的压力广度工件（六通道状态、驻留天数、
/// 逐月广度历史与当前广度分布）。文件缺失或解析失败时返回 available=false，
/// 前端据此优雅降级。广度是历史状态计数，不是预测。
pub async fn stress_breadth() -> Json<Value> {
    let path = breadth_path();
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("未找到压力广度文件 {}（{err}）。请先运行 just stress-breadth。", path.display()),
                "path": path.to_string_lossy(),
            }));
        }
    };

    let report: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("压力广度文件解析失败：{err}"),
                "path": path.to_string_lossy(),
            }));
        }
    };

    Json(report)
}
