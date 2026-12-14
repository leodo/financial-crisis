# task-13 归一化 null→0 污染修复 + 阶段 1 重测报告

日期：2026-12-12。执行：agent-15（路 2 前置，治本）。范围：修复"训练 split 后启动特征的 null→0 归一化污染"这一系统性 bug（apps/worker 归一化管线），在修好的归一化上重建数据集（feature_set_version bump）+ 重训阶段 1 特征（IG/CCC + SOFR−IOER 拼接 + Sahm）--no-activate，并重测阶段 1 结论是否改变。**未 git commit（用户 WIP 同树）。**

前置报告：reports/task-9-full-retrain-20261212.md（agent-13 发现本 bug 并给出归因链）。

## 1. 结论速览

1. **污染机制确认**：null→0 发生在训练侧归一化统计 `apps/worker/src/model.rs::build_feature_stat`——缺失特征被 `.unwrap_or_default()` 当成 0.0 计入 mean 与 variance（分母=全部行）。数据集/快照层（crates/domain）本身是干净的（缺失=不插 key）。IG/CCC pctile 训练统计由干净的 ~55.0/31.6 被污染成 27.4/35.6。
2. **修复（方案 A）**：mean/std 只在**有观测**的行上计算，`fill_value=观测 mean`；缺失行在 `normalized_features` 里填 mean→z=0，等价于逐特征 mask 且不丢行。单点改动，主头/family overlay/actionability/regime/评估打分全路径生效。全覆盖特征**逐位不变**（实测 41/90 特征统计 bit-identical）。4 个新单元测试 + fc-domain 71 / fc-worker 270 通过（唯一失败为已知无关 WIP 项）。
3. **阶段 1 判决：改变，从"明确净偏负"变为"混合（calibration 与 60d 转好、5d/20d 分离仍低于基线）"**。归一化修复是原判决恶化的主因：全量包 calibration 由 brier +52%/logloss +83%/ece +33%（vs 基线）回到 **brier −1.4%/logloss +4.5%/ece −6.7%**（与基线持平），60d 分离由 −13% 转为 **+26%**。但 20d 分离仍 −39%、5d 由 +16% 转为 −11%，故阶段 1 仍非"明确获胜"。
4. **IG/CCC 去留：仍建议移除，但理由需修正**。修复后 IG/CCC 系数幅度约减半（20d CCC pctile −1.27→−0.93，5d 近 0），但**残余拖累仍在**：去掉 IG/CCC 在 v4 与 v5 两套数据、修复后的归一化上，**所有指标一致变好**（v4：brier −18.5%、logloss −27.5%、20d pw +30%）。即原"IG/CCC 是主drag"应修正为"**归一化 bug 是主drag，IG/CCC 是较小的残余drag**"。移除建议维持（与 agent-13 一致），但紧迫性/幅度低于 task-9 估计；IG/CCC 作为独立信用压力监控信号仍可保留在概率包之外。

## 2. 诊断：null 在哪一步变成 0

### 2.1 管线逐层核查

- **特征物化层（crates/domain）——干净**。`build_formal_observation_feature_map`（formal_feature_runtime.rs:93-97）对 `formal_observation_feature_value` 返回 `None` 的 spec **直接不插入 key**（`if let Some(value)`）。数据集行的 `features_json` 里，启动日之前的行就是"没有这个 key"，不是 0。API 评估路径（apps/api/src/assessment/probability/features.rs:135-139）同样跳过 None。
- **训练行构造层（apps/worker）——干净**。`formal_row_to_training_row` 直接 `row.features.clone()`，不填充。
- **归一化统计层（apps/worker/src/model.rs `build_feature_stat`）——污染发生地**。旧代码：
  ```rust
  let values = rows.iter()
      .map(|row| resolve_probability_feature_value(feature_name, &row.features)
          .unwrap_or_default())   // ← None → 0.0，且计入分母 values.len()
      .collect::<Vec<_>>();
  let mean = values.iter().sum::<f64>() / values.len() as f64;
  ```
  缺失行被当成 **0.0** 参与 mean 与 variance，且分母是全部行数。对"训练 split 后启动"的特征（启动日前 ~50% 训练行无值），mean 被拉向 0、variance 被 0 质量点撑大。
