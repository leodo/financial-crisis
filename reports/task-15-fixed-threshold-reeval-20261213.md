# task-15 固定阈值复评报告：剥离阈值修复选择效应

- **日期**：2026-12-13
- **任务**：task-15（用户批准「全做 2→1→3」之第 2 步）——对 5 个臂在**公共固定阈值**下重算决策指标，剥离 task-14 发现的阈值修复（threshold-repair）选择效应，为 task-16 敲定生产特征集。
- **数据**：v6 数据集（formal_v4_main + 两个 aux stress/acute），evaluation split 全量 **22394 行**，horizon **20d**。
- **机制**：`FC_FORMAL_FEATURE_SET` 五臂（baseline / phase2_move / phase2_bank / phase2_auction / phase2_all），模型已训练完毕、概率输出固定，本次**不重训**，仅在各固定阈值上重算决策指标（`--no-activate`，未动 active 指针，未 git commit）。
- **复现代码**：`apps/worker/src/commands/pipeline/dataset/formal.rs` 中新增 `task15_fixed_threshold_reeval` 测试（`cargo test -p fc-worker task15_fixed_threshold_reeval`，117s 通过）。

---

## 1. 结论速览

| 臂 | 早期预警判别 ew_lift | 危机中判别 in_crisis_lift | 匹配误报下 ew_hit（vs baseline） | 12 阈值 F1 占优 | **判定** |
|----|--------------------|--------------------------|----------------------------------|----------------|----------|
| baseline (47) | 1.274 | 1.813 | 0.3245（参照） | — | 参照 |
| **+auction** | 1.421（+11.5%） | 2.060（+13.7%） | 0.3816（**+17.6%**） | **11/12** | **进模型** |
| +bank | 1.368（+7.3%） | 2.444（**+34.8%**） | 0.3072（−5.3%） | 0/12 | **留监控（临界）** |
| +move | 0.905（**−29.0%**） | 1.815（+0.1%） | 0.1429（**−56.0%**） | 0/12 | **留监控** |
| +all | 1.286（+0.9%） | 2.388（+31.7%） | 0.2778（−14.4%） | 0/12 | 不推荐 |

**核心结论（三条独立证据收敛到同一方向）：**

1. **auction 是唯一明确增益的臂 → 进模型（确认 task-14）。** 在匹配 baseline 误报率的公平操作点上，auction 的早期预警召回 **+17.6%**；在全部 12 个扫描阈值中 **11/12** 的 F1 与 precision 都优于 baseline。尺度无关判别力同步改善（ew +11.5% / in_crisis +13.7% / cooldown +9.7% / Brier −10.7%）。

2. **MOVE → 留监控背景层（明确）。** 三条证据一致否定：ew_lift **0.905 < 1.0**（把预警行排到正常行之下，−29%）；匹配误报下 ew_hit **−56%**（五臂最差）；12 阈值 **0/12** F1 占优（每个阈值都被 baseline 压制）。唯一的正面是 Brier −6.1%，但那是概率拟合改善，**不转化为任何决策价值**。

3. **bank → 留监控背景层（临界，比 MOVE 接近）**。bank 的 in_crisis_lift **+34.8%** 是全部臂中最大单项增益（真实），但**不转化为前瞻性早期预警价值**：匹配误报下 ew_hit −5.3%、正标签召回 **−20.1%**、12 阈值 **0/12** F1 占优、logloss +3.2% 变差。其强项在「危机进行中」的识别，而非「危机将至」的预警——对前瞻性危机预警模型非明确胜利。

4. **all 组合 → 不推荐**：0/12 F1 占优、匹配误报 ew_hit −14.4%、正标签召回 −35.7%。组合并不叠加收益，MOVE 特征是其拖累。

**生产特征集建议（交 task-16）**：`baseline 47 + auction 特征`；MOVE、bank 保留为监控/背景层；不采用 all 组合。

---

## 2. 方法

### 2.1 为什么需要固定阈值复评
task-14 中每个臂用**各自**修复后的 `final_threshold`（baseline 0.177 / move 0.169 / bank 0.153 / auction 0.184 / all 0.154）比较决策指标。阈值修复会在各臂上选择不同操作点，可能**偏袒**某些臂（选择效应），使「特征质量」与「阈值选择」混淆。task-15 用**公共阈值**重算，剥离这一效应。

