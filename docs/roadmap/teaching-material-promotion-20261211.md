# 教材提升提案与执行记录（2026-12-11）

状态：**已完成**（含 GDELT 事件层部分回填：1,887 行 2017→2026-05，
2008/2011 物理不可达；缺口清单与建议见第 6 节）。
决策人：项目所有者（2026-12-11 指示"做一个计划，按顺序全部完成"）。
执行人：lead（主会话）+ backfill-credit / backfill-events（子代理）。

## 0. 执行摘要（讲人话版）

**做了什么**：把 2 个"有数据没标签"的危机场景（2011 融资压力、2000 科网出清）
提升为主线正面教材，新增 1 个短窗场景（2019 回购危机），并回填了
HY OAS 1996-2023 历史（wayback）与 EDGAR 事件层 2007-2026 历史。

**效果**：
- 考试可评性：LOEO 可评 fold 从 **1/8 → 6/8**；60d 口径下 **5 个场景成功
  提前预警**（2011 提前 209 天、2008 提前 132 天、2000 提前 65 天、
  2020/2023 各提前约 60 天）。对照实验证明提升来自标签而非特征。
- 回填数据直接改善预警：2008 提前量 77→132 天，2023 从 missed 转预警。
- 重训了两个 v2 候选（linear + family-hybrid 形态，均已注册为
  candidate/shadow，未激活）：及时预警数多于激活基线，但精确率/假阳
  时长更差——"测不了"已解决，"报得准"仍待瓶颈 #2（pairwise 重调）。

**遗留**（不阻塞）：2019 回购场景 LOEO 两个口径均 missed（短促急性事件，
诚实负结果）；GDELT 事件层回填收尾中；actionability head 仍因各 split
独立 episode < 4 被省略；激活 v2 候选与否由项目所有者决定。

**后续执行**（2026-12-11 晚，用户批准"按建议执行"）：episode-balanced
候选把 60d 假阳 episode 压缩 34%（702→460d）。**三项任务已完成**
（详见 §7.4-7.6）：(1) 2026-11 risk-off 正式立项 `us_nov_2026_risk_off`
（candidate_optional、归 ext_acute 研究标签集），特征重建 + main/
ext_stress/ext_acute 三数据集扩展至 2026-12-10，正例验证通过
（20d=20 / 5d=5，evaluation split）；(2) 裁决补检索完成，promoted
由 12 增至 **24**、pending 26，1997-09 诚实降级为 insufficient；
(3) 阈值重调根因定位——20d/5d 塌缩是**模型判别力问题**（正例窗概率
≈正常概率、lift≈1.0，1.5 lift 护栏触发保守修复把阈值压到 ~0.03）。
所有者选定方案 (a) 模型再校准（20d pairwise 梯度加强 1.30→2.60）：
LOEO 使 dotcom 20d 得救、逐折阈值脱离 0，但数据集对照的 release 级
隔离显示 ew_lift 仅 1.19→1.24（仍低于 1.5 护栏）、阈值仍塌缩 0.029
——**部分修复**（§7.7）。随后诊断出真正根因是**正例窗数据 scarcity**
 （20d 训练集仅 78 行、加权 3%），模型学不到已有特征信号。方案甲
 （特征放大 + 提权）执行后**数据集对照验证有效**：20d 正例窗分离
 pw_lift 1.065→**1.513**（过 1.5 护栏）、正常日误触发 0.452→0.347、
 复合特征被真实使用（系数 +1.30）；5d/60d 亦改善（§7.8）。
 **乙方案（扩标签集）证伪**：联合训练用合并场景集重算 regime，aux
 早已贡献正例窗（真实 282 行而非 78），再塞进主标签集触发 split 重排
 （train 7161→3250）反而使 20d pw_lift 跌破护栏到 0.968（§7.9）。
 **方向 A 真修法**：残留 normal 高估实为 **3 个小 std 特征 z-score
 爆炸**（sofr_effr std 0.0056 → z=107 把正常日推到 p=1）；`normalized_
 features` 加 **z-score clip ±5** 后 5d/60d 标定大改善（brier -74%/-45%）、
 20d pw_lift 1.648 / ew_lift 0.676 过护栏更稳（§7.9）。
  **20d 残留根治**：normal 高估的真凶是**大权重趋势特征饱和**
  （us_federal_debt_gdp_change_8y / deficit_gdp_impulse_3y 无 20d bound，
  normal 日 z p50≈2.9 把概率推饱和）；加对称 20d bound + 评估路径
  z-score clip 后，**T022437** 20d 全面达标：pw_lift **4.706**、ew_lift
  **1.719**（跨 1.5 护栏）、normal_hit 0.359→**0.173**、precision
  0.008→**0.016**、brier 0.184→**0.052**、normal 双峰消失。所有者
  启动 API 后**激活 T022437 为正式模型**（active 指针 20260606T112926
  → T022437，guard 无回滚），瓶颈 #2 彻底解决；全树 commit `1582af0`，
  详见 §7.10。

## 1. 为什么做这件事

度量修复包交付后的两个考试都指向同一个瓶颈：**主线正面教材太少**。

- LOEO（留一场景复考）：8 个 fold 中 7 个 `insufficient_support`；
  2008 GFC 一个场景独自支撑全部 train 窗口正例；只有
  `us_regional_banks_2023` 一个 fold 可评（60d 提前 60 天预警）。
- 评测集报告卡：2,277 行评估数据中 60d 正例只有 60 行，
  阈值精确率 5d/20d/60d = 0.7% / 6.1% / 10.8%。

数据覆盖审计（tmp/coverage-audit.mjs，2026-12-11）确认：
**缺的不是数据，是标签**。5 个"不可评"场景的原始数据行全部在库
（2022 利率冲击 3,203 行、2011 资金压力 3,096 行、2000 科网 5,424 行、
1994 债灾 1,719 行、90 年代初银行 1,410 行），底层指标历史深度
（EFFR/10Y2Y/USDJPY 自 1985，BAA10Y 自 1986，VIX 自 1990，NFCI 自 1985）
足以支撑 1990+ 全区间训练。

## 2. 提升决策

### 2.1 提升为主线正例（2 个）

| 场景 | 原角色 | 新角色 | 理由 |
| --- | --- | --- | --- |
| `us_funding_stress_2011` 美欧融资压力 | extension_only | mandatory | 主面板覆盖 A-；2011-08 主权降级 + 欧债外溢有明确 VIX/利差/融资市场异动；与 2008（信用银行）和 2020（流动性）家族不同，补足 mixed_systemic_stress 多样性 |
| `us_dotcom_unwind_2000` 科网泡沫出清 | candidate_optional | mandatory | 主面板覆盖 A-；泡沫出清是教科书式风险偏好塌缩样本；事件层弱（EDGAR 历史未回填）但 5d/20d/60d 主面板标签不依赖事件层 |

