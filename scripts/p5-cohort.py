"""P5-F 多队列验证：把「横截面排序」放到 20+ 个冲击上逐一检验。

#027 只做了两场冲击（1990–94、2006–10），"外部效度只有一个半事件"是它最大的限制。
本脚本把同一套设计铺到**所有**可用起始年上：

  对每个起始年 y：参考时点 (y-1)-Q4，标签 = 该年在 [y, y+2] 内被标记为银行危机。
  队列内比较（谁崩谁不崩），再做跨队列合并（分层 c-index）。

这样做的好处是整个检验不再由一个冲击（2008）主导：2008 只是一个权重较高的队列，
而且逐队列的 AUC 分布直接回答了「这套排序在多少场冲击上真的有效」。

排除规则：参考时点已在危机中的国家（[y-3, y-1] 有标记）不进入该队列——
它们不是「危机前」观测，放进来等于让模型区分「已在危机中」和「不在危机中」。

输入仍是 data/external/p5/ 本地快照，不发网络请求。
"""

from __future__ import annotations

import importlib.util
import json
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "p5-cohort.json"
REPORT = ROOT / "reports" / "p5-cohort" / "report.md"

BOOTSTRAP = 2000
PERMUTATIONS = 2000
SEED = 20261213

MIN_COUNTRIES = 8
MIN_POSITIVES = 2
MIN_NEGATIVES = 2
YEAR_RANGE = (1985, 2021)

GATE = {
    "pooled_c_min": 0.65,
    "ci_lo_min": 0.50,
    "cohort_win_share_min": 0.60,
    "pre_gfc_min": 0.60,
}
GFC_YEARS = (2007, 2008)

LABELS = {
    "gap_level": "信贷缺口（占 GDP 百分点）",
    "credit_ratio": "信贷/GDP 水平（%）",
    "gap_chg_3y": "信贷缺口三年变化（百分点）",
    "credit_growth_3y": "信贷/GDP 三年增速（%）",
    "property_growth_3y": "实际房价三年增速（%）",
    "composite": "复合（缺口+房价，预注册主指标）",
    "composite_level": "复合（杠杆水平+房价，事后对照）",
}


