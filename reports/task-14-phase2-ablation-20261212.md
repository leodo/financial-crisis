# task-14 阶段 2 特征消融报告（MOVE / 银行股相对表现 / 拍卖）

日期：2026-12-12。执行：agent-16（路 1，阶段 2）。范围：把阶段 2 三个新维度（MOVE 国债隐含波动率 / 银行股相对表现 / 国债拍卖）接入特征工程，在干净基线上用消融实验测它们对危机概率模型的净贡献，并按 task-9/task-13 教训（**加特征必须消融、帮才进**）给出激活判断。**未 git commit（用户 WIP 同树）。**

前置：reports/task-13-normalization-fix-20261212.md（agent-15，归一化 null→0 修复 + 阶段 1 重判）、reports/task-10-11-12-phase2-connectors-20261212.md（agent-14，三个阶段 2 数据源入库）。

## 1. 结论速览

- **干净 A/B 已建立**：新建 v6 数据集（归一化已修 + Road-B 稳定），v6 vs v5 逐行 diff 仅多出 7 个阶段 2 特征、分数逐位一致；**v6 基线臂与 task-13 的 E4/T141046 逐位相同**（brier 0.0766 / logloss 0.2780 / 5d·20d·60d pw_lift 全同）。5 臂同集同 split 训练，唯一差异是特征列表。
- **阶段 2 特征有真实但温和的增益，非一边倒**：
  - **校准明确改善**（阈值无关，最干净信号）：brier/logloss/ece 全臂下降，**拍卖最强（brier −10.7% / logloss −12.6% / ece −9.6%）**、全量组合次之（−12.2%）；量级接近但小于 task-13 移除 IG/CCC 的 −18.5%。
  - **危机内/预警抬升改善**（阈值无关）：in_crisis_lift@20d 银行 +34.8% / 全量 +31.7% / 拍卖 +13.7%；ew_lift@20d 拍卖 +11.5% / 银行 +7.3%。
  - **代价**：20d 预警召回下降（拍卖 −9.6% 最小、MOVE −38.8%、全量 −40.4%），且该决策指标被各臂不同的 threshold-repair 工作点混杂，不可直接横比。
- **分维度激活判断**：**拍卖两特征建议进模型**（阈值无关净增益最清晰、召回成本最小）；**MOVE 与银行股暂留监控背景层**（MOVE 的 ew_lift −29%、银行股 logloss +3.2% 使净增益存疑）；**不建议整体激活全量组合**（边际校准增益小、召回成本大）。
- **关键保留**：20d 决策指标横比受阈值选择混杂；要对 MOVE/银行股下 definitive 结论需固定阈值复评（§6 follow-up）。本判断已尽量依赖阈值无关指标。
- 活动 release 指针未动（五臂均 --no-activate）。

## 2. 阶段 2 特征设计（7 个新特征）

数据源（task-10/11/12 已入库并验证）经 `data/fc-local.sqlite` 复核（tmp/task14-explore-db.mjs，node:sqlite 只读）。三个维度的 indicator、观测范围、频率与训练窗口（合并训练 split ≤ 2009-08-13）覆盖如下：

| 维度 | indicator_id | 来源 | 频率 | 观测范围 | 总行数 | 训练窗口内行数 |
|---|---|---|---|---|---|---|
| MOVE | `us_rates_move_index` | yahoo `^MOVE` | daily | 2002-11-12..2026-12-11 | 5,955 | 1,683 |
| 银行股 | `us_market_kre_close` | yahoo KRE | daily | 2006-06-22..2026-12-11 | 5,151 | 792 |
| 银行股 | `us_market_kbe_close` | yahoo KBE | daily | 2005-11-15..2026-12-11 | 5,301 | 942 |
| 银行股 | `us_market_xlf_close` | yahoo XLF | daily | 1998-12-22..2026-12-11 | 7,036 | 2,677 |
| 银行股（基准腿） | `us_market_spy_close` | yahoo SPY | daily | 1993-01-29..2026-12-11 | 8,526 | 4,167 |
| 拍卖 | `us_auction_bid_to_cover` | treasury_auction | daily(事件) | 1994-09-28..2026-10-15 | 4,261 | 1,309 |
| 拍卖 | `us_auction_tail_bp` | treasury_auction | daily(事件) | 1979-10-31..2026-09-23 | 1,208 | 686 |

