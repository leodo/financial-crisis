# Task-5（方案 A）：Kaggle 信用利差长历史背景层入库报告

日期：2026-12-12 ｜ 执行：agent-12 ｜ 状态：完成（验证全部通过）

## 1. 定位与决策

- **背景层，不拼接**：Kaggle 数据集（CC0，第三方 harvest）与 FRED/ICE 官方口径在重叠期
  （2023-12 起）存在系统性偏移且走势不完全同步（所有者已校验：IG meanDiff 0.32pp /
  corr −0.49；CCC 0.38pp / corr 0.50；HY 1.42pp / corr −0.28）。因此**不与 FRED 无缝拼接**，
  入库为独立指标，仅作**自身历史的分位/趋势/regime 背景**。
- **日频精确监控不变**：仍用 FRED 3 年窗口 + 现有 `us_credit_baa_10y_spread`（BAA10Y）、
  `us_credit_high_yield_oas`（BAMLH0A0HYM2，含 wayback 长历史回填）等指标。
- 入库路径沿用 HY OAS wayback 一次性回填先例（`tmp/hy-oas-wayback-backfill.mjs`，
  docs/roadmap/teaching-material-promotion-20261211.md L202-210）：Rust seed（元数据）
  + 一次性 node 脚本（观测入库）。

## 2. 代码/数据改动清单

### 2.1 元数据 seed（crates/storage，未动 crates/domain）

| 文件 | 改动 |
|---|---|
| `crates/storage/src/sqlite.rs` | 新增 `KAGGLE_CREDIT_SPREADS_DATASET_ID = "kaggle_credit_spreads"`；seeds 导入加 `kaggle_indicator_seeds` |
| `crates/storage/src/lib.rs` | pub use 导出新常量 |
| `crates/storage/src/sqlite/seeds.rs` | 导出 `kaggle_indicator_seeds` |
| `crates/storage/src/sqlite/seeds/indicator_catalog.rs` | 新增 `KaggleIndicatorSeed` 结构（无 external_code，参照 gdelt/sec_events 非 FRED 模式）、`indicator()` impl、`kaggle_indicator_seeds()` |
| `crates/storage/src/sqlite/seeds/indicator_catalog/kaggle.rs` | **新文件**：两个指标 seed |
| `crates/storage/src/sqlite/metadata/catalog.rs` | `seed_indicator_catalog` 循环 upsert kaggle 指标（无 mapping） |
| `crates/storage/src/sqlite/metadata/catalog/seeds.rs` | 新增 kaggle `MetadataSourceSeed`（6→7）与 `MetadataDatasetSeed`（8→9） |

- **kaggle 源**：`source_id="kaggle"`，`source_type="third_party_harvested_timeseries"`，
  `access_method="api_download"`，`commercial_use_status="public_domain"`，
  `license_note="CC0 1.0 Public Domain"`，`production_allowed=1`，`enabled=1`，
  official_url = Kaggle 数据集页。
- **新指标**（均 `dimension=leverage_credit`、`frequency=daily`、`unit=bps`、
  `risk_direction=higher_is_riskier`、`default_source_id=kaggle`、`quality_tier=extended`）：
  - `us_credit_ig_oas_long_history`（IG 企业债 master OAS 长历史背景）
  - `us_credit_ccc_oas_long_history`（CCC 及以下 OAS 长历史背景）
  - description 明确写"第三方 harvest 长历史背景层，与 FRED/ICE 官方口径有系统偏移，
    不能无缝拼接，仅作分位/趋势/regime 背景，不作日频精确监控"。
- external_code 概念不适用（无 API 系列代码）：参照 gdelt/sec_events seed 模式，
  seed 结构不含 external_code，也不建 metadata_external_indicator_mappings。

### 2.2 数据持久化

- CSV 从 `tmp/kaggle-extracted/`（可能被清）复制到
  **`data/kaggle-credit-spreads/corporate_credit_oas_yields_1996_2026.csv`**（831,581 bytes）。
  lineage `raw_responses.raw_file_path` 指向该持久路径。

### 2.3 入库脚本

- **`scripts/kaggle-credit-background-backfill.mjs`**（新，持久目录，非 tmp/）：
  读持久化 CSV → 解析 → 校验 seed 就位 → raw_responses lineage（内容 hash 幂等）→
  `INSERT OR IGNORE` 写 `ts_indicator_observations`（幂等，可复跑）。
  支持 `--dry-run`。观测行口径照抄现有惯例：`unit='source_unit'`、`currency=NULL`、
  `frequency='daily'`、`entity_id='us'`、`source_id='kaggle'`、
  `dataset_id='kaggle_credit_spreads'`、`vintage_date='2026-12-12'`（数据集下载日）、
  `quality_score=70`（低于 FRED 行 92，反映第三方 harvest + 口径偏移）、
  `quality_flags_json=["kaggle_third_party_harvest","long_history_background_layer","fred_overlap_systematic_offset"]`。
- 应用顺序：`just db-seed`（或 `cargo run -p fc-worker -- db seed`）→
  `node scripts/kaggle-credit-background-backfill.mjs`。

