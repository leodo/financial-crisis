# task-19：Web UI 优化批次 1（红绿灯统一）+ 批次 2（上下文补齐）实施报告

- **日期**：2026-12-13
- **执行**：agent-18（受 lead 委派）
- **范围**：apps/web/src（批次 1 建议 1/2/3 + 批次 2 建议 4/5/6/7）；未 git commit（用户 WIP 同树）。
- **依据**：reports/ui-review-proposals-20261213.md（task-18 评审报告，13 条建议中的前 7 条对应本两批）。
- **数据验证**：实施前用 fetch 实采本地 API（fc-api 18080，demo 模式 as_of 2026-05-30）确认数据形态：
  - `/api/assessment/history` 13 点（2025-06-04 ~ 2026-05-30），含 posture / time_to_risk_bucket / posture_trigger_codes / posture_blocker_codes / overall_score；最近一次档位变化 2025-12-31（prepare/now）→ 2026-01-30（normal/normal）。
  - `/api/assessment/current`：posture=normal、bucket=normal、overall=54.7、mvp=observe、probability_input_status=usable；historical_analogs 7 条含 lead_time_days（6–47 天）/ similarity_score（38.8–74.4）/ peak_score。
  - `/api/indicators` 12 项，全部含 change_30d / percentile / level / quality_grade。

---

## 批次 1：红绿灯统一

### 1.1 新增组件

| 文件 | 作用 |
|---|---|
| `apps/web/src/components/RiskLevelChip.tsx` | 统一风险档位芯片。三套刻度（posture 四档 / timeBucket 四档 / riskLevel L0-L4）映射到同一四档色阶 low/mid/high/critical，色板复用 surfaces.css 的 hero 四色（#5b6874 / #245ea8 / #ba6b11 / #b24335）。内建 `auditOnly` "参考"角标（评审建议 1 的"参考态不占 tone 语义、用角标"）。另导出 `riskChipTier` / `riskChipTone` / `probabilityBandTier` 纯函数。 |
| `apps/web/src/components/ThresholdPositionBar.tsx` | 阈值位置条（"温度计"）。背景按现有 describeProbabilityBand 四带（<15% / 15–30% / 30–50% / ≥50%）着色，叠加当前值游标（按当前值所在带着色）+ 进入线刻度（竖线 + "对冲线 30%" 小标签）。轴域 = max(阈值×1.3, 当前值×1.2, 0.3)，避免刻度贴边。阈值 ≤0 时降级为"未配置进入线"单段条。带 role="img" aria-label 与 caption（"阈值相对位置，不是剩余天数，也不是自动交易信号"）。 |
| `apps/web/src/styles/risk-level.css` | 上述组件 + 批次 2 元素的全部样式（经 styles.css @import 注册）。芯片规则用双类名（0,2,0）压住 `.probability-tile span` 等上下文单类+元素选择器（0,1,1），避免 display/color 被覆盖。 |

### 1.2 芯片接入 6 处（评审建议 2 清单）