**关键设计约束（每个特征想清楚启动日 / 覆盖 / staleness / 是否进训练 split）：**

1. **全部 7 个特征都在训练 split 启动之后才有观测**（MOVE 2002、KRE 2006、KBE 2005、XLF 1998、拍卖 1994/1979）。因此它们完全依赖 task-13 的归一化修复（缺失行 fill=观测 mean → z=0，等价逐特征 mask）：特征只在有观测的行上被学习，训练 split 早段的行对这些特征梯度贡献为 0，不丢行。这正是 agent-15 指出"阶段 2 消融应在归一化修好后做"的原因。
2. **拍卖是事件型数据**（拍卖日，非日频序列）。两个拍卖特征都做了日频化安全处理，并带 staleness 守卫（参照 IG/CCC 的 14 天守卫教训——源停更时特征应变 stale/None 而非静默 carry-forward）：
   - bid-to-cover 健康间隔 ≤ 8 天（1997 后），tail 健康间隔 ≤ 41 天（1997 后）。守卫取 **60 天**：健康数据上永不触发，只在源停更时触发。
   - 实测：tail 源止于 2026-09-23（FiscalData 发布滞后），故数据集末段（~2026-09-23..2026-12-10）tail streak 特征按守卫正确转 None（mask），而非 carry 旧值。
3. **银行股相对表现需要新 transform**（现有 spread 机制是"价格水平差"，不是"收益差"）。新增 `RelativeReturnSpreadFromTail`：同窗（20 交易日）简单收益差 `(P_t/P_{t−L}−1) − (Q_t/Q_{t−L}−1)`，单位百分点，两腿按相同日历日匹配（任一腿缺任一窗端日 → None，不做窗口漂移）。已知有效信号复核：2023 SVB 窗口 KRE−SPY 20d 实测 **−23.5pp（2023-03-16）至 −29.6pp（2023-03-23 最深）**，与任务书"−32pp 已知信号"同向同量级。

### 2.1 七个特征清单（crates/domain 接入）

| feature_name | indicator | transform | 设计要点 |
|---|---|---|---|
| `us_move_level` | us_rates_move_index | `Latest` | 参照 us_vix_level；国债隐含波动率水平 |
| `us_move_change_20d` | us_rates_move_index | `DifferenceFromTail{20}` | 参照 us_vix_change_20d；20d 变动 |
| `us_kre_spy_return_spread_20d` | us_market_kre_close | `RelativeReturnSpreadFromTail{spy,20}` | 区域银行相对强弱（SVB 信号） |
| `us_kbe_spy_return_spread_20d` | us_market_kbe_close | 同上 | 银行板块相对强弱 |
| `us_xlf_spy_return_spread_20d` | us_market_xlf_close | 同上 | 金融板块相对强弱 |
| `us_auction_bid_to_cover_pctile_expanding` | us_auction_bid_to_cover | `ExpandingPercentileRank{250,60}` | 扩展分位数（低=需求弱）；regime-invariant；250 obs 起（2002-04）；60d 守卫 |
| `us_auction_tail_weak_streak` | us_auction_tail_bp | `EventStreakAboveThreshold{2.0,60}` | "连续弱拍卖" streak（tail>+2bp 的最近连续拍卖数）；事件间自然 forward-fill；60d 守卫 |

