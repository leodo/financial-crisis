# task-21：批次 4（决策页结构整合）设计草图 —— 待用户确认后实施

- **日期**：2026-12-13
- **状态**：仅草图，未改代码。用户确认（或提修改）后再实施。
- **范围**：评审建议 10（a/b/c）+ 9b（sticky 档位条，lead 要求纳入）。建议 10d（文字分级）不在 lead 的批次 4 四条内，列为可选项 Q4。
- **现状基线**：批次 1+2+3 已上线（芯片/位置条/行动清单/跳转联动/参考线），本草图全部在其之上组装。

---

## 0. 现状盘点（决策页当前结构）

**首屏三层重复摘要**（评审建议 10 指出的问题）：
1. 顶栏运营状态条（主结论卡 + 运行状态卡）——全局常驻；
2. `DecisionOperatorBrief`"当前操作摘要"4 卡：主判断 / 今日·本周 / 离动作窗口 / 现在做什么；
3. `DecisionHeroSummary` hero：档位大字 + 双芯片 + 四问（含跳转）+ 快速跳转排 + 可信度 5 卡；
4. （批次 3 新增）`DecisionActionChecklist` 本周行动清单。

其中"主判断/离动作窗口/现在做什么"在首屏出现 2–3 次（OperatorBrief 卡 1/3/4 ≈ hero 四问格 1/2/4）。

**左列 12 个 surface**（现顺序）：
1. 当前数字说明（8 张审计卡）
2. 当前结论怎么来的（信号层）
3. 今日与本周变化（#today-week-changes：最近档位变化卡 + 4 指标 + 4 解读卡 + 2 RuleBox）
4. 总风险强度怎么读（含批次 2 历史定位句）
5. 关键免费数据源是否可信
6. 概率轨迹（#probability-trend，含批次 3 参考线）
7. 为什么是现在（DecisionWhyNowPanel）
8. 为什么还没更糟（DecisionReliefPanel）
9. 风险层拆解
10. 历史类比（#historical-analogs）
11. 可信度与数据缺口
12. 回测摘要（DecisionBacktestSummaryPanel）

**右列 6 个 surface**：离风险还有多远（#risk-horizon，含 3 张概率卡）/ 四档执行节奏（#posture-playbook）/ 当前执行条款（#execution-clauses）/ 组合动作建议（#action-plan）/ 事件面板 / 日元套息面板。

**重复信息映射表**（去重依据）：

| 信息 | 出现位置（现状） | 整合后保留 |
|---|---|---|
| 档位/主结论 | 顶栏卡1、OperatorBrief卡1、hero 大字、四问格1 | 顶栏卡 + hero（删 OperatorBrief 卡1） |
| 今日/本周变化 | OperatorBrief卡2、左列面板3 | hero"最近变化"行（摘要）+ 面板3（全文） |
| 离动作窗口 | OperatorBrief卡3、四问格2、#risk-horizon | 四问格2 + #risk-horizon（删卡3） |
| 现在做什么/治理模式 | OperatorBrief卡4、四问格4、行动清单 | 四问格4 + 行动清单（删卡4，治理模式行并入清单） |
| 预算构成 | OperatorBrief卡4 small、四问格4 detail、#action-plan | 四问格4 + #action-plan（已有，无损失） |

---

## 1. 整合后决策页 wireframe（文字图）

