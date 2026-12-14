# task-9 阶段 1 完整版重训报告：IOER 拼接修复 + IG/CCC 背景特征接入 + 整体重训对比

日期：2026-12-12。执行：agent-13（路 A）。范围：修复 task-8 部分重训暴露的 us_sofr_ioer_spread_level 噪声维度（IOER→IORB 拼接）+ 接入 task-5 IG/CCC 长历史背景层特征 + 整体重训 5d/20d/60d（--no-activate）+ 对比基线。**未 git commit（用户 WIP 同树）。**

前置报告：reports/task-8-partial-retrain-20261212.md（部分重训，总体偏负）、reports/task-5-kaggle-background-layer-20261212.md（IG/CCC 背景层入库 + 第 4 节接线方案）。

## 1. 结论速览

**阶段 1 指标包在当前配置下不优于阶段 1 之前的基线（T022437）——净判断：没用（偏负）。**

- 唯一明确收益：5d 分离度（pw/ew_lift +15%）。20d/60d 分离度与校准（brier/log_loss/ECE）全面变差。
- **IG/CCC 背景特征是主要拖累**：同一数据集消融对比（T102925 全量 vs T103409 去 IG/CCC），去掉后 20d pw_lift +101%、ew_lift +84%、in_crisis +116%，brier −28%、log_loss −33%、ECE −21%。IG/CCC 分位特征拿到大的**负**权重（20d CCC pctile −1.27，第 4 大系数），与 20d 正样本形成伪负关联（采集序列 2019–2022 热、2023–2026 冷的时代结构所致）。
- **IOER 拼接修复数据上正确、校准上略优**（对噪声版 T083446：brier −4.1%、log_loss −3.6%、ECE −2.4%；20d/60d 分离度中性略正），但揭示 task-8 的 5d 增益（+42%）有一部分是冻结 −0.1 常数的伪影——修复后 5d 分离度降回 +14.6%（对基线）。
- Sahm 规则：小负权重，无明确收益（与 spread 同时进入，未单独消融）。
- **建议：active 保持 T022437；从概率包中移除 4 个 IG/CCC 特征（spec/数据保留作监控背景层）；IOER 拼接修复保留（数据质量正确）；若要继续使用阶段 1 特征，先修"训练 split 后启动特征的 0 污染/退化归一化"，并考虑 regime 条件化而非线性协变量。**

详细数字见 §5，归因链见 §5.3，机制说明见 §5.4。

## 2. IOER 问题核查与修复

### 2.1 根因核查（node:sqlite 读 data/fc-local.sqlite，脚本 tmp/task9-check-ioer.mjs / task9-check-rows.mjs）

- 库内 `us_liquidity_ioer`：4676 行，2008-10-09 .. 2021-07-28，**2021-07-28 之后 0 行**——库内 IOER 干净，没有混入 IORB 数据，也没有 mapping 合并。
- `us_liquidity_iorb` 是独立指标：1963 行，2021-07-29 .. 2026-12-12，与 IOER 日期上无缝衔接（2021-07-28 IOER=0.15，2021-07-29 IORB=0.15，交接连续）。
- task-8 报告里"2026-12-10 行 us_sofr_ioer_spread_level=−0.1"的真正来源：**`SpreadLatest` transform 的语义缺陷**——它取"两序列最后一个共同观测日"的差值，且没有 staleness 上限。IOER 止于 2021-07-28 后，2021-07-29 及之后的每一个数据集行都回退到 2021-07-28 的旧值（SOFR 0.05 − IOER 0.15 = −0.10），形成约 1961 行（2021-07-29 .. 2026-12-10）的**常数 −0.1 噪声块**。数据集行是日历日（365/366 行每年），周末/假日也回退到最近交易日，因此 2018-04-03 起每行都有值（3174/13489=24%），但其中 62% 是冻结常数。
- 即：不是库脏，是特征 spec 对"序列终止"没有处理。任务描述中"IOER 2021-08 之后还有值"的疑问，答案是回退语义而非数据混入。