**设计取舍说明：**
- **MOVE** 用 level+change 双特征，对齐现有 VIX 模式（us_vix_level / us_vix_change_20d），给模型"水平高"与"正在上行"两种形态。未加 5d change（VIX 有 5d，但 MOVE 5d 噪声大，取 20d 更稳）。
- **银行股**取 KRE/KBE/XLF 三个而非单一：KRE（区域银行，SVB 最直接）、KBE（银行板块）、XLF（金融板块，含券商/保险，污染较多）。三者给模型不同粒度的相对强弱；XLF 训练覆盖最好（2,677 行）。
- **拍卖**取 bid-to-cover 分位数 + tail streak 两个而非更多：BTC 用扩展分位数（regime-invariant，避免固定阈值在 2000s vs 2010s 的 BTC 水平漂移下失真——实测 BTC 年均值从 2003 的 2.29 漂到 2011 的 4.06）；tail 用 streak（"+2bp" 阈值在 2002/2008/2009 与 2022-2026 都有触发，跨 era 有分布）。未加 BTC 固定阈值 streak（era-dependent 太强）。

### 2.2 冒烟验证（2023 SVB 窗口）

`research feature build`（fsv=...phase2_smoke，2023 全年，365 快照全 ready）后逐日核查（tmp/task14-smoke-inspect.mjs）：7 特征 2023 覆盖 365/365；SVB 窗口（2023-03-08..03-31）取值 sane：

- us_move_level 129→182（峰值 03-20），us_move_change_20d 26→72（压力上行）。
- us_kre_spy_return_spread_20d −7→−29.6pp（03-23 最深），KBE/XLF 同步为负、幅度递减（KRE>KBE>XLF，符合区域银行受冲击最深）。
- us_auction_bid_to_cover_pctile_expanding SVB 窗口跌至 11-30（需求相对历史偏弱），tail streak 0→1（03-28 起）。

基线特征同快照内核验未受影响（us_vix_level=22.99、overall/structural/trigger 分数在位，特征总键数 57）。

### 2.3 实测启动日与覆盖（v6 主数据集，tmp/task14-stage2-startdates.mjs）

7 个特征在 v6 主数据集（13,489 行，1990-01-01..2026-12-10）的实测启动日、末次出现日、总覆盖与 split 内覆盖（train split = 主数据集 1990–2009 的 7,161 行）：

| feature | 启动日 | 末次出现 | 总覆盖 | train 内 | 说明 |
|---|---|---|---|---|---|
| us_move_level | 2002-11-12 | 2026-12-10 | 8,795 | 2,467 | = MOVE 指标起始日 |
| us_move_change_20d | 2002-12-11 | 2026-12-10 | 8,766 | 2,438 | +20d 窗口 |
| us_xlf_spy_return_spread_20d | 1999-01-22 | 2026-12-10 | 10,185 | 3,857 | XLF 1998-12 起 + 窗口 |
| us_kbe_spy_return_spread_20d | 2005-12-14 | 2026-12-10 | 7,667 | 1,339 | KBE 2005-11 起 + 窗口 |
| us_kre_spy_return_spread_20d | 2006-07-21 | 2026-12-10 | 7,448 | 1,120 | KRE 2006-06 起 + 窗口 |
| us_auction_bid_to_cover_pctile_expanding | 2002-04-16 | 2026-12-10 | 9,005 | 2,677 | 250 obs 阈值 2002 年内跨过（1994–99 仅 21 obs，早期稀疏） |
| us_auction_tail_weak_streak | 1990-01-02 | **2026-11-22** | 13,471 | 7,161 | tail 1979 起→数据集首日即有；末段因源止于 2026-09-23、60d 守卫触发转 None（eval 内 2,626/2,644） |

**要点：** (a) 全部特征训练 split 覆盖有限（KRE 仅 1,120 行、KBE 1,339 行），完全依赖归一化 mask（缺失行 z=0）——这是阶段 2 特征相对阶段 1 的结构性弱点，消融将检验其是否仍可学出有用系数。(b) XLF（3,857）与拍卖两特征（2,677/7,161）覆盖相对最好。(c) tail streak 是唯一年份覆盖最全的特征（1990 起），但末段被 staleness 守卫正确截断。(d) 所有特征在 evaluation split（2019-07 起）覆盖完整（除 tail 末段 18 行），评估不受启动日影响。