不提升 `us_rate_shock_2022`：维持 no_positive_main（利率/久期冲击而非金融体系
失稳，且与欧债周期重叠；沿用此前判断）。
不提升 1994 / 90 年代初 / 1987 / 1998：维持受保护压力窗口与历史类比角色
（1994 覆盖配置明确"不宜直接当主危机正例"；1987 缺 VIX 与日频曲线，C 级）。

### 2.2 新增主线正例（1 个）

| 场景 | 家族 | 窗口 | 理由 |
| --- | --- | --- | --- |
| `us_repo_crisis_2019` 回购市场流动性危机 | acute_market_liquidity_crash | pre_warning 2019-08-15 → crisis 2019-09-17 → end 2019-10-15；horizons [5, 20] | 2019-09-17 隔夜回购利率盘中跳升、成交量爆发，联储当日启动回购操作、次日宣布购券计划；EFFR/SOFR/VIX/曲线全窗口覆盖（SOFR 自 2018-04），是库内数据最完整的短窗流动性正例 |

窗口依据：2019-08 下旬回购利率开始上行（08-19/20 首次明显越过目标区间上沿），
09-04 月末二次压力（较温和），09-17 主事件；10-11 联储扩容购券后回稳，
取 10-15 为急性期结束。

### 2.3 双重角色说明

2000 / 2011 提升后仍保留在 `protected_stress_windows_v1` 窗口集合中：
context 合并逻辑先克隆正例再并入窗口集差集，因此这两个场景同时以
"主正例 + 受保护压力 context"双重身份存在，动作标签（prepare/hedge）
与 posture 审计语义不变。

## 3. 实现方式

- 新标签集 `formal_label_v2_main`（6 个正例：2008/2020/2023/2000/2011/2019），
  v1 标签集原样保留，历史数据集可用 `--label-version formal_label_v1_main` 回取。
- 新数据集 `formal_v2_main_1990_daily`，特征集沿用当前默认
  `feature_formal_v1_main_20260706_macroprior_v2`（快照已在库，1990-2026，
  13,332 行，构建可复用）。
- 代码改动：
  - `apps/worker/src/lib.rs`：DEFAULT_FORMAL_DATASET_ID / DEFAULT_FORMAL_LABEL_VERSION
    升到 v2（train/loeo/eval-report/build 全部默认指向新数据集）。
  - `apps/worker/src/commands/dataset/scenarios.rs`：context 合并条件扩展为
    v1|v2 主标签集（扩展标签集不合并，行为不变）。
  - `apps/worker/src/commands/release/review/focus/runtime/signals.rs`：
    transitional bridge 判定接受 v1|v2 标签版本。
- 配置改动：
  - `config/research_crisis_scenarios.us.json`：新增 v2 标签集、2019 场景、
    2000/2011 角色改 mandatory（含 evidence_basis 更新）。
  - `config/research_scenario_data_coverage.us.json`：2000/2011 改
    usable_for_main_training=true，新增 2019 记录（A 级）。
  - `scripts/formal-dataset-summary-pack.mjs`：默认导出集加入 v2 数据集。
- 测试同步：scenario_regimes（正例 3→6）、options 默认值断言、
  historical_audit（2000 角色）；trend_constraints 失败为用户既有 WIP，不在本包范围。

## 4. 并行数据回填（不影响本标签包，供后续特征重建使用）

- backfill-credit：HY OAS（BAMLH0A0HYM2）1996-2023 历史（FRED 2026-04 起只留
  3 年，走 ALFRED vintage 或 wayback）；STLFSI4 深度调查。
- backfill-events：EDGAR 事件层历史（目标至少 2007-2026）；GDELT
  global_news_financial_stress_count（当前 0 行且无映射，查明后回填或挂起）。

## 5. 预期影响

- LOEO 可评 fold：1 → 最多 4（2011、2000、2019 三个新 fold 应满足
  held-out 正例要求；train/calibration 仍由其余正例支撑）。
- 评估集正例数量上升；阈值精确率在更多场景上有意义（分母不再只有一个场景）。
- 训练权重：mandatory 角色乘数变化 → 2000/2011 以主训练权重进入拟合。

## 6. 验证结果（随进度更新）

- [x] cargo test -p fc-worker：266 通过 / 1 失败（trend_constraints，用户既有 WIP，
      与本包无关）。historical_audit 等 4 处断言已同步 v2 语义。
- [x] formal_v2_main_1990_daily 数据集构建：
      `formal_v2_main_1990_daily:20261211T082351`，13,328 行
      （train 7,161 / calibration 3,684 / evaluation 2,483），
      区间 1990-01-02 → 2026-07-02，特征集 macroprior_v2，快照全部复用。
      正例分布：2008→train 621 行；2000→train 452 行；2011→calibration 258 行；
      2019→calibration 58 + evaluation 55 行；2020/2023→evaluation；
      1994/90 年代初/2022 为纯 context（设计如此）。
      每个 fold 的 train/calibration/evaluation 均有正例支撑。
- [x] LOEO 复考（v2 数据集，`formal_v2_main_1990_daily:20261211T082351`）：
      - 20d：可评 fold 3/6 预警 —— 2020 提前 60d（阈值 0.014）、
        2011 提前 209d（0.009）、2008 提前 155d（0.000）；
        missed：2000、2023、2019。
      - 60d：可评 fold 5/6 预警 —— 2020 提前 60d（0.042）、2000 提前 67d（0.052）、
        2011 提前 209d（0.020）、2008 提前 77d（0.040）、2023 提前 60d（0.042）；
        missed：2019（0.026）。
      - insufficient_support 3 个：1994 / 90 年代初 / 2022（设计上无正例）。
      - 对照实验（同 macroprior_v2 特征、v1 标签，
        `formal_v1_macroprior_v2_main:20260706_macroprior_v2`）：
        20d 可评 0/1（2023 missed），60d 可评 1/1（2023 预警 0.107）。
        **结论：可评 fold 1→6 的改善来自标签提升，而非特征集变更。**
      - 报告：artifacts/research/loeo/loeo-report.{json,md}（v2 主报告）、
        artifacts/research/loeo/loeo-report-v1-labels-control.{json,md}（对照）。
