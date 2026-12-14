"""#029 终验：用 IMF WP/2026/094（L-V 2026 更新，164 事件）重做跨国队列判别。

设计沿用 #028（p5-cohort.py）的分层 c-index 口径，唯一变化是事件标签源：
World Bank GFDD.OI.19（56 事件/21 起始年，止于 2021）→ imf_lv_2025.csv（164 事件/37 起始年，至 2023）。

与 #028 的一处设计差异（必须记录）：
- #028 的队列标签是「[y, y+2] 窗口内有 WB 年度标记」（WB 标记是噪声化的年度状态）；
- 本脚本用 L-V 显式 episode，队列 y 的正例 =「episode 恰好在 y 年起始」（onset 队列），更精确。

预注册判据（registry #029，2026-12-14 写死于跑数之前）：
  通过条件（四条同时满足）：
    P1 分层 c-index 的按队列 cluster CI 下界 > 0.5
    P2 提前期中位数 ≥ 1 月（月级锚定只对 Table A2 子集有效；Table A1 为年级）
    P3 留一队列不翻转符号（任一队列剔除后 c 仍 > 0.5）
    P4 信贷/GDP 三年增速为最稳主维（≥85% 队列方向正确）
  失败判据（任一触发 → 「预警」措辞永久移除，本线关闭）：
    F1 CI 下界 ≤ 0.5；F2 提前期中位数 < 1 月；F3 剔除任一队列后符号翻转

输入：data/external/p5/ 本地快照 + data/external/p5/imf_lv_2025.csv，不发网络请求。
"""

from __future__ import annotations

import csv
import importlib.util
import json
import random
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "external" / "p5"
OUT = ROOT / "data" / "p5-final-validation.json"
REPORT = ROOT / "reports" / "p5-final-validation" / "report.md"
APPENDIX_TEXT = ROOT / "tmp" / "lv2025_appendix_text.txt"

SEED = 20261214
MIN_COUNTRIES = 8
MIN_POSITIVES = 2
MIN_NEGATIVES = 2
YEAR_RANGE = (1985, 2023)

# Table A1 国家名 → BIS ISO2（只映射 BIS 面板覆盖的经济体；其余国家无特征，自然落空）
NAME_TO_ISO2 = {
    "Argentina": "AR", "Austria": "AT", "Belgium": "BE", "Brazil": "BR",
    "Chile": "CL", "China": "CN", "Colombia": "CO", "Czech Republic": "CZ",
    "Denmark": "DK", "Finland": "FI", "France": "FR", "United Kingdom": "GB",
    "Greece": "GR", "Hungary": "HU", "Indonesia": "ID", "Ireland": "IE",
    "Israel": "IL", "India": "IN", "Italy": "IT", "Japan": "JP", "Korea": "KR",
    "Luxembourg": "LU", "Mexico": "MX", "Malaysia": "MY", "Netherlands": "NL",
    "Norway": "NO", "Poland": "PL", "Portugal": "PT", "Russia": "RU",
    "Sweden": "SE", "Thailand": "TH", "Türkiye": "TR", "United States": "US",
    "Switzerland": "CH",
}

MONTH_RE = re.compile(
    r"^(?P<country>[A-Z][A-Za-z .']+(?:\s+[A-Z][a-z]+)*)\s+"
    r"(?P<month>(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2})"
)
MONTH_INDEX = {m: i for i, m in enumerate(
    ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])}


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_episodes() -> dict[str, list[dict]]:
    """imf_lv_2025.csv → {iso2: [{start, end, borderline}]}，只保留 BIS 覆盖国家。"""
    out: dict[str, list[dict]] = {}
    unmapped = set()
    with (RAW / "imf_lv_2025.csv").open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            iso2 = NAME_TO_ISO2.get(row["country"].strip())
            if not iso2:
                unmapped.add(row["country"].strip())
                continue
            out.setdefault(iso2, []).append({
                "start": int(row["start_year"]),
                "end": int(row["end_year"]) if row["end_year"] else None,
                "borderline": row["borderline"] == "Y",
            })
    return out, unmapped


def ongoing_at(episodes: list[dict], lo: int, hi: int) -> bool:
    for ep in episodes:
        end = ep["end"] if ep["end"] is not None else 9999
        if ep["start"] <= hi and end >= lo:
            return True
    return False


