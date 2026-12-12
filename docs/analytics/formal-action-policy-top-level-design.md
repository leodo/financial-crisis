# Formal Action Policy Top-Level Design

状态：`Research Gate`

最后更新：2026-07-06

## 1. 当前结论

`us_formal_family_hybrid_20260704T155523` 这一轮证明了两件事：

1. `60d` 危机概率模型在危机前不是完全没有信号。lead-time bucket 的高分尾部在 `-90~-60`、`-60~-30`、`-30~-14` 都存在。
2. 这些信号还不能直接支持独立 `prepare` actionability head。Top-k 里大量高分来自 `no_scenario`、危机后上下文或当前压力期，独立动作头仍会被误报/未裁决样本淹没。

因此，下一阶段不再把“继续训练一个独立 action head”作为默认主线。默认架构改为：

```text
crisis probability model
+ macro / regime / fragility prior
+ lead-time gate
+ adjudicated near-miss / false-positive policy
+ rule-based action policy
= posture / action recommendation
```

独立 actionability head 只保留为 research-only，必须先通过 lead-time purity 和 adjudication gate，才允许重新进入 bundle 或 runtime。

2026-07-06 的 macro prior v2 重训把结论往下推进了一层：macro / fragility prior 的特征形态覆盖已经补齐，但 `60d` 概率模型的 pre-60 lead-time purity 没有显著改善；简单逐日 rule gate 也是 No-Go。离线 episode/suppression 只能作为上界，前向 online simulation 重新暴露出误报 episode 过长的问题。因此，后续主线不是“继续训练动作头”，而是先设计可部署的 forward-only episode lifecycle policy。

## 2. 当前证据

候选版：

- release id: `us_formal_family_hybrid_20260704T155523`
- bundle: `artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260704T155523.json`
- training log: `artifacts/research/formal-training-logs/20260704T155523Z-family_hybrid_v1-train.log`

训练侧 actionability 结论：

- actionability head 被禁用；
- prepare threshold 修复后仍为 No-Go：
  - `threshold=0.300`
  - `predicted=85`
  - `actual=215`
  - `false_positive=4`
  - `precision=75.3%`
  - `advance=0.0%`
  - `late=0.0%`
  - `missed=100.0%`

lead-time 曲线证据：

- `artifacts/research/leadtime-audit/curves/us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-leadtime-curve-buckets.csv`
- `artifacts/research/leadtime-audit/curves/us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-leadtime-curve-precision-at-k.csv`

关键 bucket：

| Bucket | p95 score | 判断 |
| --- | ---: | --- |
| `-120~-90` | `0.5519` | 有弱尾部，但 top-k 没有稳定命中 |
| `-90~-60` | `0.8890` | 有危机前高分尾部 |
| `-60~-30` | `0.9361` | 有更强危机前高分尾部 |
| `-30~-14` | `0.9160` | 有高分尾部 |
| `-14~0` | `0.9574` | 接近危机时明显更强 |

Top-k 结论：

- top 500 中 `no_scenario=274/500=54.8%`；
- `-90~-60` 只有 `11/500=2.2%`；
- `-60~-30` 只有 `30/500=6.0%`；
- `-120~-90` 为 `0/500`。

这说明当前不是“prepare 窗口信息完全死掉”，而是“危机前信号存在，但纯度不足以直接驱动动作头”。

## 3. 设计原则

### 3.1 场景数是上限，不是日样本数

危机事件数量决定泛化上限。日频样本只能改善时序形状，不能凭空创造独立场景。后续评估不再把 leave-one-out 当成传统 validation，而是当成场景规格测试：

```text
至少 N 个独立场景，在 crisis_start 前 >=30d 出现可执行信号。
```

默认初始规格：

- `>=4/6` historical systemic scenarios hit；
- first actionable date 至少提前 `30d`；
- 不得靠危机后确认或 long cooldown 通过。

### 3.2 near-miss 不能继续被当作普通负类

高分 `no_scenario` 不等于 false positive。它可能是：

- catalog 漏掉的 near-miss；
- catalog protected window 的 phase attribution 问题；
- 危机后 residual/cooldown；
- 当前压力期，forward window 尚未结束；
- 真正 false positive。

因此，训练/评估前必须先做 adjudication。未裁决样本不能默认进入负类，也不能默认进入正类。

### 3.3 慢变量进 prior，不直接充当动作触发

GDP、经济周期、债务/GDP、赤字/GDP、债务服务、信贷缺口等宏观慢变量有价值，但它们的主要位置是：

- macro / fragility prior；
- regime gate；
- scenario family conditioning；
- action policy 的背景脆弱性门槛。

它们不应直接作为独立 `prepare` action head 的主触发。慢变量必须以以下形式进入 prior：

- derivative：例如 `debt/GDP 5y change`、`deficit impulse`、`GDP growth deceleration`；
- integral：例如 `yield curve inversion duration`、`credit tightening duration`；
- percentile / z-score：相对自身历史分位，而不是只看 level；
- cross-term：例如 debt acceleration + growth deceleration。

Level 只用于 regime/context 分类，不作为主要可执行动作信号。

### 3.4 Action head 默认不进入正式 bundle

被禁用的 actionability head 不应留在正式 bundle 里，即使 metadata 标成 disabled。正式 bundle 应保持干净：

- 能上线的 probability head；
- 能解释的 macro/regime/fragility prior；
- 明确的 rule action policy；
- release review / guardrail evidence。

失败或未过 gate 的 action head 只保留在 research artifact，不进入 production bundle。

## 4. 架构

### Layer 1: Crisis Probability Model

职责：

- 给出 `5d/20d/60d` formal crisis probability；
- 负责排序和危机接近度；
- 不直接等价于 posture。

当前可继续使用 `family_hybrid_v1` 作为研究基线，但它不是 active_default 候选。

### Layer 2: Macro / Regime / Fragility Prior

职责：

- 把慢变量变成背景脆弱性；
- 决定同样的 market stress 在不同 regime 下应不应该升级；
- 解释高分是否来自结构性背景还是急性触发。

第一版 feature family：

- `debt_gdp_5y_change`
- `debt_gdp_8y_change`
- `deficit_gdp_3y_impulse`
- `real_gdp_growth_2y_deceleration`
- `household_debt_service_3y_change`
- `yield_curve_inversion_duration`
- `credit_spread_percentile`
- `lending_tightening_duration`
- `delinquency_trend`

### Layer 3: Lead-Time Gate

职责：

- 判断 probability model 是否在 `crisis_start` 前形成可用 plateau；
- 作为是否继续训练 independent action head 的硬门。

当前 gate 命令：

```powershell
node scripts\formal-leadtime-curve.mjs --slice-csv artifacts\research\leadtime-audit\slices\us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-formal-probability-slice.csv --horizon-days 60 --k 50,100,200,500 --thresholds 0.05,0.1,0.2,0.3,0.5,0.99
```

Go 条件：

- `-90~-60` 或 `-60~-30` 出现稳定 high-score tail；
- top-k 的 `no_scenario` 占比在 adjudication 后可解释；
- scenario-level first hit 不集中在单一危机家族；
- pre-0 hit 不依赖 crisis-after/context rows。

No-Go 条件：

- `-60` 左侧 precision 近似随机；
- top-k 主要由不可裁决 no_scenario/current-stress 占据；
- 高分只在 `0d` 附近或危机后出现。

### Layer 4: Adjudication Gate

职责：

- 把 high-score `no_scenario` 分成 near-miss、true FP、cooldown、protected context、current stress 或 ignore；
- 阻止模型把自己的输出反灌成标签。

当前命令：

```powershell
node scripts\formal-highscore-adjudication.mjs --slice-csv artifacts\research\leadtime-audit\slices\us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-formal-probability-slice.csv --horizon-days 60 --min-score 0.90 --max-gap-days 3

node scripts\formal-adjudication-review-pack.mjs --adjudication-csv artifacts\research\leadtime-audit\adjudication\us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-highscore-no-scenario-60d-manual-review.csv

node scripts\formal-prepare-eval-adjudicated.mjs --slice-csv artifacts\research\leadtime-audit\slices\us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-formal-probability-slice.csv --adjudication-csv artifacts\research\leadtime-audit\adjudication\us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-highscore-no-scenario-60d-manual-review.csv --split all

node scripts\formal-adjudication-validate.mjs --adjudication-csv artifacts\research\leadtime-audit\adjudication\us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-highscore-no-scenario-60d-manual-review.csv --require-complete
```

当前输出：

- high-score no-scenario rows: `99`
- auto-classified rows: `54`
- manual-review rows: `45`
- evaluation manual-review rows: `38`
- pending rows: `45`
- orphaned rows: `0`

解释：

- 这不是“FP 已经清零”；
- 这是“45 个 high-score no_scenario 不能在人工裁决前计入 post-adjudication FP，也不能当作 near-miss 正样本”。

`formal-adjudication-validate.mjs` 是完成度门禁：默认只汇总 pending/错误；带
`--require-complete` 时，任何空白 `adjudicated_class` 都会让命令失败。它只检查人工填写质量，不从模型分数、贡献项或 regime 推断类别。
`formal-adjudication-review-pack.mjs` 是人工审查包生成器：它把
`manual-review.csv` 整理成 Markdown checklist，方便 reviewer 填写裁决，但同样不推断或建议类别。

### Layer 5: Rule-Based Action Policy

职责：

- 在 independent action head 未通过 gate 前，承接 posture/action 输出；
- 使用 probability + regime + fragility + trigger confirmation；
- 明确输出 prepare/hedge/defend 的原因。

第一版规则方向：

```text
prepare =
  p60d high or rising plateau
  AND macro/regime fragility not low
  AND at least one market trigger confirms
  AND not catalog cooldown / current-stress pending

hedge =
  p20d high or p60d plateau with trigger deterioration
  AND volatility / credit / liquidity confirmation

defend =
  p5d or p20d acute confirmation
  OR crisis window already active
```

这不是放弃模型，而是把当前已经有效的 probability signal 放到更稳的决策层里使用。

### Layer 6: Independent Action Head

只在以下条件成立后恢复：

1. lead-time gate 证明 `-60~-30` 或 `-90~-60` 有可用 plateau；
2. high-score no_scenario 已完成 adjudication；
3. near-miss 标签来自人工裁决或 catalog 规则，不来自模型自证；
4. scenario-hit spec 达标；
5. action head 在 release review 中不再 `advance=0 / missed=100%`。

否则继续 research-only。

## 5. 后续执行顺序

### P0: 拆分当前大分支

不要把当前 dirty branch 整体合并到 `main`。先拆：

1. PR1：guardrail / release review / diagnostics，无争议工程改进；
2. PR2：runtime fused actionability threshold 修复；
3. PR3：lead-time / high-score / adjudicated prepare eval 研究脚本；
4. research artifacts 不进入 production bundle。

### P1: 完成 AI first-pass 裁决