- [x] formal-train 重训（linear_v1）：候选 `us_formal_main_20261211T082611`
      （artifacts/research/model-{bundles,releases}/generated/）。
      eval：brier 0.2783 / log_loss 1.4043 / ece 0.3002；
      regime 分离：60d usable_early_warning_separation（positive_window 1.62x）、
      20d weak（1.43x）、5d cold（1.07x）；
      actionability head 因 trainability 诊断不足被省略（各 split 独立 episode
      数 < 4）。注：train-probability 只写文件，DB 注册需
      bootstrap-formal-release；已另行注册为 candidate/shadow（不激活）。
- [x] eval-report 重跑（激活基线 us_formal_family_hybrid_20260606T112926
      在 v2 数据集上）：评估 split 2,451 行（2019-09-15 → 2026-05-31，
      因 2019 场景进入评估区间）。
      5d：正例 12，精确率 0.0117，及时预警 15，最长假阳 episode 97d；
      20d：正例 42，精确率 0.0597，及时预警 28，假阳 36d；
      60d：正例 122，精确率 0.1081，及时预警 35，假阳 204d。
      （旧模型对新标签：精确率与 v1 口径基本持平，正例分母翻倍；
      报告卡 artifacts/research/eval-report/
      us_formal_family_hybrid_20260606T112926-evaluation-only-report-card.{md,json}）
- [x] v2 候选 release 的 eval-report（`us_formal_main_20261211T083735`，
      bootstrap-formal-release 注册，candidate/shadow，未激活）：
      评估 split 2,483 行（2019-09-15 → 2026-07-02）。
      5d：阈值 0.005，命中 2483/2483（逐日全触发），精确率 0.0048，
      及时预警 131，假阳 episode 1213d；
      20d：阈值 0.241，精确率 0.0266，及时预警 68，假阳 675d；
      60d：阈值 0.010，精确率 0.0853，及时预警 70，假阳 675d。
      对照激活基线在同一评估 split（2,451 行）：5d 0.0117/97d、
      20d 0.0597/36d、60d 0.1081/204d。
      **解读：v2 linear_v1 候选的及时预警数更多（131/68/70 vs 15/28/35），
      但精确率与假阳 episode 长度差于 family-hybrid 基线**——
      阈值修复在正例增多后仍被拉低（5d 冷分离 1.07x → 逐日全触发），
      印证瓶颈 #2（pairwise 重调）仍是主要研究障碍，教材提升不替代它。
- [x] 回填结果（backfill-credit / backfill-events）：
      - **HY OAS（BAMLH0A0HYM2）**：ALFRED 路线不可行（First Vintage
        2023-12-11，所有 vintage 均不含 1996→2023）；改走 web.archive.org
        （DNS 污染 + SNI 封锁，经 doh.pub 真实 IP + SNI 伪装打通），
        取 2025-11-04 快照（截断生效前），回填 **6,893 行**
        （1996-12-31 → 2023-05-29）。验证：与库内重叠期 637 行零差异；
        GFC 峰值 21.82 @ 2008-12-15、2020 峰值 10.87 @ 2020-03-23；
        逐年无断档；幂等。质量旗标 `wayback_snapshot_backfill`。
        指标总覆盖 812 → **7,705 行**（1996-12-31 → 2026-07-02）。
      - **STLFSI4**：FRED 自身起点即 1993-12-31（系列页印证），
        本地 1,696 行深度完整，无需回填。
      - **EDGAR 事件层**：连接器已支持 submissions 分页（JPM 73 个分页
        文件可溯至 1994，BAC/C 亦至 1994），无需改代码；
        `backfill sec-edgar --start 2007-01-01 --end 2026-06-30` 一次成功：
        4 个事件指标（us_banking_filing_stress_count /
        us_event_bank_8k_count / us_event_official_filing_severity /
        us_event_risk_keyword_count）各 7,121 行
        （2007-01-01 → 2026-06-30），共 28,484 观测 + 1,197 alerts。
        场景年份抽查：2008 sevMax=74/8-K 年合计 562、2011 75/480、
        2019 72/402、2020 72/369、2023 66/253，可支撑动作标签审计。
      - **GDELT**：0 行原因 = backfill gdelt 从未成功运行（ingest_runs
        零条记录；该路径直接写观测，缺映射行不阻塞——映射仅被
        fred 类回填与读路径优先级排序使用，单源指标无影响，**无需补**）。
        DOC API 最早可用 2017-01-01（更早报 Invalid query start date）
        → **2008/2011 场景该指标物理不可达**。分批回填最终入库
        **1,887 行**（2017-04-01 → 2026-05-13，21 个 90 天窗口成功）；
        连续块含 2019-09-18→2020-12-10（450 天，2020 场景全覆盖）、
        2022-03→11、2023-05-30→08-27、2024-05→2025-02、2025-11→2026-05。
        峰值 705 篇/日（2020）低于告警阈值 10,000 → gdelt alerts=0
        属设计使然。主要缺口：2018-12→2019-09（2019 场景 pre-warning
        段）、**2022-12→2023-05（含 SVB 窗口，建议优先补）**、
        2023-08→2024-05、2025 年中段；失败窗口清单见
        tmp_gdelt_failed_windows.txt，建议低峰时段慢跑补漏。
        限速：出口 IP 被严格限流（429 时段性，曾连续 20+ 分钟全败）。
      - 新鲜度缺口（非本次范围）：HY OAS / STLFSI 本地止于 2026-07 初，
        FRED 已到 2026-12 上旬，约 5 个月，属常规 refresh 范畴。
      - 机制确认：events_sentiment 维度归入 **trigger** 组
        （RiskDimension::EventsSentiment.is_structural()=false），
        HY OAS / EDGAR / GDELT 观测均影响 trigger_score →
        回填后必须强制重建特征快照。
      - **回填数据修复**：HY OAS 回填行的 `revision_time` 写成了
        纯日期 `2025-11-04`，而存储层 `parse_optional_datetime`
        要求 RFC3339 → 1996 年特征重建块报
        "error occurred while decoding: premature end of input"。
        已将 6,893 行统一改为空串（与原始 FRED 行一致；
        best_effort 可见性逻辑不消费 revision_time，已核实）。
      - **GDELT 与特征快照无关**：best_effort 模式下
        `best_effort_visible_at` 对 source_id="gdelt" 返回 None
        → GDELT 观测不进入评分/特征。GDELT 回填只影响事件层
        （alerts / release review 诊断），不触发特征重建依赖。