```
┌─ 顶栏运营状态条（现状不变，全局）────────────────────────────┐
│  主结论卡（芯片+档位）｜运行状态卡｜…                          │
├─ StickyStageBar（新增；仅 decision/drivers/indicators；滚过首屏后出现，36px）─┐
│  [档位芯片]  评估口径日期 2026-05-30   [回到主结论 ↑]          │
├──────────────────────────────────────────────────────────────┤
│ ▌首屏·结论块 = DecisionHeroSummary（加 id="decision-hero"）   │
│ │  kicker + 档位大字 + 双芯片（参考态带角标，现状不变）        │
│ │  hero-subtitle（现状不变）                                  │
│ │  【新增】最近变化行：今日 ±X.X 分 / 本周 ±X.X 分 / 外部冲击 ±X.X │
│ │        （复用 recentChangeSummary 前 3 指标 + 现有 tone 色）  │
│ │        + [看明细 →](#today-week-changes)                    │
│ │  四问格（现状：含跳转链接）+ 快速跳转排（现状）               │
│ │  heroSummary + 可信度 5 卡（现状不变）                       │
│                                                              │
│ ▌首屏·行动块 = DecisionActionChecklist（现状 + 1 行）          │
│ │  【新增】治理模式行："当前治理模式：可执行前复核/人工复核后执行" │
│ │        （原 OperatorBrief 卡4 的 actionCopy，唯一信息落点）   │
│ │  盯什么 / 备什么 / 什么条件下改口（三组 + 锚点，现状不变）     │
├─ DecisionPrelude（runtime 提示/卡，位置不变，下移到首屏之后）─┤
│                                                              │
│ ▌左列 = 3 个分组簇（组标题复用 SurfaceHeader 视觉风格）        │
│ │                                                              │
│ │ ① 为什么 —— 结论怎么来的                                     │
│ │   ├ 当前结论怎么来的（信号层）                                │
│ │   ├ 当前数字说明（8 审计卡，保持展开——口径上下文惯例不动）    │
│ │   ├ 为什么是现在（DecisionWhyNowPanel）                       │
│ │   ├ 为什么还没更糟（DecisionReliefPanel）                     │
│ │   └ 风险层拆解  [默认折叠 ▸] "在风险驱动页查看维度解释 →"      │
│ │                                                              │
│ │ ② 离多远 —— 轨迹 / 变化 / 历史                               │
│ │   ├ 离风险还有多远（#risk-horizon，自右列移入；3 概率卡+位置条不动）│
│ │   ├ 今日与本周变化（#today-week-changes，最近档位变化卡保留）  │
│ │   ├ 总风险强度怎么读（含历史定位句）                          │
│ │   ├ 概率轨迹（#probability-trend，含进入线参考线）            │
│ │   └ 历史类比（#historical-analogs，含模板参照口径）           │
│ │                                                              │
│ │ ③ 多可信 —— 数据与回测                                       │
│ │   ├ 可信度与数据缺口（保持展开）                              │
│ │   ├ 关键免费数据源是否可信  [默认折叠 ▸] "在数据可信度页查看完整版 →" │
│ │   └ 回测摘要（保持展开）                                      │
│                                                              │
│ ▌右列 = 动作簇（5 面板，顺序不变）                              │
│   ├ 四档执行节奏在做什么（#posture-playbook）                   │
│   ├ 当前执行条款（#execution-clauses）                          │
│   ├ 组合动作建议（#action-plan）                                │
│   ├ 事件面板                                                    │
│   └ 日元套息面板                                                │
└──────────────────────────────────────────────────────────────┘
```

页面长度预计缩减 25–35%（评审估算：删 1 个 4 卡 surface + 2 个面板折叠 + 分组不增重）。

---

## 2. 四条设计明细

### 2.1 首屏合一（建议 10a）

- **删除**独立 `DecisionOperatorBrief` surface；其 4 卡信息按映射表全部有落点（见 §0 表），**无信息丢失**：
  - 卡1 主判断 → hero 大字已承载（参考态 hero 同样显示 MVP 标签）；
  - 卡2 今日/本周 → hero 新增"最近变化"行（3 个紧凑 delta，复用 `changeValueToneClassName` 现有升降色 + `HighlightedChangeValue`），"看明细 →"跳 `#today-week-changes` 看全文（含外部冲击解释句）；
  - 卡3 离动作窗口 → 四问格 2 已承载（含"不等于自动交易倒计时"口径）；
  - 卡4 现在做什么 → 治理模式行并入行动清单卡头部（actionCopy 三态：观察不自动交易/可执行前复核/人工复核后执行）；预算构成四问格 4 detail 已有。
- **顺序**：顶栏 → hero（结论块）→ 行动清单（行动块）→ Prelude → 双列。即评审预期"一个结论块 + 一个行动块"。
- **参考态**：hero 芯片/最近变化行/清单全部继承现有 auditOnly 逻辑，无新增分支。