1. **顶栏主结论卡**（`App.tsx` buildOperationalStatusItems + OperationalStatusStrip）：生产态挂 timeBucket 芯片，参考态挂 posture 芯片 + "参考"角标；`OperationalStatusItem` 增加可选 `chip` 字段，卡片在 label 与 value 之间渲染芯片。
2. **hero**（`sections.tsx` DecisionHeroSummary）：hero-value 下新增 `.hero-chip-row`，并排 posture 芯片 + timeBucket 芯片；参考态两枚都带"参考"角标（hero 主值此时是 MVP 标签，底层档位仍可见）。
3. **"离风险还有多远"风险时距**（`sections.tsx` DecisionRiskHorizon 第一格）：bucketLabel 下挂 timeBucket 芯片（参考态带角标）。
4. **概率卡分位带标签**（`components.tsx` ProbabilityTile tile-head）：原 `<em>占线标签</em>` 改为 `.tile-head-badges` = 分位带芯片（低位/准备区/对冲区/防守区，色阶按 probabilityBandTier）+ 原占线标签。带标签首次以可见芯片呈现（此前只存在于 bandNote 文案里）。
5. **指标表 level 列**（`views/indicators/useIndicatorsViewModel.tsx`）：scoreDetail 由纯文字 `levelLabel` 改为 riskLevel 芯片（"L2 压力"等），title 注明"颜色与全站风险档位一致"。
6. **drivers 摘要"执行结论"**（`views/drivers/useDriversViewModel.tsx`）：经 `MetricItem.chip`（panelHelpers 扩展，Metric/MetricGrid 透传）挂 posture 芯片；参考态挂 MVP 芯片 + 角标。value 由 postureLabel 改为 timeBucketLabel（节奏信息移入芯片，避免芯片与正文重复），hint 改为"执行节奏与风险时距分开展示；节奏是结论，时距是窗口，均不等于自动交易信号"。

### 1.3 顶栏主结论 tone 修复（建议 1）

- 原逻辑：`tone: probabilityAuditOnly ? "watch" : "ok"` —— 生产态 defend（bucket=now）也显示绿色。
- 新逻辑（App.tsx）：
  - 生产态：`worstTone(riskToneFromTimeBucket(bucket), riskToneFromPosture(posture))`。时距 normal/months→ok、weeks→watch、now→risk；节奏 normal→ok、prepare/hedge→watch、defend→risk。取较严重者，保证"风险高但运行正常"不再显示全绿。
  - 参考态：tone 由 MVP code 派生（observe→ok、prepare/hedge→watch、defend→risk），"参考态"身份改由芯片角标承载（不再占用 tone 语义）。
  - 顶部 summary 拆两维度：`运行正常/运行信号需关注/需要先处理 · 风险处于 X 档`（或参考态：`参考态主结论 X`）；strip 边框 tone = 两维度取 worst。
- 主结论卡 detail 追加"最近档位变化：…"一句（复用批次 2 的 describeRecentPostureChange；见 2.2，仅决策视图有 history 数据时生效）。

### 1.4 阈值位置条接入（建议 3）

- **三张概率卡**（ProbabilityTile）：模型异常警告块之后、`probability-distance-summary` 之前插入位置条（5d→defend_p5d、20d→hedge_p20d、60d→prepare_p60d）。原有文字口径全部保留：占线比例、差多少个百分点、离触发线倍数、"不是剩余天数"、"不是自动交易信号"。位置条 caption 重复关键口径，图形与文字同源。
- **最近动作线卡**（DecisionRiskHorizon 第二格）：`buildRiskDistanceSummary` 新增 `nearestBar`（最近一条带阈值的动作线的 value/threshold/label）；参考态下 nearestValue 本就是"当前不按阈值解读"，此时不渲染位置条，避免与文案矛盾。

### 1.5 批次 1 回归结果

- `tsc -b`：0 错误。
- vitest：47 个既有测试全过（App.test 16、DecisionView.test 27、api.test 4）——均为自包含纯函数测试，未受结构重排影响。
- 新增 `apps/web/src/renderSmoke.test.tsx`（jsdom + 真实本地 API，API 不可达时自动 skip）：
  - **8 视图全部可渲染**（decision/drivers/events/backtests/audit/indicators/sources/method），每个视图断言运营状态条 + 主结论卡芯片挂载；
  - decision 额外断言：hero 2 芯片、3 张概率卡分位带芯片、≥3 个阈值位置条；
  - indicators 断言：表格 level 芯片（含 "L\d" 文本）；
  - drivers 断言："执行结论" metric 芯片；
  - **参考态路径**：mock 把 `mvp_risk_state.probability_input_status` 改为 reference_only → "当前处于参考态" notice 出现、`.risk-chip-audit` 角标芯片出现；
  - **恢复面板路径**：/api/assessment/current 500 → "本地评估服务当前不可用" + "避免把空数据误当成低风险"；/api/indicators 500（indicators 视图）→ "指标细项 当前无法完整显示"。