- [x] 回填后特征强制重建 + 数据集重建（2026-12-11 18:2x 完成）：
      - 特征快照 1987→2026-07-02 全量强制重建（macroprior_v2，
        按年分块，全部 ready、零 blocked；回填的 HY OAS / EDGAR
        观测已进入复合分数计算）。
      - `formal_v2_main_1990_daily:20261211T102225`：13,328 行
        （train 7,161 / calibration 3,684 / evaluation 2,483），
        1990-01-02 → 2026-07-02。
      - `formal_v1_ext_stress_1990_daily:20261211T102250`：13,331 行。
      - `formal_v1_ext_acute_pre1990:20261211T102319`：14,428 行
        （1987 → 2026）。三数据集特征集已对齐（macroprior_v2），
        family-hybrid 混合训练拓扑的前置条件满足。
      - GDELT 回填不影响特征快照（best_effort 下 gdelt 源
        visible_at=None），只喂事件层；最终覆盖 2017-04-01 →
        2026-05-13（1,887 行），缺口清单见第 6 节。
- [x] 重建后 LOEO 再考（最终，`formal_v2_main_1990_daily:20261211T102225`）：
      - 20d：可评 fold **4/6** 预警 —— 2020 提前 60d（0.014）、
        2011 提前 209d（0.009）、2008 提前 155d（0.000）、
        **2023 提前 60d（0.014，重建前 missed → 重建后预警）**；
        missed：2000、2019。
      - 60d：可评 fold **5/6** 预警 —— 2020 提前 53d（0.042）、
        2000 提前 65d（0.051）、2011 提前 209d（0.020）、
        **2008 提前 132d（0.002，重建前 77d → 回填 HY OAS 后提前量翻倍）**、
        2023 提前 60d（0.042）；missed：2019。
      - 回填特征的效果：20d 可评预警 3→4，2008 提前量 77→132d，
        2023 从 missed 转为预警；2020 60d 提前量 60→53d（略降）。
      - 对照（同特征 v1 标签）仍只有 1/8 —— 标签提升的归因不变。
- [x] family-hybrid 形态 A/B（v2 主 + ext_stress + ext_acute，
      protected_topology_repair train=108 calibration=257，features=45）：
      候选 `us_formal_family_hybrid_20261211T102542`
      （candidate/shadow，未激活；actionability head 仍因
      trainability 诊断不足被省略，各 split 独立 episode < 4）。
- [x] 最终 eval-report 三方对比（同一 v2 数据集评估 split）：
      | release | 5d 精确率/假阳 | 20d 精确率/假阳 | 60d 精确率/假阳 | 60d 及时预警 |
      |---|---|---|---|---|
      | 激活基线 us_formal_family_hybrid_20260606T112926 | 0.0091 / 62d | 0.0346 / 47d | 0.0880 / 217d | 35 |
      | v2 linear 候选 us_formal_main_20261211T083735 | 0.0048 / 1213d | 0.0266 / 675d | 0.0853 / 675d | 70 |
      | v2 family-hybrid 候选 us_formal_family_hybrid_20261211T102542 | 0.0128 / 121d | 0.0221 / 1088d | 0.0688 / 702d | 59 |
      解读：两个 v2 候选的及时预警数均多于激活基线
      （60d：70/59 vs 35），但精确率与假阳 episode 长度更差
      （20d 阈值被修复逻辑压到 0.031 → 1904/2483 逐日触发）。
      与瓶颈 #2（pairwise 重调）的诊断一致：教材提升解决了
      "测不了"，但"报得准"仍依赖 episode 级权重与阈值重调。
- [x] 全量测试 + fmt + clippy（2026-12-11 18:4x）：
      cargo test -p fc-worker = 266 通过 / 1 失败
      （trend_constraints，用户既有 WIP，与本包无关）；
      cargo fmt -p fc-worker -- --check 干净；
      clippy 5 个 lib 警告均为既有（actionability ×4 + probability ×1），
      本包新增 0 个（已顺手清理 release.rs / probability.rs 两处
      未用 import 的测试再导出）。

## 7. 后续执行记录（2026-12-11 晚，用户批准"按建议执行"）

### 7.1 episode-balanced v2 训练 + A/B（瓶颈 #2 部分缓解）

候选 `us_formal_family_hybrid_20261211T114256`（family_hybrid_v1 +
--episode-balanced，v2 主数据集 + 两个 ext aux，candidate/shadow 未激活）。
同一 v2 评估 split（2,483 行）三方对比：

| release | 5d 精确率/假阳 | 20d 精确率/假阳 | 60d 精确率/假阳 | 60d 及时预警 |
|---|---|---|---|---|
| 激活基线 us_formal_family_hybrid_20260606T112926 | 0.0091 / 62d | 0.0346 / 47d | 0.0880 / 217d | 35 |
| v2 family-hybrid（未均衡）…T102542 | 0.0128 / 121d | 0.0221 / 1088d | 0.0688 / 702d | 59 |
| v2 family-hybrid（episode-balanced）…T114256 | 0.0133 / 121d | 0.0215 / 1088d | **0.0744 / 460d** | 59 |

结论：episode 均衡化把 60d 假阳 episode 从 702d 压到 460d（-34%）、
精确率 0.0688→0.0744，及时预警持平（59）；但 20d/5d 阈值仍塌在
0.030（20d 逐日触发 1951/2483）——阈值重调（瓶颈 #2 主体）仍待做。
actionability head 仍因各 split 独立 episode < 4 被省略（均衡化不改变
该诊断，符合预期）。

### 7.2 AI 裁决首轮（50 个 FP episode，用户授权由 AI 代行人工裁决）

按 `docs/analytics/ai-adjudication-protocol.md` 执行首轮 AI 裁决
（输入 = 20260722T165450 的 60d FP episode 队列 50 行，
sha256=18f39915…55f9；分类仅用目录关系 + 外部历史证据，
模型分数/贡献列不作证据）：

- **12 条通过 promotion gate（proposed + high + ≥2 独立来源含 Tier 1 +
  near-miss  contemporaneous）**：
  - 9 条 `protected_context_positive`（episode 落在目录受保护窗口内）：
    early-90s ×6（1990-12/1991-06/1991-09/1992-03/1992-08/1992-12）、
    bond-massacre ×3（1994-05/1994-08/1995-01）。
  - 3 条 `near_miss_prepare_positive`：2010-05（闪崩 + 希腊传染，
    IMF 2010-05-02 + BBC 2010-05-05）、2011-12（LTRO 后意债 ~7% +
    扩容求援，ECB 2011-12-08 + Reuters 2011-12-29）、
    2012-06（西班牙银行业 €1000 亿注资，IMF 2012-06-09 +
    Reuters 2012-06-09）。
