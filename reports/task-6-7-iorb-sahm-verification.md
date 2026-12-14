# task-6 / task-7 验证报告：IORB + SOFR−IORB 利差、Sahm 规则

日期：2026-12-12。执行：agent-9。范围：fred.rs 加 seed → backfill 入库 → node:sqlite 验证 → 方案记录。未 git commit。

## 1. 代码改动（仅一个文件）

`crates/storage/src/sqlite/seeds/indicator_catalog/fred.rs` 在 `fred_indicator_seeds()` 末尾追加两个 seed（现有条目未动）：

| indicator_id | display_name | dimension | frequency | risk_direction | external_code | priority |
|---|---|---|---|---|---|---|
| `us_liquidity_iorb` | IORB 准备金余额利率 | LiquidityFunding | Daily | RisingFastIsRiskier | IORB | 100 |
| `us_macro_sahm_rule` | Sahm 规则指标 | MacroFragility | Monthly | HigherIsRiskier | SAHMREALTIME | 100 |

risk_direction 说明：IORB 是管理利率，选 `RisingFastIsRiskier` 与同族 `us_liquidity_sofr`/`us_liquidity_effr` 一致（30 天变化、PositiveOnly 激活）；这是判断项，可改。Sahm 用 `HigherIsRiskier`（水平分位打分，衰退月高值→高分）。

编译与测试：`cargo build -p fc-worker` 通过；`cargo test -p fc-storage`（14 passed）、`cargo test -p fc-domain`（68 passed）通过。

## 2. 采集结果（均入库 data/fc-local.sqlite）

命令（FRED graph CSV，免 API key；backfill 内部自动 re-seed metadata）：

```
cargo run -q -p fc-worker -- backfill fred --indicator us_liquidity_iorb
cargo run -q -p fc-worker -- backfill fred --indicator us_macro_sahm_rule
```

- **IORB：1963 条，2021-07-29 .. 2026-12-12。** 重要发现：FRED 的 IORB 序列 **2021-07-29 才开始**（美联储 2021 年才把 IORB 作为独立发布序列；此前对应的管理利率是 IOER）。首跑一个 1990-1991 空块网络超时，重试后干净（该范围本就无数据）。
- **SAHMREALTIME：442 条，1990-01-01 .. 2026-11-01。** 任务背景里"SAHMREALTIME 从 2019-10 起"与数据不符——序列实际覆盖 1990-01 起全部 443 个月中的 442 个（**2025-10 缺失**，FRED CSV 该月为 "."，解析告警已记录）。
- `metadata_indicators` + `metadata_external_indicator_mappings` 均已确认写入（source_id=fred，dataset_id=fred_series_observations）。

## 3. task-6 验证：2019-09 回购危机窗口

SOFR（库内，覆盖 2018-04-03..2026-12-09）：

| 日期 | SOFR | IOER（FRED 直查） | SOFR−IOER |
|---|---|---|---|
| 2019-09-13 | 2.20% | 2.10% | +10bp |
| 2019-09-16 | 2.43% | 2.10% | +33bp |
| **2019-09-17** | **5.25%** | **2.10%** | **+315bp** |
| 2019-09-18 | 2.55% | 2.10% | +45bp |
| 2019-09-19 | 1.95% | 1.80% | +15bp |

- 2019-09 窗口 IORB 行数 = 0（序列 2021-07-29 起），**SOFR−IORB 在 2019-09 无法直接计算**。
- 用 IOER（当时的管理利率、IORB 前身）验证：**2019-09-17 SOFR−IOER = 5.25 − 2.10 = 3.15pp = 315bp，精确复现任务所述"约 315bp"量级**。尖峰为单日事件（09-16 33bp、09-18 45bp）。
- 库内 SOFR−IORB（2021-07 起可算）：近 10 个交易日 1–13bp（正常）；全史最大 **32bp（2025-10-31）**，另 2025-11-03/11-28/12-01/12-31 为 22–23bp（季末/准备金收紧时段）。特征有区分度：正常 ~1–10bp vs 压力 15–32bp。

## 4. task-7 验证：Sahm 与 NBER 对照

**SAHMREALTIME（库内）**：1990-01 起有数据（2019+ 确认有，如 2020-04=4.00、峰值 2020-06=9.50）。触发月（>0.5）：1990-12..1992-10、2001-06..2002-10、2008-05..2010-05、2020-04..2021-03、**2024-07..08（0.53/0.57，著名假信号，当年无 NBER 衰退）**。

**自建 Sahm（库内 UNRATE，1985-01..2026-11，修正后 vintage）**：
- 口径验证（与 SAHMREALTIME 逐月对比，442 个重叠月）：
  - **excl12**（当前 3 月均值 − 过去 12 个月【不含当月】最低 3 月均值）：mean|diff|=0.038pp，max|diff|=0.237pp → **与官方口径一致，采用**。
  - incl12（含当月）：mean|diff|=0.076pp，max|diff|=2.33pp（2021-03 失业率下行时规则重置为 0，与官方 2.33 不符）→ 排除。