- **归一化应用层（`normalized_features`）**：缺失行用 `fill_value`（=被污染的 mean）填充 → z=0。填充机制本身是"中性"的，但 mean 被污染后：(a) 观测行的 z 分数被系统性压缩/错位（mean 偏低、std 偏大）；(b) fill_value 本身也是错的。
- **评估/运行时打分层（crates/domain scoring.rs）**：用 bundle 里存的 `feature_stats`（含被污染的 mean/fill_value），与训练一致地错。

### 2.2 IG/CCC 训练统计实测（node:sqlite 读 data/fc-local.sqlite，tmp/task13-diag-contam-quantify2.mjs）

合并训练输入（主 formal_v4_main_1990_daily:20261212T101947 train 7161 + ext_stress train 1259 + ext_acute train 368 = 8788 行，1987-01-01..2009-08-13；另 ~108 行 topology repair 提升行使实际训练输入 8896）：

| 特征 | 有值/总行 | 污染统计（null=0，复算） | bundle 实际（T102925） | 干净统计（仅非 null） |
| --- | --- | --- | --- | --- |
| us_credit_ig_oas_pctile_expanding | 4260/8788（48.5%） | mean=26.66 std=35.21 | **mean=27.38 std=35.59** | **mean=54.99 std=31.61** |
| us_credit_ccc_oas_pctile_expanding | 4260/8788 | mean=26.85 std=35.40 | mean=27.56 std=35.77 | mean=55.38 std=31.71 |
| us_credit_ig_oas_stress_regime | 4260/8788 | mean=0.105 std=0.306 | mean=0.103 std=0.304 | mean=0.216 std=0.411 |
| us_credit_ccc_oas_stress_regime | 4260/8788 | mean=0.108 std=0.310 | mean=0.106 std=0.308 | mean=0.222 std=0.416 |
| us_sofr_ioer_spread_level | 0/8788（训练 split 全在 SOFR 起点 2018-04 前） | mean=0 std=1e-6 | mean=−0.0014 std=0.0130（来自 ~108 行 topology repair 提升行） | 仅提升行有值 |
| us_sahm_rule_built | 8788/8788（全覆盖） | 不变 | mean=0.397 std=0.685 | 同 |

复算的污染统计与 bundle 实际存储值吻合（差值来自 ~108 行 topology repair 提升行，本脚本未复现该内存步骤），**确认机制：null→0 发生在 `build_feature_stat`，数据集/快照层无污染**。

### 2.3 波及面（tmp/task13-per-feature-coverage.mjs）

污染不止 IG/CCC。合并训练 split 跨 1987–2009，大量特征晚启动，训练统计全部被 0 污染。覆盖扫描（tmp/task13-per-feature-coverage.mjs，8788 行近似）标记约 63 个候选特征将改变统计（含派生特征；该脚本对派生特征用近似 resolver，有少量误报）；**权威计数以 §5.1 的 bundle 逐特征比对为准：90 特征中 49 个改变、41 个 bit-identical**。代表性的改变特征：

- us_vix_level：8420/8788（1987–89 acute 行无 VIX）→ mean 19.12→19.85、std 8.80→8.01
- us_stlfsi_level：5702/8788（STLFSI 1990-12 启动）→ mean 0.153→0.239、std 1.03→1.28
- us_household_debt_service_level：1641/8788 → mean 2.96→15.37、std 6.01→0.32（污染最失真）
- us_baa_10y_spread_percentile_10y：4945/8788 → mean 34.5→61.4
- us_nfci_percentile_10y / us_stlfsi_percentile_10y：同上量级
- 联邦债务/赤字系列（world_bank 270 天可见性延迟+晚启动）：如 us_federal_debt_gdp_level mean 58.3→60.7、std 15.7→4.6
- IG/CCC 4 特征：见 §2.2
- 全覆盖特征（us_nfci_level、us_sahm_rule_built、us_fed_funds_level、us_unemployment_* 等）：**统计不变（零扰动）**。