### 2.2 左列分组（建议 10b）

- 3 组 + 成员与排序见 wireframe。排序逻辑 = 用户问题顺序（为什么 → 离多远 → 多可信），组内按"结论解释 → 证据 → 背景"排列。
- **组标题**：新增轻量 `GroupHeader` 组件（复用 SurfaceHeader 的排版语言：标题 + 副题小字，如"① 为什么 —— 结论怎么来的"），不新增视觉语言、不新增图标依赖。
- **"离风险还有多远"自右列移入组②首位**（评审建议 10b 原文将"离风险还有多远"列入左列分组）。代价与替代方案见 §5-2 / §6-Q1。
- **右列保持动作簇**（节奏/条款/动作建议/事件/carry），与评审一致；移动端（responsive.css 单列）时阅读顺序变为：hero → 清单 → Prelude → 左列三组 → 右列动作簇，四问锚点跳转不受影响。

### 2.3 重复面板默认折叠（建议 10c）

- **关键免费数据源是否可信** → `<details>` 默认收起，summary 显示标题 + "在数据可信度页查看完整版 →"（`navigateToView({view:"sources"})`，复用批次 3 跳转机制）。
- **风险层拆解** → `<details>` 默认收起，"在风险驱动页查看维度解释 →"（→ drivers 视图）。
- 折叠复用 method 页术语表的 `.glossary-details` 模式（已验证的样式基元）；**面板内容一字不删**，防误读话术完整保留，只是默认不可见。
- 折叠状态**不做 localStorage 记忆**（每次加载默认收起，行为可预期）；如需记忆属增量可选项。

### 2.4 Sticky 档位状态条（建议 9b，lead 要求纳入）

- **出现条件**：仅 decision / drivers / indicators 三个长页视图；`window.scrollY` 滚过首屏（hero 底部偏移，实现时以 hero 元素 getBoundingClientRect 计算）后显示，滚回首屏顶部附近隐藏。passive scroll 监听 + rAF 节流。
- **内容（36px 细条）**：档位芯片（生产态 timeBucket 芯片；参考态 MVP 芯片 + "参考"角标——复用 RiskLevelChip）+ `评估口径日期 {as_of_date}` + **[回到主结论]** 按钮。不重复顶栏 meta-strip 其它信息（评审 9b 原文）。
- **回到主结论**：decision 视图内 → `scrollToAnchor("decision-hero")`；其它视图 → `navigateToView({view:"decision"})`（复用 navigation.ts）。
- **实现落点**：新组件 `src/components/StickyStageBar.tsx`，由 App.tsx 渲染（assessment.data 已在 App 层）；可见性判断抽纯函数 `shouldShowStickyStageBar(scrollY, heroBottom)` 便于单测。
- **恢复面板路径**：assessment 未就绪（错误/加载）时不渲染 sticky 条，不影响"本地评估服务当前不可用"面板。

---

## 3. 信息层级与"10 秒测试"映射（批次 4 验收标准）

| 用户问题 | 10 秒内在哪获得 | 下钻路径 |
|---|---|---|
| 现在怎样 | 顶栏主结论卡（芯片+档位）→ hero 大字/四问格1 | — |
| 离危机多近 | 四问格2 → #risk-horizon（位置条）；滚动中 sticky 条保持档位可见 | 组②：轨迹参考线/类比提前量 |
| 该做什么 | 行动清单三组（盯/备/改口条件）+ 治理模式行 | #action-plan 预算与边界 |
| 跟历史比 | hero"最近变化"行 + 组②（总分历史定位/最近档位变化/类比） | backtests 视图滚动审计 |

滚动下钻全程：sticky 条回答"我现在在哪个档、怎么回去"。

---

## 4. 改动范围（实施时的文件清单）

