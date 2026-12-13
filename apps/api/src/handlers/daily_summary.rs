use std::{env, fs, path::PathBuf};

use axum::Json;
use serde_json::{json, Value};

/// 默认总结文件路径。与生成器 --out-json 默认值一致。
const DEFAULT_SUMMARY_PATH: &str = "data/daily-summary.json";

fn summary_path() -> PathBuf {
    env::var("FC_DAILY_SUMMARY_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(DEFAULT_SUMMARY_PATH))
}

/// GET /api/assessment/daily-summary
///
/// 读取由 scripts/daily-summary.py 生成的规则驱动每日总结。
/// 文件不存在或无法解析时返回 available=false，前端据此优雅降级，
/// 不影响面板其余模块。
pub async fn daily_summary() -> Json<Value> {
    let path = summary_path();
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("未找到每日总结文件 {}（{err}）。请先运行 just daily-summary。", path.display()),
                "path": path.to_string_lossy(),
            }));
        }
    };

    let mut report: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("每日总结文件解析失败：{err}"),
                "path": path.to_string_lossy(),
            }));
        }
    };

    // 附加可用标记与生成方法，不改动生成器产物本身。
    if let Some(obj) = report.as_object_mut() {
        obj.insert("available".to_string(), json!(true));
        obj.insert("source".to_string(), json!("rule_based_generator"));
    }

    Json(report)
}