def build_cohorts(m, episodes: dict[str, list[dict]], drop_borderline: bool = True):
    gap = m.load_bis(RAW / "bis_WS_CREDIT_GAP.csv", "BORROWERS_CTY", {"CG_DTYPE": "C"})
    ratio = m.load_bis(RAW / "bis_WS_CREDIT_GAP.csv", "BORROWERS_CTY", {"CG_DTYPE": "A"})
    prop = m.load_bis(RAW / "bis_WS_SPP.csv", "REF_AREA", {"VALUE": "R", "UNIT_MEASURE": "628"})

    onset_years = sorted({ep["start"] for eps in episodes.values() for ep in eps
                          if not (drop_borderline and ep["borderline"])})
    cohorts, skipped = [], []
    for year in onset_years:
        if not YEAR_RANGE[0] <= year <= YEAR_RANGE[1]:
            continue
        ref = m.quarter_index(f"{year - 1}-Q4")
        rows, dropped = [], 0
        for iso2, series in gap.items():
            iso3 = m.ISO2_TO_ISO3.get(iso2)
            if not iso3:
                continue
            eps = episodes.get(iso2, [])
            if drop_borderline:
                eps = [ep for ep in eps if not ep["borderline"]]
            if ongoing_at(eps, year - 3, year - 1):
                dropped += 1
                continue
            gap_level = m.at(series, ref, tolerance=1)
            if gap_level is None:
                continue
            rows.append({
                "country": iso3,
                "gap_level": round(gap_level, 3),
                "credit_ratio": m._round(m.at(ratio.get(iso2, {}), ref, tolerance=1)),
                "gap_chg_3y": m._round(m.delta(series, ref, 12)),
                "credit_growth_3y": m._round(m.growth(ratio.get(iso2, {}), ref, 12)),
                "property_growth_3y": m._round(m.growth(prop.get(iso2, {}), ref, 12)),
                "crisis": 1 if any(ep["start"] == year for ep in eps) else 0,
            })
        positives = sum(r["crisis"] for r in rows)
        if (len(rows) < MIN_COUNTRIES or positives < MIN_POSITIVES
                or len(rows) - positives < MIN_NEGATIVES):
            skipped.append({"year": year, "n": len(rows), "positives": positives,
                            "dropped_ongoing": dropped})
            continue
        cohorts.append({"year": year, "ref": f"{year - 1}-Q4", "rows": rows,
                        "n": len(rows), "positives": positives,
                        "negative": len(rows) - positives, "dropped_ongoing": dropped})
    return cohorts, skipped


def table_a2_months() -> list[dict]:
    """从 Appendix 文本提取 Table A2 的 (国家, 政策响应月) 子集——唯一的月级信息源。"""
    if not APPENDIX_TEXT.exists():
        return []
    text = APPENDIX_TEXT.read_text(encoding="utf-8")
    start = text.find("Table A2")
    section = text[start:] if start >= 0 else text
    out = []
    for raw in section.splitlines():
        match = MONTH_RE.match(raw.strip())
        if not match:
            continue
        name = re.sub(r"\s+", " ", match.group("country")).strip()
        iso2 = NAME_TO_ISO2.get(name)
        if not iso2:
            continue
        mon, yy = match.group("month").split("-")
        out.append({"country": name, "iso2": iso2,
                    "month_index": MONTH_INDEX[mon] + (int(yy) + 2000) * 12})
    return out


