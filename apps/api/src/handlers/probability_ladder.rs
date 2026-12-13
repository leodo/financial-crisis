use std::{env, fs, path::PathBuf};

use axum::Json;
use serde_json::{json, Value};

/// 默认概率阶梯文件路径。与 scripts/probability-ladder.py 的 --out-json 默认值一致。
const DEFAULT_LADDER_PATH: &str = "data/probability-ladder.json";

fn ladder_path() -> PathBuf {
    env::var("FC_PROBABILITY_LADDER_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(DEFAULT_LADDER_PATH))
}

/// GET /api/assessment/probability-ladder
///
/// 读取由 scripts/probability-ladder.py 生成的概率阶梯（P3）：
/// 把 5d/20d/60d 三个独立读数改写成单一 hazard 的幂次，单调性由构造保证。
/// 文件缺失或解析失败时返回 available=false，前端据此优雅降级。
pub async fn probability_ladder() -> Json<Value> {
    let path = ladder_path();
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!(
                    "未找到概率阶梯文件 {}（{err}）。请先运行 just probability-ladder。",
                    path.display()
                ),
                "path": path.to_string_lossy(),
            }));
        }
    };

    let report: Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(err) => {
            return Json(json!({
                "available": false,
                "reason": format!("概率阶梯文件解析失败：{err}"),
                "path": path.to_string_lossy(),
            }));
        }
    };

    Json(report)
}