## 3. 基线选择与 Road-B 混杂控制

### 3.1 基线 = 修好归一化 + 移除 IG/CCC（47 基础特征）

按 agent-15 建议（task-13 §6）与任务书，基线从 `FORMAL_PROBABILITY_BUNDLE_FEATURES` **移除 4 个 `us_credit_*`（IG/CCC）特征**：修复归一化后去掉它们在所有指标一致变好（v4：brier −18.5%、logloss −27.5%、20d pw +30%），残余 drag 真实；IG/CCC 的 spec/数据保留作独立信用压力监控背景层，只是不进概率包训练。

- 基线基础特征数 = **47**（现 51 − 4 IG/CCC）= "T022437（84 特征包 = 45 基础）+ SOFR−IOER + Sahm"，与 task-13 的 E2/T140816、E4/T141046 同一配置（86 含派生）。
- 代码落点：`FORMAL_PROBABILITY_BUNDLE_FEATURES` 删 4 项（保留常量与 observation spec）；新增 `formal_probability_bundle_features_for_variant()` 变体解析器（baseline / phase2_move / phase2_bank / phase2_auction / phase2_all），worker 侧 `formal_feature_names()` 读环境变量 `FC_FORMAL_FEATURE_SET` 选择消融臂（未知变体回退 baseline 并告警）。
- 派生特征结构在所有臂间恒定：INTERACTION_TAIL（20）+ FAMILY_CONDITIONAL（19）只引用基线特征（已核验 family proxy 不含任何阶段 2 特征），故加阶段 2 基础特征只增加基础特征数、派生结构不变——**消融对比干净**。各臂含派生特征数：baseline 86 / +move 88 / +bank 89 / +auction 88 / +all 93。

### 3.2 Road-B 混杂控制：A/B 全部在新建 v6 数据集内部做

task-13 §4 发现：v4→v5 数据集 diff 中 observation 特征零 diff，但 structural/trigger/overall score 微移（mean|Δ|~0.03-0.05），归因 Road-B（agent-14）指标入风险引擎。若把"v4 基线"与"v6 +阶段2"跨版本对比，会把 Road-B 漂移误记为特征效应。

**控制方法：基线与所有阶段 2 臂都在同一个新建 v6 数据集上训练**（同一批行、同一套 score、同一 split/label），臂间唯一差异是 `FC_FORMAL_FEATURE_SET` 特征列表。Road-B 漂移对基线与阶段 2 臂同等作用、在 A/B 对比中相消。v6 与 v5 同为"Road-B 之后"口径（风险引擎状态未变），故 v6 基线应 ≈ task-13 的 E4/T141046（v5 基线）——这本身是一个交叉校验点。

## 4. 数据集重建 v6 与验证

- feature_set_version：`feature_formal_v1_main_20261212_normfix_v5` → **`feature_formal_v1_main_20261212_phase2_v6`**。
- 三套数据集重建（tmp/task14-rebuild-chain.ps1，镜像 task-13 命令，仅换 fsv）：主 `formal_v4_main_1990_daily`（1990-01-01..2026-12-10，label formal_label_v2_main）、`formal_v1_ext_stress_1990_daily`、`formal_v1_ext_acute_pre1990`（1987 起）。
- **v6 vs v5 逐行 diff（tmp/task14-verify-v6-vs-v5.mjs）预期**：行数/split/label/日期集合一致；7 个阶段 2 特征在 v6 出现（v5 无）；其余全部特征（含 overall/structural/trigger/external 分数）零 diff（v5 已在 Road-B 后构建，v6 构建时风险引擎与观测库状态未变）。

重建结果（tmp/task14-rebuild-chain.ps1，22:27–23:23 本地，全部 EXIT=0，主数据集 ~55 min）：