### 2.2 修复方案（选项 c：IOER→IORB 连续政策利率序列，纯 crates/domain 改动，不动 storage/ingestion）

- `crates/domain/src/formal_feature.rs` 新增 transform `SpreadLatestSpliced { other_indicator_id, fallback_indicator_id }`：把主序列（SOFR）与拼接后的政策利率序列（IOER ∪ IORB，按日期合并、重叠日主序列优先）做逐日差值，只在主序列有观测的日期上取值，仍保留"最后共同观测日"回退但作用于**拼接后的连续序列**，消除序列终止造成的冻结。
- `us_sofr_ioer_spread_level` 的 spec 由 `SpreadLatest { other: us_liquidity_ioer }` 改为 `SpreadLatestSpliced { other: us_liquidity_ioer, fallback: us_liquidity_iorb }`。特征名与语义文档更新（features.rs 常量注释：2021-07-29 起为 SOFR−IORB）。
- 2021-07-28/29 交接值连续（0.15/0.15），拼接无跳变。

### 2.3 修复验证（tmp/task9-verify-dataset.mjs / task9-check-drift.mjs，对新旧数据集逐行对比）

| 检查项 | 结果 |
| --- | --- |
| 2019-09-17 repo 压力窗口 | **3.15（315bp）复现 ✓**（5.25−2.10，IOER 腿） |
| 2021-07-28（IOER 最后一天） | −0.10 ✓（0.05−0.15） |
| 2024-07-15 | **−0.06**（5.34−5.40，真实 SOFR−IORB；旧值为冻结 −0.10）✓ |
| 2026-12-09 / 12-10 | **+0.01**（3.91−3.90；旧值为冻结 −0.10）✓ |
| 2022+ 取值分布 | 旧：几乎全为常数 −0.10；新：−0.21 .. +0.09 连续 30+ 个不同取值 ✓ |
| 覆盖率 | 3174/13489（2018-04-03 起，SOFR 起点决定，与修复前一致）；其中 2021-07-29 起的 1961 行由冻结常数变为真实变动值 |
| 新旧数据集逐行 diff | us_sofr_ioer_spread_level 仅 1440 行取值改变（2021:5、2022:223、2023:183、2024:353、2025:342、2026:334；其余 521 行真实值恰好也是 −0.10）；2018–2020（纯 IOER 时代）0 行改变 ✓ |
| 其他特征无扰动 | vix/baa_10y/fed_funds/sofr_effr/sahm/stlfsi/nfci 新旧数据集 13489 行全部一致（both_diff=0），split 划分完全一致 ✓ |

## 3. IG/CCC 背景层特征接入（按 task-5 §4 方案 + 4 处落点模式）

### 3.1 新增 4 个特征（crates/domain）

| 特征 | 定义 | 治理约束落地 |
| --- | --- | --- |
| `us_credit_ig_oas_pctile_expanding` | IG OAS 在**自身历史中截至 as_of 的 expanding 分位**（含当日，0–100） | min_observations=250（约 1997-12 起才有值）；max_staleness_days=14（2026-09-24 后 14 天无新观测→null，不外推） |
| `us_credit_ccc_oas_pctile_expanding` | 同上，CCC OAS | 同上 |
| `us_credit_ig_oas_stress_regime` | 上述分位 ≥90 → 1，否则 0（可选 regime 旗标） | 同 staleness/min_obs 约束 |
| `us_credit_ccc_oas_stress_regime` | 同上 | 同上 |

