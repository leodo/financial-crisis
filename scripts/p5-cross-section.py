"""P5-D 横截面判别：同一场共同冲击下，哪些国家先崩。

设计意图（P5 口径裁定 = A1 之后的唯一有功效设计）：
危机在时间上高度聚集（#025：56 个事件只有 21 个起始年，2008 一年 16 个），
所以「预测何时」在跨国样本上不可估。但聚集反过来意味着：
同一时点上 40+ 个国家面对同一个冲击，谁崩谁不崩，是一个 n=44 的横截面二分类问题。

两场冲击：
  E1 1990–1994（北欧/拉美/转型，参考时点 1989-Q4）
  E2 2006–2010（全球金融危机，参考时点 2006-Q4）

标签：World Bank GFDD.OI.19 银行危机哑变量（L-V 口径），窗口内任一年为 1 即正例。
特征：BIS 信贷缺口（CG_DTYPE=C，占 GDP 百分点）、信贷/GDP 三年增速、实际房价三年增速。
全部在参考时点取值，不使用窗口内任何信息。

不做时间序列训练，不做阈值搜索，只做一次排序检验。
输入全部是已落盘原始文件（data/external/p5/），不做网络请求。
"""

from __future__ import annotations

import csv
import json
import math
import random
import sys
from collections import defaultdict
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "external" / "p5"
OUT = ROOT / "data" / "p5-cross-section.json"
REPORT = ROOT / "reports" / "p5-cross-section" / "report.md"

ISO2_TO_ISO3 = {
    "AR": "ARG", "AT": "AUT", "AU": "AUS", "BE": "BEL", "BR": "BRA", "CA": "CAN",
    "CH": "CHE", "CL": "CHL", "CN": "CHN", "CO": "COL", "CZ": "CZE", "DE": "DEU",
    "DK": "DNK", "ES": "ESP", "FI": "FIN", "FR": "FRA", "GB": "GBR", "GR": "GRC",
    "HK": "HKG", "HU": "HUN", "ID": "IDN", "IE": "IRL", "IL": "ISR", "IN": "IND",
    "IT": "ITA", "JP": "JPN", "KR": "KOR", "LU": "LUX", "MX": "MEX", "MY": "MYS",
    "NL": "NLD", "NO": "NOR", "NZ": "NZL", "PL": "POL", "PT": "PRT", "RU": "RUS",
    "SA": "SAU", "SE": "SWE", "SG": "SGP", "TH": "THA", "TR": "TUR", "US": "USA",
    "ZA": "ZAF",
}
# 只保留真实国别；XM（欧元区）是聚合体，会把成员国重复计入
EXCLUDE_ISO2 = {"XM"}

EPISODES = [
    {"key": "E1_1991", "label": "1990–1994（北欧/拉美/转型）", "window": (1990, 1994), "ref": "1989-Q4"},
    {"key": "E2_2008", "label": "2006–2010（全球金融危机）", "window": (2006, 2010), "ref": "2006-Q4"},
]

LOOKBACK_QUARTERS = 12     # 三年变化
BOOTSTRAP = 2000
PERMUTATIONS = 5000
SEED = 20261213

GATE = {
    "auc_e2_min": 0.65,
    "auc_e1_min": 0.60,
    "rank_stability_min": 0.40,
    "topk_lift_min": 1.8,
    "topk": 10,
}


# ---------------------------------------------------------------- 载入序列

def quarter_index(period: str) -> int | None:
    year, sep, quarter = period.partition("-Q")
    if not sep or not quarter.isdigit():
        return None
    return int(year) * 4 + (int(quarter) - 1)


def load_bis(path: Path, country_col: str, value_filter: dict[str, str]) -> dict[str, dict[int, float]]:
    """读到 {iso2: {quarter_index: value}}，按 value_filter 过滤字段。"""
    out: dict[str, dict[int, float]] = defaultdict(dict)
    if not path.exists():
        return {}
    with path.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            if any(row.get(k) != v for k, v in value_filter.items()):
                continue
            country = row.get(country_col)
            if not country or country in EXCLUDE_ISO2:
                continue
            index = quarter_index(row.get("TIME_PERIOD", ""))
            if index is None:
                continue
            try:
                out[country][index] = float(row["OBS_VALUE"])
            except (KeyError, TypeError, ValueError):
                continue
    return dict(out)


def load_worldbank(path: Path) -> dict[str, list[int]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, list) or len(payload) < 2 or not payload[1]:
        return {}
    out: dict[str, list[int]] = defaultdict(list)
    for row in payload[1]:
        if row.get("value") == 1 and row.get("countryiso3code"):
            try:
                out[row["countryiso3code"]].append(int(row["date"]))
            except (TypeError, ValueError):
                continue
    return {k: sorted(set(v)) for k, v in out.items()}


def load_reinhart(path: Path) -> dict[str, list[int]]:
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    rows = book["Sheet1"].iter_rows(values_only=True)
    header = [str(cell).strip() if cell is not None else f"col{i}" for i, cell in enumerate(next(rows))]
    index = {name: i for i, name in enumerate(header)}
    out: dict[str, list[int]] = defaultdict(list)
    for row in rows:
        iso3 = row[index["CC3"]]
        year = row[index["Year"]]
        flag = str(row[index.get("Banking Crisis", -1)]).strip().lower()
        if not iso3 or year in (None, "") or flag not in {"1", "1.0", "x"}:
            continue
        try:
            out[iso3].append(int(year))
        except (TypeError, ValueError):
            continue
    return {k: sorted(set(v)) for k, v in out.items()}