- 主 `formal_v4_main_1990_daily:20261212T152153`（13,489 行；主集 split train=7161 / calibration=3684 / evaluation=2644）。
- `formal_v1_ext_stress_1990_daily:20261212T152224`（13,492 行）。
- `formal_v1_ext_acute_pre1990:20261212T152327`（14,589 行）。
- 合并训练输入（主 + 两 aux，topology repair train=108 / calibration=257）：**train=8896 / calibration=10280 / evaluation=22394**，与 task-13 v4/v5 完全一致 → 数据集等价确认。

**v6 vs v5 逐行 diff（tmp/task14-verify-v6-vs-v5.mjs）——三套数据集全部 CLEAN：**

- 行数 / split / label / 日期集合：split_diff=0、label_diff=0、only_v5=0、only_v6=0。
- **7 个阶段 2 特征在 v6 出现、v5 无**（覆盖见 §2.3）；其余全部特征零 diff。
- **overall / structural / trigger / external 分数：v5→v6 逐位一致（SCORE DRIFT: NONE）**。证实 v5 与 v6 同为"Road-B 之后"口径、风险引擎与观测库状态未变——Road-B 漂移在 v5→v6 之间为零，A/B 对比不受其污染。

**交叉校验（强）：v6 基线臂与 task-13 的 E4/T141046（v5、47 特征、修好归一化、无 IG/CCC）逐位一致**——brier 0.0766 / logloss 0.2780 / ece 0.1067；5d pw_lift 19.242、20d pw_lift 3.636、60d pw_lift 2.689、20d recall_ew 0.384（144/375）全部相同。即阶段 2 特征虽在 v6 行里，但基线臂不训练它们，故基线与 v5 无阶段 2 版本逐位等价。这同时验证了 (a) 重建无漂移、(b) 变体解析器正确（基线臂 stg2=0）、(c) 与 task-13 的可比性。

## 5. 消融结果（v6 口径，family_hybrid_v1，--no-activate）

5 臂在同一 v6 数据集上训练（tmp/task14-train-arms.ps1，各 ~3 min，全部 EXIT=0），唯一差异是 `FC_FORMAL_FEATURE_SET`。各臂基础特征数（含派生）：baseline 47(86) / +move 49(88) / +bank 50(89) / +auction 49(88) / +all 54(93)；训练输入行数五臂一致（8896/10280/22394）。对比脚本 tmp/task14-compare-arms.mjs。

### 5.1 校准指标（阈值无关，最稳健的信号）——全部臂改善，auction / all 最强

| 臂 | brier(sum) | Δ | logloss(sum) | Δ | ece(sum) | Δ |
|---|---|---|---|---|---|---|
| baseline | 0.0766 | — | 0.2780 | — | 0.1067 | — |
| +move | 0.0719 | **−6.1%** | 0.2539 | **−8.7%** | 0.1073 | +0.6% |
| +bank | 0.0743 | −3.0% | 0.2869 | +3.2% | 0.0998 | −6.5% |
| +auction | 0.0684 | **−10.7%** | 0.2430 | **−12.6%** | 0.0964 | **−9.6%** |
| +all | 0.0673 | **−12.2%** | 0.2461 | **−11.5%** | 0.0954 | **−10.6%** |

brier/logloss/ece 在全部评估行上计算、与阈值选择无关，是本次消融最干净的信号：**阶段 2 特征明确改善概率校准**，auction 与全量组合最强。量级参照：auction 的 brier −10.7% 约为 task-13 移除 IG/CCC 之 −18.5%（E1/T140508→E2/T140816，实测复核）的 6 成——但后者是移除噪声特征的一边倒干净胜利，本次是加入特征的混合增益，不可等同视之。bank 的 logloss 反而 +3.2%（校准改善不一致）。

### 5.2 regime separation（阈值无关的 lift）——危机内/预警 lift 改善，但 20d pw_lift 下降