在没有人工 reviewer 的项目里，先按
[AI First-Pass Adjudication Protocol](ai-adjudication-protocol.md)
生成独立 `ai_proposed_class` 证据工件；它不直接覆盖
`adjudicated_class`，也不进入训练或 runtime。只有满足协议中的高置信
promotion gate，才可生成单独的 `ai_v1_promoted` 评估工件。

当前真正瓶颈是：

```text
artifacts/research/leadtime-audit/adjudication/*-manual-review.csv
```

原始 review CSV 继续保持 `adjudicated_class` 为空。AI 先填写独立 proposal
工件；只有通过高置信 promotion gate 的建议，才写入单独的
`ai_v1_promoted` CSV，并标记 `adjudication_actor=ai_v1`。原始 CSV 不覆盖。

优先裁决：

1. `2018-02-05 ~ 2018-02-11`
2. `2023-10-03`
3. `2023-10-13 ~ 2023-10-30`
4. `2024-08-05 ~ 2024-08-08`
5. `2024-09-03 ~ 2024-09-09`
6. `2024-09-18`
7. `2025-04-09`
8. `2025-04-16 ~ 2025-04-23`

### P2: 定义 `formal_label_v2_action_policy`

不要直接覆盖 v1。新增 v2：

- near-miss positive；
- protected context positive；
- post-crisis cooldown exclusion；
- current stress watch；
- true false positive；
- scenario-level hit spec。

v2 的第一目标是评价语义清楚，不是先喂给训练。

### P3: Macro Fragility Prior v2

独立推进，不依赖 action head 是否恢复。

当前证据：

```powershell
just formal-macro-prior-audit artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260704T155523.json artifacts/research/leadtime-audit/slices/us_formal_family_hybrid_20260704T155523-1990-01-01-2026-07-02-formal-probability-slice.csv
```

输出：

- decision: `macro_prior_v2_required_before_more_action_head_training`
- growth/cycle: `present_shapes=level`, missing `real_gdp_growth_change_2y`、`real_gdp_growth_deceleration_2y`、`unemployment_change_12m`、`unemployment_acceleration_6m`、`recession_duration`
- fiscal/debt: `present_shapes=level`, missing `debt_gdp_change_5y`、`debt_gdp_change_8y`、`deficit_gdp_impulse_3y`、`deficit_gdp_rolling_sum_5y`
- household balance sheet: `present_shapes=level`, missing `debt_service_change_3y`、`debt_service_percentile_10y`
- curve/credit conditions: 已有 level / 20d change / tail，但 missing `curve_10y2y_inversion_duration`、`curve_10y2y_inversion_depth_integral`、`credit-spread / NFCI / STLFSI percentile`

结论：当前 bundle 已经含有宏观财政慢变量，但主要是 level 形态；这不足以表达“多年杠杆累积 + 增长减速 + 信贷条件恶化”的 prior。继续训练 independent action head 前，必须先补 macro prior v2 的 derivative / integral / percentile 覆盖。

实现状态：

- `crates/domain/src/formal_feature.rs` 已支持 macro prior v2 的最小 transform：
  - `DifferenceFromTail`
  - `DropFromTail`
  - `DifferenceAcceleration`
  - `RollingSumFromTail`
  - `PercentileRank`
  - `Consecutive*Duration`
  - `ConsecutiveBelowThresholdDepthIntegral`
- `FORMAL_PROBABILITY_BUNDLE_FEATURES` 已注册第一批 macro prior v2 特征：
  - GDP growth change / deceleration
  - unemployment change / acceleration
  - recession duration
  - debt/GDP 5y and 8y change
  - deficit impulse and rolling sum
  - household debt-service change and percentile
  - curve inversion duration and depth integral
  - credit / NFCI / STLFSI percentiles
- `family_proxy__macro_fiscal_fragility` 已优先利用 derivative / integral / percentile 信号，level 作为 fallback。
- actionability feature gate 已继续排除这些慢变量，避免把 macro prior v2 误塞回 independent action head。

注意：`us_formal_family_hybrid_20260704T155523` 是旧 bundle。上述代码支持不会改变既有 artifact；必须重建 feature snapshots / formal dataset 并重训 bundle 后，`formal-macro-prior-audit` 才能验证新候选是否实际覆盖这些特征。

2026-07-06 smoke 结果：

- 命令：
  - `cargo run -p fc-worker -- research feature build --market-scope financial_system --from 2020-01-01 --to 2021-12-31 --feature-set-version feature_formal_v1_main_20260706_macroprior_v2 --force-rebuild`
  - `cargo run -p fc-worker -- research feature list --market-scope financial_system --feature-set-version feature_formal_v1_main_20260706_macroprior_v2 --from 2020-01-01 --to 2021-12-31 --limit 5`
- 结果：`731` 条 feature snapshots，`ready=731`，`blocked=0`；修复并重跑后 SQLite 侧显示 `feature_count=41`、`coverage=1.000`、`core=1.000`、`trigger=1.000`、`external=1.000`。
- 字段级覆盖：第一批 macro prior v2 核心字段在该窗口均为 `731/731`，包括 unemployment change / acceleration、GDP change / deceleration、recession duration、debt / deficit derivative、household debt-service percentile、curve inversion duration / depth integral、BAA / NFCI / STLFSI percentile。
- 过程中发现并修复了一个频率假设错误：NFCI / STLFSI 是 weekly series，`10y percentile` 的 lookback 不能按日频 `2520` 处理，已改为 `520`，并增加测试锁定日频 / 周频 / 季频 percentile lookback。

2026-07-06 early-history chunk 结果：

- 命令：`cargo run -p fc-worker -- research feature build --market-scope financial_system --from 1990-01-01 --to 1999-12-31 --feature-set-version feature_formal_v1_main_20260706_macroprior_v2 --force-rebuild`
- 结果：`3652` 条 feature snapshots，`ready=3651`，`blocked=1`。唯一 blocked row 是 `1990-01-01`，coverage 为 `0.866`，但主核心 level 不全，因此按 visibility/core gate 被正确排除；`1990-01-02` 起为 ready。
- ready rows 的 `feature_count` 范围为 `20..37`，`coverage` 范围为 `0.885..1.000`。这说明 1990s 早期不是全字段可用，但能作为历史训练段进入数据集，且历史边界没有导致大面积 dropped rows。
- 字段级覆盖揭示第二个频率假设错误：`us_federal_deficit_gdp` 是 annual series，`deficit impulse 3y` / `rolling sum 5y` 不能按 quarterly `12/20` lookback 处理，已改为 `3/5`，并增加测试锁定 annual fiscal lookback。
- 修复后，1990-1999 中 `deficit impulse 3y=2286/3652`、`deficit rolling sum 5y=1921/3652`；first available 分别为 `1993-09-28` 和 `1994-09-28`，符合 annual observation 加 PIT 可见性延迟。
- 仍为 `0/3652` 的字段是 `household debt-service change / percentile` 和 `STLFSI percentile`。这是预期历史边界：本地 household debt-service 从 `2005-01-01` 开始，STLFSI 从 `1993-12-31` 开始且 10y weekly percentile 要约 `520` 条观测，1990s 不应强行填补。

2026-07-06 chunked history rebuild 结果：

- `2000-01-01..2009-12-31`：`3653` 条 feature snapshots，`ready=3653`，`blocked=0`，`feature_count=37..40`，`coverage=1.000`。STLFSI percentile 从 `2003-12-15` 开始可用；household debt-service change 从 `2008-02-15` 开始可用；household 10y percentile 在该 decade 尚未成熟。
- `2010-01-01..2019-12-31`：`3652` 条 feature snapshots，`ready=3652`，`blocked=0`，`feature_count=40..41`，`coverage=1.000`。household debt-service 10y percentile 从 `2014-11-15` 开始可用；从该日开始，第一批 `16` 个 macro prior v2 核心字段全部齐全。
- `2022-01-01..2026-07-02`：`1644` 条 feature snapshots，`ready=1644`，`blocked=0`，`feature_count=41`，`coverage=1.000`。
- 当前已落库的 macro prior v2 snapshots 覆盖 `1990-01-01..2026-07-02` 共 `13332` 条，其中 `ready=13331`、`blocked=1`。ready 区间为 `1990-01-02..2026-07-02`，`feature_count=20..41`，`coverage=0.885..1.000`。
- 全区间字段覆盖符合历史数据边界：unemployment derivative、curve inversion duration / integral 全区间可用；GDP / debt / deficit / credit percentile 按各自 lookback 成熟；household 10y percentile 只在 `2014-11-15` 后完整可用。

2026-07-06 dataset / training gate 结果：

- dataset：`formal_v1_macroprior_v2_main:20260706_macroprior_v2`
- 构建命令：`cargo run -p fc-worker -- research dataset build-main --market-scope financial_system --from 1990-01-01 --to 2026-07-02 --feature-set-version feature_formal_v1_main_20260706_macroprior_v2 --dataset-id formal_v1_macroprior_v2_main --dataset-version 20260706_macroprior_v2`
- 结果：`13328` rows，range `1990-01-02..2026-07-02`，splits `train=7161`、`calibration=3858`、`evaluation=2309`，summary recommendation 为“样本量、split 和覆盖率已具备基础研究条件，可以进入正式训练与 release review”。
- 训练 dry-run：`family_hybrid_v1` 可加载该 dataset；训练视图为 `train=7269`、`calibration=4115`、`evaluation=1944`，其中包含 `protected_topology_repair train=108 calibration=257`。
- 实际候选训练产物：
  - release id: `us_formal_family_hybrid_20260705T183517`
  - bundle: `artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260705T183517.json`
  - manifest: `artifacts/research/model-releases/generated/us_formal_family_hybrid_20260705T183517.json`
  - evaluation: `artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260705T183517-evaluation.json`
- actionability head 仍被省略：trainability diagnostics 在 prepare / hedge / defend 上仍显示 independent eligible episodes / scenario diversity 不足；这支持继续走 rule action policy，不支持恢复 independent action head。
- macro prior audit：`decision=macro_prior_shape_coverage_sufficient_for_next_gate`，growth/cycle、fiscal/debt、household、curve/credit desired shape 均已覆盖。

2026-07-06 lead-time gate 结果：

- slice：`artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T183517-1990-01-02-2026-07-02-formal-probability-slice.csv`
- lead-time decision：`no_go_current_feature_space_pre60_signal_weak`
- bucket p95：`-120~-90=0.1421`、`-90~-60=0.1561`、`-60~-30=0.1711`、`-30~-14=0.1704`、`-14~0=0.1713`。与旧候选相比，这不是可用 plateau，而是整体分数被压低。
- top-k：top 500 中 `no_scenario=338/500=67.6%`，`scenario_after_30=89/500=17.8%`，`-60~-30=30/500=6.0%`，且 pre-0 命中主要集中在 `us_regional_banks_2023` 一个场景。
- threshold：`0.2` 以上只剩 `29` rows 且没有 pre-0 bucket hits；`0.3` 以上为 `0` rows。`0.90` high-score adjudication 为 `0` rows 不是“误报清零”，而是该候选没有形成高分行动尾部。
- 结论：macro prior v2 解决了特征形态覆盖问题，但没有让 `60d` 危机概率形成可直接支持 independent action head 的提前信号。下一步应停止“继续训练动作头”的路线，把 probability model 作为输入，转向 `macro/regime fragility gate + rule action policy`。