（注：coverage_score 在 features map 里根本不存在——它不是 observation spec 产物，训练/打分全程 null→fill，属死特征，与本修复无关，另行记录。）

## 3. 修复方案（方案 A：mean/std 只用非 null 值）

### 3.1 改动（apps/worker，单点）

`apps/worker/src/model.rs` `build_feature_stat`：
- 旧：全部行 `.unwrap_or_default()`（null→0）后算 mean/variance，分母=全部行。
- 新：`filter_map(resolve)` 只收集**有观测**的行，mean/std 只在观测值上计算；`fill_value = 观测 mean`。
- 全空特征（无任何观测行）：mean=0、std=1.0（旧的退化路径 std=1e-6 下所有行 z=0，行为等价）。
- `normalized_features` 不动：缺失行仍填 `fill_value`（现在是干净的观测 mean）→ z=0。**效果**：缺失行对该特征权重的梯度贡献为 0（error×0），即该特征只在有观测的行上被学习——等价于逐特征 mask（方案 B/C 的效果），但行本身保留给其他特征，不丢样本。
- 主头（fit_logistic_model）、family overlay（train_family_overlays → train_probability_head）、actionability head（actionability/train.rs → fit_logistic_model）、regime pairwise（regime.rs 用 normalized_features）、Platt 校准与评估打分（scoring.rs 用 bundle 内 feature_stats）全部走同一 `build_feature_stat`，**单点修复全路径生效**。
- 选 A 而非 B/C 的理由：B（整行剔除）会连带丢掉这些行在其他特征上的有效信息（如 1987–89 行对 fed_funds 有效但对 VIX 无效）；C（限制特征到可用行）在实现上等价于 A+mask，而 A 的 fill=mean 已经给出逐特征 mask 效果，且对全覆盖特征**逐位不变**（无缺失行 → 新旧公式同值）。

### 3.2 回归测试（apps/worker/src/tests/training/feature_stats.rs，4 个新测试）

1. `build_feature_stat_excludes_missing_rows_from_mean_and_std`：2 缺失+2 观测（80/100）→ mean=90 std=10 fill=90（旧行为会得 mean=45）。
2. `build_feature_stat_full_coverage_is_unaffected_by_missing_row_fix`：全覆盖特征统计与经典公式逐位一致（零扰动断言）。
3. `build_feature_stat_all_missing_is_neutral_zero`：全空特征 mean=0/fill=0、归一化 z=0（退化行为保持）。
4. `normalized_features_mask_missing_rows_at_observed_mean`：缺失行 z=0、观测行 z=±1（mask 语义断言）。

`normalized_features` 提升为 `pub(crate)` 以便测试（lib.rs cfg(test) 导出）。

### 3.3 编译与测试

- `cargo test -p fc-worker feature_stats`：4 passed。
- `cargo test -p fc-domain`：71 passed（无改动，回归）。
- `cargo test -p fc-worker`：**270 passed / 1 failed**——唯一失败为已知无关项 `forward_crisis_raw_trend_family_caps_apply_on_supported_horizons`（用户 WIP，task-8/9 已记录；修复前基线即失败）。
- `cargo clippy -p fc-worker --lib --tests`：5 个 warning 全部为既有项（actionability/train.rs、probability.rs），无新增。

## 4. 数据集重建与零扰动验证

- feature_set_version：`feature_formal_v1_main_20261212_stage1full_v4` → **`feature_formal_v1_main_20261212_normfix_v5`**。
- 三套数据集重建（tmp/task13-rebuild-chain.ps1，21:02–22:04 本地，全部 EXIT=0）：
  - 主 `formal_v4_main_1990_daily:20261212T140310`（13489 行）
  - `formal_v1_ext_stress_1990_daily:20261212T140331`（13492 行）
  - `formal_v1_ext_acute_pre1990:20261212T140419`（14589 行）
