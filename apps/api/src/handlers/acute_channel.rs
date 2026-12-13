use std::{env, fs, path::PathBuf};

use axum::Json;
use serde_json::{json, Value};

/// 默认急性通道文件路径。与 scripts/acute-channel.py 的 --out-json 默认值一致。
const DEFAULT_ACUTE_PATH: &str = "data/acute-channel.json";

fn acute_path() -> PathBuf {
    env::var("FC_ACUTE_CHANNEL_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(DEFAULT_ACUTE_PATH))
}

/// GET /api/assessment/acute-channel
///
/// 读取由 scripts/acute-channel.py 生成的急性通道（速度类特征合成的快速预警通道）。
/// 文件缺失或解析失败时返回 available=false，前端据此优雅降级。
pub async fn acute_channel() -> Json<Value> {
    let path = acute_path();
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("未找到急性通道文件 {}（{err}）。请先运行 just acute-channel。", path.display()),
                "path": path.to_string_lossy(),
            }));
        }
    };

    let report: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("急性通道文件解析失败：{err}"),
                "path": path.to_string_lossy(),
            }));
        }
    };

    Json(report)
}