2026-07-06 rule action policy v1 离线扫描：

- 脚本：`scripts/formal-rule-action-policy-eval.mjs`
- 命令：`just formal-rule-action-policy-eval artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T183517-1990-01-02-2026-07-02-formal-probability-slice.csv`
- 输入：`final_p_60d` + `base_contributions_60d_json` 中的 raw feature values。该脚本只做离线 audit，不写标签、不训练、不激活 runtime。
- 扫描网格：`720` 个 prepare policy 候选，组合 probability threshold、macro/systemic/banking fragility proxy、credit percentile gate、trigger gate。
- 最佳覆盖候选：`p0p03_f0p1_c40_t0p25`，`selected=8547`，`actionable_scenarios=8`，main/candidate actionable scenarios=`4`，但 `no_scenario_share=78.88%`，最长 no-scenario episode 为 `1303` 天。
- 最低 no-scenario share 的非空候选：`p0p03_f0p1_c80_t0p45`，`selected=3320`，`no_scenario_share=67.35%`，只命中 `2` 个 actionable scenarios，最长 no-scenario episode 为 `712` 天。
- 没有任何候选同时满足 `actionable_scenario_hit_count >= 4` 且 `no_scenario_share <= 60%`。
- 结论：简单 rule gate 可以覆盖历史危机场景，但只能靠非常宽的持续 selected 区间实现，误报 episode 过长，不能直接进入 runtime。下一步的 rule policy 必须先做 episodeization / cooldown / current-stress suppression / near-miss adjudication，而不是只调 probability 或 fragility 阈值。

2026-07-06 rule action policy v1 + episode/suppression 扫描：

- 脚本已升级：先逐日 selected，再做 catalog context、episodeization、current-stress / cooldown suppression，以及 outside-catalog long no-scenario episode suppression。
- 默认 suppression 参数：
  - `episode_gap_days=3`
  - `cooldown_days=90`
  - `max_no_scenario_episode_days=60`
- 当前最佳候选：`p0p05_f0p05_c40_t0p35`
  - raw selected: `7981`
  - post-suppression selected: `731`
  - post-suppression no_scenario_share: `17.24%`
  - post-suppression actionable scenarios: `8`
  - post-suppression main/candidate actionable scenarios: `4`
  - post-suppression longest no-scenario episode: `42` 天
  - suppressed total: `7250`，其中 current/cooldown=`3489`，long no-scenario=`3761`
- 命中场景：
  - `us_early_90s_banking_stress`: first actionable `1990-07-03`，lead `90d`
  - `us_bond_massacre_1994`: `1993-10-01`，lead `126d`
  - `us_dotcom_unwind_2000`: `1999-02-05`，lead `399d`
  - `us_gfc_2008`: `2007-02-28`，lead `154d`
  - `us_funding_stress_2011`: `2011-01-01`，lead `209d`
  - `us_covid_liquidity_2020`: `2020-01-01`，lead `54d`
  - `us_rate_shock_2022`: `2021-11-22`，lead `42d`
  - `us_regional_banks_2023`: `2023-01-07`，lead `60d`
- 解释：这说明“规则层”不是死路；真正有价值的是 episode lifecycle，而不是逐日阈值。但当前 suppression 仍是离线 audit：catalog current/cooldown 依赖已知场景窗口，long episode suppression 也必须转写成前向 max-duration / hysteresis 规则后才能进入 runtime。
- 下一步 gate：把离线 suppression 改写成不依赖未来信息的 runtime-candidate policy：
  - episode starts only when probability/fragility/trigger gate 同时满足；
  - outside-catalog prepare episode 超过 `60d` 仍无升级确认则降级或进入 watch-only；
  - crisis/current-stress 阶段不再产生新的 prepare，只允许 hedge/defend 或 cooldown；
  - protected / near-miss 需要 catalog 或人工裁决，不由模型自证。

2026-07-06 rule action policy v1 前向 online simulation：

- 脚本已继续升级为 forward-only lifecycle simulation：只允许使用当前和过去状态，使用 max-duration、cooldown、current-stress p20 stop，而不使用 catalog current/cooldown 或事后 long episode suppression。
- 2026-07-06 追加诊断输出：
  - `...-rule-action-policy-eval-top-raw-fp-episodes.csv`
  - `...-rule-action-policy-eval-top-post-suppression-fp-episodes.csv`
  - `...-rule-action-policy-eval-top-online-fp-episodes.csv`
  - `...-rule-action-policy-eval-top-online-suppressions.csv`
  - 每个 episode 带出 `max_score`、`max_p20`、`max_fragility`、`max_credit_percentile`、`max_curve_pressure`、`max_trigger`、`max_macro_proxy`、`max_systemic_proxy`、`max_banking_proxy`，便于判断误报来源。
- 最佳覆盖候选：`p0p03_f0p05_c40_t0p25`
  - raw selected: `8552`
  - online selected: `3795`
  - online no_scenario_share: `75.99%`
  - online actionable scenarios: `8`
  - online main/candidate actionable scenarios: `4`
  - online longest no-scenario episode: `60` 天
  - online suppressed total: `4757`，其中 cooldown=`4702`、current_stress=`0`、max_duration=`55`
- 没有任何 online 候选同时满足 `online_actionable_scenario_hit_count >= 4` 且 `online_no_scenario_share <= 60%`。
- online FP episode 诊断：
  - top online FP episode 按 decade 聚合：1990s `28` 段 / `985` 天，2000s `21` 段 / `1062` 天，2010s `26` 段 / `565` 天，2020s `8` 段 / `292` 天。
  - suppression events 只有 `max_duration=55` 和 `cooldown=4702`；`current_stress=0`，说明当前 `p20 >= 0.12` 的 current-stress stop 基本没有发挥作用。
  - 早期误报 episode 的典型形态是：`fragility≈0.0017`、`curve_pressure=0`、`credit_percentile≈42.9`、`score≈0.15`，即低概率阈值 + 低 credit percentile gate 反复打开 prepare，而不是清晰的宏观脆弱性确认。
- 结论：离线 episode/suppression 证明“如果能正确识别 episode lifecycle，规则层有上界空间”；但当前可部署的 forward-only 版本仍是 No-Go。不能把离线 suppression 结果合并进 runtime，也不能把它当作模型有效的证据。
- 下一步设计重点必须从“调阈值”转到“状态机语义”：
  - `watch -> prepare -> stale/watch-only -> cooldown`；
  - prepare 必须有 renewal / escalation confirmation，不能靠低阈值无限延长；
  - current-stress detection 需要来自观测特征，不允许用 scenario catalog；
  - near-miss / protected episode 必须通过人工裁决或可审计 catalog policy 注入。

2026-07-06 lifecycle v2 扫描：

- 脚本新增 forward-only lifecycle v2 评估层，同时保留 online v1 指标。
- v2 状态机：
  - entry：沿用 probability / fragility / credit / trigger gate；
  - prepare：默认运行 `30d` 后必须通过 renewal confirmation；
  - renewal confirmation：更高的 score、fragility、credit percentile、curve pressure 或 trigger；
  - no renewal：进入 stale/watch-only，再进入 cooldown；
  - max-duration / current-stress 继续作为硬 stop。
- 默认 v2 参数结果：
  - top policy：`p0p14_f0p005_c40_t0p15`
  - online v1：`selected=2541/5526`，`actionable_scenarios=6`，`no_scenario_share=80.68%`
  - lifecycle v2：`selected=1796/5526`，`actionable_scenarios=6`，`main/candidate actionable=3`，`no_scenario_share=79.73%`
  - v2 stops：`total=3730`，其中 cooldown=`3174`、current_stress=`1`、max_duration=`18`、stale=`520`、no_renewal=`17`
  - no candidate 满足 `lifecycle_v2_actionable_scenario_hit_count >= 4` 且 `lifecycle_v2_no_scenario_share <= 60%`
- 严格 renewal 对照：
  - 参数：`renewal_min_score=0.2`、`renewal_min_fragility=0.1`、`renewal_min_credit_percentile=80`、`renewal_min_trigger=0.65`
  - top policy 仍为：`p0p14_f0p005_c40_t0p15`
  - lifecycle v2：`selected=1699/5526`，`actionable_scenarios=6`，`main/candidate actionable=3`，`no_scenario_share=78.58%`
  - v2 stops：`total=3827`，其中 cooldown=`3168`、current_stress=`1`、max_duration=`14`、stale=`624`、no_renewal=`20`
  - lowest-noise nonempty candidates 仍只有 `2` 个 actionable scenarios，`no_scenario_share≈72.47%`
- 诊断结论：
  - lifecycle v2 能缩短 episode，但不能显著提升命中纯度；
  - 当前 entry gate 太宽，很多 no-scenario row 在进入 prepare 的第一天就已经是低质信号；
  - 单靠 prepare 续期 / cooldown 无法把 no-scenario share 从 `~78-80%` 压到可用区间；
  - 下一步必须优先解决 entry quality：用更强的 fragility confirmation、near-miss/protected catalog、或新的 regime/event features 过滤低质 entry，而不是继续调 renewal。

2026-07-06 entry quality 分层扫描：

- 脚本新增 `entry_mode` 网格：
  - `broad`
  - `hard_trigger`
  - `fragility_confirmed`
  - `macro_or_banking_confirmed`
  - `credit_and_trigger`
  - `fragility_and_trigger`
- 脚本新增正式汇总产物：
  - `artifacts/research/rule-action-policy/us_formal_family_hybrid_20260705T183517-1990-01-02-2026-07-02-formal-probability-slice-rule-action-policy-eval-entry-mode-summary.csv`
  - 每个 mode 输出 `pass_hit4_share60_count`、best-hit 候选、lowest-noise 候选、以及 hit>=4 中最低噪声候选，避免后续只依赖临时控制台聚合。
- 扫描规模从 `720` 个 policy 扩展到 `4320` 个 policy；仍只做离线审计，不写标签、不训练、不激活 runtime。
- 全局结果：没有任何候选满足 `lifecycle_v2_actionable_scenario_hit_count >= 4` 且 `lifecycle_v2_no_scenario_share <= 60%`。
- 按 mode 的最好结果：
  - `broad`：best-hit `6` 个 actionable scenarios，main/candidate=`3`，`no_scenario_share=79.73%`；最低噪声候选只命中 `2` 个场景，`no_scenario_share=70.91%`。
  - `credit_and_trigger`：best-hit `6` 个 actionable scenarios，main/candidate=`2`，`no_scenario_share=81.49%`；在 hit `>=4` 的候选里最低约 `70.25%`，仍高于门槛。
  - `hard_trigger`：best-hit `5` 个 actionable scenarios，main/candidate=`2`，`no_scenario_share=80.51%`。
  - `fragility_confirmed`：best-hit `2` 个 actionable scenarios，main/candidate=`2`，`no_scenario_share=76.82%`。
  - `macro_or_banking_confirmed`：best-hit 只有 `1` 个 actionable scenario，`no_scenario_share=79.18%`。
  - `fragility_and_trigger`：低噪声可以做到 `no_scenario_share=5.26%`，但只能命中 `2` 个 main scenarios，selected 仅 `19` 天。
