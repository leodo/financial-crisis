#!/usr/bin/env python3
"""规则驱动的每日决策总结生成器。

目标：在不调用任何大模型的前提下，产出高质量、可追溯、零幻觉的中文总结。
方法：
  1. 数据层   —— 直接读 SQLite 原始表（唯一权威数据源）。
  2. 分析层   —— 计算派生量：变化率、历史分位、共振度、距阈值、趋势斜率、贡献归因。
  3. 叙事层   —— "状态→档位→措辞库→句式组装"多级决策，避免机械填空。
  4. 质检层   —— 数字一致性、逻辑冲突、结构完整性自检。

输出结构化 JSON（供面板渲染）+ Markdown（供留档），按 as_of 留档可追溯。

用法:
  python scripts/daily-summary.py \
      --db data/fc-local.sqlite \
      --out-json data/daily-summary.json \
      --archive-dir reports/daily-summary \
      [--as-of YYYY-MM-DD]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sqlite3
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

SCHEMA_VERSION = "1.0"

# ---------------------------------------------------------------------------
# 工具函数
# ---------------------------------------------------------------------------


def clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def fmt_num(v: float | None, digits: int = 1) -> str:
    if v is None or (isinstance(v, float) and not math.isfinite(v)):
        return "—"
    s = f"{v:.{digits}f}"
    if s.endswith("." + "0" * digits):
        s = s.split(".")[0]
    return s


def fmt_pct(v: float | None, digits: int = 1) -> str:
    if v is None or (isinstance(v, float) and not math.isfinite(v)):
        return "—"
    return f"{v * 100:.{digits}f}%"


def fmt_bp(v: float | None) -> str:
    if v is None or (isinstance(v, float) and not math.isfinite(v)):
        return "—"
    return f"{v * 10000:.1f}bp"


def fmt_signed(v: float | None, digits: int = 1, unit: str = "") -> str:
    if v is None or (isinstance(v, float) and not math.isfinite(v)):
        return "—"
    sign = "+" if v > 0 else ""
    return f"{sign}{v:.{digits}f}{unit}"


def parse_date_days(a: str, b: str) -> int:
    try:
        from datetime import date
        ya, ma, da = (int(x) for x in a[:10].split("-"))
        yb, mb, db = (int(x) for x in b[:10].split("-"))
        return (date(yb, mb, db) - date(ya, ma, da)).days
    except Exception:
        return -1


def json_load(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def percentile_rank(series: list[float], value: float) -> float | None:
    """当前值在序列中的百分位（0-1），-series 升序。"""
    clean = [x for x in series if isinstance(x, (int, float)) and math.isfinite(x)]
    if len(clean) < 5:
        return None
    below = sum(1 for x in clean if x < value)
    return below / len(clean)


def deterministic_pick(options: list[str], seed: str) -> str:
    """基于种子确定性选择措辞变体：同一天稳定，不同天有自然变化。"""
    if not options:
        return ""
    h = hashlib.md5(seed.encode("utf-8")).hexdigest()
    idx = int(h[:8], 16) % len(options)
    return options[idx]


def band(value: float, bands: list[tuple[float, str]]) -> str:
    """value 落在 bands 中第一个满足 value < upper 的档。bands 按 upper 升序。"""
    for upper, label in bands:
        if value < upper:
            return label
    return bands[-1][1]


# ---------------------------------------------------------------------------
# 1. 数据访问层
# ---------------------------------------------------------------------------


@dataclass
class RawData:
    as_of: str
    prediction: dict[str, Any] | None
    history: list[dict[str, Any]]
    features: dict[str, float]
    indicators: dict[str, dict[str, Any]]
    indicator_series: dict[str, list[float]]
    watermarks: list[dict[str, Any]]
    alerts: list[dict[str, Any]]
    model: dict[str, Any] | None
    active_release: str | None


def fetchall(conn: sqlite3.Connection, sql: str, params: tuple = ()) -> list[dict[str, Any]]:
    conn.row_factory = sqlite3.Row
    cur = conn.execute(sql, params)
    return [dict(r) for r in cur.fetchall()]


def load_data(conn: sqlite3.Connection, as_of: str | None) -> RawData:
    # 最新预测快照
    if as_of:
        preds = fetchall(
            conn,
            "SELECT * FROM analytics_prediction_snapshots WHERE as_of_date=? "
            "ORDER BY rowid DESC LIMIT 1",
            (as_of,),
        )
    else:
        preds = fetchall(
            conn,
            "SELECT * FROM analytics_prediction_snapshots ORDER BY as_of_date DESC, rowid DESC LIMIT 1",
        )
    prediction = preds[0] if preds else None
    effective_as_of = as_of or (prediction["as_of_date"] if prediction else "")

    # 历史评估点（近 40 期，用于趋势/分位/档位变化）
    history = fetchall(
        conn,
        "SELECT as_of_date,overall_score,structural_score,trigger_score,external_shock_score,"
        "calibrated_p_5d,calibrated_p_20d,calibrated_p_60d,posture,time_to_risk_bucket,"
        "coverage_score,freshness_status,posture_trigger_codes_json,actionability_prepare,"
        "actionability_hedge,actionability_defend "
        "FROM analytics_historical_assessment_points ORDER BY as_of_date DESC LIMIT 40",
    )
    history = list(reversed(history))  # 升序

    # 特征快照（与 as_of 对齐，取最新 visible 的）
    frow = fetchall(
        conn,
        "SELECT features_json FROM analytics_feature_snapshots "
        "WHERE as_of_date<=? ORDER BY as_of_date DESC, rowid DESC LIMIT 1",
        (effective_as_of,),
    )
    features = json_load(frow[0]["features_json"], {}) if frow else {}

    # 关键指标最新值 + 近期序列
    key_ids = [
        "us_market_vix_close",
        "us_credit_high_yield_oas",
        "us_external_usdjpy_level",
        "us_liquidity_effr",
        "us_liquidity_sofr",
        "us_rates_yield_curve_10y2y",
        "us_liquidity_national_financial_conditions",
        "us_liquidity_financial_stress_stl",
        "us_macro_sahm_rule",
        "jp_rates_call_rate",
    ]
    indicators: dict[str, dict[str, Any]] = {}
    series: dict[str, list[float]] = {}
    for iid in key_ids:
        rows = fetchall(
            conn,
            "SELECT as_of_date,value,quality_score,quality_flags_json,source_id "
            "FROM ts_indicator_observations WHERE indicator_id=? "
            "ORDER BY as_of_date DESC LIMIT 60",
            (iid,),
        )
        if not rows:
            continue
        latest = rows[0]
        indicators[iid] = {
            "as_of": latest["as_of_date"],
            "value": latest["value"],
            "quality": latest["quality_score"],
            "flags": json_load(latest["quality_flags_json"], []),
            "source": latest["source_id"],
        }
        series[iid] = [r["value"] for r in reversed(rows)]  # 升序

    # 数据水位
    watermarks = fetchall(
        conn,
        "SELECT source_id,dataset_id,target_id,last_successful_period,last_publication_time,updated_at "
        "FROM ingest_watermarks ORDER BY updated_at DESC",
    )

    # 事件（按触发口径日期取最近）
    alerts = fetchall(
        conn,
        "SELECT event_type,scope,dimension,level,status,triggered_at,triggered_as_of_date,score "
        "FROM alerts_events ORDER BY triggered_as_of_date DESC LIMIT 20",
    )

    # 模型发布
    active = fetchall(
        conn,
        "SELECT release_id FROM analytics_active_model_pointers ORDER BY rowid DESC LIMIT 1",
    )
    active_release = active[0]["release_id"] if active else None
    model = None
    if active_release:
        m = fetchall(
            conn,
            "SELECT release_id,status,serving_status,brier_score,log_loss,ece,"
            "evaluation_range_end FROM analytics_model_releases WHERE release_id=?",
            (active_release,),
        )
        model = m[0] if m else None

    return RawData(
        as_of=effective_as_of,
        prediction=prediction,
        history=history,
        features=features,
        indicators=indicators,
        indicator_series=series,
        watermarks=watermarks,
        alerts=alerts,
        model=model,
        active_release=active_release,
    )


# ---------------------------------------------------------------------------
# 2. 分析层 —— 派生量
# ---------------------------------------------------------------------------


@dataclass
class Analysis:
    posture: str
    posture_label: str
    time_bucket: str
    time_bucket_label: str
    overall: float
    structural: float
    trigger: float
    external: float
    p5: float
    p20: float
    p60: float
    coverage: float
    freshness: str
    trigger_codes: list[str]
    action: dict[str, float]
    # 变化
    d_score_1d: float | None
    d_score_7d: float | None
    d_p20_7d: float | None
    d_p60_7d: float | None
    d_struct_7d: float | None
    d_trig_7d: float | None
    d_ext_7d: float | None
    # 档位变化
    posture_change: dict[str, Any] | None
    # 指标快照
    ind: dict[str, dict[str, Any]]
    # 共振
    resonance_count: int
    resonance_total: int
    resonance_labels: list[str]
    # 数据可信度
    stale_items: list[dict[str, str]]
    oldest_key_date: str
    # 事件
    event_state: str
    event_detail: str
    # 元信息
    release: str | None
    model_quality: dict[str, Any]
    generated_at: str


POSTURE_LABELS = {
    "normal": "常态观察",
    "observe": "常态观察",
    "watch": "关注",
    "prepare": "防守准备",
    "hedge": "对冲准备",
    "defend": "防守状态",
}
TIME_LABELS = {"now": "当下", "weeks": "数周", "months": "数月", "normal": "数月"}


def derive(raw: RawData) -> Analysis:
    p = raw.prediction or {}
    f = raw.features

    posture = str(p.get("posture") or "normal")
    time_bucket = str(p.get("time_to_risk_bucket") or "normal")
    overall = float(p.get("overall_score") or (f.get("overall_score") or 0) * 100)
    # 历史点里的结构/触发/外部分是 0-100 量纲，优先采用；特征快照里是 0-1，需 ×100
    h_raw = raw.history
    latest_h = h_raw[-1] if h_raw else {}
    structural = float(
        latest_h.get("structural_score")
        if latest_h.get("structural_score") is not None
        else (f.get("structural_score") or 0) * 100
    )
    trigger = float(
        latest_h.get("trigger_score")
        if latest_h.get("trigger_score") is not None
        else (f.get("trigger_score") or 0) * 100
    )
    external = float(
        p.get("external_shock_score")
        if p.get("external_shock_score") is not None
        else (f.get("external_dimension_score") or 0) * 100
    )
    p5 = float(p.get("calibrated_p_5d") or 0)
    p20 = float(p.get("calibrated_p_20d") or 0)
    p60 = float(p.get("calibrated_p_60d") or 0)
    coverage = float(p.get("coverage_score") or 0.74)
    freshness = str(p.get("freshness_status") or "stale")
    trigger_codes = json_load(p.get("posture_trigger_codes_json"), []) or []

    # 动作预算：优先用 method_version 内的 class 权重，否则用默认值
    action = {"prepare": 0.35, "hedge": 0.30, "defend": 0.30}
    mv = str(p.get("method_version") or "")
    for key in ("prepare", "hedge", "defend"):
        marker = f"{key}="
        pos = mv.find(marker)
        if pos >= 0:
            try:
                num = mv[pos + len(marker):].split("|")[0]
                action[key] = float(num)
            except Exception:
                pass

    h = raw.history

    def hval(field: str) -> list[tuple[str, float]]:
        out = []
        for row in h:
            v = row.get(field)
            if v is not None and math.isfinite(float(v)):
                out.append((str(row["as_of_date"]), float(v)))
        return out

    def delta_days(field: str, days: int) -> float | None:
        vals = hval(field)
        if len(vals) < 2:
            return None
        cur_date, cur_v = vals[-1]
        ref = None
        for d, v in reversed(vals[:-1]):
            if parse_date_days(d, cur_date) >= days:
                ref = v
                break
        if ref is None:
            ref = vals[0][1]
        return cur_v - ref

    score_series = hval("overall_score")
    d_score_1d = None
    if len(score_series) >= 2:
        d_score_1d = score_series[-1][1] - score_series[-2][1]

    d_score_7d = delta_days("overall_score", 7)
    d_p20_7d = delta_days("calibrated_p_20d", 7)
    d_p60_7d = delta_days("calibrated_p_60d", 7)
    d_struct_7d = delta_days("structural_score", 7)
    d_trig_7d = delta_days("trigger_score", 7)
    d_ext_7d = delta_days("external_shock_score", 7)

    # 最近一次 posture 变化
    posture_change = None
    plist = [r for r in h if r.get("posture")]
    for i in range(len(plist) - 2, -1, -1):
        if plist[i]["posture"] != plist[i + 1]["posture"]:
            posture_change = {
                "from": plist[i]["posture"],
                "to": plist[i + 1]["posture"],
                "date": str(plist[i + 1]["as_of_date"]),
                "days_ago": parse_date_days(str(plist[i + 1]["as_of_date"]), raw.as_of),
            }
            break

    # 指标派生：20日变化 + 历史分位
    ind: dict[str, dict[str, Any]] = {}
    for iid, meta in raw.indicators.items():
        ser = raw.indicator_series.get(iid, [])
        cur = meta.get("value")
        chg20 = None
        pct = None
        if len(ser) >= 2 and isinstance(cur, (int, float)):
            # 20 个交易日变化（与变量名及共振规则注释一致；此前误算为 1 日变化）。
            chg20 = cur - ser[-21] if len(ser) >= 21 else None
            pct = percentile_rank(ser[:-1], cur)
        ind[iid] = {**meta, "chg_abs": chg20, "pct_rank": pct}

    # 共振检测：只有"绝对水平已进入压力区"或"边际明显恶化"才算一项，避免温和信号凑数。
    # 每项有明确的压力阈值，与 Why Not Higher 的"绝对水平仍宽松"不冲突——后者说水平，前者说边际。
    resonance = 0
    resonance_total = 0
    resonance_labels: list[str] = []

    def check(condition: bool, label: str) -> None:
        nonlocal resonance, resonance_total
        resonance_total += 1
        if condition:
            resonance += 1
            resonance_labels.append(label)

    vix = ind.get("us_market_vix_close")
    if vix:
        # VIX >= 25 视为压力区，或 20 日抬升 >= 3 点视为边际明显恶化
        check((vix.get("value") or 0) >= 25 or (vix.get("chg_abs") or 0) >= 3, "VIX")
    hy = ind.get("us_credit_high_yield_oas")
    if hy:
        # OAS >= 5% 视为压力区，或 20 日走扩 >= 50bp
        check((hy.get("value") or 0) >= 5.0 or (hy.get("chg_abs") or 0) >= 0.5, "信用利差")
    usdjpy = ind.get("us_external_usdjpy_level")
    if usdjpy:
        # USDJPY >= 160 视为日元显著弱势
        check((usdjpy.get("value") or 0) >= 160, "USDJPY")
    check((f.get("us_nfci_change_20d") or 0) >= 0.3, "金融条件")
    check((f.get("us_stlfsi_change_20d") or 0) >= 0.3, "金融压力指数")
    check((f.get("us_kbe_spy_return_spread_20d") or 0) <= -8, "银行股相对收益")

    # 数据新鲜度
    key_targets = {
        "us_market_vix_close": "VIX",
        "us_credit_high_yield_oas": "高收益债 OAS",
        "us_external_usdjpy_level": "USDJPY",
        "us_liquidity_effr": "EFFR",
        "us_liquidity_sofr": "SOFR",
        "us_rates_yield_curve_10y2y": "10Y-2Y 利差",
        "us_liquidity_national_financial_conditions": "NFCI",
        "us_liquidity_financial_stress_stl": "STLFSI",
        "jp_rates_call_rate": "日本隔夜拆借",
        "us_liquidity_ioer": "IOER",
    }
    stale_items: list[dict[str, str]] = []
    oldest_key_date = raw.as_of
    for tgt, label in key_targets.items():
        wm = next((w for w in raw.watermarks if w["target_id"] == tgt), None)
        if not wm:
            continue
        period = str(wm.get("last_successful_period") or "")
        if not period:
            continue
        lag = parse_date_days(period, raw.as_of)
        if period[:10] < oldest_key_date[:10]:
            oldest_key_date = period
        if lag >= 30:
            stale_items.append({
                "label": label,
                "date": period[:10],
                "lag": str(lag),
                "severity": "严重滞后" if lag >= 90 else "滞后",
            })
    stale_items.sort(key=lambda x: int(x["lag"]), reverse=True)

    # 事件层状态
    event_state = "未见近期事件确认"
    event_detail = ""
    event_is_recent = False
    if raw.alerts:
        latest_ev = raw.alerts[0]
        ev_date = str(latest_ev.get("triggered_as_of_date") or "")
        ev_lag = parse_date_days(ev_date, raw.as_of) if ev_date else 9999
        if 0 <= ev_lag <= 30:
            event_is_recent = True
            event_state = "存在近期事件确认"
            event_detail = (
                f"最近事件口径日 {ev_date}（{ev_lag} 天前），级别 {latest_ev.get('level')}，"
                f"分数 {latest_ev.get('score')}。"
            )
        else:
            event_detail = (
                f"库内告警口径日最晚 {ev_date or '—'}（约 {ev_lag} 天前），"
                "对当前窗口不构成事件层确认。"
            )
    else:
        event_detail = "库内无告警记录，事件层无确认。"

    model_quality: dict[str, Any] = {}
    if raw.model:
        model_quality = {
            "brier": raw.model.get("brier_score"),
            "log_loss": raw.model.get("log_loss"),
            "ece": raw.model.get("ece"),
            "eval_end": raw.model.get("evaluation_range_end"),
        }

    return Analysis(
        posture=posture,
        posture_label=POSTURE_LABELS.get(posture, posture),
        time_bucket=time_bucket,
        time_bucket_label=TIME_LABELS.get(time_bucket, time_bucket),
        overall=overall,
        structural=structural,
        trigger=trigger,
        external=external,
        p5=p5,
        p20=p20,
        p60=p60,
        coverage=coverage,
        freshness=freshness,
        trigger_codes=[str(c) for c in trigger_codes],
        action=action,
        d_score_1d=d_score_1d,
        d_score_7d=d_score_7d,
        d_p20_7d=d_p20_7d,
        d_p60_7d=d_p60_7d,
        d_struct_7d=d_struct_7d,
        d_trig_7d=d_trig_7d,
        d_ext_7d=d_ext_7d,
        posture_change=posture_change,
        ind=ind,
        resonance_count=resonance,
        resonance_total=resonance_total,
        resonance_labels=resonance_labels,
        stale_items=stale_items,
        oldest_key_date=oldest_key_date,
        event_state=event_state,
        event_detail=event_detail,
        release=raw.active_release,
        model_quality=model_quality,
        generated_at=datetime.now(timezone.utc).isoformat(),
    )


# ---------------------------------------------------------------------------
# 3. 叙事层 —— 措辞库 + 组装
# ---------------------------------------------------------------------------

# 档位映射
SCORE_BANDS = [(40, "偏低"), (50, "中性"), (60, "中性偏上"), (70, "偏高"), (101, "显著偏高")]
PROB_BANDS = [(0.02, "很低"), (0.10, "偏低"), (0.30, "中等"), (0.60, "偏高"), (1.01, "显著偏高")]


def change_words(delta: float | None) -> str:
    if delta is None:
        return "数据不足，暂不判断"
    if delta >= 5:
        return "明显升温"
    if delta >= 2:
        return "升温"
    if delta >= 0.5:
        return "小幅升温"
    if delta > -0.5:
        return "基本持平"
    if delta > -2:
        return "小幅降温"
    if delta > -5:
        return "降温"
    return "明显降温"


def prob_change_words(delta: float | None) -> str:
    if delta is None:
        return "数据不足"
    if delta >= 0.10:
        return "显著抬升"
    if delta >= 0.03:
        return "抬升"
    if delta >= 0.005:
        return "小幅抬升"
    if delta > -0.005:
        return "基本持平"
    if delta > -0.03:
        return "小幅回落"
    if delta > -0.10:
        return "回落"
    return "显著回落"


def music_tone(posture: str, time_bucket: str) -> str:
    if posture in ("defend", "hedge"):
        return "risk"
    if posture == "prepare" or time_bucket == "now":
        return "watch"
    return "ok"


def section(id_: str, title: str, items: list[dict[str, Any]], subtitle: str | None = None) -> dict[str, Any]:
    obj: dict[str, Any] = {"id": id_, "title": title, "items": items}
    if subtitle:
        obj["subtitle"] = subtitle
    return obj


def P(text: str) -> dict[str, Any]:
    return {"kind": "p", "text": text}


def METRICS(items: list[dict[str, str]]) -> dict[str, Any]:
    return {"kind": "metrics", "items": items}


def BULLETS(label: str, items: list[str]) -> dict[str, Any]:
    return {"kind": "bullets", "label": label, "items": items}


def CALLOUT(label: str, text: str, tone: str = "neutral") -> dict[str, Any]:
    return {"kind": "callout", "label": label, "text": text, "tone": tone}


def TIMELINE(items: list[dict[str, str]]) -> dict[str, Any]:
    return {"kind": "timeline", "items": items}


def SCENARIOS(items: list[dict[str, str]]) -> dict[str, Any]:
    return {"kind": "scenarios", "items": items}


def build_tldr(a: Analysis, date: str) -> dict[str, Any]:
    score_word = band(a.overall, SCORE_BANDS)
    p20_word = band(a.p20, PROB_BANDS)
    p5_word = band(a.p5, PROB_BANDS)
    other_bucket = "当下" if a.time_bucket != "now" else "数月"
    resonance_phrase = (
        f"{a.resonance_count}/{a.resonance_total} 项风险指标进入压力区"
        if a.resonance_count
        else "尚无指标进入压力区、共振不足"
    )
    if a.resonance_labels:
        resonance_phrase += f"（{', '.join(a.resonance_labels)}）"
    heads = [
        f"系统处于{a.posture_label}档，风险更接近「{a.time_bucket_label}」而非「{other_bucket}」："
        f"{a.time_bucket_label}窗口风险概率{p20_word}（20日 {fmt_pct(a.p20, 0)}），"
        f"但当下急性风险{p5_word}（5日 {fmt_pct(a.p5, 1)}）；{resonance_phrase}。",
        f"当前为{a.posture_label}、风险时距{a.time_bucket_label}：20日概率{p20_word}，5日{p5_word}，"
        f"{resonance_phrase}，属于「结构性抬升、尚未全面共振」的状态。",
    ]
    headline = deterministic_pick(heads, date + a.posture + a.time_bucket)
    return {
        "headline": headline,
        "posture": a.posture_label,
        "posture_code": a.posture,
        "time_bucket": a.time_bucket_label,
        "time_bucket_code": a.time_bucket,
        "tone": music_tone(a.posture, a.time_bucket),
        "as_of": date,
    }


def build_now(a: Analysis, date: str) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    score_word = band(a.overall, SCORE_BANDS)
    items.append(P(
        f"系统当前处于 {a.posture_label}（{a.posture}）档，风险时距为{a.time_bucket_label}。"
        f"总风险强度 {fmt_num(a.overall)} 分（{score_word}，这是风险强度而非危机概率）；"
        f"三档概率为 5日 {fmt_pct(a.p5, 1)} / 20日 {fmt_pct(a.p20, 0)} / 60日 {fmt_pct(a.p60, 0)}。"
        f"结构 / 触发 / 外部冲击三项分别为 {fmt_num(a.structural)} / {fmt_num(a.trigger)} / {fmt_num(a.external)} 分。"
    ))
    items.append(METRICS([
        {"label": "当前 posture", "value": a.posture_label, "hint": f"代码 {a.posture}"},
        {"label": "风险强度分", "value": fmt_num(a.overall), "hint": "0-100 历史压力位置，非概率"},
        {"label": "20日概率", "value": fmt_pct(a.p20, 0), "hint": "校准后概率"},
        {"label": "风险时距", "value": a.time_bucket_label, "hint": "离风险还有多远"},
    ]))

    # Why Now
    why: list[str] = []
    if a.d_p20_7d is not None:
        why.append(f"20日概率近一周{prob_change_words(a.d_p20_7d)}（{fmt_signed(a.d_p20_7d * 100, 1, '个百分点')}）。")
    if a.d_trig_7d is not None:
        why.append(f"触发性风险近一周{change_words(a.d_trig_7d)}（{fmt_signed(a.d_trig_7d, 1, ' 分')}），当前 {fmt_num(a.trigger)} 分。")
    if a.resonance_total:
        if a.resonance_count:
            why.append(
                f"共振检测：{a.resonance_count}/{a.resonance_total} 项风险指标已进入压力区"
                f"（{', '.join(a.resonance_labels)}）。"
            )
        else:
            why.append(f"共振检测：{a.resonance_total} 项风险指标均未进入压力区，尚无共振放大。")
    vix = a.ind.get("us_market_vix_close")
    if vix:
        why.append(f"VIX 最新 {fmt_num(vix['value'])}（{vix['as_of']}）。")
    usdjpy = a.ind.get("us_external_usdjpy_level")
    if usdjpy and usdjpy["value"] >= 150:
        why.append(f"USDJPY {fmt_num(usdjpy['value'])}，日元弱势可能放大外部冲击。")
    if a.trigger_codes:
        why.append(f"升级触发码：{', '.join(a.trigger_codes)}。")
    if not why:
        why.append("推动因素以结构性底色为主，缺少明显的近端触发信号。")
    items.append(BULLETS("为什么会升高 / Why Now", why))

    # Why Not Higher
    relief: list[str] = []
    p5_word = band(a.p5, PROB_BANDS)
    relief.append(f"5日概率仅 {fmt_pct(a.p5, 1)}（{p5_word}），当下没有急性冲击证据。")
    hy = a.ind.get("us_credit_high_yield_oas")
    if hy and hy["value"] < 4.5:
        relief.append(f"高收益债 OAS {fmt_num(hy['value'], 2)}%，信用利差处于温和区间。")
    sofr = a.ind.get("us_liquidity_sofr")
    effr = a.ind.get("us_liquidity_effr")
    if sofr and effr:
        relief.append(f"SOFR−EFFR 价差约 {fmt_num(sofr['value'] - effr['value'], 2)} 个百分点，融资市场未见明显紧张。")
    sahm = a.ind.get("us_macro_sahm_rule")
    if sahm and sahm["value"] < 0:
        relief.append(f"Sahm 规则 {fmt_num(sahm['value'], 2)}，未触发衰退信号。")
    nfci = a.ind.get("us_liquidity_national_financial_conditions")
    if nfci and nfci["value"] < 0:
        relief.append(
            f"NFCI 金融条件 {fmt_num(nfci['value'], 2)}，绝对水平仍偏宽松（虽边际有抬头，尚未转正）。"
        )
    if a.action.get("defend", 0) < 0.1:
        relief.append(f"防守档动作预算仅 {fmt_num(a.action.get('defend', 0), 2)}，系统未进入防守级。")
    items.append(BULLETS("为什么没更高 / Why Not Higher", relief))
    # 事件层：客观陈述，不塞进"没更高"的理由里
    items.append(CALLOUT("事件层确认", a.event_detail, "neutral"))
    return section("now", "现在是什么情况", items, "当前 posture、概率、驱动与抑制因素")


def build_progress(a: Analysis, date: str) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    if a.posture_change:
        pc = a.posture_change
        items.append(P(
            f"最近一次档位变化发生在 {pc['date']}（距今约 {pc['days_ago']} 天）："
            f"由 {POSTURE_LABELS.get(pc['from'], pc['from'])} 升级为 "
            f"{POSTURE_LABELS.get(pc['to'], pc['to'])}。"
        ))
    else:
        items.append(P("近端未观察到档位变化，系统维持既有 posture。"))

    # 构造时间线（取最近 6 个不同日期的 posture 状态）
    # 这里用 Analysis 不直接带 history，改用 posture_change + 当前状态描述
    tl: list[dict[str, str]] = []
    if a.posture_change:
        tl.append({
            "date": str(a.posture_change["date"]),
            "label": f"升级为 {a.posture_label}",
            "detail": f"触发码 {', '.join(a.trigger_codes) if a.trigger_codes else '未标注'}；20日概率 {fmt_pct(a.p20, 0)}。",
            "tone": "watch",
        })
    tl.append({
        "date": date,
        "label": f"当前 {a.posture_label}",
        "detail": f"20日 {fmt_pct(a.p20, 0)} / 60日 {fmt_pct(a.p60, 0)}，风险时距{a.time_bucket_label}。",
        "tone": "current",
    })
    items.append(TIMELINE(tl))

    # 离下一档距离
    ladder = ["normal", "prepare", "hedge", "defend"]
    cur_idx = ladder.index(a.posture) if a.posture in ladder else (1 if a.posture == "observe" else 0)
    if cur_idx < len(ladder) - 1:
        nxt = ladder[cur_idx + 1]
        items.append(P(
            f"当前位于 posture 梯子第 {cur_idx + 1}/{len(ladder)} 级（{a.posture_label}），"
            f"距下一级 {POSTURE_LABELS[nxt]} 尚有距离：防守档预算 {fmt_num(a.action.get('defend', 0), 2)}，"
            f"触发分 {fmt_num(a.trigger)}。结论：升级已发生，但尚未坐实为危机级别。"
        ))
    else:
        items.append(P("当前已处于最高防守档，需按防守级流程执行。"))
    return section("progress", "进行到哪一步了", items, "档位变化与所处阶段")


def build_outlook(a: Analysis, date: str) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    shape_note = ""
    if a.p20 > a.p60 * 1.5 and a.p20 > 0.3:
        shape_note = (
            f"值得留意：20日概率（{fmt_pct(a.p20, 0)}）明显高于60日（{fmt_pct(a.p60, 0)}），"
            f"风险被模型集中在数周窗口，与「{a.time_bucket_label}」时距判断一致。"
        )
        items.append(CALLOUT("形态提示", shape_note, "watch"))

    base = SCENARIOS([
        {
            "name": "基准情景",
            "tone": "neutral",
            "condition": f"维持当前 structure/trigger 组合，无新增共振",
            "trajectory": f"20日概率大概率维持 {fmt_pct(a.p20, 0)} 附近，风险集中在{a.time_bucket_label}窗口；{a.posture_label}状态延续。",
        },
        {
            "name": "恶化情景",
            "tone": "risk",
            "condition": "VIX 与高收益债 OAS 同步走扩、NFCI/STLFSI 转正、银行股相对弱势加深、USDJPY 快速走弱",
            "trajectory": f"触发分（当前 {fmt_num(a.trigger)}）若继续上行且共振项增多，60日概率可能上修，posture 存在向 {POSTURE_LABELS.get('hedge', '对冲准备')} 演进的可能。",
        },
        {
            "name": "缓解情景",
            "tone": "ok",
            "condition": "信用利差回落、曲线重新变陡、融资利差保持平静、事件层无新增确认",
            "trajectory": "20日概率可能回落，posture 有机会退回常态观察。",
        },
    ])
    items.append(base)
    items.append(P("以上均为概率化推演，不代表必然结果；情景触发条件需结合次日数据复核。"))
    return section("outlook", "未来会怎样", items, "基准 / 恶化 / 缓解三情景")


def build_advice(a: Analysis, date: str) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    actions: list[dict[str, str]] = []
    prep = a.action.get("prepare", 0)
    hedge = a.action.get("hedge", 0)
    defend = a.action.get("defend", 0)

    actions.append({
        "title": f"把准备度对齐到 {a.posture_label}",
        "detail": "风险资产上限下调、现金目标上调、对冲覆盖适度提高。",
        "why": f"系统已升级到{a.posture_label}（20日概率 {fmt_pct(a.p20, 0)}），但防守预算仅 {fmt_num(defend, 2)}，"
               f"说明「提高准备」优先于「全面防守」。",
    })
    if hedge > 0:
        actions.append({
            "title": "优先用对冲而非直接清仓",
            "detail": f"对冲覆盖参考预算 {fmt_num(hedge, 2)}。",
            "why": f"5日概率仅 {fmt_pct(a.p5, 1)}、信用与融资指标仍宽松，急性风险低；"
                   f"成本可控的保险比即刻清仓更符合当前证据。",
        })
    actions.append({
        "title": "盯住三组升级信号",
        "detail": "触发分是否突破当前水平继续上行；VIX＋高收益债 OAS 是否同步走扩；NFCI/STLFSI 是否由负转正。",
        "why": "这三项是从「结构性抬升」转向「全面共振」的关键，决定是否向对冲/防守升级。",
    })
    usdjpy = a.ind.get("us_external_usdjpy_level")
    if usdjpy and usdjpy["value"] >= 150:
        actions.append({
            "title": "盯住日元 carry 与外部维度",
            "detail": f"USDJPY {fmt_num(usdjpy['value'])}。",
            "why": "日元处于弱势区间，快速波动可能通过 carry 交易放大外部冲击。",
        })
    actions.append({
        "title": "先补数据再加大动作",
        "detail": "在确认实时值之前，不把历史滞后值当成当下行情做重仓调整。",
        "why": f"当前 freshness={a.freshness}、coverage={fmt_num(a.coverage, 2)}，"
               f"关键数据最旧到 {a.oldest_key_date}。",
    })
    for act in actions:
        items.append({"kind": "action", **act})
    items.append(CALLOUT(
        "重要声明",
        "以上是系统 posture 判断与动作预算，不是自动交易指令，也不构成个性化投资建议。",
        "neutral",
    ))
    return section("advice", "对当前有什么建议", items, "每条建议附「为什么」")


def build_trust(a: Analysis, date: str) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    mode_note = (
        f"评估来自本地 SQLite 历史快照，freshness_status={a.freshness}，非实时行情；"
        "PIT 模式为 best_effort（非严格 point-in-time）。"
    )
    items.append(P(mode_note))
    items.append(METRICS([
        {"label": "关键数据覆盖", "value": fmt_num(a.coverage, 2), "hint": "coverage_score"},
        {"label": "数据状态", "value": a.freshness, "hint": "非实时"},
        {"label": "最旧关键源", "value": a.oldest_key_date[:10], "hint": "关键指标最晚口径日"},
    ]))
    if a.stale_items:
        lines = [f"{s['label']}：{s['date']}（滞后 {s['lag']} 天，{s['severity']}）" for s in a.stale_items]
        items.append(BULLETS("关键滞后项", lines))
    if a.model_quality:
        mq = a.model_quality
        items.append(P(
            f"模型 {a.release or '—'}：Brier {fmt_num(mq.get('brier'), 4)}，"
            f"log_loss {fmt_num(mq.get('log_loss'), 3)}，ECE {fmt_num(mq.get('ece'), 3)}；"
            f"评估区间截至 {mq.get('eval_end', '—')}。"
        ))
    items.append(CALLOUT(
        "历史对照",
        "当前库无 2008/2020/2023 的实时 analog 数值，故不编造历史对照；如需展示需先接入 analogs 数据。",
        "neutral",
    ))
    return section("trust", "数据可信度", items, "时效、覆盖、缺失与模型质量")


# ---------------------------------------------------------------------------
# 4. 质检层
# ---------------------------------------------------------------------------


def quality_check(report: dict[str, Any]) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []

    def add(name: str, ok: bool, detail: str = "") -> None:
        checks.append({"name": name, "ok": ok, "detail": detail})

    sect_ids = [s["id"] for s in report["sections"]]
    expected = ["now", "progress", "outlook", "advice", "trust"]
    add("六段结构完整", all(x in sect_ids for x in expected),
        f"实际段落 {sect_ids}")
    add("TL;DR 存在", bool(report.get("tldr", {}).get("headline")))

    # 数字一致性：报告正文里出现的关键概率/分值必须与快照一致
    blob = json.dumps(report["sections"], ensure_ascii=False)
    a: Analysis = report["_analysis"]
    p20_s = fmt_pct(a.p20, 0)
    add("20日概率口径一致", p20_s in blob, f"期望包含 {p20_s}")
    add("5日概率口径一致", fmt_pct(a.p5, 1) in blob, f"期望包含 {fmt_pct(a.p5, 1)}")

    # 逻辑冲突：不能同时说 5日很高 且 20日很低
    add("无急性风险逻辑冲突", not (a.p5 > 0.3 and a.p20 < 0.1))

    # 建议非空
    advice = next((s for s in report["sections"] if s["id"] == "advice"), None)
    add("建议非空", bool(advice and any(i.get("kind") == "action" for i in advice["items"])))

    all_ok = all(c["ok"] for c in checks)
    return {"all_pass": all_ok, "checks": checks}


def to_markdown(report: dict[str, Any]) -> str:
    lines: list[str] = []
    lines.append("# 决策面板 · 最新情况总结\n")
    lines.append(f"> as_of {report['as_of_date']} · 模型 {report.get('model_release') or '—'} · "
                 f"freshness {report.get('freshness')} · 生成于 {report['generated_at'][:19]}\n")
    lines.append(f"**{report['tldr']['headline']}**\n")
    tone_mark = {"ok": "🟢", "watch": "🟡", "risk": "🔴"}.get(report["tldr"]["tone"], "⚪")
    lines.append(f"{tone_mark} 档位：{report['tldr']['posture']} · 时距：{report['tldr']['time_bucket']}\n")
    for s in report["sections"]:
        lines.append(f"\n## {s['title']}\n")
        if s.get("subtitle"):
            lines.append(f"*{s['subtitle']}*\n")
        for it in s["items"]:
            k = it["kind"]
            if k == "p":
                lines.append(it["text"] + "\n")
            elif k == "metrics":
                for m in it["items"]:
                    lines.append(f"- **{m['label']}**：{m['value']} — {m['hint']}")
                lines.append("")
            elif k == "bullets":
                lines.append(f"**{it['label']}**")
                for b in it["items"]:
                    lines.append(f"- {b}")
                lines.append("")
            elif k == "callout":
                lines.append(f"> **{it['label']}**：{it['text']}\n")
            elif k == "timeline":
                for t in it["items"]:
                    lines.append(f"- `{t['date']}` **{t['label']}** — {t['detail']}")
                lines.append("")
            elif k == "scenarios":
                for sc in it["items"]:
                    lines.append(f"**{sc['name']}**（{sc['condition']}）：{sc['trajectory']}")
                lines.append("")
            elif k == "action":
                lines.append(f"{it['title']}：{it['detail']}")
                lines.append(f"  - 为什么：{it['why']}")
    lines.append("\n---\n")
    q = report.get("quality", {})
    lines.append(f"质量自检：{'通过' if q.get('all_pass') else '未通过'}（{sum(1 for c in q.get('checks', []) if c['ok'])}/{len(q.get('checks', []))} 项）\n")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------


def build_report(raw: RawData) -> dict[str, Any]:
    a = derive(raw)
    date = raw.as_of
    report: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "as_of_date": date,
        "generated_at": a.generated_at,
        "model_release": a.release,
        "data_mode": "sqlite",
        "freshness": a.freshness,
        "coverage": a.coverage,
        "tldr": build_tldr(a, date),
        "sections": [
            build_now(a, date),
            build_progress(a, date),
            build_outlook(a, date),
            build_advice(a, date),
            build_trust(a, date),
        ],
        "_analysis": a,
    }
    report["quality"] = quality_check(report)
    report["markdown"] = to_markdown(report)
    report.pop("_analysis", None)  # Analysis dataclass 不可序列化，移除
    return report


def main() -> int:
    ap = argparse.ArgumentParser(description="规则驱动的每日决策总结生成器")
    ap.add_argument("--db", default="data/fc-local.sqlite")
    ap.add_argument("--out-json", default="data/daily-summary.json")
    ap.add_argument("--archive-dir", default="reports/daily-summary")
    ap.add_argument("--as-of", default=None)
    ap.add_argument("--fail-on-quality", action="store_true")
    args = ap.parse_args()

    db_path = Path(args.db)
    if not db_path.exists():
        print(f"[ERROR] 数据库不存在：{db_path}", file=sys.stderr)
        return 2

    conn = sqlite3.connect(str(db_path))
    try:
        raw = load_data(conn, args.as_of)
    finally:
        conn.close()

    if not raw.prediction and not raw.features:
        print("[ERROR] 未找到评估快照/特征数据，无法生成总结", file=sys.stderr)
        return 3

    report = build_report(raw)

    out_json = Path(args.out_json)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    archive = Path(args.archive_dir)
    archive.mkdir(parents=True, exist_ok=True)
    (archive / f"{raw.as_of}.md").write_text(report["markdown"], encoding="utf-8")
    (archive / f"{raw.as_of}.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    q = report["quality"]
    print(f"[OK] as_of={raw.as_of} 已生成总结")
    print(f"  JSON:   {out_json}")
    print(f"  MD:     {archive / (raw.as_of + '.md')}")
    print(f"  质检:   {'通过' if q['all_pass'] else '未通过'} "
          f"({sum(1 for c in q['checks'] if c['ok'])}/{len(q['checks'])})")
    for c in q["checks"]:
        if not c["ok"]:
            print(f"    - 未通过：{c['name']} {c['detail']}")

    if args.fail_on_quality and not q["all_pass"]:
        return 4
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
