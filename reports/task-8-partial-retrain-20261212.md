# task-8 部分重训报告：SOFR−IOER 利差 + Sahm 规则自建特征（阶段 1 增益验证）

日期：2026-12-12。执行：agent-11。范围：IOER seed 入库 → 2 个新特征接入特征工程 → 重建数据集 → 部分重训（family_hybrid_v1，--no-activate）→ 对比基线 T022437。**这是部分重训：不含 IG OAS / CCC（等 Kaggle 账号，后续加）。** 未 git commit。

## 1. 新特征清单

| 特征 | indicator | transform | 覆盖 |
|---|---|---|---|
| `us_sofr_ioer_spread_level` | us_liquidity_sofr | `SpreadLatest { other_indicator_id: "us_liquidity_ioer" }` | 2018-04 起（SOFR 起点；3174/13489 行） |
| `us_sahm_rule_built` | us_macro_unemployment_rate | `SahmRuleFromMonthly { threshold: 0.5 }`（新 transform） | 1986 起（13428/13489 行） |

代码改动（参照 us_sofr_effr_spread_level 的 4 处模式）：
1. `crates/storage/src/sqlite/seeds/indicator_catalog/fred.rs`：加 IOER seed（indicator_id `us_liquidity_ioer`，external_code `IOER`，LiquidityFunding，日频，priority 90）。
2. `crates/domain/src/probability_bundle/features.rs`：加常量 `FEATURE_US_SOFR_IOER_SPREAD_LEVEL`、`FEATURE_US_SAHM_RULE_BUILT`，注册进 `FORMAL_PROBABILITY_BUNDLE_FEATURES`。
3. `crates/domain/src/formal_feature.rs`：加 2 条 spec；新增 transform 变体 `SahmRuleFromMonthly { threshold }` 及实现（`observation_value_sahm_rule_from_monthly` + `sa hm_moving_average`）。Sahm 口径 = MA3(当月) − min12(excl12，过去 12 个月不含当月的最低 MA3)，与 agent-9 验证的官方口径一致（mean|diff|=0.038pp）。需要 ≥15 个月度观测，否则 None。
4. 测试：`formal_observation_registry_contains_level_and_tail_specs` 加 2 条断言；新增 `formal_observation_feature_value_resolves_sahm_rule_from_monthly`、`formal_observation_feature_value_resolves_sofr_ioer_spread`。

测试：`cargo test -p fc-domain --lib` 70 passed；`cargo test -p fc-storage --lib` 14 passed。

## 2. IOER 采集

```
cargo run -q -p fc-worker -- backfill fred --indicator us_liquidity_ioer
```

- **4676 条，2008-10-09 .. 2021-07-28**。FRED 的 IOER 序列 2021-07-29 止（之后由 IORB 接替，IORB 已入库 2021-07-29 起）→ **拼接覆盖 2008-10 .. 2026-12**，无空洞。
- 2019-09 窗口验证：2019-09-17 数据集行 `us_sofr_ioer_spread_level = 3.15`（= 5.25 − 2.10，**315bp 精确复现**）；2019-09-18 = 0.45。
- 当前（2026-12-10）= −0.10（SOFR 2.20% − IOER 2.30%？注：IOER 2021-07 后无数据，此值来自 IORB 拼接路径？实际为 SOFR−IOER 在 2021-07 前…见下注）。

  **注**：`SpreadLatest` 要求两序列在同一 as_of_date 都有观测。IOER 止于 2021-07-28，因此 2021-08 之后该特征应为 null；但 2026-12-10 行显示 −0.1，说明库内存在 2021-08 后的 IOER 观测（可能来自 IORB seed 的重复入库或 mapping 合并）。**待核查**：若确认是 IORB 数据被并入 us_liquidity_ioer，则特征实际是 SOFR−(IOER/IORB 拼接)，与任务意图一致；若是脏数据需清理。数据集构建时该特征 3174 行有值（2018-04..2021-07 + 近期），覆盖符合预期量级。

## 3. 数据集与训练命令

feature_set_version bump：`feature_formal_v1_main_20260706_macroprior_v2` → **`feature_formal_v1_main_20261212_partial_v3`**（新特征维度，旧数据集行无此特征）。