- 解释：
  - `credit_and_trigger` 是当前已有特征里最接近可用 tradeoff 的 entry mode，但仍不能把误报压到可接受范围。
  - 真正强的 fragility confirmation 会立即丢失大部分历史场景，说明现有 `macro/systemic/banking` proxy 的召回不足。
  - `hard_trigger` 不能解决 purity，说明 trigger 本身在 no-scenario 中也频繁出现。
  - 这进一步支持 No-Go：当前特征空间内，纯规则 entry gate 没有找到可部署 prepare 策略。
- 下一步不应继续微调 entry mode，而应补一层信息：
  - 人工 near-miss / protected-window 裁决，把“当时 prepare 是合理的”从真 FP 中分开；
  - 新增或重构 entry features，尤其是 funding/liquidity event、credit acceleration、banking stress breadth、policy shock regime；
  - 或退回产品架构，把 prepare 降级为 watch-level posture，只在人工/catolog确认或强 event trigger 下升级为 action。

2026-07-06 entry feature gap audit：

- 新增脚本：`scripts/formal-entry-feature-gap-audit.mjs`
- 新增命令：

```powershell
just formal-entry-feature-gap-audit artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T183517-1990-01-02-2026-07-02-formal-probability-slice.csv
```

- 输出：
  - `artifacts/research/entry-feature-gap/us_formal_family_hybrid_20260705T183517-1990-01-02-2026-07-02-formal-probability-slice-entry-feature-gap-audit.json`
  - `artifacts/research/entry-feature-gap/us_formal_family_hybrid_20260705T183517-1990-01-02-2026-07-02-formal-probability-slice-entry-feature-gap-features.csv`
  - `artifacts/research/entry-feature-gap/us_formal_family_hybrid_20260705T183517-1990-01-02-2026-07-02-formal-probability-slice-entry-feature-gap-families.csv`
- 审计口径：使用 rule eval JSON 的 top policy `p0p14_f0p005_c40_t0p15_broad`，比较 `-120..-30d` actionable pre-crisis entry rows 与 no-scenario entry rows 的 raw/contribution feature 分布。
- row counts：
  - total rows: `13328`
  - entry selected: `5526`
  - actionable entry: `127`
  - main/candidate actionable entry: `43`
  - no-scenario entry: `4739`
- 关键 feature family 分离度，按 standardized gap 后：
  - `fiscal_debt` 最强，mean abs gap score `1.036`。actionable entry 的 debt/GDP level、5y/8y change 明显更高，deficit rolling sum 更负。
  - `credit` 次强，mean abs gap score `0.618`。但方向混合：household debt-service 更像正向脆弱性；BAA spread percentile 和 BAA/VIX interaction 在 no-scenario entry 里更高，解释了 credit gate 的误报。
  - `funding_liquidity` 中 `STLFSI percentile` 对 actionable 更高，但 `NFCI` / STLFSI level 在 no-scenario 里也不低，不能单独作为 prepare entry。
  - `market_vol` 和 trigger 相关特征在 no-scenario entry 中更高，说明 hard trigger/VIX 会放大误报，不是解决方案。
  - `banking` 当前只有 `family_proxy__banking_pre_event`，standardized gap 约 `0.123`，几乎没有承担 entry 分离任务。
- 解释：
  - 现有 entry 信息的主分离来自慢变量 fiscal/debt 和 household balance sheet；它们适合作为 fragility prior，不适合作为即时 action trigger。
  - 真正缺的是“银行/融资压力是否扩散成事件”的 breadth / acceleration 信息。当前 banking proxy 太弱，funding/liquidity proxy 又容易被 no-scenario stress 污染。
  - 这支持下一步优先补 `banking stress breadth`、`funding/liquidity acceleration/event`、`credit spread acceleration relative to fiscal fragility`，而不是继续提高 BAA/VIX/trigger 阈值。

2026-07-06 entry feature roadmap audit：

- 新增脚本：`scripts/formal-entry-feature-roadmap-audit.mjs`
- 新增命令：

```powershell
just formal-entry-feature-roadmap-audit artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260705T183517.json
```

- 输出：
  - `artifacts/research/entry-feature-roadmap/us_formal_family_hybrid_20260705T183517-entry-feature-roadmap-audit.json`
  - `artifacts/research/entry-feature-roadmap/us_formal_family_hybrid_20260705T183517-entry-feature-roadmap-audit.csv`
- 审计结论：
  - `derivable_from_current_bundle=3`
  - `source_seeded_feature_missing=3`
  - `source_seeded_feature_missing_coverage_guard_required=2`
  - `source_seeded_feature_missing_research_only=3`
- P0 最短路径：
  - `us_baa_10y_spread_acceleration_20d`：可从当前 `us_baa_10y_spread_change_20d` 或 BAA 原始序列派生，目标是把“水平高但不在恶化”的 no-scenario 与“正在恶化”的 entry 分开。
  - `interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y`：可从当前 bundle 派生；这是最贴合 entry gap 结论的候选，因为 fiscal/debt 能区分背景脆弱性，而 credit acceleration 负责时间触发。
  - `us_sofr_effr_spread_level` / `us_sofr_effr_spread_change_20d`：在 `20260705T183517` 旧 bundle 视角下尚未接入；后续 `20260705T205931` 已接入并在 9.10 重新审计。
- P1 / research：
  - `us_stlfsi_percentile_10y_x_fiscal_debt_fragility` 可从当前 bundle 派生，但应作为 context，不应单独触发 prepare。
  - HY OAS 系列已 seed，但公开免费历史覆盖可能短，必须加 coverage guard，先用于 review/recent-only。
  - GDELT banking breadth 已有 prototype source，但只能用于 near-miss/adjudication support；不能直接进正式 action trigger。
- 下一步实现建议：
  1. 先做可从当前 bundle/observations 派生的 `BAA acceleration + fiscal interaction`，用同一套 lead-time / lifecycle / entry-mode gate 重跑。
  2. 如果仍 No-Go，再接 `SOFR-EFFR spread` formal feature spec，单独看 2019+ / 2020+ 是否提供 event timing。（已在后续 `20260705T205931` 候选完成，见 9.10。）
  3. GDELT/banking breadth 先只进入人工裁决包，不进入正式 bundle。

2026-07-06 BAA acceleration P0 实现状态：

- 已新增 formal observation feature：
  - `us_baa_10y_spread_acceleration_20d`
  - transform：`DifferenceAcceleration { lookback: 20 }`
  - source indicator：`us_credit_baa_10y_spread`
- 已新增 derived interaction feature：
  - `interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y`
  - 用途：把短期信用利差恶化放在多年 fiscal/debt fragility 背景下确认 entry。
- 当前 generated bundle `us_formal_family_hybrid_20260705T183517` 尚未重建，所以 roadmap audit 显示：
  - `source_registered_not_in_artifact=2`
  - 这不是缺失，而是代码已注册、旧 artifact 未包含。
- smoke：
  - `cargo test -p fc-domain formal_observation -- --nocapture`：通过
  - `cargo test -p fc-domain probability_bundle -- --nocapture`：通过
  - `cargo test -p fc-worker tests::quality::actionability::actionability_feature_gate_keeps_fast_triggers_out_of_slow_structural_context -- --nocapture`：通过
  - `cargo run -p fc-worker -- research feature build --market-scope financial_system --from 2020-01-01 --to 2020-03-31 --feature-set-version feature_formal_v1_main_20260706_macroprior_v2 --force-rebuild`：`91` snapshots，`ready=91`，`blocked=0`
  - feature list sample 显示 `features=42`，较 macro prior v2 的 `41` 增加 `1` 个 raw formal feature。
- 下一步 gate：
  - 用这个 feature-set 重建全历史 snapshots / formal dataset；
  - 训练新的 review-only probability bundle；
  - 重跑 lead-time curve、rule action policy、entry feature gap audit；
  - 只有 entry-mode / lifecycle 指标显著改善，才考虑继续接 `SOFR-EFFR spread`。

2026-07-06 BAA acceleration 全历史 gate 结果：

- 新 feature-set / dataset：
  - feature-set：`feature_formal_v1_main_20260706_entry_accel_v1`
  - dataset：`formal_v1_entry_accel_v1_main:20260706_entry_accel_v1`
  - dataset rows：`13328`，range `1990-01-02..2026-07-02`，splits `train=7161`、`calibration=3858`、`evaluation=2309`
  - 2020/2026 snapshots 显示 `features=42`，说明 `us_baa_10y_spread_acceleration_20d` 已进入 raw formal snapshot。
- review-only candidate：
  - release id：`us_formal_family_hybrid_20260705T201022`
  - bundle：`artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260705T201022.json`
  - manifest：`artifacts/research/model-releases/generated/us_formal_family_hybrid_20260705T201022.json`
  - probability slice：`artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T201022-1990-01-01-2026-07-02-formal-probability-slice.csv`
  - actionability head 仍被省略；prepare / hedge / defend trainability diagnostics 仍显示 independent eligible episodes 和 scenario diversity 不足。
- lead-time gate：
  - decision：`no_go_current_feature_space_pre60_signal_weak`
  - bucket p95：`-120~-90=0.1494`、`-90~-60=0.1541`、`-60~-30=0.1713`、`-30~-14=0.1705`、`-14~0=0.1715`
  - top 500：`no_scenario=332/500=66.4%`，`scenario_after_30=95/500=19.0%`，`-60~-30=30/500=6.0%`，pre-0 top-k 命中仍主要集中在 `us_regional_banks_2023`
  - threshold：`0.2` 只选中 `30` rows 且没有 pre-0 bucket hits；`0.3+` 选中 `0` rows
- rule action policy gate：
  - decision：`rule_policy_no_go`
  - top online policy：`p0p03_f0p05_c40_t0p15_broad`
  - online：`selected=3912/8852`，`actionable_scenarios=8`，`no_scenario_share=74.97%`
  - lifecycle v2：`selected=3366/8852`，`actionable_scenarios=6`，`no_scenario_share=77.54%`
  - 没有 entry mode 满足 `hit>=4 && no_scenario_share<=60%`
- entry feature gap：
  - top policy entry rows：`8852`，其中 actionable=`354`，main actionable=`100`，no-scenario=`6909`
  - `us_baa_10y_spread_acceleration_20d` standardized gap 约 `-0.024`，直接分离度接近 0
  - `interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y` standardized gap 约 `0.136`，方向正确但强度不足
  - BAA level / percentile / VIX interaction 仍在 no-scenario entry 中更高，说明信用利差水平类 trigger 继续放大误报