## 3. 验证结果（node:sqlite 读 data/fc-local.sqlite，脚本 tmp/task5-verify.mjs）

| 项目 | 结果 |
|---|---|
| `us_credit_ig_oas_long_history` 行数 | **7,758**（1996-12-31 → 2026-09-24，无重复日期） |
| `us_credit_ccc_oas_long_history` 行数 | **7,758**（同上） |
| NaN/空值跳过 | **0 行**（CSV 全列无缺失；坏日期行 0） |
| 抽查 2008-12-01 | IG **799.6** bps、CCC **8843.5** bps —— PASS |
| 抽查 2020-03-04 | IG **679.2** bps —— PASS |
| 抽查 2023-12-12（FRED 起点日） | IG **131** bps、CCC **1116.4** bps —— PASS |
| 峰值 sanity | IG 828.1 @ 2008-10-16；CCC 9174.7 @ 2008-10-17（GFC 窗口，量级合理） |
| 幂等复跑 | 待插=0，已存在 7758 跳过，COUNT 不变 —— PASS |
| lineage | raw_responses 1 行（source=kaggle，response_hash=4073be93c5905e0b，指向持久化 CSV） |

### 编译与测试

- `cargo check -p fc-storage / -p fc-worker / -p fc-api`：通过。
- `cargo test -p fc-storage`：**14 passed / 0 failed**。
- `cargo test -p fc-worker`：266 passed / 1 failed —— 唯一失败
  `tests::training::trend_constraints::forward_crisis_raw_trend_family_caps_apply_on_supported_horizons`
  为已知无关失败（用户/agent-11 WIP），与本任务无关。
- 注：agent-11 的 `research dataset build-main` 进程占用 `target/debug/fc-worker.exe`，
  本次 seed 用 `CARGO_TARGET_DIR=target/task12` 的独立构建执行（`cargo run -q -p fc-worker -- db seed`），
  未打断其构建。`target/task12/` 为临时构建目录，可随手删。

### 口径警告（再次强调）

Kaggle 列与 FRED ICE 官方序列**重叠期零差异假设不成立**（meanDiff 0.32–0.38pp、
corr 仅 ±0.5），故：两指标用独立 indicator_id（不与 FRED 指标混行）；
`load_observations` 按 indicator 维度取数，天然隔离；任何特征/报告引用时必须
携带 `kaggle_third_party_harvest` 旗标语义，不得与 FRED 序列做差值或拼接。

## 4. 特征接线方案（记录，未实现；未动 crates/domain）

agent-11 正在改 `features.rs` / `formal_feature.rs`，以下方案等其落地后再接：

1. **特征定义（point-in-time expanding percentile）**：
   - `credit_ig_oas_pctile_expanding` / `credit_ccc_oas_pctile_expanding`：
     对 `us_credit_ig_oas_long_history` / `us_credit_ccc_oas_long_history`，
     在 as_of_date 计算"当前值在**截至 as_of_date 的自身历史**（expanding，含当日）
     中的分位（0–100）"。只用 `as_of_date <= as_of` 的观测行 → 无前视偏差；
     这些序列逐日发布、无 vintage 修订（vintage_date 恒为 2026-12-12 快照日），
     point-in-time 性质与 FRED 行相同。
   - 可选 regime 旗标：`credit_ig_oas_stress_regime`（分位 ≥ 90）、
     `credit_ccc_oas_stress_regime`（分位 ≥ 90），作慢变量背景协变量。
2. **实现位置**：特征 spec 注册在 formal feature 体系（agent-11 改完后的
   `formal_feature.rs`），transform 类型建议新增 `expanding_percentile`
   （输入 indicator_id + 窗口语义"自序列起点"），数据通路走现有
   `load_observations` → history_builder，无需新连接器。
3. **治理约束**：
   - 特征元数据须标注第三方来源旗标（`kaggle_third_party_harvest`），
     quality_score 70 低于 FRED 92，正式训练 fold 中可考虑降权或仅入
     regime/背景特征组，不进日频告警路径。
   - **禁止**把 Kaggle 行与 FRED 行在同一 indicator_id 下拼接（现状已隔离）；
     跨源比较（如 IG/HY 比值）只在同一源内部做。
   - 数据集为事后汇编快照（覆盖至 2026-09-24）：2026-09-24 之后无值，
     特征在该日期后应标记 stale 而非静默外推。
4. **验证锚点**（接线后回归用）：2008-10 IG 分位应≈100（峰值 828.1）；
   2019 年末 IG 分位应处低位（<20）；2020-03 分位快速抬升。

## 5. 遗留与诚实标注

- 重叠期口径比对数字（meanDiff/corr）沿用所有者已完成的校验，本次未重算。
- Kaggle 数据为第三方 harvest，未与 ICE 官方逐日核对（官方长历史付费，
  见 tmp/spike-igoas-history.md）；锚点核对（2008/2020/2023-12-12）已通过。
- `data/kaggle-credit-spreads/` 仅存 CSV（parquet 未复制，CSV 已覆盖入库所需两列）。
- 未 git commit（用户 WIP 同树）。