- 新增 tone 纯函数测试（App.test.ts，导出 riskToneFromTimeBucket / riskToneFromPosture）：4 条，含"生产 defend 不再是绿色"。

---

## 批次 2：上下文补齐

### 2.1 总风险分历史定位（建议 4）

- `useDecisionViewModel.ts` 新增 `buildOverallScoreHistoryPosition(assessment, history)`：取 as_of 之前的历史点（demo 数据下 12 个月度点），计算当前 overall_score 低于多少个样本、占比，输出类似：
  > 总风险 54.7 分，高于该窗口内 12 个月度样本中的 4 个（约 33%）。样本窗口 2025-06-04 ~ 2026-04-30（共 12 个月度点，约一年），样本量小，仅供参考；这是样本分位，不是概率，也不代表未来分布。如需"过去十年"级别口径，需要后端提供更长评估历史。
- 渲染位置：decision 视图"总风险强度怎么读"卡，当前档位描述之下（`.score-history-position` 小字卡样式）。历史点 <3 时不渲染。
- **诚实说明（数据限制）**：history 点只带 overall_score，没有结构分/触发分历史序列，因此评审里"结构/触发分各自补一句（可选）"**当前做不了**——需要后端在 history 点补 structural_score/trigger_score 字段（可并入评审 N3 的"历史指标快照"需求）。

### 2.2 "最近档位变化"卡（建议 5）

- 新共享模块 `apps/web/src/views/shared/postureChangeHistory.ts`：`describeRecentPostureChange(history)` 对历史点按日期排序做相邻 diff，找最近一次 posture 或 time_to_risk_bucket 变化，输出 headline（如 "2025-12-31 → 2026-01-30：执行节奏 保护性对冲 → 正常观察；风险时距 当下 → 常态"）+ detail（变化点生效条款/阻断条款的中文解释 + "此后档位已稳定约 N 天（按历史截面推算）" + "不是逐指标因果归因"口径句）。无变化时输出"历史窗口内未观察到档位变化"空态文案。
- 条款解释复用 `format/posture.ts` 的 describePostureClause；为其补充历史中实际出现的两个未知 code 的中文描述（`prepare_continuity_bridge` 档位连续性桥接、`prepare_probability_plateau` 概率高位平台），避免卡片露出裸 code。
- 渲染：decision 视图"今日与本周变化"区块**顶部**（变化卡之前），`.change-insight-card-posture` 高亮卡；无变化时用 RuleBox 空态。
- 顶栏复用：App.tsx 主结论卡 detail 追加 headline 一句。**限制**：assessmentHistory 按视图取数（仅 decision 视图拉取），因此该句只在决策视图顶栏出现——属 best-effort，未改动 useConsoleData 的取数结构。

### 2.3 类比 lead time 接入时距语境（建议 6）

- 注：此项随批次 1 一并实施（同文件 sections.tsx / logic.ts，避免二次改动）。
- `logic.ts` 新增 `describeAnalogReferenceContext(analog)`；DecisionRiskHorizon"历史参照"RuleBox 在既有 describeAnalogWindow（已含提前 N 天文案）之后追加：相似度（74.4/100）、历史峰值强度（71 分）、"提前量属于模板参照口径……不代表当前还剩多少天，动作升级仍需事件确认、数据新鲜度和规则层共振"。
- 既有的 analog 表"预警节奏"列 note（"不代表当前还剩多少天"）保留不动，两处口径一致。

### 2.4 指标 30d 箭头 + 分位位置条（建议 7）