- roadmap audit：
  - `us_baa_10y_spread_acceleration_20d` 和 fiscal interaction 均已是 `already_in_bundle`
  - 下一批 P0 仍是 `us_sofr_effr_spread_level` / `us_sofr_effr_spread_change_20d`，但必须按短历史 recent-slice gate 单独验证
- 结论：
  - BAA acceleration P0 路径没有解决 entry timing，也没有改善 pre-60 lead-time purity。
  - 不应继续围绕 BAA acceleration 调阈值或重训 action head。
  - 下一步应转向 `SOFR-EFFR funding event feature`、near-miss/protected-window 裁决，以及更严格的 forward-only policy spec。

2026-07-06 SOFR-EFFR funding event 全历史 gate 结果：

- 代码实现：
  - 新增 formal raw features：`us_sofr_effr_spread_level`、`us_sofr_effr_spread_change_20d`
  - 新增 cross-indicator transforms：`SpreadLatest`、`SpreadDifferenceFromTail`
  - spread 计算口径：同一 `as_of_date` 对齐 `us_liquidity_sofr - us_liquidity_effr`
  - 修复 runtime feature map：`build_formal_observation_feature_map` 现在先构造 PIT 可见观测集合，再调用通用 formal feature resolver；否则 cross-indicator transform 会在 snapshot builder 中被跳过
- smoke / availability：
  - 2020Q1 smoke：`91` snapshots，`ready=91`，`blocked=0`
  - runtime 修复前 2020 snapshot 仍是 `features=42`；修复后为 `features=44`
  - 2018+ build：`3105` snapshots，`ready=3105`，`blocked=0`
  - 2018 初期仍为 `features=42`，2020/2026 为 `features=44`，符合 SOFR 短历史和 20d lookback 预期
- recent-only dataset 诊断：
  - dataset：`formal_v1_sofr_effr_recent:20260706_sofr_effr_v1`
  - rows：`3105`，split `train=1863`、`calibration=621`、`evaluation=621`
  - 训练失败：evaluation split 没有 `5d forward_crisis` 正样本
  - 结论：2018+ recent-only 可以做 feature availability / local slice audit，不能作为训练或泛化验证集
- full-history candidate：
  - feature-set：`feature_formal_v1_main_20260706_sofr_effr_full_v1`
  - dataset：`formal_v1_sofr_effr_full:20260706_sofr_effr_full_v1`
  - rows：`13328`，range `1990-01-02..2026-07-02`
  - review-only release：`us_formal_family_hybrid_20260705T205931`
  - probability slice：`artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice.csv`
  - actionability head 仍被省略；trainability blockers 未改善
- lead-time gate：
  - decision：`no_go_current_feature_space_pre60_signal_weak`
  - bucket p95：`-120~-90=0.1592`、`-90~-60=0.1573`、`-60~-30=0.1792`、`-30~-14=0.1785`、`-14~0=0.1794`
  - top 50：`no_scenario=47/50=94.0%`
  - top 500：`no_scenario=315/500=63.0%`，`scenario_after_30=112/500=22.4%`，`-60~-30=30/500=6.0%`
  - 解释：top 500 no-scenario share 较 BAA candidate 略降，但 top 50 更差；这不是可部署 plateau
- rule action policy gate：
  - decision：`rule_policy_no_go`
  - top online policy：`p0p03_f0p05_c40_t0p15_broad`
  - online：`selected=4046/9107`，`actionable_scenarios=7`，`no_scenario_share=76.37%`
  - lifecycle v2：`selected=3447/9107`，`actionable_scenarios=6`，`no_scenario_share=75.17%`
  - 仍没有 entry mode 满足 `hit>=4 && no_scenario_share<=60%`
- entry feature gap：
  - top policy entry rows：`9107`，其中 actionable=`439`，main actionable=`184`，no-scenario=`6918`
  - `us_sofr_effr_spread_level` standardized gap 约 `-0.179`，方向不支持 actionable entry
  - `us_sofr_effr_spread_change_20d` standardized gap 约 `0.044`，方向正确但强度太弱
  - funding/liquidity family mean abs gap 约 `0.177`，没有承担 entry 分离任务
- roadmap audit：
  - `already_in_bundle=4`，包括 BAA acceleration、BAA acceleration x debt、SOFR-EFFR level、SOFR-EFFR change
  - P0 feature 短路径已经基本用尽；剩余 P0/P1 主要是 research-only banking breadth 或需要 coverage guard 的 HY OAS
- 结论：
  - SOFR-EFFR spread 解决了“feature 可实现/可生成”的问题，但没有解决 prepare entry purity。
  - 当前问题进一步收敛到：已有公开宏观/市场日频特征无法提供足够干净的 pre-60 action entry 信息。
  - 下一步不应继续堆单个 market/funding trigger；应优先做 near-miss/protected-window 裁决和 banking breadth/research evidence pack，用人工裁决区分 true FP 与合理 prepare。

2026-07-06 lifecycle-v2 FP episode adjudication gate：

- 背景：
  - 旧 `formal-highscore-adjudication.mjs` 面向单行 high-score no-scenario，默认 `min_score=0.90`。
  - 当前候选最高分不到 `0.3`，且主要问题是长期 episode 质量，不是单行高分尾部。
  - 因此新增 episode 级裁决入口，输入 rule policy 的 `top-lifecycle-v2-fp-episodes.csv`，再回连 probability slice 取 episode peak 和 top contributions。
- 新脚本：
  - `scripts/formal-fp-episode-adjudication.mjs`
  - `just formal-fp-episode-adjudication <episode_csv> <slice_csv>`
  - 只生成 evidence / manual-review，不推断 `adjudicated_class`，不改标签，不写训练数据。
- 最新 SOFR-EFFR candidate 输出：
  - 输入 episode CSV：`artifacts/research/rule-action-policy/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-rule-action-policy-eval-top-lifecycle-v2-fp-episodes.csv`
  - manual-review CSV：`artifacts/research/leadtime-audit/episode-adjudication/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-manual-review.csv`
  - review pack：`artifacts/research/leadtime-audit/episode-adjudication/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-manual-review-review-pack.md`
  - validation：`50` rows，`completed=0`，`pending=50`，`errors=0`，`warnings=0`
- episode routing summary for first `50` lifecycle-v2 FP episodes:
  - `outside_catalog_window / requires_historical_near_miss_review`：`33` episodes，`1461` days，max peak score `0.1762`
  - `overlaps_catalog_crisis_or_cooldown / catalog_current_or_cooldown_review`：`16` episodes，`727` days，max peak score `0.2670`
  - `overlaps_catalog_prewarning / catalog_window_mapping_review`：`1` episode，`13` days，max peak score `0.0806`
- 解释：
  - 这没有推翻 `rule_policy_no_go`，因为 `pending=50`，没有任何 episode 已被人工裁决为 near-miss 或 protected positive。
  - 但它证明当前 FP 统计里混有 catalog-window attribution / current-cooldown context / historical near-miss review 三类问题。
  - 下一步不能把这些 episode 直接当普通负样本，也不能把它们直接当正样本；必须先完成人工裁决，或建立可审计 protected-window catalog policy。

2026-07-06 lifecycle-v2 FP episode evidence pack：

- 新增只读证据包脚本：
  - `scripts/formal-fp-episode-evidence-pack.mjs`
  - `just formal-fp-episode-evidence-pack <manual-review-csv> <slice-csv>`
  - 输入 episode manual-review CSV 与 probability slice，输出 episode evidence CSV / summary CSV / Markdown。
  - 该脚本只读取现有 review target 和 scored slice；保留 `adjudicated_class` 原值，不推断裁决、不写标签、不进入训练。
  - 设计上预留 `--event-csv`，后续 SEC/GDELT event export 可作为辅助 evidence 接入，但默认不会把 prototype event 直接变成 action trigger。
- 最新 SOFR-EFFR candidate 输出：
  - evidence CSV：`artifacts/research/leadtime-audit/episode-evidence/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-evidence-pack.csv`
  - summary CSV：`artifacts/research/leadtime-audit/episode-evidence/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-evidence-summary.csv`
  - Markdown：`artifacts/research/leadtime-audit/episode-evidence/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-evidence-pack.md`
- validation：
  - `50` rows；
  - `empty_adjudicated_class=50`；
  - `non_empty_adjudicated_class=0`。
- evidence summary：
  - `requires_historical_near_miss_review / macro_fragility / no_events`：`25` episodes，max peak score `0.1716`。
  - `requires_historical_near_miss_review / rates_curve / no_events`：`4` episodes，max peak score `0.1762`。
  - `catalog_current_or_cooldown_review` 主要由 `structural_proxy`、`macro_fragility`、`rates_curve` 驱动，共 `14` episodes；另有 `financial_conditions_vol` `1` episode、`credit` `1` episode。
  - 当前 evidence pack 未接入直接 SEC/GDELT event evidence，因此所有行均为 `no_events`。
- 解释：
  - 这进一步支持当前 No-Go：FP episode 的主导解释多来自慢变量 / 曲线 / structural proxy，而不是清晰的 banking/funding event timing。
  - 现有 probability slice 能说明“为什么分数被推高”，但不能证明“当时 prepare 是合理行动”；后者仍需要 near-miss/protected-window 人工裁决或直接事件证据。
  - 下一步应优先导出 SEC/GDELT/banking breadth evidence 到 `--event-csv`，服务人工裁决；不应直接把 event prototype 作为 runtime trigger 或训练标签。

2026-07-06 SEC/GDELT event evidence export：

- 新增只读事件证据导出脚本：
  - `scripts/formal-episode-event-evidence-export.py`
  - `just formal-episode-event-evidence-export <manual-review-csv>`
  - 从本地 SQLite `ts_indicator_observations` / `alerts_events` 读取 SEC/GDELT 事件指标，按 episode evidence window 导出通用 event CSV。
  - 默认事件指标：
    - `us_event_bank_8k_count`
    - `us_event_risk_keyword_count`
    - `us_banking_filing_stress_count`
    - `us_event_official_filing_severity`
    - `global_news_financial_stress_count`
  - 输出 CSV 可通过 `formal-fp-episode-evidence-pack ... <event_csv>` 接回 episode evidence pack。
- 本地 SQLite 覆盖事实：
  - SEC event observations：`52` 天，覆盖 `2026-05-01..2026-06-21`；
  - SEC daily alerts：`4` 条，覆盖 `2026-05-01..2026-05-21`；
  - GDELT observations：`0`。
- 对当前 SOFR-EFFR candidate 的 first-50 manual-review 结果：
  - manual-review window 覆盖 `1990-01-02..2018-02-18`；
  - event export：`windows=50`，`event_rows=0`，`windows_with_events=0`；
  - event CSV：`artifacts/research/leadtime-audit/episode-events/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-event-evidence.csv`
  - event window summary：`artifacts/research/leadtime-audit/episode-events/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-event-window-summary.csv`