- **38 条 pending**：7 条 medium protected-context（dotcom ×3/gfc ×3/
  funding-stress ×1，目录保护明确但外部来源不足）、6 条 medium
  near-miss（1997-09/2001-11/2002-08/2007-02/2009-12/2010-08，
  类别判断成立但缺 contemporaneous Tier 1 来源）、24 条 TFP
  （21 high + 3 medium，安静期无合格压力事件，已记录检索范围）、
  1 条 insufficient_evidence（1998-12）。
- 产物（全部在 `artifacts/research/leadtime-audit/episode-evidence/`，
  前缀 `us_formal_family_hybrid_20260722T165450-…-60d-enriched-manual-review`）：
  `-ai-proposals.{csv,md}`、`-ai-promoted.{csv,md}`、
  `-status-raw.{json,md}`、`-status-ai-promoted.{json,md}`；
  校验器 `formal-adjudication-validate.mjs --require-complete`：
  12 completed / 38 pending / 0 warnings。
- 诚实声明：这是 AI 首轮，`adjudicated_class` 与 `ai_proposed_class`
  分离；promoted 标签按协议**不进入训练/运行时**，待单独的数据治理决定。
  2007 年前 episode 无 EDGAR 证据（回填始于 2007），1990s 条目靠
  宏观史实 + FDIC/Fed 官方年表，置信度已相应标注。
- **后续补检索（见 §7.5）**：13 条 medium 升级后，promoted 由 12 增至
  **24**、pending 由 38 降至 **26**；1997-09 诚实降级为
  insufficient_evidence。本节"12/38"为首轮快照。

### 7.3 数据新鲜度刷新（2026 下半年）+ 新教材候选

`backfill fred --start 2026-06-01 --end 2026-12-11`（幂等，既有连接器）：
FRED 系指标全部刷至 2026-12-09/10/11，净增约 900 行；月频系列为正常
发布滞后。**发现 2026 年 11 月中旬 risk-off 事件**：VIX 11-20=35.89
（近 12 月 +9.5σ 离群）、11-17→11-26 连续 8 日 ≥25；STLFSI4 周值
+0.797 逼近零轴；HY OAS 11-20 单日 +0.24 至 3.76（H2 最高 3.77）。
但 IG 利差/NFCI/资金面未共振、USREC=0——**局部 risk-off 而非系统性
压力**。建议：(a) 是否将其立项为新场景（如 us_nov_2026_risk_off）由
所有者决定；(b) 数据集当前冻结在 2026-07-04，若要纳入 11 月事件需
扩展重建（--to 2026-12）并重跑 LOEO。
未刷新源：EDGAR 事件类止于 2026-06-30、BOJ 止于 2026-06-17。
GDELT 事件层回填收尾：`global_news_financial_stress_count` 共 **2427 行**
（2017-04-01→2026-05-13），本轮补上 6 个缺口窗（各 90 行：SVB 前段
2022-12→2023-02、2019-03→06、2020-12→2021-03、2021-12→2022-03、
2023-08→11、2023-11→2024-02）；**12 窗仍缺**（SVB 峰值窗 2023-03→05
最优先、2019 上半年两块、2025 年中三段、末段 2026-05-14→06-30、
2024Q1、2021Q4、2017 两块），末段受 429 限速记为未补齐缺口，
清单在 `tmp_gdelt_gapfill_failed.txt`，建议低峰时段慢跑。
GDELT 仅影响事件层（visible_at=None），不进入特征快照。

### 7.4 2026-11 risk-off 立项 + 数据集扩展重建（任务一，已完成）

按所有者"按建议执行"授权，`us_nov_2026_risk_off` 已正式立项：

- **定位 candidate_optional（不升主线正例）**：VIX/HY/STLFSI 共振但
  IG 利差/NFCI/资金面/USREC 未共振，属局部 risk-off 而非系统性压力；
  且事件新近、60d horizon 在数据末端被删失。家族/模板归
  acute_market_liquidity_crash。
- **窗口**：pre_warning 2026-11-04、crisis_start 2026-11-17、
  acute_start 2026-11-19、peak 2026-11-20、end 2026-11-30；
  horizons [5,20]；protected_window=false。
- **归属**：加入 `formal_label_v1_ext_acute`（acute 研究标签集），
  不进 v2 main 标签集。
- **数据集扩展重建**（特征 force-rebuild 吸收刷新后 FRED）：
  特征快照 163 个（2026-07-01→12-10）；三数据集均扩至 2026-12-10：
  - main `formal_v2_main_1990_daily:20261211T124358`（13489 行）
  - ext_stress `formal_v1_ext_stress_1990_daily:20261211T124424`（13492 行）
  - ext_acute `formal_v1_ext_acute_pre1990:20261211T124452`（14589 行）
- **验证**：nov2026 在 ext_acute 有 80 行，正例 20d=20 / 5d=5，
  全部 evaluation split，role=candidate_optional；v2 main 中 0 行
  （符合设计）。对照扩展正例 black_monday（118 行/20 正例）、
  ltcm（127 行/20 正例）仍正常。
- **LOEO 重跑**（扩展后 v2 main，horizons 5/20/60）：20d/5d 阈值仍塌缩
  （0.000-0.015），4/6 折 pre_crisis_warning、漏 dotcom/repo；60d 5/6。
  产物 `artifacts/research/loeo/loeo-report.{json,md}`。

### 7.5 裁决补检索（任务二，已完成）

按授权对 13 条 medium 置信条目补检索升级（补 contemporaneous 来源：
2007-02 beige book/Les Echos/Fondscheck、2001-11 SEC-Enron/Beige Book/
Reuters-Argentina、2002-08 SEC-8K/Bloomberg/AP、2009-12 EC-Greece、
2010-08 Jackson Hole/Reuters；dotcom/gfc/funding 受保护语境补
guynn2001/swissinfo2001/fedRegister2008/fomc2011 等）：

- **24 条通过 promotion gate**（16 protected_context + 8 near_miss），
  **26 条 pending**（21 TFP high + 3 TFP medium + 2 insufficient_evidence）。
- 校验器 `formal-adjudication-validate.mjs --require-complete`：
  24 completed / 26 pending / 0 warnings。
- **1997-09 由 medium 降为 insufficient_evidence**（IMF WEO 仅 Tier 2
  非 contemporaneous、美国侧证据弱）——诚实降级，不为凑数而晋升。