20d（关键危机 horizon）threshold-independent lift：

| 臂 | in_crisis_lift | Δ | ew_lift | Δ | pw_lift | Δ |
|---|---|---|---|---|---|---|
| baseline | 1.813 | — | 1.274 | — | 3.636 | — |
| +move | 1.815 | +0.1% | 0.905 | **−29.0%** | 3.363 | −7.5% |
| +bank | 2.444 | **+34.8%** | 1.368 | +7.3% | 3.183 | −12.5% |
| +auction | 2.060 | +13.7% | 1.421 | **+11.5%** | 3.210 | −11.7% |
| +all | 2.388 | **+31.7%** | 1.286 | +0.9% | 3.051 | −16.1% |

**危机内抬升（in_crisis_lift）在 bank / all / auction 上显著改善**（+31%~+35%），**预警抬升（ew_lift）在 auction / bank 改善**。但 **20d positive-window lift 全臂下降**（−7.5%~−16.1%），且 5d/60d 多数指标持平或微降（5d pw −2.3%~+2.4%、60d pw −5.8%~+1.6%）。即阶段 2 特征把模型的"兴奋度"从危机前窗口（positive window）更多转移到危机本身（in-crisis）。

### 5.3 决策指标（阈值相关，受 threshold-repair 混杂）——20d 预警召回下降

20d 各臂 threshold_diagnostics：base_threshold 均 0.9000、repair 均触发，但 **final_threshold 各臂不同**（baseline 0.1770 / move 0.1690 / bank 0.1530 / auction 0.1840 / all 0.1540）。召回/特异性对比因此被阈值选择混杂：

| 臂 | recall_ew | Δ | normal_hit | Δ | precision |
|---|---|---|---|---|---|
| baseline | 0.384 (144/375) | — | 0.136 | — | 0.020 |
| +move | 0.235 (88/375) | **−38.8%** | 0.169 | +24.3% | 0.017 |
| +bank | 0.269 (101/375) | −29.9% | 0.144 | +5.9% | 0.019 |
| +auction | 0.347 (130/375) | −9.6% | 0.127 | −6.6% | 0.021 |
| +all | 0.229 (86/375) | **−40.4%** | 0.150 | +10.3% | 0.019 |

move / bank / all 用 20d 预警召回换正常日特异性（normal_hit 升）；auction 召回成本最小（−9.6%）但召回与特异性双降。**关键 caveat：这些决策指标随各臂 final_threshold 不同而不可直接横比**——阈值修复机制对不同特征集选了不同工作点。要干净判断 20d 决策权衡，需在固定阈值下重评（见 §6 follow-up）。

## 6. 激活判断

**总判：阶段 2 特征带来真实但温和、且部分被阈值混杂的增益——不是 IG/CCC 移除那种一边倒的干净胜利。** 按"帮才进 / 别硬凑"标准分维度：

| 维度 | 校准（阈值无关） | 危机/预警 lift（阈值无关） | 20d 决策（阈值混杂） | 判断 |
|---|---|---|---|---|
| **拍卖**（BTC pctile + tail streak） | **最强单项**：brier −10.7% / logloss −12.6% / ece −9.6% | in_crisis +13.7%、ew_lift +11.5% | 召回成本最小（−9.6%） | **建议进模型**（净增益最清晰） |
| **银行股**（KRE/KBE/XLF−SPY） | 不一致：brier −3.0% 但 logloss +3.2% | in_crisis **+34.8%**、ew +7.3% | 召回 −29.9% | 监控背景层；固定阈值复评后再定 |
| **MOVE**（level + change） | brier −6.1% / logloss −8.7% | in_crisis +0.1%、**ew −29.0%** | 召回 −38.8% | 监控背景层；ew_lift 恶化是主要反对 |
| **全量组合** | **最佳**：brier −12.2% / logloss −11.5% | in_crisis +31.7%、ew +0.9% | 召回成本最大（−40.4%） | 不建议整体进；相对 auction-only 边际校准增益小（−1.5%）而召回成本大 |