- 解释：
  - 事件证据导出链路已经打通，但当前本地事件覆盖不能裁决这批历史 FP episode。
  - 这不是模型改善证据；它是覆盖缺口证据。
  - 下一步有两个可执行方向：要么扩展 SEC/GDELT/banking event 历史覆盖，再回填历史 FP；要么单独生成近年 FP episode review target，用已有 2026 SEC event evidence 测试裁决链路。

2026-07-06 近年窗口裁决链路验证：

- 为 `scripts/formal-fp-episode-adjudication.mjs` 增加日期窗口筛选：
  - `--from-date YYYY-MM-DD`
  - `--to-date YYYY-MM-DD`
  - 默认行为不变；只有显式传入窗口时才筛选与窗口重叠的 FP episode。
- 新增 just 入口：
  - `just formal-fp-episode-adjudication-window <episode_csv> <slice_csv> <from_date> <to_date>`
  - 默认输出到 `artifacts/research/leadtime-audit/episode-adjudication/windowed`，避免覆盖 full first-50 review target。
- 为 event export / evidence pack just 入口增加可选 output dir，windowed 产物分别写入：
  - `artifacts/research/leadtime-audit/episode-events/windowed`
  - `artifacts/research/leadtime-audit/episode-evidence/windowed`
- `2026-05-01..2026-06-21` 窗口结果：
  - lifecycle-v2 FP episode：`1` 段，`2026-05-18..2026-05-21`，`max_score=0.044`。
  - manual-review validation：`rows=1`，`pending=1`，`errors=0`，`warnings=0`。
  - event export 默认过滤 `value=0` 的 observation；`--include-zero-observations` 仅用于覆盖调试。
  - event export：`windows=1`，`event_rows=64`，`windows_with_events=1`，其中 `60` 条非零 SEC observation、`4` 条 SEC alert。
  - evidence summary：`requires_current_stress_or_near_miss_review / credit / has_events`，`episode_count=1`，`max_peak_score=0.044`，nearest scenario=`us_regional_banks_2023`。
  - event indicators：
    - `alert__sec_edgar_daily__risk_watch`：`count=4`，`max=40`，`sum=141`
    - `us_event_official_filing_severity`：`count=22`，`max=40`，`sum=514`
    - `us_event_bank_8k_count`：`count=20`，`max=3`，`sum=30`
    - `us_event_risk_keyword_count`：`count=9`，`max=2`，`sum=11`
    - `us_banking_filing_stress_count`：`count=9`，`max=1`，`sum=9`
- evidence pack 事件明细字段已补充：
  - `event_peak_dates`：按事件峰值列出 top dates，例如 `2026-05-07`、`2026-05-15`、`2026-05-21`。
  - `event_alert_reasons`：带出 SEC alert reason，例如 `2026-05-07` 的 `2 个银行 8-K、1 个压力 filing、2 个风险规则命中`，主要机构 `JPM、AXP、C`。
  - `event_top_days`：按日聚合 rows / max / sum，供人工判断事件密度是否集中在 episode 附近。
- evidence pack 裁决 rubric 已补充：
  - `review_priority` 只决定人工审查顺序，不是 adjudicated class。
  - `adjudication_questions` 带出必须回答的问题，不自动给出结论。
  - 2026 windowed 样本被标为 `P0_event_backed_pending`，问题清单包括：
    - event peak dates 是否领先或重叠 episode，而不是事后才出现；
    - SEC/GDELT event reason 是广泛金融压力，还是常规 filing 活动；
    - 是否应归为 `current_stress_watch` / `protected_context`，而不是 prepare FP；
    - credit/rate 信号是在 entry 恶化，还是只是结构性抬高；
    - 很低的模型分数 `0.044` 是否意味着即使有 event evidence 也只能 watch-only。
- enriched manual-review 输出已补充：
  - evidence pack 现在保留 validator 必需列：`allowed_classes`、`day_count`、`split_names`、`nearest_scenario_training_role`、`peak_top_*_contributions`。
  - 同时额外输出 `*-enriched-manual-review.csv`，可直接作为人工填写和 `formal-adjudication-validate` 的输入。
  - windowed enriched manual-review：
    - CSV：`artifacts/research/leadtime-audit/episode-evidence/windowed/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-enriched-manual-review.csv`
    - validation：`rows=1`，`pending=1`，`errors=0`，`warnings=0`
    - Markdown：`artifacts/research/leadtime-audit/episode-evidence/windowed/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-enriched-review-pack.md`
  - full first-50 enriched manual-review：
    - validation：`rows=50`，`pending=50`，`errors=0`，`warnings=0`
  - `scripts/formal-adjudication-review-pack.mjs` 已兼容 enriched 字段；旧 CSV 没有这些列时仍按原逻辑输出。
- review queue 输出已补充：
  - evidence pack 现在额外输出 `*-review-queue.csv` 和 `*-review-queue.md`。
  - queue 排序规则：pending 优先，然后 `P0 -> P1 -> P2 -> P3`，再按 `event_row_count`、`peak_score`、`peak_date` 排序。
  - windowed queue：
    - `P0_event_backed_pending / pending`：`1` episode，max peak score `0.044`，max event rows `64`。
    - Markdown：`artifacts/research/leadtime-audit/episode-evidence/windowed/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-review-queue.md`
  - full first-50 queue：
    - `P1_catalog_or_cooldown_mapping / pending`：`16` episodes，max peak score `0.267`；
    - `P2_historical_near_miss_review / pending`：`28` episodes，max peak score `0.1762`；
    - `P3_low_score_or_context_review / pending`：`6` episodes，max peak score `0.0917`。
  - queue 是人工审查入口，不是裁决标签；任何 post-adjudication eval 仍必须等待 reviewer 填写 `adjudicated_class` 并通过 validator。
- 一键 review workflow 已补充：
  - `scripts/formal-fp-episode-review-workflow.mjs`
  - `just formal-fp-episode-review-workflow <episode_csv> <slice_csv>`
  - `just formal-fp-episode-review-workflow-window <episode_csv> <slice_csv> <from_date> <to_date>`
  - workflow 顺序：
    1. 生成 episode manual-review；
    2. 从 SQLite 导出 SEC/GDELT event evidence；
    3. 生成 enriched evidence pack / enriched manual-review / review queue；
    4. 运行 `formal-adjudication-validate`；
    5. 渲染 enriched review pack；
    6. 写 `*-review-workflow.json` manifest。
  - 2026 windowed 验证：
    - manifest：`artifacts/research/leadtime-audit/episode-evidence/windowed/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-review-workflow.json`
    - event rows：`64`
    - windows with events：`1`
    - review queue rows：`1`
    - first priority：`P0_event_backed_pending`
    - enriched manual-review pending：`1`
  - full first-50 验证：
    - manifest：`artifacts/research/leadtime-audit/episode-evidence/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-review-workflow.json`
    - event rows：`0`
    - windows with events：`0`
    - review queue rows：`50`
    - enriched manual-review：`rows=50`，`pending=50`，`errors=0`，`warnings=0`
    - queue priority summary：`P1=16`、`P2=28`、`P3=6`
  - workflow 是只读编排；不会推断 `adjudicated_class`，不会写训练标签，也不会激活 runtime trigger。
- 解释：
  - 事件证据链路已经被 2026 窗口样本验证为可用：同一个 evidence pack 能把 full historical first-50 标为 `no_events`，也能把近年窗口标为 `has_events`。
  - 但这仍不是模型 Go 信号，因为该 episode peak score 只有 `0.044`，且 `adjudicated_class` 仍为空。
  - 下一步应把 near-miss/protected-window 人工裁决集中在这类 `has_events` 近年样本上，验证事件证据是否真的能区分 current-stress / near-miss / true FP；在裁决前仍不能把 event evidence 喂回训练或作为 runtime trigger。

输出要求：

- feature list；
- PIT availability；
- derived feature formula；
- release review exposure；
- per-feature contribution explanation。

### P4: Rule Action Policy v1

把 posture 从 disabled action head 中解耦：

- probability plateau；
- macro/regime fragility；
- market trigger confirmation；
- cooldown/current-stress suppression；
- hysteresis / continuity。

### P5: 再评估是否恢复 Action Head

只有 P1-P4 后仍显示 independent action head 有额外收益，才继续训练。否则保留两层架构：

```text
probability model + fragility/regime gate + rule action policy
```

## 6. Go / No-Go 标准

### Go

- `-60~-30` 或 `-90~-60` pre-0 bucket 有稳定高分尾部；
- adjudicated top-k 中 true FP 比例可控；
- scenario-hit spec 达标；
- action policy 的 first actionable date 在至少 `4/6` 场景中提前 `>=30d`；
- longest false-positive episode 不因 near-miss 扩展而失控。

### No-Go

- pre-0 precision 在 adjudication 后仍接近随机；
- majority top-k 是 unresolved current stress；
- action head 仍 `advance=0 / missed=100%`；
- 任何训练方案通过“把 pending/no_scenario 默认当正类”获得改善；
- bundle 中包含 disabled actionability head 并被生产路径读取。

## 7. 当前应合并什么

可以考虑合并：

- release review / guardrail / trainability diagnostics；
- threshold selection 修复；
- lead-time curve 和 adjudication 脚本；
- policy 文档和 post-hoc eval consumer。

不应合并：

- 未通过 gate 的 actionability artifact；
- disabled action head 到正式 bundle；
- 任何把未裁决 near-miss 直接喂回训练的改动；
- 当前整个大分支的未拆分集合。

## 8. 最新顶层设计与优先级

当前应按三层产品化，而不是继续押注一个 end-to-end action head：

```text
Layer A: calibrated crisis probability
Layer B: macro/regime/fragility context gate
Layer C: forward-only episode lifecycle action policy
```

优先级重排：

1. P0：冻结 independent action head 路线。除非 lead-time gate 和人工裁决同时改善，否则不再训练、发布或把 disabled head 放进正式 bundle。
2. P1：把无争议工程改进拆 PR。优先拆 guardrail / release review / threshold 修复 / diagnostics / lead-time scripts，避免研究分支继续膨胀。
3. P2：设计并实现 causal episode lifecycle policy v2。核心不是新模型，而是状态机：watch、prepare、stale、cooldown、current-stress；每个状态都必须有只依赖过去数据的进入、续期、退出条件。
4. P3：做 near-miss / false-positive adjudication。没有裁决前，top-k no_scenario 不能默认负类，也不能默认正类；它只能作为待审样本或 protected window。
5. P4：把 macro prior v2 保留为 context gate 和 probability feature，不直接喂给动作头。重点观察 derivative / integral / percentile 是否稳定影响概率排序，而不是追求单个 level 特征解释。
6. P5：重建 action-policy spec，不再叫传统 validation。以场景级规格为准：至少 `4/6` 主场景提前 `>=30d` 命中，且 online no_scenario share / longest FP episode 有硬上限。
7. P6：只有 P2-P5 通过后，再评估是否需要 supervised action head。更可能的长期形态是“概率模型 + 规则化策略层”，而不是独立动作分类器。

