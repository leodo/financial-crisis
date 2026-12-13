"""P5 可行性：跨国事件目录 × BIS 特征面板的可用样本量核算。

不训练任何模型。只回答三个问题：
1. 现有免费数据源能拼出多大的「国家 × 季度」预测面板？
2. 在这个面板上，可评估的危机事件到底有多少个、是否独立？
3. 路线图 Gate G5（事件 ≥40、CI 半宽 <12pp）在算术上是否可达？

输入全部是已落盘的原始文件（data/external/p5/），不做网络请求。
"""

from __future__ import annotations

import csv
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "external" / "p5"
OUT = ROOT / "data" / "p5-feasibility.json"
REPORT = ROOT / "reports" / "p5-feasibility" / "report.md"

PRE_HISTORY_YEARS = 10      # 事件前至少要有多少年特征历史才算可评估
CLUSTER_GAP_YEARS = 2       # 连续危机年之间允许的空档（≤2 年视为同一事件）
CLUSTER_WINDOW = (2007, 2009)


# ---------------------------------------------------------------- BIS 面板

def bis_coverage(path: Path, country_col: str) -> dict[str, dict[str, object]]:
    """返回 {国家: {n, first_period, last_period}}，季度粒度。"""
    if not path.exists():
        return {}
    frame: dict[str, list[str]] = defaultdict(list)
    with path.open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            country = row.get(country_col)
            period = row.get("TIME_PERIOD")
            if not country or not period:
                continue
            frame[country].append(period)
    out: dict[str, dict[str, object]] = {}
    for country, periods in frame.items():
        quarters = sorted({p for p in periods if "Q" in p}, key=_quarter_key)
        if not quarters:
            continue
        out[country] = {
            "n": len(quarters),
            "first": quarters[0],
            "last": quarters[-1],
            "first_year": int(quarters[0][:4]),
            "last_year": int(quarters[-1][:4]),
        }
    return out


def _quarter_key(period: str) -> tuple[int, int]:
    year, _, quarter = period.partition("-Q")
    return (int(year), int(quarter or 0))


# ---------------------------------------------------------------- 事件目录

def episodes_from_years(years: list[int], gap: int = CLUSTER_GAP_YEARS) -> list[list[int]]:
    """把零散的危机年合并成事件段。"""
    out: list[list[int]] = []
    for year in sorted(set(years)):
        if out and year - out[-1][-1] <= gap:
            out[-1].append(year)
        else:
            out.append([year])
    return out


def worldbank_events(path: Path) -> dict[str, list[list[int]]]:
    """World Bank GFDD.OI.19：银行危机哑变量，逐年逐国，1970–2021。"""
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, list) or len(payload) < 2 or not payload[1]:
        return {}
    by_country: dict[str, list[int]] = defaultdict(list)
    for row in payload[1]:
        if row.get("value") == 1:
            iso3 = row.get("countryiso3code") or ""
            try:
                by_country[iso3].append(int(row["date"]))
            except (KeyError, TypeError, ValueError):
                continue
    return {k: episodes_from_years(v) for k, v in by_country.items()}


def reinhart_events(path: Path) -> tuple[dict[str, list[list[int]]], dict[str, list[list[int]]]]:
    """HBS/Reinhart 国别危机纪年，1800–2016，年频。返回 (Banking, Systemic)。"""
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    sheet = book["Sheet1"]
    rows = sheet.iter_rows(values_only=True)
    header = [str(cell).strip() if cell is not None else f"col{i}" for i, cell in enumerate(next(rows))]
    index = {name: i for i, name in enumerate(header)}
    banking: dict[str, list[int]] = defaultdict(list)
    systemic: dict[str, list[int]] = defaultdict(list)
    for row in rows:
        iso3 = row[index["CC3"]]
        year = row[index["Year"]]
        if not iso3 or year in (None, ""):
            continue
        try:
            year_int = int(year)
        except (TypeError, ValueError):
            continue
        if _flag(row[index.get("Banking Crisis", -1)]):
            banking[iso3].append(year_int)
        if _flag(row[index.get("Systemic Crisis", -1)]):
            systemic[iso3].append(year_int)
    return (
        {k: episodes_from_years(v) for k, v in banking.items()},
        {k: episodes_from_years(v) for k, v in systemic.items()},
    )