- **v4→v5 逐行 diff（tmp/task13-diff-datasets.mjs）**：行数、split、label、日期集合全部一致（split_diff=0 label_diff=0 only_old/only_new=0）。**全部 observation 派生特征逐位一致**（us_vix/IG/CCC/SOFR/fed_funds/... 零 diff）。
- **唯一漂移：structural_score / trigger_score / overall_score**（约 13.4k 行），mean|Δ| 分别 0.035 / 0.048 / 0.030（0–100 量表，量级小）。归因：v4 快照计算（task-9，~09:27–10:19 UTC）早于 Road-B（agent-14）指标入风险引擎；v5 重建时风险引擎已见到 39 个指标（含 MOVE/KBE/KRE/XLF/拍卖/银行 filings/事件类），维度均值随之微移。这是 **Road-B 混杂**，与 task-9 §7 的 kaggle 混杂同性质，**与本修复正交**。
- 为把"归一化修复"与"Road-B 漂移"解耦，**主对比在 v4 数据集上进行**（v4 行与 task-9 完全相同，仅归一化代码不同）；v5 重训作为任务字面交付物并单独量化 Road-B 影响（§5.3）。
- 观测库自 v4 构建后无新入库（tmp/task13-diag-ingest-after-v4.mjs），重建仅为 provenance bump。

## 5. 重训与对比

全部 `bootstrap-formal-release --model-shape family_hybrid_v1 --no-activate --no-reload-api --updated-by agent-15`。`--release-id` 未被该子命令采用，产物用生成 ID；映射如下（均 train=8896 / calib=10280 / eval=22394，与 task-9 同口径；actionability head 四者均因 trainability preflight 失败而省略，可比）：

| 代号 | release_id | 数据集 | 特征 | 归一化 |
| --- | --- | --- | --- | --- |
| 基线 | us_formal_family_hybrid_20261212T022437 | v4 | 84（无阶段 1） | 旧 |
| T102925 | us_formal_family_hybrid_20261212T102925 | v4 | 90（含 IG/CCC） | 旧 |
| T103409 | us_formal_family_hybrid_20261212T103409 | v4 | 86（去 IG/CCC） | 旧 |
| **E1/T140508** | us_formal_family_hybrid_20261212T140508 | v4 | 90（含 IG/CCC） | **修复** |
| **E2/T140816** | us_formal_family_hybrid_20261212T140816 | v4 | 86（去 IG/CCC） | **修复** |
| **E3/T141326** | us_formal_family_hybrid_20261212T141326 | v5 | 90（含 IG/CCC） | **修复** |
| **E4/T141046** | us_formal_family_hybrid_20261212T141046 | v5 | 86（去 IG/CCC） | **修复** |

消融实现：临时注释 `crates/domain/src/probability_bundle/features.rs` 中 4 个 `FEATURE_US_CREDIT_*` 条目后重训，训毕已恢复（90 特征）。

### 5.1 修复生效的端到端证据（feature_stats，20d）

| 特征 | T102925（旧，污染） | T140508（修复） | 判定 |
| --- | --- | --- | --- |
| us_credit_ig_oas_pctile_expanding | 27.38 / 35.59 | **55.75 / 31.58** | 回到干净值（§2.2 估算 54.99/31.61） |
| us_credit_ccc_oas_pctile_expanding | 27.56 / 35.77 | **56.13 / 31.66** | 同上 |
| us_credit_ig_oas_stress_regime | 0.103 / 0.304 | **0.210 / 0.408** | 同上 |
| us_credit_ccc_oas_stress_regime | 0.106 / 0.308 | **0.217 / 0.412** | 同上 |
| us_sofr_ioer_spread_level | −0.0014 / 0.0130 | **−0.1167 / 0.0202** | 仅由 ~108 行有观测行计算 |
| us_sahm_rule_built（全覆盖） | 0.3970 / 0.6847 | 0.3970 / 0.6847 | **bit-identical** |