- 实现：`FormalObservationFeatureTransform` 新增 `ExpandingPercentileRank` / `ExpandingStressRegimeFlag` 两个变体 + `observation_value_expanding_percentile` 帮助函数；4 个 spec 注册进 `FORMAL_OBSERVATION_FEATURE_SPECS`；4 个常量注册进 `FORMAL_PROBABILITY_BUNDLE_FEATURES`（features.rs，紧随 us_sahm_rule_built 之后）。
- 无 look-ahead：分位只用 `as_of_date <= as_of` 的观测（`observation_history_for_indicator` 既有过滤）；与 FRED 行不在同一 indicator_id 下拼接（kaggle 独立指标，task-5 治理：quality 70 降权、kaggle_third_party_harvest 旗标、不进每日告警路径——这些由入库侧保证，特征侧只读自身历史）。
- 测试：registry 断言更新 + 新测试 `formal_observation_feature_value_resolves_expanding_percentile_and_staleness`（260 合成观测：峰值日分位=100、249 观测时 None、低分位≤10 且旗标 0、+15 天 staleness→None、+14 天→Some、from_history 路径 None）。fc-domain 71 tests 全过。

### 3.2 数据与锚点验证（tmp/task9-anchor-precheck.mjs / task9-band-check.mjs / task9-verify-dataset.mjs）

- 覆盖：10525/13489 行（78%）；首个非空 1997-12-15（250 观测门槛）；**2026-10-08 仍有效（47.8），2026-10-09 起 null**——staleness 守卫生效，不外推 ✓。
- 锚点：2008-10-16/17 IG、CCC 分位 = **100.0**（峰值 828.1 / 9174.7 为自身历史最高）✓；2020-03-16 IG 97.3 / CCC 97.2（上升）✓；2026-09-24 IG 47.8 / CCC 47.0 ✓。数据集行值与源序列重算值完全一致（如 2019-12-31 IG 96.650558 = 重算 5800/6001）。
- **task-5 锚点"2019 年末 IG 分位 <20"不成立**：该 kaggle 序列 2019-12-31 IG=574.4，处于自身历史 96.7 分位（该序列 1997–2018 年多数时间 <200，7758 行中 5700 行 <200；2019–2020 为其历史高位段，均值 248→386）。序列方向正确（2001/2008–09/2020/2022 高压段）但相对真实世界系统性偏高（第三方采集口径），与 task-5 已记录的"与 FRED 重叠段 systematic offset、corr 低"一致。分位特征按设计度量"自身历史中的位置"，治理上只作背景层使用，不受影响。
- regime 旗标分布：IG flag=1 共 1157 行（2001 全年、2008–09、2000、2019–20、1997）；CCC 1180 行——高压段与信用周期事件吻合。

## 4. 数据集重建（feature_set_version=feature_formal_v1_main_20261212_stage1full_v4）

| 数据集 | dataset_key | 行数 | train/calib/eval | 快照 |
| --- | --- | --- | --- | --- |
| 主 | formal_v4_main_1990_daily:**20261212T101947** | 13489（1990-01-02..2026-12-10） | 7161/3684/2644 | 13493 全重算 |
| 辅 stress | formal_v1_ext_stress_1990_daily:**20261212T102436** | 13492 | 1259/2445/9788 | 复用 13493 |
| 辅 acute | formal_v1_ext_acute_pre1990:**20261212T102544** | 14589（1987-01-01..2026-12-10） | 368/3894/10327 | 复用 13493 + 重算 1096（1987–89） |

- 主数据集行数与 split 和 task-8 完全一致（13489；7161/3684/2644），窗口相同（--to 2026-12-10），保证可比性。
- 构建耗时约 52 分钟（13493 快照 × 51 spec，debug 构建 + 系统满载）；aux 因快照复用仅数分钟。

## 5. 重训与对比

### 5.1 训练配置与产物