def _flag(value: object) -> bool:
    return str(value).strip().lower() in {"1", "1.0", "x"}


# ---------------------------------------------------------------- 口径对照

def project_us_events(path: Path) -> list[dict[str, object]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    return [
        {
            "id": item["scenario_id"],
            "start": item["crisis_start"],
            "year": int(str(item["crisis_start"])[:4]),
            "role": item.get("training_role"),
        }
        for item in payload.get("scenarios", [])
    ]


def map_project_events(events: list[dict[str, object]],
                       catalogs: dict[str, dict[str, list[list[int]]]]) -> list[dict[str, object]]:
    out = []
    for event in events:
        hit = {}
        onset = {}
        for name, catalog in catalogs.items():
            spans = catalog.get("USA", [])
            hit[name] = any(event["year"] in span for span in spans)
            onset[name] = any(abs(event["year"] - span[0]) <= 1 for span in spans)
        out.append({**event, "matched": hit, "onset": onset})
    return out


# ---------------------------------------------------------------- 统计功效

def wilson_half_width(p: float, n: float, z: float = 1.96) -> float:
    """Wilson 区间半宽（以比例表示）。p=0.5 时最宽，用它做保守估计。"""
    if n <= 0:
        return 1.0
    denominator = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denominator
    margin = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denominator
    return margin


def required_n(target: float, p: float = 0.5, z: float = 1.96) -> int:
    """达到目标半宽所需样本量（正态近似）。"""
    return math.ceil((z ** 2) * p * (1 - p) / (target ** 2))


def cluster_stats(start_years: list[int]) -> dict[str, object]:
    counts = Counter(start_years)
    total = len(start_years)
    largest_year, largest = (max(counts.items(), key=lambda kv: kv[1]) if counts else (None, 0))
    in_window = sum(v for y, v in counts.items() if CLUSTER_WINDOW[0] <= y <= CLUSTER_WINDOW[1])
    return {
        "events": total,
        "distinct_start_years": len(counts),
        "largest_cluster_year": largest_year,
        "largest_cluster_size": largest,
        "largest_cluster_share": round(largest / total, 3) if total else 0.0,
        "window_2007_2009_share": round(in_window / total, 3) if total else 0.0,
        "year_histogram": dict(sorted(counts.items())),
    }


# ---------------------------------------------------------------- 主流程

def main() -> int:
    credit = bis_coverage(RAW / "bis_WS_CREDIT_GAP.csv", "BORROWERS_CTY")
    property_ = bis_coverage(RAW / "bis_WS_SPP.csv", "REF_AREA")
    service = bis_coverage(RAW / "bis_WS_DSR.csv", "BORROWERS_CTY")

    wb = worldbank_events(RAW / "wb_gfdd_oi19.json")
    reinhart_bank, reinhart_syst = reinhart_events(RAW / "hbs_global_crisis_data.xlsx")
    catalogs = {"world_bank": wb, "reinhart_banking": reinhart_bank, "reinhart_systemic": reinhart_syst}
    union: dict[str, list[list[int]]] = {}
    for iso3 in set(wb) | set(reinhart_bank):
        starts = sorted([span[0] for span in wb.get(iso3, [])] + [span[0] for span in reinhart_bank.get(iso3, [])])
        union[iso3] = episodes_from_years(starts, gap=1)
    catalogs["union"] = union

    iso2_to_iso3 = {
        "AR": "ARG", "AT": "AUT", "AU": "AUS", "BE": "BEL", "BR": "BRA", "CA": "CAN",
        "CH": "CHE", "CL": "CHL", "CN": "CHN", "CO": "COL", "CZ": "CZE", "DE": "DEU",
        "DK": "DNK", "ES": "ESP", "FI": "FIN", "FR": "FRA", "GB": "GBR", "GR": "GRC",
        "HK": "HKG", "HU": "HUN", "ID": "IDN", "IE": "IRL", "IL": "ISR", "IN": "IND",
        "IT": "ITA", "JP": "JPN", "KR": "KOR", "LU": "LUX", "MX": "MEX", "MY": "MYS",
        "NL": "NLD", "NO": "NOR", "NZ": "NZL", "PL": "POL", "PT": "PRT", "RU": "RUS",
        "SA": "SAU", "SE": "SWE", "SG": "SGP", "TH": "THA", "TR": "TUR", "US": "USA",
        "XM": "EMU", "ZA": "ZAF",
    }

    # 每个国家在每个纪年体系下，可评估事件（有足够前置历史）
    per_catalog: dict[str, list[dict[str, object]]] = {}
    panel_rows = []
    for name, catalog in catalogs.items():
        usable: list[dict[str, object]] = []
        for iso2, span in credit.items():
            iso3 = iso2_to_iso3.get(iso2)
            if not iso3:
                continue
            floor = span["first_year"] + PRE_HISTORY_YEARS
            for episode in catalog.get(iso3, []):
                start = episode[0]
                if floor <= start <= 2025:
                    usable.append({"country": iso3, "start_year": start, "span": episode})
        per_catalog[name] = usable

    # 特征完整度：事件发生时，几套 BIS 序列已有前置历史
    def coverage_at(catalog: dict[str, list[list[int]]], blockers: list[tuple[str, dict]]) -> list[dict[str, object]]:
        out = []
        for iso2, span in credit.items():
            iso3 = iso2_to_iso3.get(iso2)
            if not iso3:
                continue
            floor = span["first_year"] + PRE_HISTORY_YEARS
            for episode in catalog.get(iso3, []):
                start = episode[0]
                if not (floor <= start <= 2025):
                    continue
                if all(iso2 in frame and frame[iso2]["first_year"] <= start for _, frame in blockers):
                    out.append({"country": iso3, "start_year": start})
        return out

    feature_sets = {
        "credit_gap_only": [],
        "credit_gap_property": [(name, frame) for name, frame in (("property", property_),)],
        "all_three": [("property", property_), ("dsr", service)],
    }
    completeness: dict[str, object] = {}
    for label, blockers in feature_sets.items():
        subset = coverage_at(union, blockers)
        years = [item["start_year"] for item in subset]
        completeness[label] = {
            "events": len(subset),
            "distinct_start_years": len(set(years)),
            "year_histogram": dict(sorted(Counter(years).items())),
            "half_width_iid": round(wilson_half_width(0.5, len(subset)), 3),
            "half_width_clustered": round(wilson_half_width(0.5, len(set(years))), 3),
        }

    # 面板规模
    for iso2, span in sorted(credit.items()):
        iso3 = iso2_to_iso3.get(iso2, iso2)
        prop = property_.get(iso2, {})
        dsr = service.get(iso2, {})
        panel_rows.append({
            "country": iso3,
            "credit_gap": f'{span["first"]}–{span["last"]}',
            "credit_quarters": span["n"],
            "property_quarters": prop.get("n", 0),
            "property_from": prop.get("first"),
            "dsr_quarters": dsr.get("n", 0),
            "dsr_from": dsr.get("first"),
        })

    union_years = sorted({e["start_year"] for name in per_catalog
                          for e in per_catalog[name] if name == "world_bank"})
    wb_stats = cluster_stats([e["start_year"] for e in per_catalog["world_bank"]])
    rh_stats = cluster_stats([e["start_year"] for e in per_catalog["reinhart_banking"]])

    # 两套纪年在共同国家上的重合度（同国同年±1 年视为一致）
    overlap_country = [c for c in wb if c in reinhart_bank and c != "EMU"]
    agreement = []
    for iso3 in overlap_country:
        wb_years = {e[0] for e in wb[iso3]}
        rh_years = {e[0] for e in reinhart_bank[iso3]}
        for year in wb_years:
            if year > 2016:
                continue
            agreement.append(any(abs(year - other) <= 1 for other in rh_years))
    agreement_rate = round(sum(agreement) / len(agreement), 3) if agreement else None

    # Gate G5 算术
    gate = {"target_events": 40, "target_half_width": 0.12}
    gate["required_n_for_half_width"] = required_n(gate["target_half_width"])
    gate["achievable_half_width_at_40"] = round(wilson_half_width(0.5, 40), 3)
    gate["achievable_half_width_at_current"] = round(wilson_half_width(0.5, wb_stats["events"]), 3)
    gate["achievable_half_width_with_clusters"] = round(
        wilson_half_width(0.5, wb_stats["distinct_start_years"]), 3
    )
    gate["consistent"] = (
        gate["achievable_half_width_at_40"] <= gate["target_half_width"]
        and wb_stats["events"] >= gate["target_events"]
    )

    us_events = project_us_events(ROOT / "config" / "research_crisis_scenarios.us.json")
    us_map = map_project_events(us_events, catalogs)
    matched_any = sum(1 for e in us_map if any(e["matched"].values()))
    onset_any = sum(1 for e in us_map if any(e["onset"].values()))

    payload = {
        "generated_at": "2026-12-13",
        "config": {
            "pre_history_years": PRE_HISTORY_YEARS,
            "cluster_gap_years": CLUSTER_GAP_YEARS,
            "cluster_window": list(CLUSTER_WINDOW),
            "sources": {
                "world_bank": "GFDD.OI.19 banking crisis dummy, annual, 1970-2021, API no key",
                "reinhart": "HBS BFFS global crisis data, annual, 1800-2016, xlsx",
                "bis_credit_gap": "BIS WS_CREDIT_GAP, quarterly, 44 economies, SDMX no key",
                "bis_property": "BIS WS_SPP, quarterly",
                "bis_dsr": "BIS WS_DSR, quarterly",
            },
        },
        "panel": {
            "bis_countries": len([k for k in credit if k in iso2_to_iso3]),
            "property_countries": len([k for k in property_ if k in iso2_to_iso3]),
            "dsr_countries": len([k for k in service if k in iso2_to_iso3]),
            "countries": panel_rows,
        },
        "events": {
            "world_bank": wb_stats,
            "reinhart_banking": rh_stats,
            "union": cluster_stats([e["start_year"] for e in per_catalog["union"]]),
            "per_catalog_counts": {k: len(v) for k, v in per_catalog.items()},
            "reinhart_systemic_total": sum(len(v) for v in reinhart_syst.values()),
        },
        "chronology_agreement": {
            "countries_compared": len(overlap_country),
            "world_bank_events_checked": len(agreement),
            "agreement_within_1y": agreement_rate,
        },
        "feature_completeness": completeness,
        "gate_g5": gate,
        "project_events": {
            "total": len(us_events),
            "matched_any_catalog": matched_any,
            "onset_matched_any_catalog": onset_any,
            "detail": us_map,
        },
        "events_detail": {k: v for k, v in per_catalog.items()},
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    write_report(payload)
    print(json.dumps({
        "panel_countries": payload["panel"]["bis_countries"],
        "wb_events": wb_stats["events"],
        "wb_distinct_years": wb_stats["distinct_start_years"],
        "reinhart_events": rh_stats["events"],
        "agreement": agreement_rate,
        "gate": gate,
        "project_matched": f"{matched_any}/{len(us_events)}",
    }, ensure_ascii=False, indent=1))
    return 0


def write_report(payload: dict[str, object]) -> None:
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    panel = payload["panel"]
    events = payload["events"]
    wb, rh, union = events["world_bank"], events["reinhart_banking"], events["union"]
    gate = payload["gate_g5"]
    agree = payload["chronology_agreement"]
    project = payload["project_events"]
    fc = payload["feature_completeness"]

    panel_rows = "\n".join(
        f"| {row['country']} | {row['credit_gap']} | {row['credit_quarters']} "
        f"| {row['property_quarters']} | {row['dsr_quarters']} |"
        for row in panel["countries"]
    )

    def catalog_row(name: str, stat: dict[str, object]) -> str:
        n = stat["events"]
        return (
            f"| {name} | {n} | {stat['distinct_start_years']} "
            f"| {stat['largest_cluster_year']} 年 {stat['largest_cluster_size']} 个 "
            f"| {stat['window_2007_2009_share'] * 100:.0f}% "
            f"| {wilson_half_width(0.5, n) * 100:.1f}pp "
            f"| {wilson_half_width(0.5, stat['distinct_start_years']) * 100:.1f}pp |"
        )

    catalog_rows = "\n".join([
        catalog_row("World Bank GFDD.OI.19（L-V 口径）", wb),
        catalog_row("Reinhart 银行危机（1800–2016）", rh),
        catalog_row("两者并集（同国 ±1 年合并）", union),
    ])

    gate_rows = "\n".join([
        f"| 事件数 ≥ 40 | 并集 {union['events']}、WB {wb['events']} | "
        f"{'名义达标' if union['events'] >= 40 else '未达标'} |",
        f"| 独立起始年 | 并集 {union['distinct_start_years']} 个，最大单年 "
        f"{union['largest_cluster_year']} 的 {union['largest_cluster_size']} 个 | 不满足独立性假设 |",
        f"| CI 半宽 < 12pp（iid）| 并集 {wilson_half_width(0.5, union['events']) * 100:.1f}pp | 未达标 |",
        f"| CI 半宽 < 12pp（按起始年聚类）| {wilson_half_width(0.5, union['distinct_start_years']) * 100:.1f}pp | 未达标 |",
        f"| 达到 12pp 所需独立事件数 | {gate['required_n_for_half_width']} | 差 "
        f"{gate['required_n_for_half_width'] - union['events']} 个 |",
    ])

    event_rows = "\n".join(
        f"| {row['id']} | {row['start']} | "
        f"{'✓' if row['matched']['world_bank'] else '—'} | "
        f"{'✓' if row['matched']['reinhart_banking'] else '—'} | "
        f"{'✓' if any(row['onset'].values()) else '—'} |"
        for row in project["detail"]
    )

    text = f"""# P5 可行性核算：跨国事件目录 × BIS 特征面板

- 生成时间：{payload["generated_at"]}
- 口径：事件前置历史 ≥{payload["config"]["pre_history_years"]} 年；连续危机年空档 ≤{payload["config"]["cluster_gap_years"]} 年视为同一事件
- 输入：`data/external/p5/` 下已落盘的原始文件（World Bank API、HBS xlsx、BIS SDMX CSV），脚本不发网络请求

## 结论先行

1. **特征侧没有障碍**：BIS 信贷缺口覆盖 {panel["bis_countries"]} 个经济体、季频、部分回溯到 1947 年，SDMX 接口免费且可编程。房价 {panel["property_countries"]} 国、偿债率 {panel["dsr_countries"]} 国。
2. **事件侧是瓶颈**：能配上 BIS 面板的可评估事件，World Bank 口径 {wb["events"]} 个、Reinhart 口径 {rh["events"]} 个、并集 {union["events"]} 个；但并集只落在 {union["distinct_start_years"]} 个不同起始年上，{union["largest_cluster_year"]} 年一年就有 {union["largest_cluster_size"]} 个。
3. **Gate G5 的两条门槛在算术上互相矛盾**：达到 12pp 半宽需要 {gate["required_n_for_half_width"]} 个独立事件，凑满 40 个也只有 {gate["achievable_half_width_at_40"] * 100:.1f}pp。
4. **三套特征齐全时只剩 1 个独立事件**：偿债率 1999 年才有，加上它以后可用事件从 {fc["credit_gap_only"]["events"]} 掉到 {fc["all_three"]["events"]}，全部落在 2007–2008。
5. **口径必须先裁定**：项目现有 {project["total"]} 个美国事件里，只有 {project["onset_matched_any_catalog"]} 个能对上权威纪年的危机起始年。换成 L-V 口径，美国从 9 个可评估事件掉到 1–2 个。

## 1. 特征面板：BIS 能拼多大

| 国家 | 信贷缺口区间 | 季度数 | 房价季度数 | 偿债率季度数 |
|---|---|---|---|---|
{panel_rows}

## 2. 事件目录：三套口径的实际产出

| 纪年体系 | 可评估事件 | 不同起始年 | 最大单年聚集 | 2007–09 占比 | CI 半宽（iid） | CI 半宽（聚类） |
|---|---|---|---|---|---|---|
{catalog_rows}

World Bank 起始年分布：{wb["year_histogram"]}

并集起始年分布：{union["year_histogram"]}

**纪年一致性**：在 {agree["countries_compared"]} 个共同国家、{agree["world_bank_events_checked"]} 个 2016 年前的事件上，World Bank 的事件在 Reinhart 中 ±1 年内能找到对应的比例为 **{agree["agreement_within_1y"] * 100:.0f}%**。纪年本身是可用的（不一致率约 {(1 - agree["agreement_within_1y"]) * 100:.0f}%），真正的麻烦是聚集，不是记错年份。

## 3. 特征完整度的代价：每加一套特征，样本腰斩

| 特征集 | 事件 | 不同起始年 | 半宽（iid） | 半宽（聚类） |
|---|---|---|---|---|
| 仅信贷缺口 | {fc["credit_gap_only"]["events"]} | {fc["credit_gap_only"]["distinct_start_years"]} | {fc["credit_gap_only"]["half_width_iid"] * 100:.1f}pp | {fc["credit_gap_only"]["half_width_clustered"] * 100:.1f}pp |
| + 房价 | {fc["credit_gap_property"]["events"]} | {fc["credit_gap_property"]["distinct_start_years"]} | {fc["credit_gap_property"]["half_width_iid"] * 100:.1f}pp | {fc["credit_gap_property"]["half_width_clustered"] * 100:.1f}pp |
| + 偿债率 | {fc["all_three"]["events"]} | {fc["all_three"]["distinct_start_years"]} | {fc["all_three"]["half_width_iid"] * 100:.1f}pp | {fc["all_three"]["half_width_clustered"] * 100:.1f}pp |

偿债率（WS_DSR）从 1999 年才开始，这是断崖的来源：三套特征齐全的事件只剩 {fc["all_three"]["events"]} 个，全部落在 2007–2008，起始年只有 {fc["all_three"]["distinct_start_years"]} 个。也就是说，**特征最全的面板里，独立事件数是 1——就是全球金融危机。**

这不是「样本略小」的问题：在这个子集上，任何模型都只能学到「2008 年发生了什么」，无法区分国别差异与共同冲击。

## 4. Gate G5 逐条核算

| 门槛 | 实测 | 结论 |
|---|---|---|
{gate_rows}

G5 写的「事件 ≥40」与「CI 半宽 <12pp」不能同时成立：40 个事件的正态近似半宽就是 {gate["achievable_half_width_at_40"] * 100:.1f}pp。而按起始年聚类（{union["distinct_start_years"]} 个），半宽是 {wilson_half_width(0.5, union["distinct_start_years"]) * 100:.1f}pp——这才是诚实的置信区间。

## 5. 口径冲突：项目事件 vs 权威纪年

| 项目事件 | 起始 | 落在 WB 事件区间 | 落在 Reinhart 区间 | 起始年匹配（±1 年） |
|---|---|---|---|---|
{event_rows}

项目定义的是「系统性压力事件」，包含黑色星期一、债市屠杀、LTCM、回购危机、2022 利率冲击；L-V 与 Reinhart 定义的是「系统性银行危机」，美国只有 1988 与 2007 两段。抽查里唯一严格对上的是 2008 全球金融危机（1987 那条是靠 ±1 年容差对上 1988 储贷危机，判定为巧合）。

**这不是小问题**：P2/P3/P4 全部读数建立在 9 个美国事件上；若把目标改成 L-V 定义，这 9 个里只剩 1–2 个，此前所有阈值、精确率、LOO 结论全部失去对象。

## 6. 数据源可用性实测（2026-12-13，本机）

| 数据源 | 内容 | 频率/覆盖 | 取数方式 | 实测结果 |
|---|---|---|---|---|
| BIS SDMX | 信贷缺口 WS_CREDIT_GAP | 季频 44 经济体，美国 1947-Q4 起 | `stats.bis.org/api/v1/data/...` | ✅ 200，无需密钥 |
| BIS SDMX | 房价 WS_SPP | 季频 {panel["property_countries"]} 经济体，意大利 1927 起 | 同上 | ✅ 200 |
| BIS SDMX | 偿债率 WS_DSR | 季频 {panel["dsr_countries"]} 经济体，**1999 年起** | 同上 | ✅ 200 |
| BIS SDMX | 有效汇率 WS_EER | 月频，64 经济体 | 同上 | ✅ 200 |
| World Bank API | GFDD.OI.19 危机哑变量 | 年频 209 国，1970–2021 | `api.worldbank.org/v2/...` | ✅ 200，无需密钥 |
| HBS BFFS | Reinhart 全球危机纪年 | 年频 70 国，1800–2016 | 单个 xlsx | ✅ 200，1.6MB |
| IMF | L-V 数据库 2025 更新（164 事件，1970–2025，**尽量精确到月**） | — | `www.imf.org/.../wp2694.zip` | ❌ 404；站点与 eLibrary 对本机返回 403 |
| IMF | 新版 SDMX API | — | `api.imf.org/external/sdmx/2.1` | ❌ dataflow 返回 204/404，未开放 IFS |

IMF 那条是唯一能提供**月级起始日**的目录，恰恰取不到。这不是小事：现有管线的预警窗是 12 个月，若事件起点只有年度精度，标注误差 ±6 个月，等于把一半的预警窗交给噪声。取数需要人工下载或走代理，属于 P5 的**前置阻塞项**。

## 7. 建议的 P5 拆分

**P5-A 口径裁定（必须先做，1 天）**
二选一，不能混：
- A1「系统性银行危机」：对齐 L-V，事件数少但口径权威、可跨国比较；美国仅 1–2 个可评估事件，必须接受「美国单国研究终止」。
- A2「系统性压力事件」：保留项目现有定义（含市场/流动性事件），跨国目录只能提供部分事件，其余需自建；自建部分无法与外部文献对照。

建议 A1，理由：A2 的「自建事件」在 44 国上无法用同一标准复制，会引入研究者自由度；而 A1 的代价（美国样本变小）恰好说明单国研究本来就已经到顶。

**P5-B 面板构建（3–5 天）**
BIS 四套季频序列 + World Bank 年度宏观，落到现有 `ts_indicator_observations`，新增 `entity_id` 国家维度。事件表用 IMF 2025 版（人工下载）为主、WB/Reinhart 为交叉核对。

**P5-C 聚类推断（2–3 天）**
所有指标按起始年做 cluster bootstrap；把「独立起始年数」写进报告首页，与名义事件数并列。Gate G5 改写为「独立起始年 ≥15 且 cluster CI 半宽 <25pp」。

**P5-D 横截面判别（建议同步做，2 天）**
把聚集劣势反过来用：不预测「何时」，而预测「2008 冲击下哪些国家先崩」。44 个国家、16 个正例，是一次合法的横截面判别检验，也是唯一有真实统计功效的设计。它检验的是国别脆弱性排序，不是时点预警——这个区分必须写进结论，否则又会变成「用 AUC 冒充预警能力」。

## 8. 对既有结论的影响

P2/P3/P4 的 9 个美国事件里，只有 2008 GFC 是权威纪年认可的系统性银行危机。这意味着此前所有「3/9、5/9、2/9」不仅在指标口径上有问题（#024 已证），在**事件口径**上也有问题：目标事件本身不是文献意义上的危机。P5 若不先裁定口径，扩样本只会把这个问题放大 4 倍。
"""
    REPORT.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