**零扰动验证（T102925→T140508 同 v4 数据集，90 特征逐一比对）**：41 个特征统计 bit-identical（全覆盖：structural/trigger/overall/external score、usdjpy、curve_10y2y、baa_10y_spread_level、baa_acceleration、nfci_level、fed_funds、unemployment、sahm 及仅由它们构成的派生特征）；49 个改变，全部为部分覆盖特征（VIX 8420/8788、SOFR、IG/CCC、STLFSI、real_gdp、recession、联邦债务/赤字、household_debt_service、BAA/NFCI/STLFSI percentile、coverage_score）及引用它们的派生特征（interaction__*__vix、tail_pos__vix/stlfsi、family_proxy__systemic_credit 等级联）。coverage_score 为死特征（全行缺失），仅退化 std 1e-6→1.0，z 均为 0，行为不变。**与 §2.3 波及面完全吻合。**

### 5.2 主对比（v4，干净归因，vs 基线 T022437）

| 配置 | 5d pw | 20d pw | 60d pw | brier | logloss | ece |
| --- | --- | --- | --- | --- | --- | --- |
| T102925 全量·旧 | +15.7% | −51.7% | −13.4% | +51.9% | +83.3% | +33.2% |
| T103409 去IG/CCC·旧 | +14.6% | −3.1% | −8.0% | +9.9% | +22.2% | +5.3% |
| **T140508 全量·修复** | −11.4% | −39.4% | **+26.2%** | **−1.4%** | +4.5% | **−6.7%** |
| **T140816 去IG/CCC·修复** | −5.9% | −21.0% | **+38.4%** | **−19.7%** | **−24.3%** | **−18.4%** |

（pw_lift/brier/logloss/ece 相对基线 T022437 的百分比变化；绝对值见 tmp 对比输出。）

**修复本身的效应（同特征集，旧→新）**：全量包 brier 0.1430→0.0928（−35%）、logloss −43%、ece −30%、20d pw +26%、60d pw +46%、5d pw −23%。去 IG/CCC 包 brier −27%、logloss −38%、60d pw +50%、但 20d pw −18%（修复改变了非 IG/CCC 部分覆盖特征——VIX/STLFSI/财政——的统计，旧污染归一化恰好在消融包 20d 上"碰巧有利"）。**calibration 改善在两种配置下一致且大；分离度改善/恶化依配置而异。**

### 5.3 v5（Road-B 混杂）与 IG/CCC 残余 drag

- **Road-B 漂移影响（同修复、同特征，v4→v5）**：全量 5d pw +24.7%、20d −0.8%、60d +4.8%、brier 持平；消融 5d +23.6%、20d −2.2%、60d +3.1%。→ Road-B 主要抬高 5d 分离，**不改变 20d/60d/calibration 结论**。
- **IG/CCC 残余 drag（同修复、同数据集，含 vs 去）**：
  - v4：T140508（含）vs T140816（去）→ 去后 brier −18.5%、logloss −27.5%、ece −12.5%、5d pw +6.2%、20d pw +30.3%、60d pw +9.7%。
  - v5：T141326（含）vs T141046（去）→ 去后 brier −17.4%、logloss −26.8%、ece −11.4%、5d pw +5.2%、20d pw +28.5%、60d pw +8.0%。
  - **两套数据、修复后归一化下，去掉 IG/CCC 一律变好** → 残余 drag 真实存在（训练确定性，无随机种子噪声）。
- **系数证据**：修复使 IG/CCC 系数幅度约减半（20d CCC pctile −1.267→−0.934、IG pctile −0.822→−0.407；5d 近 0），但 20d CCC pctile 仍是阶段 1 最大系数且为负——残余负关联（task-9 §5.4 时代/标签结构伪关联）未被归一化修复消除。

## 6. 阶段 1 判决是否改变 + IG/CCC 去留