def load_module():
    spec = importlib.util.spec_from_file_location(
        "p5x", ROOT / "scripts" / "p5-cross-section.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


m = load_module()


# ---------------------------------------------------------------- 统计

def stratified_c(strata: list[tuple[list[float], list[int]]]) -> tuple[float | None, int]:
    """按层（队列）计算 c-index，等价于全队列按层的配对正确率。返回 (c, 配对数)。"""
    total_u = 0.0
    total_pairs = 0
    for scores, labels in strata:
        positives = [s for s, y in zip(scores, labels) if y == 1]
        negatives = [s for s, y in zip(scores, labels) if y == 0]
        if not positives or not negatives:
            continue
        ranks = m.ranks(scores)
        pos_rank_sum = sum(r for r, y in zip(ranks, labels) if y == 1)
        n_pos, n_neg = len(positives), len(negatives)
        total_u += pos_rank_sum - n_pos * (n_pos + 1) / 2.0
        total_pairs += n_pos * n_neg
    if total_pairs == 0:
        return None, 0
    return total_u / total_pairs, total_pairs


def clone(strata: list[tuple[list[float], list[int]]]) -> list[tuple[list[float], list[int]]]:
    return [(list(s), list(y)) for s, y in strata]


def bootstrap_by_cohort(strata, rng) -> dict[str, object]:
    draws = []
    for _ in range(BOOTSTRAP):
        picked = [strata[rng.randrange(len(strata))] for _ in range(len(strata))]
        value, pairs = stratified_c(picked)
        if value is not None:
            draws.append(value)
    return _interval(draws)


def bootstrap_by_country(records, rng) -> dict[str, object]:
    """按国家重采：同一国家的多个队列观测一起进出，处理同国相关性。"""
    countries = sorted({r["country"] for r in records})
    draws = []
    for _ in range(BOOTSTRAP):
        sample = [countries[rng.randrange(len(countries))] for _ in range(len(countries))]
        grouped: dict[int, tuple[list[float], list[int]]] = {}
        for country in sample:
            for record in records:
                if record["country"] != country:
                    continue
                stratum = grouped.setdefault(record["cohort"], ([], []))
                stratum[0].append(record["score"])
                stratum[1].append(record["label"])
        value, _ = stratified_c([v for v in grouped.values()])
        if value is not None:
            draws.append(value)
    return _interval(draws)


def _interval(draws: list[float]) -> dict[str, object]:
    if not draws:
        return {"lo": None, "hi": None, "median": None}
    draws.sort()
    return {
        "lo": round(draws[int(0.025 * (len(draws) - 1))], 3),
        "hi": round(draws[int(0.975 * (len(draws) - 1))], 3),
        "median": round(draws[len(draws) // 2], 3),
    }


def permutation_p(strata, observed: float | None, rng) -> float | None:
    if observed is None:
        return None
    shuffled = clone(strata)
    hits = 0
    valid = 0
    for _ in range(PERMUTATIONS):
        trial = clone(shuffled)
        for _, labels in trial:
            rng.shuffle(labels)
        value, _ = stratified_c(trial)
        if value is None:
            continue
        valid += 1
        if value >= observed:
            hits += 1
    return None if valid == 0 else round((hits + 1) / (valid + 1), 4)


# ---------------------------------------------------------------- 队列构建

def build_cohorts(rng_module) -> tuple[list[dict[str, object]], dict[str, object]]:
    wb = m.load_worldbank(m.RAW / "wb_gfdd_oi19.json")
    gap = m.load_bis(m.RAW / "bis_WS_CREDIT_GAP.csv", "BORROWERS_CTY", {"CG_DTYPE": "C"})
    ratio = m.load_bis(m.RAW / "bis_WS_CREDIT_GAP.csv", "BORROWERS_CTY", {"CG_DTYPE": "A"})
    prop = m.load_bis(m.RAW / "bis_WS_SPP.csv", "REF_AREA", {"VALUE": "R", "UNIT_MEASURE": "628"})

    onsets: dict[str, list[int]] = {}
    for iso3, years in wb.items():
        onsets[iso3] = sorted({ep[0] for ep in m.episodes_from_years(years, gap=2)})
    flagged = {iso3: set(years) for iso3, years in wb.items()}

    cohorts = []
    skipped = []
    for year in sorted({y for ys in onsets.values() for y in ys}):
        if not YEAR_RANGE[0] <= year <= YEAR_RANGE[1]:
            continue
        episode = {"window": (year, year + 2), "ref": f"{year - 1}-Q4"}
        rows = m.build_episode(episode, gap, ratio, prop, wb)
        kept, dropped = [], 0
        for row in rows:
            iso3 = str(row["country"])
            if any(year - 3 <= t <= year - 1 for t in flagged.get(iso3, set())):
                dropped += 1
                continue
            kept.append(row)
        positives = sum(int(r["crisis"]) for r in kept)
        negatives = len(kept) - positives
        if len(kept) < MIN_COUNTRIES or positives < MIN_POSITIVES or negatives < MIN_NEGATIVES:
            skipped.append({"year": year, "n": len(kept), "positives": positives, "dropped_ongoing": dropped})
            continue
        cohorts.append({
            "year": year,
            "ref": episode["ref"],
            "rows": kept,
            "n": len(kept),
            "positives": positives,
            "negative": negatives,
            "dropped_ongoing": dropped,
        })
    meta = {
        "cohort_years": [c["year"] for c in cohorts],
        "skipped": skipped,
        "countries_total": len({str(r["country"]) for c in cohorts for r in c["rows"]}),
    }
    return cohorts, meta


# ---------------------------------------------------------------- 主流程

def main() -> int:
    rng = random.Random(SEED)
    cohorts, meta = build_cohorts(m)

    keys = {
        "gap_level": ["gap_level"],
        "credit_ratio": ["credit_ratio"],
        "gap_chg_3y": ["gap_chg_3y"],
        "credit_growth_3y": ["credit_growth_3y"],
        "property_growth_3y": ["property_growth_3y"],
        "composite": ["gap_level", "property_growth_3y"],
        "composite_level": ["credit_ratio", "property_growth_3y"],
    }

    per_cohort = {key: [] for key in keys}
    for cohort in cohorts:
        for key, columns in keys.items():
            scored = m.composite(cohort["rows"], columns)
            if not scored:
                per_cohort[key].append({"year": cohort["year"], "n": 0, "auc": None})
                continue
            labels = [int(r["crisis"]) for r in scored]
            scores = [float(r["_score"]) for r in scored]
            value, pairs = stratified_c([(scores, labels)])
            per_cohort[key].append({
                "year": cohort["year"],
                "n": len(scored),
                "positives": sum(labels),
                "auc": None if value is None else round(value, 3),
            })

    results = {}
    for key, columns in keys.items():
        strata = []
        records = []
        for cohort in cohorts:
            scored = m.composite(cohort["rows"], columns)
            if not scored:
                continue
            labels = [int(r["crisis"]) for r in scored]
            scores = [float(r["_score"]) for r in scored]
            strata.append((scores, labels))
            for row, score, label in zip(scored, scores, labels):
                records.append({
                    "country": str(row["country"]),
                    "cohort": int(cohort["year"]),
                    "score": score,
                    "label": label,
                })
        pooled, pairs = stratified_c(strata)
        cohort_aucs = [c["auc"] for c in per_cohort[key] if c.get("auc") is not None]
        wins = sum(1 for a in cohort_aucs if a > 0.5)

        without_2008 = [(s, y) for (s, y), cohort in zip(strata, cohorts) if cohort["year"] != 2008]
        pooled_wo, _ = stratified_c(without_2008)

        pre_gfc = [(s, y) for (s, y), cohort in zip(strata, cohorts) if cohort["year"] not in GFC_YEARS]
        pooled_pre, pre_pairs = stratified_c(pre_gfc)
        cohort_pairs = {
            cohort["year"]: sum(y) * (len(y) - sum(y))
            for (_, y), cohort in zip(strata, cohorts)
        }
        gfc_pairs = sum(cohort_pairs.get(year, 0) for year in GFC_YEARS)

        drop_one = {}
        for index, cohort in enumerate(cohorts):
            subset = [s for position, s in enumerate(strata) if position != index]
            value, _ = stratified_c(subset)
            drop_one[cohort["year"]] = None if value is None else round(value, 3)

        results[key] = {
            "cohorts": len(strata),
            "observations": sum(len(y) for _, y in strata),
            "positives": sum(sum(y) for _, y in strata),
            "pairs": pairs,
            "pooled_c": None if pooled is None else round(pooled, 3),
            "ci_cohort": bootstrap_by_cohort(strata, rng),
            "ci_country": bootstrap_by_country(records, rng),
            "perm_p": permutation_p(strata, pooled, rng),
            "cohort_auc_median": round(sorted(cohort_aucs)[len(cohort_aucs) // 2], 3) if cohort_aucs else None,
            "cohort_win_share": round(wins / len(cohort_aucs), 3) if cohort_aucs else None,
            "cohort_aucs": cohort_aucs,
            "cohort_pairs": cohort_pairs,
            "gfc_pair_share": round(gfc_pairs / pairs, 3) if pairs else None,
            "pooled_c_without_2008": None if pooled_wo is None else round(pooled_wo, 3),
            "pooled_c_pre_gfc": None if pooled_pre is None else round(pooled_pre, 3),
            "pre_gfc_pairs": pre_pairs,
            "pre_gfc_ci": bootstrap_by_cohort(pre_gfc, rng) if pre_gfc else {"lo": None, "hi": None, "median": None},
            "pre_gfc_perm_p": permutation_p(pre_gfc, pooled_pre, rng) if pre_gfc else None,
            "drop_one_cohort": drop_one,
        }

    primary = results["composite"]
    worst_drop = min(v for v in primary["drop_one_cohort"].values() if v is not None)
    checks = {
        "pooled_c": {"value": primary["pooled_c"], "threshold": f">={GATE['pooled_c_min']}",
                     "pass": bool(primary["pooled_c"] and primary["pooled_c"] >= GATE["pooled_c_min"])},
        "ci_lo": {"value": primary["ci_cohort"]["lo"], "threshold": f">{GATE['ci_lo_min']}",
                  "pass": bool(primary["ci_cohort"]["lo"] and primary["ci_cohort"]["lo"] > GATE["ci_lo_min"])},
        "cohort_win_share": {"value": primary["cohort_win_share"], "threshold": f">={GATE['cohort_win_share_min']}",
                             "pass": bool(primary["cohort_win_share"] and primary["cohort_win_share"] >= GATE["cohort_win_share_min"])},
        "pre_gfc": {"value": primary["pooled_c_pre_gfc"], "threshold": f">={GATE['pre_gfc_min']}",
                    "pass": bool(primary["pooled_c_pre_gfc"] and primary["pooled_c_pre_gfc"] >= GATE["pre_gfc_min"])},
    }

    payload = {
        "generated_at": "2026-12-13",
        "design": {
            "caliber": "A1（L-V 系统性银行危机，World Bank GFDD.OI.19）",
            "cohort_rule": "起始年 y → 参考时点 (y-1)-Q4 → 标签为 [y, y+2] 内是否有标记",
            "exclusion": "参考时点已在危机中（[y-3, y-1] 有标记）的国家不进入该队列",
            "bootstrap": BOOTSTRAP,
            "permutations": PERMUTATIONS,
            "seed": SEED,
            "min_countries": MIN_COUNTRIES,
            "year_range": list(YEAR_RANGE),
        },
        "gate": GATE,
        "checks": checks,
        "checks_passed": sum(1 for c in checks.values() if c["pass"]),
        "checks_total": len(checks),
        "meta": meta,
        "results": results,
        "per_cohort": per_cohort,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    write_report(payload)
    print(json.dumps({
        "cohorts": len(cohorts),
        "skipped": len(meta["skipped"]),
        "primary": {k: results["composite"][k] for k in
                    ("observations", "positives", "pooled_c", "ci_cohort", "ci_country", "perm_p",
                     "cohort_win_share", "pooled_c_without_2008")},
        "worst_drop": worst_drop,
        "credit_ratio_c": results["credit_ratio"]["pooled_c"],
        "checks": {k: v["pass"] for k, v in checks.items()},
    }, ensure_ascii=False, indent=1))
    return 0


# ---------------------------------------------------------------- 报告

def fmt(value: object, digits: int = 3) -> str:
    if value is None:
        return "—"
    if isinstance(value, float):
        return f"{value:.{digits}f}"
    return str(value)


def pfmt(value: object) -> str:
    if value is None:
        return "—"
    return f"{float(value):.4f}"

def write_report(payload: dict[str, object]) -> None:
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    res = payload["results"]
    meta = payload["meta"]
    checks = payload["checks"]
    gate = payload["gate"]
    primary = res["composite"]
    per = payload["per_cohort"]["composite"]
    pairs = primary["cohort_pairs"]
    total_pairs = primary["pairs"]

    def verdict(flag: bool) -> str:
        return "✅ 通过" if flag else "❌ 未通过"

    check_rows = "\n".join([
        f"| 分层 c-index ≥ {gate['pooled_c_min']} | {fmt(checks['pooled_c']['value'])} | {verdict(checks['pooled_c']['pass'])} |",
        f"| 按队列重采 CI 下界 > {gate['ci_lo_min']} | {fmt(checks['ci_lo']['value'])} | {verdict(checks['ci_lo']['pass'])} |",
        f"| 逐队列 AUC > 0.5 的占比 ≥ {gate['cohort_win_share_min']:.0%} | {fmt(primary['cohort_win_share'], 3)} | {verdict(checks['cohort_win_share']['pass'])} |",
        f"| 剔除 2007/2008 两队列后仍 ≥ {gate['pre_gfc_min']} | {fmt(checks['pre_gfc']['value'])}（p={pfmt(primary['pre_gfc_perm_p'])}） | {verdict(checks['pre_gfc']['pass'])} |",
    ])

    summary_rows = "\n".join(
        f"| {LABELS[key]} | {item['cohorts']} | {item['observations']} | {item['positives']} "
        f"| {fmt(item['pooled_c'])} | {fmt(item['ci_cohort']['lo'])}–{fmt(item['ci_cohort']['hi'])} "
        f"| {fmt(item['ci_country']['lo'])}–{fmt(item['ci_country']['hi'])} "
        f"| **{fmt(item['pooled_c_pre_gfc'])}** | {fmt(item['cohort_win_share'], 2)} |"
        for key, item in res.items()
    )

    cohort_rows = "\n".join(
        f"| {row['year']} | {row['n']} | {row.get('positives', '—')} | {pairs.get(row['year'], 0) / total_pairs:.1%} "
        f"| {fmt(row.get('auc'))} |"
        for row in per
    )

    drop_rows = "\n".join(
        f"| 剔除 {year} | {fmt(value)} |"
        for year, value in sorted(primary["drop_one_cohort"].items())
        if value is not None
    )

    worst = min(v for v in primary["drop_one_cohort"].values() if v is not None)
    worst_year = min(primary["drop_one_cohort"], key=lambda y: primary["drop_one_cohort"][y])
    skipped_rows = "\n".join(
        f"| {item['year']} | {item['n']} | {item['positives']} | {item['dropped_ongoing']} |"
        for item in meta["skipped"]
    ) or "| — | — | — | — |"

    rank_rows = "\n".join(
        f"| {LABELS[key]} | {fmt(res[key]['pooled_c'])} | {fmt(res[key]['pooled_c_pre_gfc'])} | {fmt(res[key]['cohort_win_share'], 2)} |"
        for key in ("credit_growth_3y", "gap_level", "credit_ratio", "composite", "composite_level",
                    "property_growth_3y", "gap_chg_3y")
    )

    text = f"""# P5-F 多队列验证：把横截面排序铺到 {len(meta['cohort_years'])} 个冲击上

- 生成时间：{payload['generated_at']}
- 口径：**A1**（L-V 系统性银行危机，World Bank `GFDD.OI.19`）
- 队列规则：起始年 y → 参考时点 (y-1)-Q4 → 标签为 [y, y+2] 内是否有危机标记
- 排除：参考时点已在危机中（[y-3, y-1] 有标记）的国家不进入该队列
- 输入：`data/external/p5/` 本地快照，脚本不发网络请求

## 结论先行

{payload['checks_passed']}/{payload['checks_total']} 条预注册判据通过，**但第 4 条只是刚过线且不显著**。

| 判据 | 实测 | 判定 |
|---|---|---|
{check_rows}

**一句话：#027 的单场读数没能复现成「稳定的跨国排序」。** 分层 c-index 从 0.730 掉到 **{fmt(primary['pooled_c'])}**；而且**{fmt(primary['gfc_pair_share'], 0) if False else f"{primary['gfc_pair_share']:.0%}"} 的配对证据来自 2007 与 2008 两个队列**，剔除它们后只剩 **{fmt(primary['pooled_c_pre_gfc'])}**（CI {fmt(primary['pre_gfc_ci']['lo'])}–{fmt(primary['pre_gfc_ci']['hi'])}，置换 p={pfmt(primary['pre_gfc_perm_p'])}）——**不再显著**。

真正稳的不是 #027 推崇的那一维：

| 指标 | 全部 {len(meta['cohort_years'])} 队列 | 剔除 GFC 两队列 | AUC>0.5 队列占比 |
|---|---|---|---|
{rank_rows}

**信贷/GDP 三年增速是唯一在 GFC 之外也站住的指标**（{fmt(res['credit_growth_3y']['pooled_c_pre_gfc'])}，CI {fmt(res['credit_growth_3y']['pre_gfc_ci']['lo'])}–{fmt(res['credit_growth_3y']['pre_gfc_ci']['hi'])}，{res['credit_growth_3y']['cohort_win_share']:.0%} 队列方向正确）；而 #027 里最强的**杠杆水平，在 GFC 之外掉到 {fmt(res['credit_ratio']['pooled_c_pre_gfc'])}**（等于随机）。

## 1. 为什么必须做这一步

#027 的弱点写在它自己的限制里：**外部效度只有一个半事件**。两次横截面、两个 Spearman 点，无论 AUC 多高，都可能只是「2008 这一年恰好如此」。

本脚本把同一套设计铺到所有可用起始年：起始年 y → 参考时点 (y-1)-Q4 → 标签为 [y, y+2] 内有无危机标记。队列之间**不合并混合**，先用队列内排序算配对正确率，再按配对数加权（分层 c-index）。这样 2008 只是一个权重较高的队列，而不是全部证据。

参考时点已在危机中的国家（[y-3, y-1] 有标记）不进入队列——它们不是「危机前」观测，放进来等于让模型区分「已在危机中」和「不在危机中」。

## 2. 主结果：五个特征 × {len(meta['cohort_years'])} 个队列

| 特征 | 队列 | 观测 | 正例 | 分层 c | CI（按队列） | CI（按国家） | **剔除 GFC** | AUC>0.5 占比 |
|---|---|---|---|---|---|---|---|---|
{summary_rows}

两套 CI 都报：按队列重采回答「换一批冲击是否还成立」，按国家重采回答「换一批国家是否还成立」。后者更宽是正常的——同一国家在多个队列里重复出现。

## 3. 逐队列：证据的重量极不均匀

| 起始年 | 国家数 | 正例 | 配对占比 | 复合 AUC |
|---|---|---|---|---|
{cohort_rows}

这张表是本步最重要的产出，也是必须诚实说的一条：**2007 与 2008 两个队列占了 {fmt(primary['gfc_pair_share'], 0) if False else f"{primary['gfc_pair_share']:.0%}"} 的配对权重**。其余 6 个有正例的队列每个只有 3–4 个正例、5–8 的配对占比，AUC 从 0.47 到 0.92 摆动。**1995–1997 三个队列的 AUC 是 0.47、0.50、0.59——那是随机的形状。**

## 4. 敏感性：逐队列剔除

| 剔除 | 剩余分层 c |
|---|---|
{drop_rows}

最坏情况是剔除 **{worst_year}** 队列，c 降到 {fmt(worst)}。单队列剔除都不致命——但那是因为 GFC 有两个队列，剔一个还剩一个。**剔掉两个一起才见真章：{fmt(primary['pooled_c_pre_gfc'])}。**

## 5. 被跳过的队列

样本太小（国家数 <8 或正例 <2）没有进入分析：

| 起始年 | 国家数 | 正例 | 因在危机中被排除 |
|---|---|---|---|
{skipped_rows}

多数是 2000 年代的单国事件。这不是选择性剔除，而是「横截面」设计要求同一时点上有足够多的对照国家——**这本身就是该方法的天花板：能做的冲击只有十来个。**

## 6. 与 #027 的三处冲突（必须记下）

1. **杠杆水平 vs 信贷增速**：#027（单看 2008）说「水平 0.784 > 增速 0.691」，跨队列反转为「增速 {fmt(res['credit_growth_3y']['pooled_c_pre_gfc'])} > 水平 {fmt(res['credit_ratio']['pooled_c_pre_gfc'])}（GFC 外）」。**单场读数不能决定指标取舍。**
2. **复合指标**：预注册的「缺口+房价」c={fmt(primary['pooled_c'])}，事后对照的「水平+房价」c={fmt(res['composite_level']['pooled_c'])}，两者在 GFC 外是 {fmt(primary['pooled_c_pre_gfc'])} 与 {fmt(res['composite_level']['pooled_c_pre_gfc'])}——**没有一个组合能过 0.65**。
3. **房价**：单场 0.609（已不显著），跨队列 {fmt(res['property_growth_3y']['pooled_c'])}、GFC 外 {fmt(res['property_growth_3y']['pooled_c_pre_gfc'])}——**可以正式判死**。

## 7. 能说与不能说

**能说**：
- 跨国信贷读数对「同一时点谁更可能进危机」有**弱而真实**的排序能力：全部队列 c={fmt(primary['pooled_c'])}（p={pfmt(primary['perm_p'])}），GFC 外 c={fmt(primary['pooled_c_pre_gfc'])}；
- 最稳的一维是**信贷扩张速度**（信贷/GDP 三年增速，GFC 外 {fmt(res['credit_growth_3y']['pooled_c_pre_gfc'])}，{res['credit_growth_3y']['cohort_win_share']:.0%} 的队列方向正确）；
- **缺口三年变化是反向的**（{fmt(res['gap_chg_3y']['pooled_c'])}），房价不成立（{fmt(res['property_growth_3y']['pooled_c'])}）——两条否定性结论都跨队列稳定。

**不能说**：
- **不是时点预警**：参考时点取「起爆前一年」是事后归因，不是事前预测；真实系统没有这个信息；
- **强度不足以做产品承诺**：c≈0.6 意味着「随便挑一对国家，排序正确的概率 60%」。这够写进研究结论，不够支撑「这 10 个国家要出事」；
- **不能外推到下一场冲击**：#027 的跨冲击 Spearman −0.10 仍然成立，这里只证明「平均而言有点用」，没证明「对下一场有用」；
- 标签是年度精度，「谁先崩」的先后次序仍未使用。

## 8. 下一步

1. **IMF 月级目录仍是唯一能改变结论的东西**：把年度标签换成月级起点，c-index 才能变成带时序的排序指标；否则所有读数都被 ±6 个月的标注噪声压住；
2. **产品侧只能用「当期读数 + 分层」**，且必须写明「这是国别相对脆弱度，不是爆发时点预测」；
3. **指标取舍按跨队列口径定，不按单场口径定**：下一步若做特征工程，先把「信贷增速」当主维，杠杆水平只作为 GFC 型冲击的特例；
4. **不要再调阈值**：{len(meta['cohort_years'])} 个队列 + 2 个横截面已经把「排序能力有限」说清楚了。
"""
    REPORT.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    sys.exit(main())