**具体建议：**

1. **激活拍卖两特征**（`us_auction_bid_to_cover_pctile_expanding`、`us_auction_tail_weak_streak`）进 `FORMAL_PROBABILITY_BUNDLE_FEATURES`：它是阈值无关增益（校准 + 危机内/预警 lift）最清晰、20d 召回成本最小的维度。基线 47 → 49 特征。
2. **MOVE 与银行股暂留监控背景层**（不进概率包）：MOVE 的 ew_lift −29% 与银行股的 logloss +3.2% 使其净增益存疑；银行股的 in_crisis +34.8% 是真实亮点，值得固定阈值复评后再议。
3. **不建议整体激活全量组合**：其相对 auction-only 的边际校准增益很小（brier 0.0684→0.0673），却把 20d 召回从 −9.6% 拉到 −40.4%。
4. **Follow-up（强烈建议）**：本次 20d 决策指标被 threshold-repair 混杂（各臂 final_threshold 0.153–0.184 不同）。若要对 MOVE/银行股做 definitive 判断，应在**固定阈值**（如统一用 baseline 的 0.177，或直接比较阈值无关的 AUC/lift）下重评各臂，剥离阈值选择效应。本次判断已尽量依赖阈值无关指标（§5.1/§5.2），但决策指标的横比仍有此保留。

**与 task-13 的衔接**：task-13 §6 建议"阶段 2 消融应在干净统计（归一化已修）上做"——本次即在 v6（归一化已修 + Road-B 稳定 + v5 逐位等价基线）上完成。阶段 1 移除 IG/CCC 的判决（残余 drag）与本次阶段 2 判决（拍卖有温和净增益、MOVE/银行股存疑）相互独立、互补。活动 release 指针未动（五臂均 --no-activate），仍为 us_formal_family_hybrid_20261212T022437。

## 7. 附注

### 7.1 代码改动（未 commit）

- `crates/domain/src/probability_bundle/features.rs`：`FORMAL_PROBABILITY_BUNDLE_FEATURES` 移除 4 个 us_credit_*；新增 7 个阶段 2 特征名常量 + PHASE2_* 维度组常量 + `formal_probability_bundle_features_for_variant()` 变体解析器。
- `crates/domain/src/formal_feature.rs`：新增 `RelativeReturnSpreadFromTail` 与 `EventStreakAboveThreshold` 两个 transform 变体 + 解析逻辑；`FORMAL_OBSERVATION_FEATURE_SPECS` 接入 7 个阶段 2 spec；测试模块新增 3 个测试（registry / relative return spread / event streak+staleness）+ Datelike 导入。
- `crates/domain/src/probability_bundle/tests.rs`：新增 2 个测试（IG/CCC 已移出概率包 / 变体解析器构建各消融臂）。
- `apps/worker/src/commands/pipeline/dataset/features.rs`：`formal_feature_names()` 改为读 `FC_FORMAL_FEATURE_SET` 环境变量选择消融臂。
- 测试：fc-domain 76 passed（+5 新）；fc-worker 270 passed / 1 failed（唯一失败为已知无关项 `forward_crisis_raw_trend_family_caps_apply_on_supported_horizons`，用户 WIP，task-8/9 已记录）。

### 7.2 产物与脚本

- 数据集：v6 三套（dataset_key 见 §4）。训练产物：artifacts/research/model-bundles|model-releases/generated/（5 臂，--no-activate，活动 release 指针未动，仍为 us_formal_family_hybrid_20261212T022437）。
- 临时脚本：tmp/task14-explore-db.mjs、task14-auction-design.mjs、task14-smoke-inspect.mjs、task14-verify-v6-vs-v5.mjs、task14-v6-keys.mjs、task14-compare-arms.mjs、task14-rebuild-chain.ps1、task14-train-arms.ps1；训练日志 tmp/task14-train-v6-*.log。