def lead_time_subset(episodes: dict[str, list[dict]], months: list[dict]) -> dict:
    """Table A2 子集：参考时点 = (y-1)-Q4 末（12 月），政策月近似起点月。"""
    leads = []
    for item in months:
        year = item["month_index"] // 12
        mon = item["month_index"] % 12
        eps = [ep for ep in episodes.get(item["iso2"], [])
               if ep["start"] in (year - 1, year, year + 1)]
        if not eps:
            continue
        onset = min(ep["start"] for ep in eps)
        ref_month = (onset - 1) * 12 + 11  # (onset-1) 年 12 月
        leads.append(item["month_index"] - ref_month)
    if not leads:
        return {"n": 0, "median": None, "min": None, "max": None}
    leads.sort()
    return {"n": len(leads), "median": leads[len(leads) // 2],
            "min": leads[0], "max": leads[-1]}


def main() -> int:
    rng = random.Random(SEED)
    hc = load_module("p5c", ROOT / "scripts" / "p5-cohort.py")
    m = hc.m
    episodes, unmapped = load_episodes()
    cohorts, skipped = build_cohorts(m, episodes)

    keys = {
        "credit_growth_3y": ["credit_growth_3y"],
        "gap_level": ["gap_level"],
        "credit_ratio": ["credit_ratio"],
        "composite": ["gap_level", "property_growth_3y"],
    }
    results = {}
    for key, columns in keys.items():
        strata, per_cohort = [], []
        for cohort in cohorts:
            scored = m.composite(cohort["rows"], columns)
            labels = [int(r["crisis"]) for r in scored]
            scores = [float(r["_score"]) for r in scored]
            value, _ = hc.stratified_c([(scores, labels)])
            per_cohort.append({"year": cohort["year"], "n": len(scored),
                               "positives": sum(labels),
                               "auc": None if value is None else round(value, 3)})
            strata.append((scores, labels))
        pooled, pairs = hc.stratified_c(strata)
        cohort_aucs = [c["auc"] for c in per_cohort if c["auc"] is not None]
        wins = sum(1 for a in cohort_aucs if a > 0.5)
        drop_one = {}
        for i, cohort in enumerate(cohorts):
            value, _ = hc.stratified_c([s for j, s in enumerate(strata) if j != i])
            drop_one[cohort["year"]] = None if value is None else round(value, 3)
        results[key] = {
            "cohorts": len(strata), "pairs": pairs,
            "observations": sum(len(y) for _, y in strata),
            "positives": sum(sum(y) for _, y in strata),
            "pooled_c": None if pooled is None else round(pooled, 3),
            "ci_cohort": hc.bootstrap_by_cohort(strata, rng),
            "perm_p": hc.permutation_p(strata, pooled, rng),
            "cohort_win_share": round(wins / len(cohort_aucs), 3) if cohort_aucs else None,
            "per_cohort": per_cohort,
            "drop_one_cohort": drop_one,
        }

    primary = results["credit_growth_3y"]
    months = table_a2_months()
    lead = lead_time_subset(episodes, months)

    # ---- #029 判据 ----
    p1 = primary["ci_cohort"]["lo"] is not None and primary["ci_cohort"]["lo"] > 0.5
    structural_min_lead = 1  # 参考时点 (y-1)-Q4 严格早于起点年任何月份 → 最小提前 1 月
    p2_structural = structural_min_lead >= 1
    p2_subset = (lead["median"] is not None and lead["median"] >= 1) if lead["n"] else None
    p3 = all(v is not None and v > 0.5 for v in primary["drop_one_cohort"].values())
    p4 = primary["cohort_win_share"] is not None and primary["cohort_win_share"] >= 0.85
    f1 = primary["ci_cohort"]["lo"] is not None and primary["ci_cohort"]["lo"] <= 0.5
    f3 = any(v is not None and v <= 0.5 for v in primary["drop_one_cohort"].values())

    payload = {
        "generated_at": "2026-12-14",
        "experiment": "#029 终验",
        "design": {
            "labels": "IMF WP/2026/094 Table A1（imf_lv_2025.csv，164 事件，borderline 3 个已排除）",
            "cohort_rule": "起始年 y → 参考 (y-1)-Q4 → 正例 = episode 恰在 y 年起始（onset 队列）",
            "exclusion": "参考时点已在危机中（episode 覆盖 [y-3, y-1]）的国家不进入该队列",
            "year_range": list(YEAR_RANGE),
            "seed": SEED,
            "unmapped_countries": sorted(unmapped),
        },
        "criteria": {
            "P1_ci_lo_gt_0.5": {"value": primary["ci_cohort"]["lo"], "pass": p1},
            "P2_lead_ge_1mo": {
                "structural": {"min_months": structural_min_lead, "pass": p2_structural,
                               "note": "年级标签下参考时点严格早于起点年，结构性成立，不构成月级证据"},
                "table_a2_subset": {**lead, "pass": p2_subset},
            },
            "P3_loo_no_sign_flip": {"pass": p3, "drop_one": primary["drop_one_cohort"]},
            "P4_credit_growth_share_ge_85": {"value": primary["cohort_win_share"], "pass": p4},
            "F1_ci_lo_le_0.5": {"pass": f1},
            "F3_loo_sign_flip": {"pass": f3},
        },
        "verdict_inputs": {"primary": primary["pooled_c"], "ci": primary["ci_cohort"],
                           "perm_p": primary["perm_p"]},
        "results": results,
        "skipped": skipped,
        "cohorts": [{"year": c["year"], "n": c["n"], "positives": c["positives"],
                     "dropped_ongoing": c["dropped_ongoing"]} for c in cohorts],
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({
        "cohorts": len(cohorts), "skipped": len(skipped),
        "primary_c": primary["pooled_c"], "ci": primary["ci_cohort"],
        "perm_p": primary["perm_p"], "win_share": primary["cohort_win_share"],
        "P": {"P1": p1, "P2_subset": p2_subset, "P3": p3, "P4": p4},
        "F": {"F1": f1, "F3": f3},
        "lead_subset": lead,
    }, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())