- `useIndicatorsViewModel`（.ts → .tsx）：
  - **30d 变化**：percentileDetail 第一元素改为 `.indicator-change-{up|down|flat}` 芯片式文案（"30d ↓ 1.0（降温）"），颜色复用 numeric-value-up/down 色系（橙=升温、绿=降温、灰=持平），阈值 |Δ|≤0.05 记持平。每条注明"方向近似，不是升档/降档事件"（评审 N1 口径要求的显式提示）。change_30d 为 null 时显示"30d → 无可比变化 / 缺历史可比点"。
  - **分位位置条**：percentileDetail 第二元素为 0–100 微型位置条（`.percentile-bar` + 按 level 着色的 fill，复用批次 1 色阶）；percentileTitle 补"分位"后缀（"61.5% 分位"）。percentile 为 null 时显示"历史分位缺失"。
  - **摘要**："压力积累"卡 hint 追加"其中 30 天升温 N 个 / 降温 M 个（按 change_30d 方向近似，不是升档/降档事件）"。

### 2.5 批次 2 回归结果

- renderSmoke.test.tsx 扩展断言并全过：decision 视图 `.score-history-position` 存在、`.change-insight-card-posture` 存在且含"最近档位变化"、顶栏主结论 detail 含"最近档位变化"、"历史参照"含"模板参照口径"；indicators 视图 `.percentile-bar` ≥1、`.indicator-change-*` 存在。
- 最终全套：`tsc -b` 0 错误；vitest **62/62 通过**（原 47 + tone 4 + 渲染冒烟 11）；`vite build` 成功（产物正常分包）。

---

## 偏离建议之处与理由（诚实清单）

1. **结构分/触发分历史定位未做**：history 点只有 overall_score（实采验证），无结构/触发历史序列。替代方案：待后端 history 补字段后复用同一函数模式。已在 UI 文案中如实说明"如需更长历史口径，需要后端提供更长评估历史"。
2. **顶栏"最近档位变化"一句仅决策视图生效**：assessmentHistory 按视图取数（useConsoleData enabled 门控），其它视图顶栏无 history。未为此扩大取数面（避免非 decision 视图多一个 query 与加载门控变化）。
3. **months → ok 的 tone 映射按评审原文保留**，但对 bucket 与 posture 取 worst：prepare + months 组合会落到 watch，避免"节奏已升档但时距绿灯"的割裂。这是评审"取较严重者"括号建议的落地。
4. **drivers"执行结论" metric 的 value 从 postureLabel 改为 timeBucketLabel**：posture 标签移入芯片（带色），value 承载时距维度，避免芯片与正文同词重复。语义信息无损。
5. **建议 6 提前到批次 1 实施**：与批次 1 的 sections.tsx/logic.ts 改动同文件，一次改完减少回归次数；内容完全按建议 6 执行。
6. **概率卡分位带芯片（接入点 ④）是新增可见元素**：原 UI 的带标签（低位/准备区…）只出现在 bandNote 句子里，没有独立标签位；本次在 tile-head 增加芯片承载，原占线标签 `<em>` 原样保留。
7. **30d 箭头用方向近似**：评审 N1 已注明"当前只有 change_30d 方向，没有历史指标快照"，因此文案显式标注"方向近似，不是升档/降档事件"，不假装能算真实升档。
8. **渲染冒烟测试依赖本地 API**：API 不可达时整组 skip（不产生假阳性/假阴性）；纯函数测试基线不受影响。
9. **未 git commit**；apps/worker 与 crates/ 下的既有 WIP 改动未触碰。

## 保留的既有设计（未破坏）

- 首屏"四问"结构、每个数字的口径上下文习惯（位置条/箭头/历史定位全部带口径句）。
- 参考态（probabilityAuditOnly）双轨：hero/顶栏/概率卡在参考态降级为芯片"参考"角标 + 规则层结论，不阻断显示。
- 恢复面板体系：数据缺失/loading/错误三路径经冒烟测试验证。
- "这不是自动交易指令"基调：位置条 caption、drivers hint、类比语境句均显式重申。
- 无大型 UI 框架引入：仅 React + lucide-react（未新增图标依赖）+ 自定义 CSS。