当前判断：训练出“有效危机概率信号”仍有希望；训练出“独立 prepare 动作头”目前没有足够证据。接下来能不能形成可用行动信号，取决于 forward-only lifecycle policy 和 near-miss 裁决，而不是继续堆训练样本或调模型参数。

## 9. Forward-Only Lifecycle Policy v3 可执行规格

v3 的目标不是把逐日概率阈值再调一遍，而是把“是否进入 prepare”改写成可审计的 episode 状态机。任何实现必须满足两个边界：

- 只允许使用当日和历史数据，不允许使用 catalog current/cooldown、未来 crisis window 或事后 long-episode suppression。
- pending/manual-review 样本不能参与训练或胜利统计；near-miss/protected positive 必须来自人工裁决或显式 catalog policy。

### 9.1 状态定义

```text
normal -> watch -> prepare -> stale/current_stress -> cooldown -> normal
```

- `normal`：没有可行动压力，所有 gate 均未持续确认。
- `watch`：危机概率或 fragility 有抬升，但 event / market confirmation 不足，只允许观察，不输出 prepare。
- `prepare`：概率、fragility/regime、trigger confirmation 同时满足，且不在 cooldown。
- `stale`：episode 已持续过久，但 renewal confirmation 不足；停止新增 prepare 天数。
- `current_stress`：市场/事件压力已经进入当前冲击阶段，不再作为提前 prepare 命中统计。
- `cooldown`：episode 结束后的抑制期，避免同一组慢变量反复打开 prepare。

### 9.2 输入层

v3 输入按职责分层，避免把慢变量当即时动作触发：

| 层 | 输入 | 用途 |
| --- | --- | --- |
| Probability | `final_p_60d`、`final_p_20d`、lead-time bucket | 排序和 plateau 判断 |
| Fragility prior | debt/deficit/growth/cycle/household/curve 的 derivative、integral、percentile | 判断宏观脆弱背景 |
| Market trigger | credit spread acceleration、funding stress、vol/FCI deterioration | 判断短期恶化 |
| Event evidence | SEC/banking filing breadth、risk keyword、official severity、GDELT/banking breadth | 支持裁决和可选 confirmation |
| Adjudication | near-miss/protected/current-stress/true-FP 人工裁决 | post-hoc eval 与 protected window |

### 9.3 Entry 规则

`watch` 可以宽，`prepare` 必须窄：

```text
enter_watch if:
  probability_plateau OR fragility_prior_high OR market_trigger_rising

enter_prepare if:
  probability_plateau
  AND fragility_prior_not_low
  AND (market_trigger_confirmed OR event_breadth_confirmed)
  AND not in cooldown
  AND not current_stress
```

硬约束：

- 单独 macro/fiscal level 不能触发 prepare。
- 单独高概率不能触发 prepare，除非存在 fragility 或 trigger confirmation。
- event evidence 先作为 confirmation / adjudication support；在历史覆盖不足前不能作为正式 runtime 主触发。

### 9.4 Renewal / Exit 规则

prepare episode 不能靠同一个低质 entry 长时间延续。续期必须出现至少一个增强信号：

```text
renew_prepare if any:
  final_p_60d makes new episode high
  final_p_20d confirms current deterioration
  credit/funding trigger crosses renewal threshold
  fragility proxy crosses renewal threshold
  event breadth/severity expands
```

退出条件：

```text
exit_prepare if:
  renewal confirmation absent for N days
  OR probability and trigger both fall below exit thresholds
  OR max_prepare_duration reached
  OR current_stress condition starts
```

退出后进入 `cooldown`。cooldown 只能由时间流逝或新的、更强 confirmation 解除，不能由同一慢变量重复解除。

### 9.5 Current-Stress 与 Stale 处理

`current_stress` 是为了避免把“危机已经在发生”误算成提前 prepare：

- `final_p_20d` 或 event severity 明显高于 60d 视角时，优先标记为 current-stress candidate；
- 已经进入 known shock window 的历史样本只能用于 post-hoc review，不得用于 forward-only entry；
- 人工裁决前，current-stress candidate 仍是 pending，不是 positive。

`stale` 是为了控制慢变量噪声：

- episode 超过 max duration 且 renewal confirmation 不足时进入 stale；
- stale 不再增加 selected prepare days；
- stale 只能在明显新 confirmation 后重新进入 watch/prepare。

### 9.6 验收门槛

v3 只有同时满足以下条件，才允许进入 runtime 候选：

- scenario spec：至少 `4/6` 主场景 first actionable date 提前 `>=30d`。
- purity spec：adjudicated top-k / FP episode 中 true FP 比例可控，pending 不计入改善。
- episode spec：online `no_scenario_share` 有硬上限，longest FP episode 不失控。
- causality spec：评估脚本能证明没有使用未来 crisis window、catalog current/cooldown 或事后 suppression。
- packaging spec：正式 bundle 不包含 disabled actionability head；action policy 以 probability + gate + lifecycle 形式单独解释。

### 9.7 新增进度工具

为避免裁决工作失控，新增只读状态命令：

```powershell
just formal-adjudication-status artifacts/research/leadtime-audit/episode-evidence/...-enriched-manual-review.csv
```

该命令只汇总：

- completed / pending / completion percentage；
- pending by priority；
- event-backed pending；
- completed by adjudicated class；
- 下一批 pending targets。

它不推断、不填写 `adjudicated_class`，也不把 pending/manual-review 样本送入训练。

### 9.8 v3 首轮离线评估结果

新增只读评估脚本：

```powershell
just formal-lifecycle-policy-v3-eval artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice.csv
```

脚本输出：

- JSON：`artifacts/research/lifecycle-policy-v3/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-lifecycle-policy-v3-eval.json`
- summary：`artifacts/research/lifecycle-policy-v3/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-lifecycle-policy-v3-summary.csv`
- scenarios：`artifacts/research/lifecycle-policy-v3/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-lifecycle-policy-v3-top-scenarios.csv`
- FP episodes：`artifacts/research/lifecycle-policy-v3/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-lifecycle-policy-v3-top-fp-episodes.csv`
- transitions：`artifacts/research/lifecycle-policy-v3/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-lifecycle-policy-v3-top-transitions.csv`

默认 grid 首轮结果：

- rows：`13328`
- policies：`432`
- decision：`lifecycle_v3_no_go`
- top policy：`v3_p0_03_f0_1_c80_t0_35_market_or_event`
- selected：`1086`
- main actionable scenarios：`3`
- no_scenario_share：`0.6123`
- longest FP episode：`45`
- 命中场景：`us_dotcom_unwind_2000`、`us_gfc_2008`、`us_regional_banks_2023`
- 未命中主场景：`us_covid_liquidity_2020`

entry mode 结果说明：

- `market_or_event`：召回最好，但 no_scenario_share 仍超过 `0.60`，未过 gate。
- `credit_and_trigger`：no_scenario_share 可降至 `0.5195`，但主场景只命中 `2` 个。
- `fragility_and_trigger` / `strict_all`：噪声可降到 `0.0588`，但主场景命中为 `0`。

这把问题进一步定位到 entry-quality：当前 bundle 中能同时“降低 FP 并保留主场景召回”的即时确认信号仍不足。v3 状态机能控制 episode 生命周期，但不能凭空创造 COVID / acute liquidity 这类场景的提前触发信息。

带 2026 windowed event evidence 的 smoke test：

```powershell
node scripts/formal-lifecycle-policy-v3-eval.mjs --slice-csv artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice.csv --event-csv artifacts/research/leadtime-audit/episode-events/windowed/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-event-evidence.csv --output-dir artifacts/tmp/lifecycle-policy-v3/windowed-event-smoke --horizon-days 60
```

- event dates：`22`
- top policy 与默认评估相同；
- decision 仍为 `lifecycle_v3_no_go`。

解释：局部 2026 event evidence 只能验证输入链路，不足以证明 event trigger 可进入全历史 runtime。事件证据仍应优先服务 near-miss / current-stress / protected-window 裁决，等历史覆盖补齐后再进入正式 policy gate。

### 9.9 v3 Entry Signal Gap 审计

新增只读审计脚本：

```powershell
just formal-lifecycle-v3-entry-signal-audit artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice.csv
```

输出：

- JSON：`artifacts/research/lifecycle-v3-entry-signal/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-lifecycle-v3-entry-signal-audit.json`
- signals：`artifacts/research/lifecycle-v3-entry-signal/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-lifecycle-v3-entry-signal-audit-signals.csv`
- missed scenarios：`artifacts/research/lifecycle-v3-entry-signal/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-lifecycle-v3-entry-signal-audit-missed-scenarios.csv`

审计对象是 v3 top policy：`v3_p0_03_f0_1_c80_t0_35_market_or_event`。

分组结果：

- main actionable prepare rows：`38`
- no_scenario prepare rows：`665`
- missed main pre-window rows：`31`
- missed scenario：`us_covid_liquidity_2020`

COVID missed row 诊断：

- best pre-window date：`2020-01-24`
- lead：`31d`
- score：`0.060451`
- p20：`0.044447`
- fragility：`0`
- credit percentile：`22.307692`
- trigger：`0.298`
- curve pressure：`0`
- event evidence：`0`
- lifecycle state：`watch`
- gate reasons：`fragility_context_low|no_market_or_event_confirmation|lifecycle_watch:watch_gate`

信号层读数：

- `final_p_60d`、BAA level / percentile、VIX、curve inversion 在 FP 组更高，继续用这些阈值调 entry 只会保留旧 FP。
- `trigger_score`、`us_nfci_percentile_10y`、`us_sofr_effr_spread_level/change_20d`、`family_proxy__banking_pre_event` 在命中组高于 FP，但 COVID missed 组仍不足；这说明它们不是当前 COVID entry 的可用触发。
- `family_proxy__macro_fiscal_fragility`、`family_proxy__systemic_credit`、`family_proxy__banking_fragility`、`family_proxy__mixed_systemic` 在当前 slice contribution JSON 中未出现，不能作为当前 v3 entry 的实证证据。
- 当前 event evidence 在全历史默认评估中全为 `0`；带 2026 windowed event smoke test 只能验证输入链路，不能解释 2020 COVID。

结合 roadmap audit：

```powershell
just formal-entry-feature-roadmap-audit artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260705T183517.json
```

结果：

- `source_registered_not_in_artifact`：`4`
- `derivable_from_current_bundle`：`1`
- `source_seeded_feature_missing_coverage_guard_required`：`2`
- `source_seeded_feature_missing`：`1`
- `source_seeded_feature_missing_research_only`：`3`

下一步特征优先级由此重排：