### 2.2 复现路径
- 用 `load_probability_training_input` 载入 v6 训练输入，取 `evaluation_rows`（22394 行）。
- 对每臂的 bundle 调 `score_probability_horizon_bundle`（fc-domain 公共 API），取 `calibrated_probability`。
- **关键**：5 个 v6 臂 bundle 的 `calibration` 均为 `null`（测试打印 `calibration=false`），故 `calibrated_probability == raw_probability ==` 训练期评估所用概率。这使得 eval-JSON 的 `regime_separation` lift 成为**直接验证目标**（不存在校准策略错配）。
- 在 12 个固定阈值 `[0.10…0.25]` 上重算 ew_hit / normal_hit / precision / recall / F1（全 evaluation split）。
- `final_probability`（叠加 5 个门控 family overlay）仅作敏感性参照，非主指标。

### 2.3 指标定义（与 `apps/worker/src/probability/threshold/decision/metrics.rs` 一致）
- **hit**：prob ≥ threshold。
- **ew_hit_rate**：PreWarningBuffer（早期预警 regime，20d）行中超过阈值的比例（早期预警召回）。
- **normal_hit_rate**：Normal regime 行超过阈值的比例（**误报率**，越高误报越多）。
- **precision** = TP / 预测正例；**recall** = TP / 实际正例（label ≥ 0.5，共 98 例）；**F1** = 2PR/(P+R)。
- **regime_separation lift**：某 regime 平均概率 / Normal regime 平均概率（**阈值无关、尺度无关**）。

---

## 3. 验证：复现一致性（决定性前提）

重算的 regime_separation lift 与 eval-JSON 参考值在全部 5 臂 × 4 lift 上**完全一致**（|diff| = 0.000000）：

| 臂 | pw_lift | ew_lift | in_crisis_lift | cooldown_lift |
|----|---------|---------|----------------|---------------|
| baseline | 3.636468 ✓ | 1.274455 ✓ | 1.812615 ✓ | 1.154678 ✓ |
| move | 3.363254 ✓ | 0.905205 ✓ | 1.814605 ✓ | 0.866387 ✓ |
| bank | 3.182896 ✓ | 1.367910 ✓ | 2.444163 ✓ | 1.127881 ✓ |
| auction | 3.209699 ✓ | 1.421434 ✓ | 2.060241 ✓ | 1.266673 ✓ |
| all | 3.050518 ✓ | 1.286384 ✓ | 2.388056 ✓ | 0.958373 ✓ |

且五臂 regime 计数完全相同（normal 17549 / in_crisis 2953 / pre_warning_buffer 909 / positive_window 338 / post_crisis_cooldown 645，合计 22394），证实 regime 划分来自数据集而非模型。**复现可信，后续判定建立在已验证的概率输出上。**

> 注：本报告决策指标在**全 evaluation split（22394 行）**上计算；task-14 引用的 recall_ew / normal_hit 来自 eval-JSON `threshold_diagnostics`，是在**校准行子集**上算的。两者数值不同属预期（口径不同），跨臂相对比较仍成立。

---

## 4. 尺度无关判别力（阈值无关 lift，已验证）

| 臂 | pw_lift | ew_lift | in_crisis_lift | cooldown_lift | normal_avg |
|----|---------|---------|----------------|---------------|------------|
| baseline | 3.636 | 1.274 | 1.813 | 1.155 | 0.1205 |
| move | 3.363 (−7.5%) | **0.905 (−29.0%)** | 1.815 (+0.1%) | 0.866 (−25.0%) | 0.1195 |
| bank | 3.183 (−12.5%) | 1.368 (+7.3%) | **2.444 (+34.8%)** | 1.128 (−2.3%) | 0.0963 |
| auction | 3.210 (−11.7%) | **1.421 (+11.5%)** | 2.060 (+13.7%) | **1.267 (+9.7%)** | 0.1039 |
| all | 3.051 (−16.1%) | 1.286 (+0.9%) | 2.388 (+31.7%) | 0.958 (−17.0%) | 0.0901 |

要点：
- **MOVE 的 ew_lift 0.905 < 1.0**：MOVE 特征把早期预警行的平均概率压到正常行之下——对预警模型是方向性错误。in_crisis 几乎不动（+0.1%），cooldown 变差（−25%）。
- **bank 的 in_crisis +34.8%** 是最大单项增益，但 ew 仅 +7.3%、pw −12.5%。
- **auction 全面改善**早期预警 + 危机中 + 冷却（ew/in_crisis/cooldown 全正），仅 pw 略降。
- 注意 `normal_avg`：baseline 最高（0.1205），all 最低（0.0901）——各臂概率**尺度不同**，这是固定阈值比较的混淆来源（见 §6）。