- 主训练：**us_formal_family_hybrid_20261212T102925**（90 特征 = 51 base + 39 derived；含 IOER 修复 spread + Sahm + 4 个 IG/CCC）。训练输入 train=8896 / calibration=10280 / evaluation=22394，与 task-8 完全一致（主+两辅数据集合并、按 (date, split) 去重、primary 优先）。
- 消融训练：**us_formal_family_hybrid_20261212T103409**（86 特征 = 同一数据集，临时从 FORMAL_PROBABILITY_BUNDLE_FEATURES 移除 4 个 IG/CCC 条目后重训；训练后已恢复代码）。用于隔离 IG/CCC 贡献。
- 两者均 `--no-activate --no-reload-api`，status=approved；active release 仍为 T022437（analytics_active_model_pointers 核实）。
- 60d overlay_skip（acute_liquidity insufficient_audit_support）与 actionability head omitted（trainability 诊断不足）与 task-8 相同，属结构性、与特征无关。
- 对比脚本 tmp/task9-compare-bundles.mjs 已用 T022437/T083446 复现 task-8 报告全部数字（验证脚本正确性）。

### 5.2 四方对比表（同一评估窗口 1987–2026 合并集；pw=positive_window_lift，ew=early_warning_lift，ic=in_crisis_lift）

| release | 特征 | 配置 | 5d pw/ew | 20d pw/ew | 60d pw/ew | 5d ic | 20d ic | 60d ic | brier | log_loss | ECE |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T022437（基线，active） | 84 | 阶段 1 前 | 16.54/16.54 | 4.71/1.72 | 1.88/1.34 | 2.88 | 2.28 | 0.68 | 0.0941 | 0.3644 | 0.1297 |
| T083446（task-8 部分） | 86 | +噪声 spread+Sahm | 23.53/23.53 | 4.37/1.72 | 1.71/1.07 | 4.03 | 1.94 | 0.60 | 0.1078 | 0.4622 | 0.1399 |
| **T102925（task-9 全量）** | **90** | +修复 spread+Sahm+IG/CCC×4 | 19.13/19.13 | 2.27/0.83 | 1.63/1.15 | 3.10 | 0.86 | 0.62 | **0.1430** | **0.6678** | **0.1727** |
| **T103409（task-9 消融）** | **86** | +修复 spread+Sahm（无 IG/CCC） | 18.96/18.96 | 4.56/1.52 | 1.73/1.17 | 3.22 | 1.85 | 0.63 | **0.1034** | **0.4454** | **0.1365** |

normal_hit（越高=平日误报越多）：T022437 0.057/0.173/0.343；T083446 0.058/0.195/0.352；T102925 0.059/0.201/0.334；T103409 0.062/0.205/0.361。
precision（final_summary，5d/20d/60d）：T022437 0.010/0.016/0.052；T083446 0.010/0.015/0.048；T102925 0.010/0.014/0.050；T103409 0.010/0.014/0.047。
recall_ew：T022437 0.278/0.264/0.410；T083446 0.278/0.285/0.364；T102925 0.278/0.288/0.408；T103409 0.278/0.283/0.398。

相对基线 T022437 的 delta（T102925 / T103409）：
- 5d：pw/ew +15.7% / +14.6%；ic +7.8% / +11.8%。
- 20d：pw −51.7% / −3.1%；ew −52.0% / −11.5%；ic −62.4% / −18.7%。
- 60d：pw −13.4% / −8.0%；ew −13.7% / −12.8%；ic −9.0% / −6.4%。
- 校准：brier +51.9% / +9.9%；log_loss +83.3% / +22.2%；ECE +33.2% / +5.3%。

### 5.3 归因链（干净隔离）

1. **IG/CCC 贡献 = T102925 − T103409**（同一数据集、同 spread 值，唯一差异是 4 个 IG/CCC 特征在不在特征表）：
   - 20d：pw 2.27 vs 4.56（**−50%**）、ew 0.83 vs 1.52（−46%）、ic 0.86 vs 1.85（−54%）。
   - 校准：brier 0.1430 vs 0.1034（**+38%**）、log_loss 0.6678 vs 0.4454（+50%）、ECE 0.1727 vs 0.1365（+27%）。
   - 5d/60d：5d pw +0.9%（微益）、60d pw −5.9%（微损）。
   - **结论：IG/CCC 作为线性协变量净有害，20d 尤甚。**