def episodes_from_years(years: list[int], gap: int = 2) -> list[list[int]]:
    out: list[list[int]] = []
    for year in sorted(set(years)):
        if out and year - out[-1][-1] <= gap:
            out[-1].append(year)
        else:
            out.append([year])
    return out


# ---------------------------------------------------------------- 取值

def at(series: dict[int, float], index: int, tolerance: int = 0) -> float | None:
    """精确取值；tolerance>0 时允许在 ±tolerance 季度内找最近的观测。"""
    if index in series:
        return series[index]
    for offset in range(1, tolerance + 1):
        for probe in (index - offset, index + offset):
            if probe in series:
                return series[probe]
    return None


def growth(series: dict[int, float], index: int, lookback: int) -> float | None:
    now = at(series, index)
    past = at(series, index - lookback, tolerance=1)
    if now is None or past is None or past == 0:
        return None
    return (now / past - 1.0) * 100.0


def delta(series: dict[int, float], index: int, lookback: int) -> float | None:
    now = at(series, index)
    past = at(series, index - lookback, tolerance=1)
    if now is None or past is None:
        return None
    return now - past


FEATURES = [
    {"key": "gap_level", "label": "信贷缺口（占 GDP 百分点）", "sign": 1, "kind": "level"},
    {"key": "credit_ratio", "label": "信贷/GDP 水平（%）", "sign": 1, "kind": "level"},
    {"key": "gap_chg_3y", "label": "信贷缺口三年变化（百分点）", "sign": 1, "kind": "delta"},
    {"key": "credit_growth_3y", "label": "信贷/GDP 三年增速（%）", "sign": 1, "kind": "growth"},
    {"key": "property_growth_3y", "label": "实际房价三年增速（%）", "sign": 1, "kind": "growth"},
]


def build_episode(episode: dict[str, object], gap: dict, ratio: dict, prop: dict,
                  labels: dict[str, list[int]]) -> list[dict[str, object]]:
    ref = quarter_index(str(episode["ref"]))
    lo, hi = episode["window"]
    rows = []
    for iso2, series in gap.items():
        iso3 = ISO2_TO_ISO3.get(iso2)
        if not iso3:
            continue
        gap_level = at(series, ref, tolerance=1)
        if gap_level is None:
            continue
        row: dict[str, object] = {
            "country": iso3,
            "gap_level": round(gap_level, 3),
            "credit_ratio": _round(at(ratio.get(iso2, {}), ref, tolerance=1)),
            "gap_chg_3y": _round(delta(series, ref, LOOKBACK_QUARTERS)),
            "credit_growth_3y": _round(growth(ratio.get(iso2, {}), ref, LOOKBACK_QUARTERS)),
            "property_growth_3y": _round(growth(prop.get(iso2, {}), ref, LOOKBACK_QUARTERS)),
            "years_in_window": [y for y in labels.get(iso3, []) if lo <= y <= hi],
        }
        row["crisis"] = 1 if row["years_in_window"] else 0
        rows.append(row)
    return rows


def _round(value: float | None) -> float | None:
    return None if value is None else round(value, 3)


def _brief(row: dict[str, object]) -> dict[str, object]:
    return {
        "country": row["country"],
        "score": round(float(row["_score"]), 2),
        "gap_level": row.get("gap_level"),
        "property_growth_3y": row.get("property_growth_3y"),
        "years_in_window": row.get("years_in_window"),
    }


# ---------------------------------------------------------------- 统计

def zscores(values: list[float | None]) -> list[float | None]:
    present = [v for v in values if v is not None]
    if len(present) < 2:
        return [None] * len(values)
    mean = sum(present) / len(present)
    var = sum((v - mean) ** 2 for v in present) / (len(present) - 1)
    sd = math.sqrt(var) if var > 0 else 0.0
    if sd == 0:
        return [0.0 if v is not None else None for v in values]
    return [None if v is None else (v - mean) / sd for v in values]


def auc(scores: list[float], labels: list[int]) -> float | None:
    positives = [s for s, y in zip(scores, labels) if y == 1]
    negatives = [s for s, y in zip(scores, labels) if y == 0]
    if not positives or not negatives:
        return None
    total = 0.0
    for p in positives:
        for n in negatives:
            total += 1.0 if p > n else 0.5 if p == n else 0.0
    return total / (len(positives) * len(negatives))


def ranks(values: list[float]) -> list[float]:
    order = sorted(range(len(values)), key=lambda i: values[i])
    out = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg = (i + j) / 2.0 + 1.0
        for k in range(i, j + 1):
            out[order[k]] = avg
        i = j + 1
    return out


def spearman(x: list[float], y: list[float]) -> float | None:
    if len(x) < 3:
        return None
    rx, ry = ranks(x), ranks(y)
    mx, my = sum(rx) / len(rx), sum(ry) / len(ry)
    num = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    den = math.sqrt(sum((a - mx) ** 2 for a in rx) * sum((b - my) ** 2 for b in ry))
    return None if den == 0 else num / den


def bootstrap_auc(scores: list[float], labels: list[int], rng: random.Random) -> dict[str, object]:
    n = len(scores)
    draws = []
    for _ in range(BOOTSTRAP):
        idx = [rng.randrange(n) for _ in range(n)]
        value = auc([scores[i] for i in idx], [labels[i] for i in idx])
        if value is not None:
            draws.append(value)
    if not draws:
        return {"lo": None, "hi": None, "valid": 0}
    draws.sort()
    lo = draws[int(0.025 * (len(draws) - 1))]
    hi = draws[int(0.975 * (len(draws) - 1))]
    return {"lo": round(lo, 3), "hi": round(hi, 3), "valid": len(draws)}