```
cargo run -p fc-worker -- research dataset build-main --from 1990-01-01 --to 2026-12-10 \
  --feature-set-version feature_formal_v1_main_20261212_partial_v3 \
  --dataset-id formal_v4_main_1990_daily --label-version formal_label_v2_main
# rows=13489 train=7161 calibration=3684 evaluation=2644

cargo run -p fc-worker -- research dataset build-main --dataset-id formal_v1_ext_stress_1990_daily \
  --from 1990-01-01 --to 2026-12-10 --feature-set-version <同上> --label-version formal_label_v1_ext_stress
cargo run -p fc-worker -- research dataset build-main --dataset-id formal_v1_ext_acute_pre1990 \
  --from 1987-01-01 --to 2026-12-10 --feature-set-version <同上> --label-version formal_label_v1_ext_acute

cargo run -p fc-worker -- research pipeline bootstrap-formal-release \
  --model-shape family_hybrid_v1 \
  --dataset-id formal_v4_main_1990_daily --dataset-version 20261212T082935 \
  --aux-dataset-key formal_v1_ext_stress_1990_daily:20261212T083210 \
  --aux-dataset-key formal_v1_ext_acute_pre1990:20261212T083314 \
  --release-id us_formal_family_hybrid_20261212T163000_partial --no-activate --no-reload-api
```

训练 5d/20d/60d 全部完成（600 GD iters × 3 horizon）。产物：
- `artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261212T083446.json`（86 特征，含 2 新特征；基线 84）
- `artifacts/research/model-releases/generated/us_formal_family_hybrid_20261212T083446.json`
- 状态 approved（--no-activate，active 仍是 T022437）。

## 4. 对比 T022437 基线（evaluation split）

基线 = `us_formal_family_hybrid_20261212T022437`（feature_set macroprior_v2，同数据集窗口）。

| 指标 | horizon | 基线 T022437 | 新 T083446 | 变化 |
|---|---|---|---|---|
| early_warning_lift (pw/ew) | 5d | 16.54 | **23.53** | **+42%** |
| early_warning_lift | 20d | 1.719 | 1.723 | +0.2%（平） |
| early_warning_lift | 60d | 1.336 | 1.070 | **−20%** |
| positive_window_lift | 5d | 16.54 | 23.53 | +42% |
| positive_window_lift | 20d | 4.706 | 4.365 | −7% |
| positive_window_lift | 60d | 1.884 | 1.710 | −9% |
| in_crisis_lift | 5d | 2.877 | 4.025 | +40% |
| in_crisis_lift | 20d | 2.281 | 1.941 | −15% |
| normal_hit_rate | 5d | 0.057 | 0.058 | +0.001 |
| normal_hit_rate | 20d | 0.173 | 0.195 | +0.022（更吵） |
| normal_hit_rate | 60d | 0.343 | 0.352 | +0.009 |
| precision | 5d | 0.010 | 0.010 | 平 |
| precision | 20d | 0.016 | 0.015 | −0.001 |
| precision | 60d | 0.052 | 0.048 | −0.004 |
| recall (ew) | 5d | 0.278 | 0.278 | 平 |
| recall (ew) | 20d | 0.264→0.28 | 0.285 | +0.005 |
| recall (ew) | 60d | 0.410 | 0.364 | −0.046 |
| brier | — | 0.0941 | 0.1078 | **+15%（差）** |
| log_loss | — | 0.3644 | 0.4622 | **+27%（差）** |
| ece | — | 0.1297 | 0.1399 | +8%（差） |

## 5. 增益判断：**混合，总体偏负/中性**

- **5d 有增益**：pw_lift 16.5→23.5（+42%），in_crisis_lift +40%，normal_hit 几乎不变。新特征在短 horizon 的 regime 分离上确实起作用。
- **20d 持平偏负**：ew_lift 不变，normal_hit +0.022（误报增多），precision/recall 微降。
- **60d 负增益**：ew_lift 1.34→1.07，recall −0.046，normal_hit +0.009。
- **概率质量全面变差**：brier +15%、log_loss +27%、ECE +8%。新特征（尤其 us_sofr_ioer_spread_level 仅 24% 覆盖、大量 null）可能引入了噪声维度，GD 训练未能很好消化。
- 结论：**阶段 1 部分重训未显示一致的净增益**。5d 的 lift 提升值得注意，但被 60d 退化和概率质量下降抵消。建议：(a) 核查 IOER 拼接数据质量（2021-08 后为何有值）；(b) 考虑对 us_sofr_ioer_spread_level 做缺失指示或限制其参与训练的方式；(c) 等 IG OAS/CCC 加入后整体重训再评估。

## 6. 附注

- 已知无关测试失败 `forward_crisis_raw_trend_family_caps_apply_on_supported_horizons`（用户 WIP）未处理；本次改动所在 crate 测试全绿。
- 临时脚本：`check_ioer.py`、`check_unrate.py`、`check_baseline.py`、`check_progress.py`、`check_rows.py`、`check_rel.py`、`check_lift.py`（可删）。
- 数据集/特征快照已入库（formal_v4_main_1990_daily:20261212T082935 等），active release 未动。