| 文件 | 改动 | 性质 |
|---|---|---|
| `views/decision/DecisionView.tsx` | 移除 OperatorBrief 渲染；左列 3 组 GroupHeader 组装；#risk-horizon 区块自右列移入组②；两个面板包 `<details>` | 结构重排（组件不动） |
| `views/decision/sections.tsx` | DecisionHeroSummary 加"最近变化"行 + `id="decision-hero"`；接收 recentChangeSummary 前 3 指标 | 小幅 |
| `views/decision/ActionChecklist.tsx` | 头部加治理模式行（actionCopy） | 1 行 |
| `views/shared/panelHelpers.tsx` | 新增 `GroupHeader` 轻量组件 | 新小组件 |
| `components/StickyStageBar.tsx` | 新组件（含纯函数 shouldShowStickyStageBar） | 新组件 |
| `App.tsx` | 渲染 StickyStageBar（按视图门控） | 小幅 |
| `styles/risk-level.css`（+ surfaces.css 微调） | sticky 条 / 组标题 / hero delta 行 / details 模式样式 | 纯 CSS |
| `renderSmoke.test.tsx` | 断言：组标题×3、OperatorBrief 消失、hero 最近变化行、治理模式行、折叠面板默认收起、sticky 条挂载 | 测试扩展 |

**不动**：charts.ts / simpleCharts.tsx / navigation.ts（复用）/ 各 view model（无数据变化）/ 顶栏与侧边栏 / 其它 7 视图 / 四问构建函数 buildDecisionAnswerItems。

**回归**：tsc + 全套 vitest + vite build + 8 视图人工检查 + 参考态/demo 双路径 + 恢复面板三路径（评审批次 4 回归检查点）。

---

## 5. 风险与取舍（诚实清单）

1. **首屏合一改变操作摘要卡形态**：信息无丢失（映射表），但"今日/本周"的外部冲击解释句在 hero 行被压缩为一句话 + 链接；习惯 4 卡布局的用户需重新适应。评审判断重复占位大于习惯成本，且"今日/本周"上移首屏本身是评审诉求。
2. **"离风险还有多远"移入左列组②**：右列变短、3 张概率卡首屏可见度下降（它在右列顶部时折叠线上方可见）。缓解：组②首位 + 四问锚点 + sticky 条。**替代方案 B**：保留在右列作动作簇首面板，组②只含变化/强度/轨迹/类比——若用户更看重概率卡首屏可见度，选 B（实施差异仅 DecisionView 组装位置）。
3. **折叠隐藏防误读话术**：内容完整保留仅默认收起；"当前数字说明"不折叠（口径上下文惯例 + 评审未列入折叠清单）。
4. **sticky 条常驻成本**：长页滚动时永久占 36px；z-index 与既有悬浮元素需核对；实现为"滚过首屏才出现"避免双条并存。jsdom 无真实滚动，单测走纯函数 + 挂载断言。
5. **锚点全保留**：#risk-horizon/#action-plan/#probability-trend/#historical-analogs/#today-week-changes/#execution-clauses/#posture-playbook/#action-checklist 一个不丢，批次 3 跳转与快速跳转排全部继续有效；新增 #decision-hero 仅供 sticky 条回跳。
6. **既有设计不破坏**：四问结构、口径上下文（每数字带 hint）、参考态双轨（芯片角标/清单参考态/轨迹参考标注）、恢复面板体系、"辅助决策不替代决策"基调全部原样继承；无新 UI 框架、无新图标依赖。
7. **建议 10d（文字分级：12px 灰字提亮、防误读话术降权）未纳入**：不在 lead 批次 4 四条内；纯 CSS 低风险，可作后续增量（Q4）。

---

## 6. 需用户确认的决策点

- **Q1**（组②归属）："离风险还有多远"按评审原文移入左列组②（方案 A），还是保留右列作动作簇首面板（方案 B）？草图默认 A。
- **Q2**（折叠行为）：风险层拆解/免费源默认收起、不做状态记忆——可接受？
- **Q3**（sticky 触发）："滚过首屏才出现"还是"长页常驻"？草图默认前者。
- **Q4**（可选增量）：是否顺带做建议 10d 文字分级（灰字对比度 #62707b→#55636d、12px→12.5px）？纯 CSS，约 20 行。

确认后按 §4 清单实施，回归口径同批次 1–3。