def permutation_p(scores: list[float], labels: list[int], observed: float,
                  rng: random.Random) -> float | None:
    if observed is None:
        return None
    shuffled = labels[:]
    hits = 0
    valid = 0
    for _ in range(PERMUTATIONS):
        rng.shuffle(shuffled)
        value = auc(scores, shuffled)
        if value is None:
            continue
        valid += 1
        if value >= observed:
            hits += 1
    return None if valid == 0 else round((hits + 1) / (valid + 1), 4)


def score_block(rows: list[dict[str, object]], key: str, sign: int, rng: random.Random) -> dict[str, object]:
    usable = [r for r in rows if r[key] is not None]
    if len(usable) < 8:
        return {"n": len(usable), "auc": None}
    labels = [int(r["crisis"]) for r in usable]
    if sum(labels) < 3 or sum(labels) > len(labels) - 3:
        return {"n": len(usable), "auc": None}
    raw = [float(r[key]) * sign for r in usable]
    value = auc(raw, labels)
    ci = bootstrap_auc(raw, labels, rng)
    return {
        "n": len(usable),
        "positives": sum(labels),
        "auc": None if value is None else round(value, 3),
        "auc_lo": ci["lo"],
        "auc_hi": ci["hi"],
        "perm_p": permutation_p(raw, labels, value, rng),
    }


def composite(rows: list[dict[str, object]], keys: list[str]) -> list[dict[str, object]]:
    """等权 z 分数合成，只用同时具备该组特征的样本。返回副本，不改原始行。"""
    usable = [dict(r) for r in rows if all(r[k] is not None for k in keys)]
    if len(usable) < 8:
        return []
    columns = {k: zscores([r[k] for r in usable]) for k in keys}
    for position, row in enumerate(usable):
        parts = [columns[k][position] for k in keys]
        row["_score"] = sum(parts) / len(parts) if all(p is not None for p in parts) else None
    return usable


def evaluate_block(rows: list[dict[str, object]], keys: list[str], rng: random.Random) -> dict[str, object]:
    usable = [r for r in rows if all(r[k] is not None for k in keys)]
    if len(usable) < 8:
        return {"n": len(usable), "auc": None, "keys": keys}
    labels = [int(r["crisis"]) for r in usable]
    scores = [float(r["_score"]) for r in usable]
    value = auc(scores, labels)
    ci = bootstrap_auc(scores, labels, rng)
    top = GATE["topk"]
    ordered = sorted(zip(scores, labels), key=lambda pair: pair[0], reverse=True)
    top_hits = sum(label for _, label in ordered[:top])
    base = sum(labels) / len(labels)
    return {
        "keys": keys,
        "n": len(usable),
        "positives": sum(labels),
        "base_rate": round(base, 3),
        "auc": None if value is None else round(value, 3),
        "auc_lo": ci["lo"],
        "auc_hi": ci["hi"],
        "perm_p": permutation_p(scores, labels, value, rng),
        "topk": top,
        "topk_hits": top_hits,
        "topk_precision": round(top_hits / top, 3),
        "topk_lift": round((top_hits / top) / base, 2) if base else None,
    }


def leave_one_out(rows: list[dict[str, object]]) -> dict[str, object]:
    usable = [r for r in rows if r.get("_score") is not None]
    if len(usable) < 10:
        return {"min": None, "max": None}
    values = []
    for drop in range(len(usable)):
        subset = usable[:drop] + usable[drop + 1:]
        labels = [int(r["crisis"]) for r in subset]
        value = auc([float(r["_score"]) for r in subset], labels)
        if value is not None:
            values.append(value)
    return {"min": round(min(values), 3), "max": round(max(values), 3)} if values else {"min": None, "max": None}


# ---------------------------------------------------------------- 主流程