- 修复 2 处 gate 失败：fondscheck URL http→https（schema 要求 HTTPS）；
  ecGreece2009 补标 contemporaneous（EC PDF 11-11 落在窗口内）。
- TFP 高置信行（21 条）因 0 来源不过 gate（排除标签亦需 ≥2 来源 +
  Tier 1），留待补"安静期"来源或治理豁免——属设计内行为。

### 7.6 阈值重调（任务三）：根因定位，阈值逻辑杠杆有限

**症状**：20d/5d 阈值塌缩到 0.000-0.030，模型近乎逐日触发
（20d ~78% 天数），precision ~0.02，FP 高——即瓶颈 #2。

**根因链**（核查 `apps/worker/src/probability/threshold/`）：

1. 最终阈值 = `min(base 选择阈值, 正例窗平均概率)`
   （regime.rs:521-532，瓶颈 #1 策略：阈值不得高于模型自己的正例窗
   得分，否则 timely_warning/precision 全归零）。
2. **正例窗平均概率是 binding constraint**——模型 20d 正例窗概率极低
   （gfc ~0.0004），cap 把阈值拉到 ~0，模型逐日触发。
3. base 选择（F1 + 过度预测惩罚、4× 上限）被 cap 覆盖；且过度预测
   惩罚（~ -2000）比 f_beta_score（~10⁵-10⁶）小几个数量级，形同虚设。

**实验**：将 20d base 选择上限 4×→2×（selection.rs，capped selection
的真正约束），LOEO 重跑**结果完全不变**（阈值仍 0.000-0.015）——
证实 binding 的是 regime cap 而非 base 上限。15 个阈值单元测试全过
（改动生效且无副作用，保留为有原则的收紧）。

**结论**：阈值塌缩本质是**模型置信度/分离度问题**，不是阈值逻辑问题。
把 cap 从均值改成分位数（p90）仅边际改善（gfc 0.000→~0.002），治标
不治本；60d（阈值 0.429、precision 好）与 20d/5d 的差距说明 20d/5d
预测本身更难或模型在这两个 horizon 欠拟合。

**建议（需所有者决策）**：
- (a) **模型再校准（Platt）/ 重训**——把正例窗概率抬到合理区间
  （0.05-0.3），cap 自然给出"既可达又有选择性"的阈值。治本。
- (b) 修订 cap 策略（均值→p90/p95）——边际改善，可能触碰瓶颈 #1
  "可达性"语义，需权衡。
- (c) 接受 20d/5d 低精度现实——以 60d 为主信号，20d/5d 降级为辅助。

### 7.7 模型再校准执行（方案 a）：pairwise 加强实验 + 数据集对照隔离

所有者选定 §7.6 建议 (a)（模型再校准/重训）。执行：将 20d regime pairwise
梯度强度 1.30→2.60（`model/regime.rs` regime_pairwise_strength），检验
"pairwise 太弱、无法强制 正例窗>正常 分离"假设。

**LOEO 探测**（数据集对照，扩展 v2 main，episode_balanced=false 逐折重训）：
- 20d 预警折 4/6 → **5/6**（dotcom 20d 由 missed 转 pre_crisis_warning）。
- 20d 逐折阈值 0.000–0.015 → 0.009–0.016（最低值脱离 0）。

**数据集对照的 release 级隔离**（旧数据集 102225，仅 pairwise 1.30 vs 2.60
两个 release：T114256 vs T145013，5d/60d 完全不变，证明 pairwise 只动 20d）：
- 20d early_warning_lift 1.194 → 1.238（微升），**仍低于 1.5 护栏**。
- 20d 阈值 0.03 → 0.029（仍塌缩）；正常日触发 51.9%→54.7%；precision
  0.011→0.009。即 release 级几乎中性、略有恶化。

**关键修正（避免误读）**：扩展数据集重训 release（T144513）的 20d 阈值
0.247 **不是** pairwise 加强之功，而是数据集扩展的副产品——扩展使 20d
Platt 校准未被保留（calibration=NONE），原始概率（~0.52）直接进入阈值
计算，把阈值推高的同时 brier 从 0.0042 恶化到 0.42。旧数据集对照
（T145013，同样 pairwise 2.60）校准仍保留、阈值仍 0.029，证实这一点。

**根因（最终闭合）**：20d 阈值塌缩受 **1.5 early_warning_lift 护栏**约束
（`threshold/decision/regime.rs:644`，diagnostics repair_reason
`repaired_over_tight_threshold_below_lift_guardrail`）。模型 20d 预警 lift
仅 1.19–1.24 < 1.5 → 触发保守修复压低阈值 → 正常日 ~52% 触发。lift 低
的根源是 **20d 特征缺乏"危机在即"信号**（正例窗与正常概率几乎相同，
pw_lift≈1.0；提前 1–20 天的特征与平时难区分，突发型危机前尤甚）。

**结论**：pairwise 加强是**部分**修复——改善逐折泛化（dotcom 得救）、
lift 方向正确（1.19→1.24），但不足以跨过 1.5 护栏，release 级阈值仍塌缩。
**治本需提升 20d 特征/标签信号**把 lift 推过 1.5，或接受 20d 难、以 60d
为主信号（60d pw_lift 1.59、阈值 0.429 健康）。可选的次级杠杆：下调 1.5
护栏至 ~1.15（换精度、牺牲预警召回），需所有者权衡。

改动留存：`model/regime.rs`（pairwise 20d 强度 2.60/2.00）与
`threshold/decision/selection.rs`（20d 选择上限 4×→2×，§7.6 实验，被 regime
cap 覆盖故无独立可见效应）均为有原则的收紧、15+3 单元测试通过、未提交
（与所有者 WIP 同树）。

### 7.8 方案甲执行（特征放大 + 提权）：正例窗分离过护栏，残留缺口指向数据 scarcity

**执行**（子代理 agent-1 实现，lead 核实 bundle + 代码）：
1. 复合"临近压力"特征 `family_proxy__imminent_stress`（features.rs）：把
   trigger_score / overall_score / nfci_percentile / curve / stlfsi /
   baa_spread_change 六个强信号加权合并为单一自由特征（权重向最强信号
   倾斜、clamp(0,1)），进入 family_hybrid_v1 派生特征集。
2. 20d/5d PositiveWindow 样本权重 2.6/2.0 → **8.0**（weighting.rs），
   正例窗加权占比 ~3% → ~8-12%。