---

## 5. 固定阈值决策指标（τ = 0.177，全 evaluation split）

按要求在公共阈值（baseline 的 final_threshold = 0.177）重算：

| 臂 | ew_hit | norm_hit（误报） | recall | precision | F1 |
|----|--------|------------------|--------|-----------|-----|
| baseline | 0.3245 | 0.1843 | 0.5714 | 0.0110 | 0.0216 |
| move | 0.2255 | **0.2198** | 0.5714 | 0.0103 | 0.0202 |
| bank | 0.2486 | 0.1582 | 0.3878 | 0.0089 | 0.0173 |
| auction | 0.2948 | 0.1601 | 0.5714 | **0.0124** | **0.0242** |
| all | 0.2343 | 0.1521 | 0.3673 | 0.0089 | 0.0173 |

**直接读表会误导**：baseline 在 τ=0.177 的 ew_hit 最高（0.3245），看似「最好」。但这是因为 **baseline 概率尺度最高**（normal_avg 0.1205），在绝对阈值上「最响」。bank/all 尺度低，同一绝对阈值下触发更少。单看此表无法区分「特征更好」与「只是更响」。这正是 §6 要解决的。

（绝对 precision/F1 很低是**基率效应**：正例仅 98/22394 = 0.44%，阈值又在 ~20% 行上触发；跨臂**相对**比较才是有意义的信号。）

---

## 6. 尺度混淆与公平比较：匹配误报率分析

为同时剥离**阈值修复效应**与**概率尺度效应**，把各臂放到与 baseline 部署点**相同的误报率**（normal_hit = 0.1843）上比较早期预警召回（对 12 点扫描线性插值）：

| 臂 | ew_hit @ 匹配误报 | 隐含阈值 | vs baseline |
|----|-------------------|----------|-------------|
| baseline | 0.3245 | 0.177 | 0%（参照） |
| **auction** | **0.3816** | 0.126 | **+17.6%** |
| bank | 0.3072 | 0.128 | −5.3% |
| all | 0.2778 | 0.125 | −14.4% |
| **move** | **0.1429** | 0.240 | **−56.0%** |

正标签召回（label ≥ 0.5）在同一误报率下：

| 臂 | recall @ 匹配误报 | vs baseline |
|----|-------------------|-------------|
| baseline | 0.5714 | 0% |
| auction | 0.5714 | 0% |
| move | 0.5237 | −8.4% |
| bank | 0.4565 | −20.1% |
| all | 0.3673 | −35.7% |

**解读**：在相同误报预算下，**只有 auction 提高早期预警召回（+17.6%）**；bank 略低（−5.3%），all 明显低（−14.4%），move 崩溃（−56%）。正标签召回上 auction 与 baseline 持平但 precision/F1 更优，bank/all/move 均更差。

> 方法说明：匹配误报率（normal regime 命中率）是早期预警系统公平比较的标准操作点控制——它等价于 ROC 的 FP-rate 对齐。隐含阈值为插值估计；但下节 **F1 全域占优检验是精确计数、无插值**，结论一致，故判定稳健。

---

## 7. F1 / precision 全域占优检验（精确、无插值）

在全部 12 个扫描阈值上逐一与 baseline 比较：

| 臂 | F1 优于 baseline 的阈值数 | precision 优于 baseline | 平均 F1 差 |
|----|---------------------------|--------------------------|------------|
| move | **0 / 12** | 0 / 12 | −0.0018 |
| bank | **0 / 12** | 0 / 12 | −0.0035 |
| auction | **11 / 12** | 11 / 12 | **+0.0020** |
| all | **0 / 12** | 0 / 12 | −0.0049 |

- **move / bank / all 在每一个阈值上都被 baseline 压制**（F1 与 precision 双输）。
- **auction 在 12 个阈值中 11 个 F1、11 个 precision 优于 baseline**（唯一例外是最高阈值 0.25，baseline 以微弱优势反超）。

这是与 §6 插值无关的**精确证据**，与 lift（§4）、匹配误报（§6）三者收敛：**auction 增益、move/bank/all 被压制**。

---

## 8. 逐臂判定