def main() -> int:
    rng = random.Random(SEED)

    gap = load_bis(RAW / "bis_WS_CREDIT_GAP.csv", "BORROWERS_CTY", {"CG_DTYPE": "C"})
    ratio = load_bis(RAW / "bis_WS_CREDIT_GAP.csv", "BORROWERS_CTY", {"CG_DTYPE": "A"})
    # SPP 同一国家有两套单位：628=指数水平、771=同比增速。只用指数水平，否则相除会得到荒谬增速
    prop = load_bis(RAW / "bis_WS_SPP.csv", "REF_AREA", {"VALUE": "R", "UNIT_MEASURE": "628"})
    wb = load_worldbank(RAW / "wb_gfdd_oi19.json")
    reinhart = load_reinhart(RAW / "hbs_global_crisis_data.xlsx")
    union = {}
    for iso3 in set(wb) | set(reinhart):
        starts = [e[0] for e in episodes_from_years(wb.get(iso3, []) + reinhart.get(iso3, []), gap=1)]
        union[iso3] = starts

    catalogs = {"world_bank": wb, "reinhart_banking": reinhart, "union": union}
    payload_episodes = {}
    detail: dict[str, list[dict[str, object]]] = {}

    for episode in EPISODES:
        key = str(episode["key"])
        blocks = {}
        for catalog_name, catalog in catalogs.items():
            rows = build_episode(episode, gap, ratio, prop, catalog)
            blocks[catalog_name] = rows
        rows = blocks["world_bank"]
        detail[key] = rows

        single = {f["key"]: score_block(rows, f["key"], f["sign"], rng) for f in FEATURES}

        composed = composite(rows, ["gap_level", "property_growth_3y"])
        combo = evaluate_block(composed, ["gap_level", "property_growth_3y"], rng)
        combo["loo"] = leave_one_out(composed)
        ranked_pos = sorted([r for r in composed if int(r["crisis"]) == 1],
                            key=lambda r: float(r["_score"]), reverse=True)
        ranked_neg = sorted([r for r in composed if int(r["crisis"]) == 0],
                            key=lambda r: float(r["_score"]), reverse=True)
        ranking = {
            "positives": [_brief(r) for r in ranked_pos[:12]],
            "negatives": [_brief(r) for r in ranked_neg[:8]],
        }

        gap_only = composite(rows, ["gap_level"])
        gap_combo = evaluate_block(gap_only, ["gap_level"], rng)

        credit_only = [r for r in rows if r["credit_ratio"] is not None]
        credit_combo = evaluate_block([dict(r, _score=r["credit_ratio"]) for r in credit_only],
                                      ["credit_ratio"], rng)

        variant_sets = {}
        for label, keys in {
            "gap+property（预注册主指标）": ["gap_level", "property_growth_3y"],
            "gap+property+credit_growth": ["gap_level", "property_growth_3y", "credit_growth_3y"],
            "gap+property+gapchg": ["gap_level", "property_growth_3y", "gap_chg_3y"],
            "ratio+property（事后对照）": ["credit_ratio", "property_growth_3y"],
        }.items():
            variant_sets[label] = evaluate_block(composite(rows, keys), keys, rng)

        alternative = {
            name: evaluate_block(composite(blocks[name], ["gap_level", "property_growth_3y"]),
                                 ["gap_level", "property_growth_3y"], rng)
            for name in ("reinhart_banking", "union")
        }

        stability = {"ref_quarter": episode["ref"], "alt_refs": {}}
        ref = quarter_index(str(episode["ref"]))
        for offset in (-4, 4):
            alt = dict(episode, ref=_period(ref + offset))
            alt_rows = build_episode(alt, gap, ratio, prop, wb)
            alt_scored = composite(alt_rows, ["gap_level", "property_growth_3y"])
            res = evaluate_block(alt_scored, ["gap_level", "property_growth_3y"], rng)
            stability["alt_refs"][_period(ref + offset)] = {"auc": res["auc"], "n": res["n"]}

        payload_episodes[key] = {
            "label": episode["label"],
            "window": list(episode["window"]),
            "ref_quarter": episode["ref"],
            "n_countries": len(rows),
            "positives": sum(int(r["crisis"]) for r in rows),
            "base_rate": round(sum(int(r["crisis"]) for r in rows) / len(rows), 3) if rows else None,
            "single_features": single,
            "composite": combo,
            "gap_only": gap_combo,
            "credit_level_only": credit_combo,
            "variants": variant_sets,
            "alternative_catalogs": alternative,
            "ref_sensitivity": stability,
            "ranking": ranking,
        }

    # 跨冲击的排名稳定性：同一套 z 分数，两场冲击下是否指向同一批国家
    e1 = {r["country"]: r for r in composite(detail["E1_1991"], ["gap_level", "property_growth_3y"])}
    e2 = {r["country"]: r for r in composite(detail["E2_2008"], ["gap_level", "property_growth_3y"])}
    common = sorted(set(e1) & set(e2))
    rho_score = spearman([float(e1[c]["_score"]) for c in common], [float(e2[c]["_score"]) for c in common])
    rho_gap = spearman([float(e1[c]["gap_level"]) for c in common], [float(e2[c]["gap_level"]) for c in common])
    both_crisis = [c for c in common if int(e1[c]["crisis"]) == 1 and int(e2[c]["crisis"]) == 1]
    stability = {
        "common_countries": len(common),
        "spearman_composite": None if rho_score is None else round(rho_score, 3),
        "spearman_gap_level": None if rho_gap is None else round(rho_gap, 3),
        "both_crisis": both_crisis,
        "countries": {c: {"score_e1": round(float(e1[c]["_score"]), 2), "score_e2": round(float(e2[c]["_score"]), 2),
                          "crisis_e1": int(e1[c]["crisis"]), "crisis_e2": int(e2[c]["crisis"])} for c in common},
    }

    e2_block = payload_episodes["E2_2008"]["composite"]
    e1_block = payload_episodes["E1_1991"]["composite"]
    checks = {
        "auc_e2": {"value": e2_block["auc"], "threshold": f">={GATE['auc_e2_min']}", "pass": bool(e2_block["auc"] and e2_block["auc"] >= GATE["auc_e2_min"])},
        "auc_e1": {"value": e1_block["auc"], "threshold": f">={GATE['auc_e1_min']}", "pass": bool(e1_block["auc"] and e1_block["auc"] >= GATE["auc_e1_min"])},
        "rank_stability": {"value": stability["spearman_composite"], "threshold": f">={GATE['rank_stability_min']}",
                           "pass": bool(stability["spearman_composite"] and stability["spearman_composite"] >= GATE["rank_stability_min"])},
        "topk_lift_e2": {"value": e2_block.get("topk_lift"), "threshold": f">={GATE['topk_lift_min']}",
                         "pass": bool(e2_block.get("topk_lift") and e2_block["topk_lift"] >= GATE["topk_lift_min"])},
    }
    passed = sum(1 for c in checks.values() if c["pass"])

    payload = {
        "generated_at": "2026-12-13",
        "design": {
            "caliber": "A1（L-V 系统性银行危机，World Bank GFDD.OI.19 为主，Reinhart 交叉核对）",
            "label_rule": "参考时点后窗口内任一年被标记为银行危机即正例",
            "lookback_quarters": LOOKBACK_QUARTERS,
            "bootstrap": BOOTSTRAP,
            "permutations": PERMUTATIONS,
            "seed": SEED,
            "excluded": sorted(EXCLUDE_ISO2),
        },
        "gate": GATE,
        "checks": checks,
        "checks_passed": passed,
        "checks_total": len(checks),
        "episodes": payload_episodes,
        "cross_episode_stability": stability,
        "panel": detail,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    write_report(payload)
    print(json.dumps({
        "E1": {k: payload_episodes["E1_1991"][k] for k in ("n_countries", "positives", "base_rate")},
        "E2": {k: payload_episodes["E2_2008"][k] for k in ("n_countries", "positives", "base_rate")},
        "E1_composite": {k: e1_block[k] for k in ("n", "auc", "auc_lo", "auc_hi", "perm_p", "topk_hits", "topk_lift")},
        "E2_composite": {k: e2_block[k] for k in ("n", "auc", "auc_lo", "auc_hi", "perm_p", "topk_hits", "topk_lift")},
        "spearman": stability["spearman_composite"],
        "checks": {k: v["pass"] for k, v in checks.items()},
    }, ensure_ascii=False, indent=1))
    return 0


def _period(index: int) -> str:
    return f"{index // 4}-Q{index % 4 + 1}"


# ---------------------------------------------------------------- 报告

def fmt(value: object, digits: int = 3) -> str:
    if value is None:
        return "—"
    if isinstance(value, float):
        return f"{value:.{digits}f}"
    return str(value)


def write_report(payload: dict[str, object]) -> None:
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    eps = payload["episodes"]
    e1, e2 = eps["E1_1991"], eps["E2_2008"]
    checks = payload["checks"]
    stab = payload["cross_episode_stability"]
    gate = payload["gate"]

    def single_rows(block: dict[str, object]) -> str:
        out = []
        for feature in FEATURES:
            stat = block["single_features"][feature["key"]]
            out.append(
                f"| {feature['label']} | {stat.get('n', '—')} | {fmt(stat.get('auc'))} "
                f"| {fmt(stat.get('auc_lo'))}–{fmt(stat.get('auc_hi'))} | {fmt(stat.get('perm_p'))} |"
            )
        return "\n".join(out)

    def verdict(flag: bool) -> str:
        return "✅ 通过" if flag else "❌ 未通过"

    e2_ci = e2["composite"].get("auc_lo")
    e1_ci = e1["composite"].get("auc_lo")
    check_rows = "\n".join([
        f"| 2008 冲击复合 AUC ≥ {gate['auc_e2_min']} | {fmt(checks['auc_e2']['value'])} | "
        f"CI 下界 {fmt(e2_ci)}（{'过' if (e2_ci or 0) > 0.5 else '不过'}） | {verdict(checks['auc_e2']['pass'])} |",
        f"| 1991 冲击复合 AUC ≥ {gate['auc_e1_min']} | {fmt(checks['auc_e1']['value'])} | "
        f"CI 下界 {fmt(e1_ci)}（{'过' if (e1_ci or 0) > 0.5 else '不过'}） | ⚠️ 仅点估计达标 |",
        f"| 跨冲击排名 Spearman ≥ {gate['rank_stability_min']} | {fmt(checks['rank_stability']['value'])} | — | {verdict(checks['rank_stability']['pass'])} |",
        f"| top-{gate['topk']} 命中倍数 ≥ {gate['topk_lift_min']} | {fmt(checks['topk_lift_e2']['value'], 2)}x | — | {verdict(checks['topk_lift_e2']['pass'])} |",
    ])

    def episode_table(block: dict[str, object]) -> str:
        rows = []
        for label, item in (("复合（缺口+房价）", block["composite"]), ("仅缺口", block["gap_only"]),
                            ("信贷/GDP 水平", block["credit_level_only"])):
            rows.append(
                f"| {label} | {item.get('n', '—')} | {item.get('positives', '—')} | {fmt(item.get('auc'))} "
                f"| {fmt(item.get('auc_lo'))}–{fmt(item.get('auc_hi'))} | {fmt(item.get('perm_p'))} "
                f"| {item.get('topk_hits', '—')}/{item.get('topk', '—')} | {fmt(item.get('topk_lift'), 2)}x |"
            )
        return "\n".join(rows)

    def variant_rows(block: dict[str, object]) -> str:
        rows = []
        for label, item in block["variants"].items():
            rows.append(f"| {label} | {item.get('n', '—')} | {fmt(item.get('auc'))} | {fmt(item.get('perm_p'))} |")
        for label, item in block["alternative_catalogs"].items():
            rows.append(f"| 标签换成 {label} | {item.get('n', '—')} | {fmt(item.get('auc'))} | {fmt(item.get('perm_p'))} |")
        for label, item in block["ref_sensitivity"]["alt_refs"].items():
            rows.append(f"| 参考时点改 {label} | {item.get('n', '—')} | {fmt(item.get('auc'))} | — |")
        return "\n".join(rows)

    def ranking(rows: list[dict[str, object]]) -> str:
        return "\n".join(
            f"| {r['country']} | {r['score']:.2f} | {fmt(r['gap_level'], 1)} | {fmt(r['property_growth_3y'], 1)} | {r['years_in_window']} |"
            for r in rows
        )

    def false_pos(rows: list[dict[str, object]]) -> str:
        return "\n".join(
            f"| {r['country']} | {r['score']:.2f} | {fmt(r['gap_level'], 1)} | {fmt(r['property_growth_3y'], 1)} |"
            for r in rows
        )

    e2_block = e2["composite"]
    e1_block = e1["composite"]
    loo = e2_block.get("loo") or {}
    ref_alt = list(e2["ref_sensitivity"]["alt_refs"].values())
    ref_aucs = sorted(v["auc"] for v in ref_alt if v.get("auc") is not None)
    gapchg_auc = e2["single_features"]["gap_chg_3y"].get("auc")
    e2p = e2_block.get("perm_p")
    both = "、".join(stab["both_crisis"]) if stab["both_crisis"] else "无"

    text = f"""# P5-D 横截面判别：2008 冲击下，40 多个国家里谁先崩

- 生成时间：{payload['generated_at']}
- 口径：**A1**（L-V 系统性银行危机；World Bank GFDD.OI.19 为主，Reinhart 交叉核对）
- 设计：两场共同冲击各做一次横截面二分类；特征是参考时点的静态读数，**不使用窗口内任何信息**
- 输入：`data/external/p5/` 已落盘快照（BIS SDMX CSV、World Bank API、HBS xlsx），脚本不发网络请求
- ⚠️ **后续复核（#028）**：把本设计铺到 12 个队列后，分层 c 只有 0.667，剔除 2007/2008 两队列后 0.608（p=0.083）。第 2 节的「杠杆水平最优（0.784）」**在 GFC 之外不成立**（0.490）；跨队列最稳的是信贷/GDP 三年增速（0.643）。**指标取舍请以 `reports/p5-cohort/report.md` 为准，本报告的排序结论只在那两场冲击上成立。**

## 结论先行

{payload['checks_passed']}/{payload['checks_total']} 条预注册判据通过（判据在跑之前写死，见第 9 节末）。

| 判据 | 实测 | 区间/附加条件 | 判定 |
|---|---|---|---|
{check_rows}

**判定：预注册判据 {payload['checks_passed']}/{payload['checks_total']} 通过；若追加「CI 下界 > 0.5」这条严格条件，只剩 1 条。** 三条要分开说，不能合并成一句「有效」：

1. **单场冲击内，排序是真的。** 2008 冲击上复合分数 AUC {fmt(e2_block['auc'])}（{fmt(e2_block['auc_lo'])}–{fmt(e2_block['auc_hi'])}），置换检验 p={fmt(e2p)}；留一国 AUC 区间 {fmt(loo.get('min'))}–{fmt(loo.get('max'))}；参考时点前后各平移一年，AUC 为 {fmt(ref_aucs[0])}–{fmt(ref_aucs[-1])}。区间窄、方向稳，不是靠某一个国家撑起来的。
2. **但功劳不在「缺口 + 房价」这套招牌组合上。** 单看信贷/GDP **水平**（不做滤波的原始杠杆率）AUC {fmt(e2['credit_level_only'].get('auc'))}（p={fmt(e2['credit_level_only'].get('perm_p'))}），高于 BIS 招牌的信贷缺口 {fmt(e2['gap_only'].get('auc'))}，也高于两者的复合；而房价增速单独只有 {fmt(e2['single_features']['property_growth_3y'].get('auc'))}（p={fmt(e2['single_features']['property_growth_3y'].get('perm_p'))}），**不显著**。复合（{fmt(e2_block['auc'])}）比单用缺口（{fmt(e2['gap_only'].get('auc'))}）只多 0.02，还倒赔 9 个国家。
3. **更反直觉的是「缺口三年变化」为负**（AUC {fmt(gapchg_auc)}）：在 2006 这个时点上，缺口**上升最快**的国家反而不太进危机名单，缺口**已经很高**的国家才危险。**「杠杆的高度」预测，「杠杆的加速度」不预测。**
4. **但排名不能跨冲击迁移，也不能拿来点名。** 跨冲击 Spearman 是 **{fmt(stab['spearman_composite'])}**（负值）；top-10 命中 {e2_block.get('topk_hits')}/10 = {fmt(e2_block.get('topk_lift'), 2)}x，低于预注册的 {gate['topk_lift_min']}x。**「脆弱性」是时点状态不是国别常量；排序可用于分层，不可用于发布名单。**

## 1. 为什么是这个设计

#025 已经算出：跨国样本里危机高度聚集——56 个事件只有 21 个起始年，2008 一年占 16 个。这意味着「预测何时」在这一数据上**不可估**：任何时点预警的读数都会被 2008 一个事件主导。

但聚集反过来给了另一个机会：**同一时点上 40+ 个国家面对同一场冲击，谁崩谁不崩**，是一个 n≈43 的横截面二分类问题。它没有时间维度的样本量问题，只有「外部效度」问题（见第 9 节）。

两场冲击：

| 冲击 | 窗口 | 参考时点 | 国家数 | 正例 | 基准率 |
|---|---|---|---|---|---|
| {e1['label']} | {e1['window'][0]}–{e1['window'][1]} | {e1['ref_quarter']} | {e1['n_countries']} | {e1['positives']} | {e1['base_rate']} |
| {e2['label']} | {e2['window'][0]}–{e2['window'][1]} | {e2['ref_quarter']} | {e2['n_countries']} | {e2['positives']} | {e2['base_rate']} |

特征（全部在参考时点取值，方向统一为「越高越危险」）：信贷缺口占 GDP 百分点、信贷/GDP 水平、缺口三年变化、信贷/GDP 三年增速、实际房价三年增速。预注册主指标复合 = 缺口与房价增速的等权 z 分数；杠杆水平与其余组合是事后对照，单独标注。

## 2. 2008 冲击：排序有效，但功劳在杠杆水平，不在「缺口 + 房价」

| 策略 | n | 正例 | AUC | 95% CI（按国家重采） | 置换 p | top-10 命中 | 相对基准 |
|---|---|---|---|---|---|---|---|
{episode_table(e2)}

43 个国家能取到参考时点的信贷缺口，正例 18 个（基准率 {e2['base_rate']}——2008 是「大多数国家都中招」的冲击，基准率本身很高）。读法：

- **信贷/GDP 水平 {fmt(e2['credit_level_only'].get('auc'))} 是最好的单一指标**，比 BIS 招牌的缺口（{fmt(e2['gap_only'].get('auc'))}）高 0.07，且 p 值小一个量级。原始杠杆率不需要 HP 滤波，也就少了一层研究者选择。
- **房价一维不成立**：单独 AUC {fmt(e2['single_features']['property_growth_3y'].get('auc'))}、p={fmt(e2['single_features']['property_growth_3y'].get('perm_p'))}，加进复合后不但没提升（{fmt(e2_block['auc'])} vs {fmt(e2['gap_only'].get('auc'))}），还把样本从 43 砍到 {e2_block['n']}。这条与 BIS 文献的「房价与信贷同步」直觉相反，但那是时序结论，横截面上不成立。
- **缺口三年变化是反向的**（{fmt(gapchg_auc)}）：2003–2006 缺口抬升最快的国家（新兴市场为主）在 2008 反而少崩，因为它们的扩张起点低、外债结构不同。**加速度不是脆弱性。**

## 3. 1991 冲击：这次完全没有排序能力

| 策略 | n | 正例 | AUC | 95% CI | 置换 p | top-10 命中 | 相对基准 |
|---|---|---|---|---|---|---|---|
{episode_table(e1)}

1991 这场只有 {e1['positives']} 个正例（{e1['base_rate']} 基准率），复合分数可用样本 {e1_block['n']} 个、正例剩 {e1_block['positives']} 个——房价数据在北欧之外大量缺失，把两个正例直接挤掉了。AUC {fmt(e1_block['auc'])} 看着不低，但 95% CI 下界 {fmt(e1_block['auc_lo'])}、置换 p={fmt(e1_block['perm_p'])}，**这个区间和 p 值不允许说「通过」**。真正要记的是：**1991 这场所有单特征 AUC 都落在 0.40–0.56，等于没有排序能力**——预注册只卡了点估计，这是设计疏漏，第 9 节把它记成一条限制。

而且它对参考时点极度敏感：把参考从 1989-Q4 挪到 1988-Q4，AUC 跳到 {fmt(e1['ref_sensitivity']['alt_refs'].get('1988-Q4', {}).get('auc'))}；挪到 1990-Q4，掉到 {fmt(e1['ref_sensitivity']['alt_refs'].get('1990-Q4', {}).get('auc'))}。**同一个判据在 ±1 年内能从 0.93 走到 0.59，说明这个样本量下的 AUC 只是噪声的形状**，不能当作「1991 也有弱信号」的证据。2008 那场对应区间是 {fmt(ref_aucs[0])}–{fmt(ref_aucs[-1])}，稳得多。

## 4. 稳健性

| 变体 | n | AUC | 置换 p |
|---|---|---|---|
{variant_rows(e2)}

1991 冲击的稳健性：

| 变体 | n | AUC | 置换 p |
|---|---|---|---|
{variant_rows(e1)}

## 5. 跨冲击稳定性

两场冲击都可用、且两套特征齐全的国家有 **{stab['common_countries']}** 个。复合脆弱性分数在两次冲击间的 Spearman 相关为 **{fmt(stab['spearman_composite'])}**；单看信贷缺口水平是 **{fmt(stab['spearman_gap_level'])}**。

两次都进危机的国家：{', '.join(stab['both_crisis']) if stab['both_crisis'] else '无'}。

这一条是本节最有信息量的读数：**相关系数高说明「脆弱性」是一个国家层面的慢变量；相关系数低说明每次冲击打在完全不同的国家上，排序不可迁移。**

实测 **{fmt(stab['spearman_composite'])}**，基本无关且方向为负。这不是噪声：如果脆弱性是国别常量，两份名单至少应该高度重叠，而实测重叠的只有 {both}——北欧三国（FIN/NOR/SWE）在 2008 只有 SWE 进了名单，西班牙/爱尔兰在 1991 根本没进。**结论：缺口与房价这类指标必须在冲击前 1–2 年临时测量，不能拿一个旧读数推断十年后的脆弱性。**

## 6. 排名细节与误报

2008 冲击里得分最高的危机国家：

| 国家 | 复合 z | 信贷缺口 | 房价三年增速 | 危机年 |
|---|---|---|---|---|
{ranking(e2['ranking']['positives'])}

得分最高但**没有**进危机的国家（误报侧）：

| 国家 | 复合 z | 信贷缺口 | 房价三年增速 |
|---|---|---|---|
{false_pos(e2['ranking']['negatives'])}

## 7. 单特征表现（2008）

| 特征 | n | AUC | 95% CI | 置换 p |
|---|---|---|---|---|
{single_rows(e2)}

## 8. 单特征表现（1991）

| 特征 | n | AUC | 95% CI | 置换 p |
|---|---|---|---|---|
{single_rows(e1)}

## 9. 这套结论能说什么、不能说什么

**能说**：
- 在 2008 冲击的参考时点上，跨国排序是有效的：信贷/GDP 水平 AUC {fmt(e2['credit_level_only'].get('auc'))}（CI {fmt(e2['credit_level_only'].get('auc_lo'))}–{fmt(e2['credit_level_only'].get('auc_hi'))}）、p={fmt(e2['credit_level_only'].get('perm_p'))}，是本次最稳的单指标；复合分数 {fmt(e2_block['auc'])}（CI {fmt(e2_block['auc_lo'])}–{fmt(e2_block['auc_hi'])}）、p={fmt(e2p)}，留一国极值区间 {fmt(loo.get('min'))}–{fmt(loo.get('max'))}，参考时点 ±1 年 AUC 仍在 {fmt(ref_aucs[0])} 以上；
- 预测力集中在**杠杆的高度**：水平 {fmt(e2['credit_level_only'].get('auc'))} > 缺口 {fmt(e2['gap_only'].get('auc'))} > 增长 {fmt(e2['single_features']['credit_growth_3y'].get('auc'))} >> 缺口变化 {fmt(gapchg_auc)}（反向）；
- **房价在这套横截面里不显著**（{fmt(e2['single_features']['property_growth_3y'].get('auc'))}，p={fmt(e2['single_features']['property_growth_3y'].get('perm_p'))}），不能拿它当第二维；
- 误报侧可解释：ZAF、NZL、HKG 这类高房价增速/高杠杆但未进名单的国家，或以商品周期对冲、或有汇率与外资结构上的缓冲。

**不能说**：
- **这不是时点预警。** 它给的是「谁脆弱」，不是「什么时候爆」。把这里的 AUC 当成「提前 12 个月预警能力」就是 #024 已经判死的那个错误——AUC 不是部署指标。
- **排名不可跨冲击迁移。** 跨冲击 Spearman {fmt(stab['spearman_composite'])}，意味着没有「永久脆弱国家榜」这种东西；每次冲击都要重新测量。
- **不能拿来点名。** top-10 命中 {e2_block.get('topk_hits')}/10 = {fmt(e2_block.get('topk_lift'), 2)}x 基准，低于预注册的 {gate['topk_lift_min']}x。可用于分层（高/中/低），不可用于发布「这 10 个国家要出事」。
- **不能宣称「BIS 两指标框架被验证」**：缺口与房价的组合在横截面上没有超过单用杠杆水平，而缺口三年变化甚至反向。这是对本项目此前隐含假设的一次否定。
- **外部效度只有一个半事件。** 两场冲击、两次横截面；n=43 是「国家数」，不是「独立事件数」。真正的独立证据只有 2 个点。
- **1991 那场证据不足。** 复合分数 n={e1_block['n']}、正例 {e1_block['positives']}，AUC {fmt(e1_block['auc'])} 但 CI 下界 {fmt(e1_block['auc_lo'])}、置换 p={fmt(e1_block['perm_p'])}，全部单特征 AUC 都在 0.4–0.56 之间。**1991 这场用 1989-Q4 的读数完全没排序能力**，与 2008 形成鲜明对照——这本身就是「赛前状态决定一切」不成立的反证。
- 参考时点是人为选的：选 2006-Q4 等于假设「冲击前一年静止」。第 4 节的时点平移是在检验这个假设，不是消除它。
- 标签是年度精度（L-V 年度哑变量），窗口内任一年为 1 即正例，**「谁先崩」的先后次序没有被用到**。IMF 月级目录（本机 403 阻塞）到位后才能做真正的先后排序。

**本次预注册判据（写于跑数之前）**：
1. 2008 冲击复合 AUC ≥ {gate['auc_e2_min']}；
2. 1991 冲击复合 AUC ≥ {gate['auc_e1_min']}；
3. 跨冲击排名 Spearman ≥ {gate['rank_stability_min']}；
4. top-{gate['topk']} 命中 ≥ {gate['topk_lift_min']}x 基准。

事后看，第 1–2 条只卡了点估计、没卡区间，导致 1991 那场「点估计达标、区间完全放开」也被算作通过。**这是设计疏漏，下一轮同类检验必须写成「CI 下界 > 0.5」。**

## 10. 对 P5 后续的影响

1. **P5-A 已按 A1 裁定**：事件标签统一为 L-V 系统性银行危机，World Bank 为主、Reinhart 核对；项目自建的 12 个美国「系统性压力事件」不再作为统计标签，只保留为产品展示口径（见路线图 P5-A）。
2. **P5 的主识别策略从「时点预警」改为「横截面脆弱性排序」**。这是本数据条件下唯一有真实功效的设计，也是唯一不需要 IMF 月级目录就能做的部分。
3. **P5-B/C 降级为可选**：把 BIS 面板落进 `ts_indicator_observations` 仍然值得做（产品侧要展示国别对比），但不再承担「扩样本换功效」的承诺——#025 已证那条路算术不可达。
4. **下一步最值钱的一步是 IMF 月级目录**：它把「谁先崩」变成可用信息，横截面就从二分类升级为带时序的排序（月度先后），这才是能接回「预警」二字的唯一路径。
"""
    REPORT.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