1. P0：先补 COVID/acute-liquidity timing，而不是再调 BAA/VIX/概率阈值。优先查 `SOFR-EFFR spread` 是否在 2019-2020 可稳定覆盖，并做 level + 20d change + shock percentile。
2. P0：把 `us_baa_10y_spread_acceleration_20d` 已注册但未进入当前 artifact 的问题闭环；但现有审计显示 BAA acceleration 在 FP 组更高，因此它只能作为对照实验，不能作为主希望。
3. P1：补 banking/funding breadth 的 historical coverage。`family_proxy__banking_pre_event` 对已命中组有一定分离，但 COVID missed 为 0；需要 SEC/GDELT/filing breadth 的历史覆盖，否则仍只能用于近年裁决。
4. P1：`us_stlfsi_percentile_10y_x_fiscal_debt_fragility` 可从当前 bundle 派生，但 STLFSI 在 FP 组也偏高，必须作为 context，不应单独触发 prepare。
5. P2：HY OAS 需要 coverage guard，只能在覆盖审计通过后进入正式 grid。

结论：v3 已经把问题从“动作头训练失败”缩小到一个明确缺口：当前特征空间不能在 2020 COVID 的 `-120~-30d` 窗口提供足够的 funding/event confirmation。继续训练 action head 或调 BAA/VIX 阈值不会解决这个缺口。

### 9.10 SOFR-EFFR Liquidity Coverage 口径纠偏

新增只读审计脚本：

```powershell
just formal-liquidity-entry-coverage-audit artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice.csv
```

输出：

- JSON：`artifacts/research/liquidity-entry-coverage/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-liquidity-entry-coverage-audit.json`
- coverage：`artifacts/research/liquidity-entry-coverage/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-liquidity-entry-coverage.csv`
- COVID pre-window：`artifacts/research/liquidity-entry-coverage/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-us_covid_liquidity_2020-liquidity-prewindow.csv`

重要口径纠偏：

- `us_formal_family_hybrid_20260705T183517` 旧 bundle 下，roadmap audit 显示 `us_sofr_effr_spread_level/change_20d` 是 `source_registered_not_in_artifact`。
- 当前 v3 使用的 `us_formal_family_hybrid_20260705T205931` bundle 已经包含：
  - `us_sofr_effr_spread_level`
  - `us_sofr_effr_spread_change_20d`
  - `us_baa_10y_spread_acceleration_20d`
  - `interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y`
- 因此后续不应再把 SOFR-EFFR 当作“未实现 P0”；它已经是当前 slice / bundle 的实证输入。问题是它没有被现有 v3 entry gate 正确转化成可用 prepare signal。

当前 bundle roadmap audit：

```powershell
just formal-entry-feature-roadmap-audit artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260705T205931.json
```

结果：

- `already_in_bundle`：`4`
- `derivable_from_current_bundle`：`1`
- `source_seeded_feature_missing_coverage_guard_required`：`2`
- `source_seeded_feature_missing`：`1`
- `source_seeded_feature_missing_research_only`：`3`

SOFR-EFFR coverage 结果：

- rows：`13328`
- COVID pre-window rows：`31`
- bundle：`us_formal_family_hybrid_20260705T205931`
- `us_sofr_effr_spread_level`：
  - COVID pre-window coverage：`1.0`
  - COVID `percentile >= 95` share：`0.0323`
  - no_scenario `percentile >= 95` share：`0.0613`
  - COVID max raw：`0.02`
- `us_sofr_effr_spread_change_20d`：
  - COVID pre-window coverage：`1.0`
  - COVID `percentile >= 95` share：`0.2258`
  - no_scenario `percentile >= 95` share：`0.0520`
  - COVID max raw：`0.02`

normalized / contribution 结果：

- COVID pre-window 中 SOFR level/change 的 `normalized_nonzero_share=1.0`、`contribution_nonzero_share=1.0`。
- 这说明 SOFR-EFFR 不是“只有 raw 没进入模型”；它已经进入当前 candidate 的 normalized/contribution 层。
- 但 `level` 对 COVID 分离弱，且 no_scenario 也有高 percentile。
- `change_20d` 对 COVID 有一定分离：COVID `>=95pct` share `0.2258` vs no_scenario `0.0520`；但 raw shock 只有 `0.02`，幅度较小，不能单独作为强 prepare trigger。

COVID pre-window 逐日观察：

- `2019-12-26..2020-01-25` 共 `31` 行。
- `2020-01-10..2020-01-16` 多日 `us_sofr_effr_spread_change_20d_percentile=96.488595`。
- 同期 `trigger_score` 仍低于 v3 top policy trigger threshold `0.35`，`NFCI percentile` 和 `VIX` 也不确认。
- 这解释了为什么 v3 状态机停在 `watch`：概率有抬头，SOFR change 有轻微信号，但综合 confirmation 不足。

下一步取舍：

1. 不再把 SOFR-EFFR 当成缺实现项；它已经在当前 bundle 中。
2. 可以做一个很窄的 v3 entry variant：`sofr_change_percentile >= 95` 只能作为 `watch -> prepare` 的辅助 confirmation，且必须叠加 `final_p_60d >= 0.05` 或 `p20 rising`，不能单独触发。
3. 如果该 variant 仍无法把 `us_covid_liquidity_2020` 纳入，同时不把 no_scenario_share 拉高，则 SOFR-EFFR 路线应降级为 context/evidence，不再作为 P0。
4. 更可能需要补的是 `acute_liquidity` composite：SOFR-EFFR change + VIX acceleration + STLFSI/NFCI deterioration + event breadth，而不是单个 SOFR spread。

### 9.11 Lane-Combined v3 实验结果

新增只读 entry mode：`lane_combined`。

它不是重新训练模型，也不是放宽统一阈值，而是把 entry 分成两条机制 lane：

- `systemic_credit_lane`：`probability plateau + fragility/credit context + market/event confirmation`
- `acute_liquidity_lane`：`SOFR-EFFR change stress + final_p_60d / final_p_20d support`

实现位置：

- `scripts/formal-lifecycle-policy-v3-eval.mjs`
- `scripts/formal-lifecycle-v3-entry-signal-audit.mjs`

重新运行默认 v3 grid：

```powershell
just formal-lifecycle-policy-v3-eval artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice.csv
```

结果：

- rows：`13328`
- policies：`648`
- decision：`lifecycle_v3_no_go`
- top policy：`v3_p0_03_f0_1_c80_t0_35_lane_combined`
- selected：`1091`
- main actionable scenarios：`4`
- no_scenario_share：`0.6004`
- longest FP episode：`45`

命中主场景：

- `us_dotcom_unwind_2000`：first actionable `1999-05-25`，lead `290d`
- `us_gfc_2008`：first actionable `2007-02-28`，lead `154d`
- `us_covid_liquidity_2020`：first actionable `2020-01-13`，lead `42d`
- `us_regional_banks_2023`：first actionable `2023-02-02`，lead `34d`

entry mode 对比：

- `market_or_event`：main actionable `3`，no_scenario_share `0.6123`
- `liquidity_assisted`：main actionable `1`，no_scenario_share `0.5246`
- `lane_combined`：main actionable `4`，no_scenario_share `0.6004`
- `credit_and_trigger`：main actionable `2`，no_scenario_share `0.5195`
- `fragility_and_trigger` / `strict_all`：main actionable `0`，no_scenario_share `0.0588`

解释：

- `lane_combined` 是目前第一条把 4 个主场景全部打到 `>=30d` lead time 的规则路径。
- 它仍是 No-Go，因为 `no_scenario_share=655/1091=0.6004`，刚好高于 `0.60` gate。
- 失败性质已经从“主危机入口缺失”变成“边界噪声和 no_scenario 裁决未闭环”。
- 不能因为只差 `0.0004` 就放宽 gate；这会把阈值治理变成事后调参。

entry-signal audit：

```powershell
just formal-lifecycle-v3-entry-signal-audit artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice.csv
```

结果：

- policy：`v3_p0_03_f0_1_c80_t0_35_lane_combined`
- main_actionable prepare rows：`40`
- no_scenario prepare rows：`655`
- missed_prewindow：`0`

敏感性检查：

- `max_prepare_duration_days=30`：main actionable `4`，no_scenario_share `0.6140`
- `max_prepare_duration_days=35`：main actionable `4`，no_scenario_share `0.6277`
- `max_prepare_duration_days=40`：main actionable `4`，no_scenario_share `0.6243`

结论：简单缩短 prepare episode 不会解决 precision 问题；噪声不是单个 episode 拖太长，而是多段 stress aftermath / near-miss / protected stress 被当前 catalog 记成 no_scenario。

event evidence smoke：

```powershell
node scripts/formal-lifecycle-policy-v3-eval.mjs --slice-csv artifacts/research/formal-dataset-slices/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice.csv --event-csv artifacts/research/leadtime-audit/episode-events/us_formal_family_hybrid_20260705T205931-1990-01-01-2026-07-02-formal-probability-slice-fp-episode-adjudication-60d-event-evidence.csv --horizon-days 60 --output-dir artifacts/tmp/lifecycle-policy-v3/event-evidence-smoke
```

结果：

- event dates：`0`
- top policy 与默认相同
- decision 仍为 `lifecycle_v3_no_go`

原因不是 CSV schema：exporter 输出 `as_of_date,indicator_id,value,...`，evaluator 已兼容 `date/as_of_date`。截至 2026-07-22，本地 SQLite 的四条 SEC 事件指标只覆盖 `2026-05-01..2026-06-21`，`alerts_events` 只覆盖 `2026-05-01..2026-05-21`；目标历史窗口没有可导出的 event rows。这是历史事件数据覆盖缺口，不是解析器缺陷。该 evidence 工件目前适合作为近年人工裁决材料，不应直接宣称已经可用于全历史 event gate。

SOFR-EFFR 口径注意：

- 当前 slice / bundle 中 SOFR-EFFR 已进入 contribution JSON。
- 但早期历史行会以 `0` 补值出现，percentile 输出不能直接等同于真实 SOFR 历史覆盖。
- liquidity lane 的有效触发仍集中在现代样本；早期 systemic FP 主要来自 credit / curve / probability，不应归因于 SOFR。

新的优先级：

1. P0：不要继续训练 independent action head；`lane_combined` 说明规则化多 lane 已经比 action head 更接近有效结构。
2. P0：先做 no_scenario episode adjudication，尤其是 `1998-2003`、`2009`、`2011-2012`、`2019`，判断哪些是 near-miss / protected stress，哪些是真 FP。
3. P0：扩展 SEC/GDELT/banking event 的历史覆盖并记录 source/availability 边界；现有 export/eval schema 已对齐，不应通过修改解析器伪造全历史 event rows。
4. P1：把 `lane_combined` 保留为 research candidate，但不要进入 runtime / release bundle。
5. P1：在 adjudication 完成后再重算 no_scenario_share；如果被裁决为 near-miss/protected stress 的 episode 从 no_scenario 中移除，再判断是否满足 Go gate。