**判决改变（从"明确净偏负"到"混合"）**：
- task-9 旧判决（旧归一化）：阶段 1 全量包 vs 基线 = calibration 大幅变差（brier +52%/logloss +83%/ece +33%）+ 20d/60d 分离变差 → 净偏负，IG/CCC 被指为主drag。
- 修复后（v4 干净对比）：**calibration 恶化基本消除**（全量包与基线持平，去 IG/CCC 包显著优于基线）；**60d 分离由负转正**（全量 +26%、消融 +38%）；**20d 分离仍低于基线**（全量 −39%、消融 −21%）；**5d 由 +16% 转为 −11%/−6%**。
- 结论：阶段 1 **不再是"明确输家"**，但也**未成为"明确赢家"**——calibration 与 60d 获胜、5d/20d 分离仍落后。原判决中"calibration 灾难"与"60d  deficit"两半被归一化修复推翻；"短中期分离落后"这一半仍成立。

**IG/CCC 去留：仍建议移除，但修正归因**。
- 证据：修复后去掉 IG/CCC 在 v4/v5、所有指标一致变好（§5.3），且 20d CCC pctile 仍是最大负系数阶段 1 特征。
- 修正：原"IG/CCC 是主drag"应改为"**归一化 bug 是原判决恶化的主drag；IG/CCC 是修复后仍存在的较小残余drag**"。task-9 低估了归一化 bug、高估了 IG/CCC 的相对贡献。
- 操作建议：(a) 概率包移除 4 个 `us_credit_*` 特征（与 agent-13 一致，消融证据支持）；(b) IG/CCC 作为独立信用压力监控信号可保留在概率包之外（其分位数/ regime 对信用周期仍有描述价值，只是对 20d 危机分类是噪声）；(c) 若保留，须接受 20d pw_lift 与 calibration 的可见折损。
- 对路 2 的意义：MOVE/银行股/拍卖特征同样"训练 split 后启动"，接入概率包前归一化已修好，阶段 2 消融可在干净统计上进行；且本修复表明**阶段 2 消融应继续在 v4 口径（或显式控制 Road-B 混杂）上做 A/B**，以免把 Road-B 漂移误记为特征效应。

## 7. 附注

- 代码改动（未 commit）：
  - `apps/worker/src/model.rs`：`build_feature_stat` 修复（mean/std 仅用观测值；全空退化 mean=0/std=1.0；`fill_value=观测 mean`）+ `normalized_features` 提升 `pub(crate)`。
  - `apps/worker/src/lib.rs`：cfg(test) 导出 `normalized_features`。
  - `apps/worker/src/tests/training/feature_stats.rs`（新，4 测试）+ `tests/training/mod.rs`（注册）。
  - `crates/domain/src/probability_bundle/features.rs`：消融期间临时注释 4 个 `FEATURE_US_CREDIT_*`，**训毕已恢复原状**（最终 90 特征，无净改动）。
- 本修复对路 2（阶段 2 特征消融：MOVE/银行股/拍卖特征）的意义：这些特征同样"训练 split 后启动"（MOVE 2002、KBE 2005、KRE 2006、XLF 1998、拍卖 1994），接入概率包前归一化已修好，消融可在干净的统计上进行。
- 训练产物（artifacts/research/model-bundles|model-releases/generated/）：us_formal_family_hybrid_20261212T{140508,140816,141046,141326}{,-evaluation}.json。活动 release 指针未动（`--no-activate`），仍为 us_formal_family_hybrid_20261212T022437。
- 临时脚本：tmp/task13-diag-null-contamination.mjs、task13-diag-contam-quantify.mjs、task13-diag-contam-quantify2.mjs、task13-diag-manifest.mjs、task13-diag-ingest-after-v4.mjs、task13-diag-indicators-now.mjs、task13-diag-timeline.mjs、task13-per-feature-coverage.mjs、task13-feature-keys.mjs、task13-score-coverage.mjs、task13-score-drift.mjs、task13-diff-datasets.mjs、task13-list-v5-keys.mjs、task13-rebuild-chain.ps1；训练日志 tmp/task13-train-v4-full.log、task13-train-v4-noigccc.log、task13-train-v5-noigccc.log、task13-train-v5-full.log、task13-rebuild-chain.log。