- 自建触发区间：1990-10..1992-10、2001-07..2002-10、2008-02..2010-05、2020-04..2021-03、2024-08..09（假信号）。
- **NBER（USREC）对照：四个衰退全部触发**，首触发滞后衰退起点 1–3 个月：
  - 1990-08..1991-03 → 首触发 1990-10（+2 月，diff 0.57）
  - 2001-04..2001-11 → 首触发 2001-07（+3 月，diff 0.57）
  - 2008-01..2009-06 → 首触发 2008-02（+1 月，diff 0.53）
  - 2020-03..2020-04 → 首触发 2020-04（+1 月，diff 4.00）
- 与 SAHMREALTIME 的残余差异（如 2008-02 自建 0.53 vs 官方首触发 2008-05）源于**修正后 vs 实时 UNRATE vintage**——库内 UNRATE 来自 graph CSV，为当前修正值。

## 5. SOFR−IORB 特征构造方案（记录，未实现）

现有模式（`us_sofr_effr_spread_level`）：`crates/domain/src/formal_feature.rs` 的 `FORMAL_OBSERVATION_FEATURE_SPECS` 中
`FormalObservationFeatureSpec { indicator_id: "us_liquidity_sofr", transform: SpreadLatest { other_indicator_id: "us_liquidity_effr" } }`，
特征名常量在 `crates/domain/src/probability_bundle/features.rs`，并注册进 `FORMAL_PROBABILITY_BUNDLE_FEATURES`。
`SpreadLatest`/`SpreadDifferenceFromTail` 已支持任意 `other_indicator_id`，**无需新 transform**。

改动清单（4 处，改动量中等）：
1. `probability_bundle/features.rs`：加 `FEATURE_US_SOFR_IORB_SPREAD_LEVEL = "us_sofr_iorb_spread_level"`（可选 `..._CHANGE_20D`），加入 `FORMAL_PROBABILITY_BUNDLE_FEATURES`。
2. `formal_feature.rs`：加 spec `SpreadLatest { other_indicator_id: "us_liquidity_iorb" }`（可选 `SpreadDifferenceFromTail { lookback: 20 }`）。
3. 测试：`formal_observation_registry_contains_level_and_tail_specs`、`formal_feature_runtime.rs::build_observation_feature_map_resolves_cross_indicator_spread_features`、`probability_bundle/tests.rs`。
4. `formal_feature_runtime.rs` 的 core/trigger coverage 名单建议**不**加 IORB（它是锚定利率，信号由利差特征承载）。

关键约束与选项：
- **IORB 历史仅 2021-07-29 起** → 该特征此前为 null，1990+ 长历史数据集缺 ~70% 样本。选项：(a) 接受缺失；(b) 加 IOER seed（external_code `IOER`，2008-12 起有数据）构造 SOFR−IOER 或拼接序列；(c) IOER→IORB 拼接（2021-07 前用 IOER）。
- 2019-09-17 的 315bp 危机窗口**只有走 IOER 路线（b/c）才能复现**进训练集。
- 特征维度变化需重训、bump `feature_set_version`；旧数据集行无此特征。

## 6. Sahm 自建方案（记录，未实现）

推荐：**特征工程 transform**（而非独立预处理脚本），贴合现有架构：
- `formal_feature.rs` 加 `FormalObservationFeatureTransform::SahmRuleFromMonthly { threshold: 0.5 }`：对 `us_macro_unemployment_rate` 历史按月排序，MA3 = 当月及前 2 月均值，min12 = 过去 12 个月（**不含当月**，excl12，已验证与 SAHMREALTIME mean|diff|=0.038pp）最低 MA3，值 = MA3 − min12。
- spec：`FEATURE_US_SAHM_RULE_BUILT = "us_sahm_rule_built"`，indicator_id `us_macro_unemployment_rate`；常量 + `FORMAL_PROBABILITY_BUNDLE_FEATURES` + 测试。
- 备选（不推荐）：脚本把派生观测写入新指标（如 `us_macro_sahm_rule_built`）——seed 结构要求 external_code，需改 catalog 机制，且派生数据与原始数据混存。

注意事项：
1. 库内 UNRATE 为修正值；真正 point-in-time 的实时 Sahm 需要 UNRATE vintage（FRED API connector 存 revision_time；graph CSV 无 vintage）。
2. 月度 UNRATE 日期为月初 1 号、实际月中发布——可见性受 PIT mode（best_effort/strict）约束，与现有 `us_unemployment_*` 特征同等待遇。
3. SAHMREALTIME 已覆盖 1990+，自建版的边际价值 = 修正口径校验 + （若接 vintage）实时版；实现可选。

## 7. 附注

- 验证脚本（node:sqlite 只读）：`tmp/verify_task67.mjs`、`tmp/verify_ioer_2019.mjs`、`tmp/verify_sahm_window.mjs`、`tmp/verify_sahm_final.mjs`。
- 已知无关失败 `forward_crisis_raw_trend_family_caps_apply_on_supported_horizons`（用户 WIP）未处理。
- 数据备注：库内 SOFR 最新 2026-12-09（正常滞后）；SAHMREALTIME 最新 2026-11-01、2025-10 缺失；UNRATE 1985-01 起（早于本任务采集范围，为既有数据）。