2. **IOER 修复贡献 = T103409 − T083446**（同 86 特征、同 Sahm、同 kaggle 状态附近，唯一差异是 spread 取值冻结 vs 真实；含小的 kaggle 评分混杂，见 §7）：
   - 校准改善：brier −4.1%、log_loss −3.6%、ECE −2.4%。
   - 20d/60d 分离度中性略正：20d pw +4.5%、60d pw +1.3%、60d ew +8.9%、60d ic +5.1%；20d ew −11.7%（混合）。
   - 5d 分离度下降：pw 23.53→18.96（−19.4%）——冻结 −0.1 常数块在 5d 上"意外帮忙"。
   - **结论：修复在数据质量与校准上正确；揭示 task-8 的 5d 增益部分是常数伪影。**
3. **包级 vs 基线**：T103409（最佳阶段 1 配置）对 T022437 仍全面偏负（仅 5d 分离度 +14.6% 为正）。**阶段 1 指标包不优于阶段 1 前基线。**

### 5.4 机制说明（为何 IG/CCC hurt、为何冻结常数帮 5d）

- **系数证据**（tmp/task9-coef-compare.mjs）：T102925 的 20d 模型中 CCC pctile 系数 −1.2669（第 4 大 |coef|）、IG pctile −0.8224；负号意味着"信用分位越高→20d 危机概率越低"。机制：该 kaggle 采集序列 2019–2022 年处自身历史高位（分位 95–100）而 20d 正样本集中在 2023/2026（分位低）等时代，形成伪负关联；5d/60d 上系数较小（−0.27..−0.87），影响有限。
- **归一化伪影**（apps/worker/src/model.rs build_feature_stat/normalized_features，既有设计）：特征统计在合并训练行上计算，null→0 计入均值/方差。IG/CCC 首值 1997-12-15，训练 split 前 ~40% 行为 null→0，统计被 0 污染（bundle 实测 IG pctile mean=27.4/std=35.6，明显被拉低/拉大）；spread 特征 SOFR 2018 才启动，合并训练 split 仅经 aux 数据集边界带入少量 2018+ 行（mean=−0.0014/std=0.013），评估期真实值多被 z 截断到 ±5，特征实际以"符号阶跃"方式起作用——冻结 −0.1 块给出恒定 −5（平静），真实变动值在 ±5 间振荡（给 5d 评分加噪）。这解释了"冻结版 5d 分离度反而高"。
- **治理张力**：task-5 治理写明 kaggle 特征"quality 70 降权、不进每日告警路径"。实测：kaggle 指标不在 trigger/告警指标集（新旧数据集 trigger_score 完全一致 ✓），但进入概率包成为协变量；且 GD 训练器无逐特征权重机制，quality-70 降权在训练中未落地。按 task-9 §2 指示接入是合规的，但"背景层"定位与"概率包线性协变量"用法存在张力，建议后续以监控/regime 条件化方式使用。

## 6. 阶段 1 指标最终判断

**干净回答：阶段 1 指标（IOER/IORB 拼接 spread、Sahm、IG/CCC 背景分位）作为一个包，在当前配置下没有跑赢阶段 1 之前的基线 T022437。**