### MOVE → 留监控背景层（明确）
- ew_lift **0.905 < 1.0**（−29%）：把预警行排到正常行之下，方向性错误。
- 匹配误报 ew_hit **−56%**（五臂最差）；正标签召回 −8.4%。
- 12 阈值 **0/12** F1 占优；in_crisis 持平（+0.1%）、cooldown 变差（−25%）。
- 唯一正面 Brier −6.1% 是概率拟合改善，**不转化为决策价值**（来自正常行多数，非危机判别力）。
- **判定**：MOVE 特征损害早期预警判别，不进入生产决策特征集；MOVE 指标保留为监控/背景信息。

### bank → 留监控背景层（临界，比 MOVE 接近）
- **真实强项**：in_crisis_lift **+34.8%**（全部臂最大单项增益），ew_lift +7.3%。
- **但不转化为前瞻预警价值**：匹配误报 ew_hit −5.3%、正标签召回 **−20.1%**、12 阈值 **0/12** F1 占优、logloss +3.2% 变差、recall_ew −29.9%（task-14）。
- bank 的增益集中在「**危机进行中**」识别，而非「**危机将至**」预警；对前瞻性危机预警模型非明确胜利。
- **判定**：留监控背景层。若生产范围未来扩展到「当前危机检测」，bank 的 in_crisis 增益将重新变得有吸引力（建议届时单独复评 baseline+bank）。

### auction → 进模型（确认 task-14）
- 尺度无关判别力全面改善（ew +11.5% / in_crisis +13.7% / cooldown +9.7% / Brier −10.7%）。
- 匹配误报 ew_hit **+17.6%**（唯一提高早期预警召回的臂）。
- 12 阈值 **11/12** F1 与 precision 占优。
- **判定**：进模型。

### all 组合 → 不推荐
- 0/12 F1 占优、匹配误报 ew_hit −14.4%、正标签召回 −35.7%。组合不叠加收益，**MOVE 特征是其拖累**（与 MOVE 留监控一致）。

---

## 9. 生产特征集建议（交 task-16）

1. **采用**：`baseline 47 特征 + auction 臂特征`（auction 是唯一明确增益维度）。
2. **保留监控/背景层**：MOVE、bank（不进生产决策特征集）。
3. **不采用**：all 组合。
4. **后续（可选，非本次范围）**：
   - 匹配误报分析显示 auction 在更低阈值（隐含 τ≈0.126）表现优于其修复点（0.180）——生产 auction 臂的**阈值重调**可能 worthwhile（属阈值调优，与特征选择分离）。
   - 若产品扩展到当前危机检测，单独复评 baseline+bank。

---

## 10. 诚实性说明（「别硬凑」）

- **固定阈值单点表（§5）有尺度混淆**：baseline 概率最响，单点 ew_hit 最高是尺度假象；最终判定依据是**匹配误报（§6）+ F1 全域占优（§7）+ 尺度无关 lift（§4）三者收敛**，而非单点表。
- **bank 是临界判断**：其 in_crisis +34.8% 真实存在，未被抹杀；判「留」是因为它不转化为前瞻预警价值（正标签召回 −20.1%、0/12 F1 占优），而非因为它一无是处。
- **绝对 precision/F1 偏低**是基率效应（正例 0.44%），跨臂相对比较才是信号。
- **evaluation split 为单一 hold-out**：in_crisis/crisis 类增益可能含 split 特异性；但 0/12 与 11/12 的占优计数跨越整个阈值扫描，结论稳健。
- 复现已逐位验证（§3），判定建立在已验证概率输出上。

---

## 11. 代码与产物清单

| 文件 | 说明 |
|------|------|
| `apps/worker/src/commands/pipeline/dataset/formal.rs` | 新增 `task15_fixed_threshold_reeval` 测试（复现 + 扫描 + 写 JSON） |
| `tmp/task15-inspect-eval.mjs` | eval-JSON 结构探查 |
| `tmp/task15-extract-ref.mjs` | eval-JSON 参考 lift 提取 |
| `tmp/task15-analyze.mjs` | 验证 + τ=0.177 对比 + 扫描分析 |
| `tmp/task15-verdict.mjs` | 匹配误报 / 自有阈值 / F1 占优 / lift 汇总（判定脚本） |
| `tmp/task15-fixed-threshold-results.json` | 复现结果（5 臂 × 12 阈值扫描 + regime_separation） |
| `reports/task-15-fixed-threshold-reeval-20261213.md` | 本报告 |

**约束遵守**：未重训（概率输出固定）；`--no-activate`（active 指针仍为 `us_formal_family_hybrid_20261212T022437`）；未 git commit；本次新增/修改文件仅限上表所列（与 task-14 文件并列，同树 WIP）。