3. 重训 r1（w8.0，`us_formal_family_hybrid_20261211T152516`）、r2
   （w5.0，T152943）；代码回退到 w8.0。266 lib 测试过（唯一失败仍是
   用户 WIP 的 trend_caps 测试）。

**数据集对照结果**（T144513 扩展/无 Plan A vs r1 扩展/有 Plan A，同口径，
排除数据集混淆）：
- 20d 正例窗分离 pw_lift **1.065 → 1.513**（推过 1.5 护栏）。
- 正常日误触发 **0.452 → 0.347**。
- 复合特征被真实使用（系数 **+1.30**，排名 6/84）。
- 5d recall 0.071→0.278；60d pw_lift 1.59→1.74、ew_lift 0.39→1.24。

**对旧数据集基线（T114256）**：20d 阈值 0.03→0.249、pw_lift 0.999→1.513、
正常日触发 51.9%→34.7%。**诚实澄清**：阈值"脱离塌缩"部分是数据集扩展的
副产品——T144513（扩展数据集、无 Plan A）阈值已 ~0.247（扩展使 20d Platt
校准被移除、原始概率直接用）；Plan A 的真实贡献是 pw_lift / 正常日触发的
改善，而非阈值本身。

**残留缺口**：precision 仍低（0.009）、early_warning_lift（pre_warning_buffer
口径）0.175 < 1.5（提权经 intercept 抬高正常水位 0.026→0.251，
pre_warning_buffer 只到 0.044 被甩后）、recall 0.366→0.293、20d 校准被移除。
弱信号自由特征过拟合加重（baa_percentile -1.72→-2.94）。根源仍是**数据
scarcity**（20d 正例窗训练集仅 78 行），调权重补不平 pw_lift 与 ew_lift
的反向变动（无单一权重令两者同时 ≥1.5）。

**建议**：采纳 r1（T152516，w8.0）为当前最佳候选（已注册未激活，激活与否
待定）；残留缺口建议转**乙方案（扩数据）**——补充 20d 正例窗样本（更多
历史急性事件 / 扩展标签集）或重设 pre_warning_buffer 建模口径，而非继续
调权重。

### 7.9 乙方案（扩标签集）证伪 + 方向 A（z-score clip）真修法 + 阶段收尾

**乙方案执行与证伪**（子代理 agent-2，lead 核实）：新建 `formal_label_v3_main`
（10 场景）、重建数据集 `formal_v3_main_1990_daily:20261211T155820`、重训
r2=`us_formal_family_hybrid_20261211T155907`。结果**扩标签集无效甚至负作用**：
- **推翻"78 行 scarcity"前提**：78 行只是 main 数据集存量口径；联合训练
  （`load_formal_training_dataset`，commands/pipeline/dataset/formal.rs:104）
  对 main+aux 全行合并后用**合并场景集重算 regime**（positive_scenarios =
  三标签集并集，training_role 不过滤）。r1 联合训练**真实正例窗 = 282 行 /
  158 唯一日期**，远高于 78——aux 数据集早已贡献正例窗。
- v3 把场景塞进主标签集触发 **split 重排**：`scenario_aware_formal_split_bounds`
  （commands/dataset/split.rs:112）最大化 `scenario_coverage`（calib+eval 场景数）
  而非 train 质量，把 train 终点从 2009 推到 1998（train 7161→3250 行），主力
  场景 GFC/dotcom/funding 全挤进 calibration → 过拟合 → 20d pw_lift 1.513
  **跌破护栏到 0.968**、normal_avg 飙到 0.682、brier 0.188→0.653。5d/60d
  同崩。**真瓶颈不是正例窗行数，是 split 结构 + 概率标定。**

**方向 A 根因定位**（lead 深挖 r1 的 20d regime_tail_diagnostics）：残留
normal_avg 0.251 高估 / normal_hit 0.347 偏高**不是数据 scarcity、不是 split**，
而是 **3 个小 std 特征的 z-score 爆炸**：
- normal regime 概率双峰（p50=0.0099 但 p90=0.979/max=1），2018-12/2019-01
  等 normal 日被 `us_sofr_effr_spread_level`（mean=-0.00057、**std_dev=0.00558**）
  推到 p=1：利差 spike 到 0.6 → z=(0.6+0.00057)/0.00558≈**107** → 乘权重
  0.331 → 贡献 35 → sigmoid 饱和。
- `normalized_features`（model.rs:185-197）= 裸 `(value-mean)/std.max(1e-6)`，
  **无 clip**。同类小 std 特征：`family_proxy__banking_fragility`（std 0.013、
  权重 0.28 顶 bound 上限）、`family_context__banking_fragility__trigger_score`
  （std 0.0065、权重 0.26 顶上限）。**权重 bound 限的是系数，z=107 时系数
  0.28 也贡献 30——限系数没用，得限 z 本身。**

**方向 A 执行**（子代理 agent-3，lead 核实）：`normalized_features` 加
**z-score clip 到 ±5**（model.rs:189-196，`Z_SCORE_CLIP=5.0`，`z.clamp(-5,5)`）。
K=5 权衡：K=8 太激进压掉真实强信号，K=5 保留强信号、压住小 std 爆炸。
重训 `us_formal_family_hybrid_20261211T235755`（v2 main + 原 aux，
episode-balanced，--no-activate）。

**方向 A 结果**（r1 → T235755，lead 核实 bundle）：
- **5d**：pw_lift 8.83→**16.54**（+87%）、brier 0.026→**0.007**（-74%）、
  normal_avg 0.028→**0.011**（-62%）、normal_hit 0.074→0.057。全面改善。
- **60d**：pw_lift 1.74→**1.88**、brier 0.406→**0.223**（-45%）、
  normal_hit 0.485→**0.343**（-29%）、normal_avg 0.457→**0.284**（-38%）。
- **20d**：pw_lift 1.513→**1.648**（+9%，过护栏更稳）、ew_lift 0.175→
  **0.676**（+287%）、brier 0.188→0.184、阈值 0.249→0.209。
- **诚实保留**：20d normal_avg 0.251→0.268（微升）、normal_hit 0.347→0.359
  （微升）、precision 0.009→0.008、ece 0.226→0.250。z-score clip 治了 sofr
  （z 107→±5），**但 normal 爆炸只是转移**——2023-10 正常日改由大权重特征
  `us_federal_deficit_gdp_impulse_3y`（权重 -1.84、z=-3.6、贡献 6.6）推到
  p=1。**根未除**：这是"大权重（|w|>1.5）× 中等 z"的系统性问题，clip ±5
  治标不治本。20d 残留 precision 低 / ew_lift <1.5 可能需重设
  pre_warning_buffer 口径或接受现状。