- 分项判断：
  - **IOER→IORB 拼接修复：有用（数据质量层面），模型层面中性略正。** 消除 1961 行冻结常数噪声（315bp 窗口复现、2024/2026 真实值验证、2022+ 取值连续化），校准相对噪声版改善（brier −4.1%），20d/60d 分离度中性略正；但代价是 5d 分离度回落（冻结常数的意外 5d 帮忙消失）。修复应保留——它让特征"说的是真话"，即使模型暂时没因此更好。
  - **IG/CCC 背景分位：当前配置下没用（净负），是主要拖累。** 20d 分离度腰斩、校准显著变差；大负系数源于采集序列时代结构与标签时代的伪关联，叠加 0 污染归一化。建议从 FORMAL_PROBABILITY_BUNDLE_FEATURES 移除（spec 与数据保留，作监控/regime 背景层），或改为 regime 条件化/交互项形式并落实降权。
  - **Sahm 规则：无明确收益。** 小负权重（−0.17..−0.99），包级对比中未显现独立贡献（与 spread 同时进入，未单独消融；如需可再跑一次去 Sahm 消融）。
- 配置建议（按证据排序）：
  1. active 保持 T022437（本次全部 --no-activate，未改动）。
  2. 移除 4 个 IG/CCC 特征出概率包（代码已就绪，改一行列表即可回退）。
  3. 保留 IOER 拼接修复（数据正确性独立于模型结果）。
  4. 若继续用阶段 1 特征：先修"训练 split 后启动特征"的归一化（0 污染/退化统计），再考虑 regime 条件化用法。
- 诚实声明：T103409（去 IG/CCC）对 T083446（噪声 spread）的对比含小的 kaggle 评分混杂（§7，overall_score 均值漂移 +0.0025），但方向与量级均支持上述结论；IG/CCC 消融（T102925 vs T103409）完全同数据集，无此混杂。

## 7. 附注：已知混杂与遗留

- **kaggle 评分混杂（已量化，较小）**：kaggle 观测 2026-12-12 08:06 UTC 入库。证据表明 **T022437 与 T083446 两次构建都早于该入库**（T083446 数据集 08:29:35 UTC 生成，其加载发生在 ~07:4x；且新旧数据集 trigger_score 完全一致而 structural_score 有 10689 行差异——kaggle 指标属 structural 维度、不属 trigger 维度）。因此新数据集的 overall_score/structural_score 含 IG/CCC 长历史信号贡献，两个基线不含。量化：overall_score 均值 0.4813→0.4838（+0.0025），2020 年逐日 delta 均值 +0.0117、范围 −0.011..+0.040（0–1 量表）——小幅分布漂移，模型会重新学习系数，对比结论按"近似干净 + 此混杂注记"解读。
- 路 B（agent-14）的 yahoo/treasury_auction seed 在本次构建时尚未进 DB（metadata_indicators=32 个，无 MOVE/拍卖/银行股指标），本次 build 未含；其 backfill 不影响本任务特征（稳定特征新旧数据集零差异佐证）。
- 已知无关测试失败 `forward_crisis_raw_trend_family_caps_apply_on_supported_horizons`（用户 WIP）未处理；fc-domain 71 passed、fc-worker 266 passed / 1 failed（即该已知失败）。
- 本次所有产物 `--no-activate`：active release 仍为 T022437（analytics_active_model_pointers 核实）。
- 代码改动（未 commit）：crates/domain/src/probability_bundle/features.rs（4 新常量 + 注册 + IOER 语义注释）、crates/domain/src/formal_feature.rs（3 新 transform 变体 + SpreadLatestSpliced + spec/断言/测试更新）。
- 产物路径：artifacts/research/model-bundles/generated/us_formal_family_hybrid_20261212T102925{,-evaluation}.json、...T103409{,-evaluation}.json；artifacts/research/model-releases/generated/ 同名 manifest。
- 临时脚本：tmp/task9-check-ioer.mjs、task9-check-dataset.mjs、task9-check-rows.mjs、task9-check-kaggle-gaps.mjs、task9-check-timing.mjs、task9-check-roadb-seeds.mjs、task9-check-active.mjs、task9-verify-dataset.mjs、task9-check-drift.mjs、task9-check-confounder.mjs、task9-anchor-precheck.mjs、task9-band-check.mjs、task9-compare-bundles.mjs、task9-coef-compare.mjs、task9-weights.mjs、task9-progress.mjs。