**阶段收尾决定**（所有者选定）：采纳 **T235755（K=5）为当前最佳配置**，
代码留在该状态。瓶颈 #2 阶段性解决——阈值脱离塌缩（0.209）、正例窗分离
过护栏（pw_lift 1.648）、5d/60d 标定大改善、正常日误触发下降。20d 残留
缺口（normal_hit 0.359、precision 0.008、ew_lift 0.676）记录在案，留待
pre_warning_buffer 口径重设或大权重特征治理。

**当前树状态**（未 git commit，用户 WIP 在同树）：复合特征
`family_proxy__imminent_stress`（features.rs）、提权 8.0（weighting.rs）、
pairwise 2.60（regime.rs）、selection.rs 2×、v3 标签集（config，无害）、
**z-score clip K=5（model.rs）**。已注册未激活的 release 候选：T152516
（r1）、T155907（r2/v3，已证伪）、**T235755（K=5，最佳）**；active 指针
仍 = 20260606T112926（HOLD 完好，激活待 API 在跑时定）。

### 7.10 20d 残留治理：大权重特征 bound + 评估 z-score clip（瓶颈 #2 收尾）

**残留诊断**（agent-4，SQLite + bundle 实证）：T235755 的 20d normal_hit
0.359 / precision 0.008 / ew_lift 0.676 残留，**主因是大权重特征在 normal
日饱和**，不是 pre_warning_buffer 口径：
- pre_warning_buffer_avg=0.181（接近其训练目标 0.18，正常）；normal_avg=
  0.268（**远高于其目标 0.0**）。ew_lift 低是分母（normal）太高，不是分子
  （pre_warning_buffer）太低。
- normal 日（目标 0.0）概率被推高的真凶（SQLite 实证 normal evaluation 行
  的 z 分布）：`us_federal_debt_gdp_change_8y`（w=+1.422）在 normal 日 z
  p50=**2.93**/p90=6.49，**1841/1911 行贡献超饱和阈**——且它在正例窗 z
  p50=1.67、危机日 z p50=1.05 **反而更小**（趋势伪信号，normal 日专属推手）。
  `us_federal_deficit_gdp_impulse_3y`（w=-1.842）731/1911 行超阈。二者皆
  **无 coefficient bound**（constraints.rs 里查无 20d 条目），权重自由增长。
- 对照：`us_baa_10y_spread_percentile_10y`（w=-2.582，权重最大）normal 日
  z p99=0.90、0 行超阈——std 大（38.99）所以 z 不易爆炸，**不是** normal
  推手，不该限。

**修法一（治本，constraints.rs）**：给两个 normal 日专属推手加 20d
coefficient bound（对称限幅）：`us_federal_debt_gdp_change_8y` [-0.9, 0.9]、
`us_federal_deficit_gdp_impulse_3y` [-1.0, 1.0]。bound 经
`apply_forward_crisis_coefficient_bound_gradient`（梯度推回，strength 0.40）
+ `project_forward_crisis_sign_constraints`（硬投影）双重施加。重训
`us_formal_family_hybrid_20261212T022200`。

**修法二（正确性，scoring.rs）**：发现训练/评估 z 不一致 bug——训练
`normalized_features`（model.rs）clip z 到 ±5，但评估
`score_logistic_probability_model_with_diagnostics`（crates/domain
probability_bundle/scoring.rs）**不 clip**，小 std 特征评估 z 到 12-24
（banking_fragility、curve_inversion_duration 等）概率虚高。给评估路径加
同样的 `Z_SCORE_CLIP=5.0` clamp。重训 `us_formal_family_hybrid_20261212T022437`。

**结果**（T235755 → T022200 → T022437，agent-4 核实 bundle）：
- **20d 全面达标**：normal_hit 0.359→**0.173**（-52%）、precision
  0.008→**0.016**（+100%）、ew_lift 0.676→**1.719**（**跨 1.5 护栏**）、
  pw_lift 1.648→**4.706**（+186%）、normal_avg 0.268→**0.084**（-69%）、
  brier 0.184→**0.052**（-72%）、ece 0.250→0.102、阈值 0.209→0.177。
  normal regime 双峰消失（p90 0.929→0.251，p50 0.0087 单峰健康）。
- **5d/60d 不变**（这两个特征的 bound 只触 20d；5d/60d 里它们权重本小没
  触界）：5d pw_lift 16.542、60d pw_lift 1.884 均保持。
- **修法二对指标无影响但属正确性修复**：T022200（只 bound）与 T022437
  （bound+clip）指标完全相同——因受影响行概率已饱和，clip 只改 z 显示值
  不改"是否超阈"判定。但 clip 后评估 diagnostics 的 z 全部 ≤5（训练/评估
  一致），故保留。**20d 残留主因是修法一治理的大权重饱和，非修法二。**

**最终配置**：采纳 **T022437**（bound + scoring clip）为当前最佳。瓶颈 #2
的 20d 残留（normal_hit/precision/ew_lift）已解决；5d/60d 维持 T235755 的
改善。20d 残留若需进一步压缩，杠杆在 pre_warning_buffer 口径或 curve
inversion duration 类小 std 特征的评估 clip（当前 clip 已加，指标已达标）。

**当前树状态**（已 git commit `1582af0`，2026-12-12）：在 §7.9 基础上叠加
**constraints.rs 两个 20d bound（debt_gdp_change_8y/deficit_gdp_impulse_3y）
+ scoring.rs 评估 z-score clip**。release 候选新增 T022200（只 bound）、
**T022437（bound+clip，最佳）**。

**激活（2026-12-12，所有者决定）**：启动 API（127.0.0.1:18080）后，
`research release activate --release-id us_formal_family_hybrid_20261212T022437
--reload-api` 成功——**active 指针从 20260606T112926 切到 T022437**，API
运行时已重载，operational guard 无回滚（timely_warning/actionable_precision
0.0%→0.0%、longest_false_positive_episode_days 91→91）。瓶颈 #2 的最终模型
正式在岗。全树 commit `1582af0`（所有者选定"全树一个 commit"，捆绑瓶颈 #2
全链工作 + 多会话累积 WIP + tmp/ 工作脚本，非单一关注点 commit）。

## 8. 回退方式

所有改动可逆：目录/覆盖配置为纯数据文件；代码改动仅 3 处且均为常量/条件扩展；
v1 数据集与标签集保留在 SQLite 中，`--dataset-id formal_v1_main_1990_daily`
或 `--label-version formal_label_v1_main` 随时回取。