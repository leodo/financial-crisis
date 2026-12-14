# task-20：Web UI 批次 3（联动与聚合）实施报告

- **日期**：2026-12-13
- **执行**：agent-18（受 lead 委派；批次 1+2 已完成，见 reports/ui-batch12-implementation-20261213.md）
- **范围**：apps/web/src（评审建议 8/9/11/12 对应批次 3 四条）；未 git commit。
- **数据**：全部使用现有后端字段，未假设新字段（与批次 2 的诚实标注惯例一致）。

---

## 条目 1：本周行动清单聚合卡（建议 11）

**新增** `apps/web/src/views/decision/ActionChecklist.tsx`，渲染在决策页 hero 之下（首屏内，`#action-checklist`）。

- 三组聚合，全部复用现有数据：
  - **盯什么**：`recentChangeSummary.interpretation.nextWatchItems`（前 3 条）→ 组内按钮跳"今日与本周变化"锚点（`#today-week-changes`）。
  - **备什么**：生产态 `position_guidance.actions`（前 3 条，humanize）；**参考态自动切换为 MVP `next_actions`** 并显示"参考态"RuleBox（"本清单按 MVP 规则层生成"）。→ 跳"组合动作建议"锚点（`#action-plan`）。
  - **什么条件下改口**：`displayedUpgradeCondition`（已改为 export，参考态分支自动生效）与 `downgrade_condition` 各取首句压缩版。→ 跳"当前执行条款"锚点（`#execution-clauses`）。
- 空态各有兜底文案；底部脚注维持基调："清单是聚合导航，不是自动交易信号；任何动作仍需人工确认，当前版本不自动执行。"
- 定位说明写在卡内首段："这里是各面板结论的导航汇总，不是新增判断；执行细节以对应面板原文和人工确认为准。"

## 条目 2：跨视图 focus 跳转联动（建议 9a + 9c）

**新增** `apps/web/src/navigation.ts`：`navigateToView`（写 `?view=&focus=` + 广播 `fc-navigate-to-view` 事件）、`onNavigateToView`（App 订阅切视图）、`readFocusFromLocation`（目标视图挂载时消费）、`scrollToAnchor`（同视图锚点 + hash）、`navigateToIndicatorFocus`（驱动行→指标行）。

- **App.tsx**：useEffect 订阅导航事件 → setView。侧边栏原有 handleViewChange 不变（天然清除 focus）。
- **四问变活**（sections.tsx）：`DecisionAnswerItem` 增加 `link` 字段，每格渲染 `.decision-answer-link` 按钮：
  - "当前是否危险"→ `#posture-playbook`（四档执行节奏）
  - "离风险多远"→ `#risk-horizon`
  - **"为什么"→ 跨视图跳 drivers**
  - "现在做什么"→ `#action-plan`
- **快速跳转排**（hero 内 `.hero-quick-links`，4 枚按钮）：数据可信度→sources 视图（覆盖"多可信"诉求）、指标细项→indicators 视图、历史类比→`#historical-analogs`、概率轨迹→`#probability-trend`。
- **锚点落位**：decision 页新增 6 个稳定 id（action-checklist / today-week-changes / execution-clauses / action-plan / historical-analogs / risk-horizon / posture-playbook / probability-trend）。
- **驱动行→指标行联动**：`DriverList` 增加可选 `onSelectIndicator`（标题变按钮）；接入 drivers 视图三组驱动列表 + 决策页"为什么是现在/为什么还没更糟"两处。
- **focus 消费**：IndicatorsView 挂载时 `readFocusFromLocation()`，对应行加 `#indicator-row-<id>` + `.table-row-focus` 高亮并 scrollIntoView。
- **上下文保留**：as_of_date 由顶栏 meta-strip 全局展示（不在 URL 重复）；focus 参数承载"高亮哪一行"；URL 可分享（?view=indicators&focus=…）。

## 条目 3：概率轨迹参考线（建议 12）

- `charts.ts`：`LineChartModel` 增加 `referenceLines?: LineChartReferenceLine[]`；`buildProbabilityTrendModel(history, thresholds?)` 接收 `method.runtime_thresholds` 子集（defend_p5d / hedge_p20d / prepare_p60d），生成三条虚线（防守线 #b24335 / 对冲线 #ba6b11 / 准备线 #245ea8，与批次 1 四色板同源），标签含阈值数值与窗口（"对冲线 30%（20d）"）。
- `simpleCharts.tsx`：SimpleLineChart 渲染水平虚线 + 右端标签；超出当前纵轴范围的线自动跳过。
- `useDecisionViewModel.ts`：调用点传入 `method.runtime_thresholds`。
- 口径句追加进轨迹 note："虚线是当前运行配置的执行档进入线……不是历史回测线；进入线是相对位置，不是剩余天数，也不是自动交易信号。"原始概率模式（raw）下额外注明"进入线仍是正式口径，位置对比只作方向参考"。
- 参考态：轨迹图本就标"参考"，参考线照常渲染（阈值是运行配置，与概率是否参考无关）。

## 条目 4：术语清理（建议 8）

- `format/narrative.ts` humanizeNarrativeCopy 词表扩充（长词组在前防截断）：PIT 系（PIT feature snapshot→时点特征快照、PIT 快照/特征/证据层/可见性/口径→时点…、裸 PIT→时点（PIT））、snapshot bridge→快照桥接、replay run→回放运行、active release→当前生效版本、20d head→20日模型头部、\bhead\b→模型头部、\bgate\b→闸门开关（\b 边界保证不误伤 gate_value 等技术 id）、formal dataset→正式数据集、\btail\b→尾部。
- 叠加回归修复：humanizeAuditNote 的 "historical replay run / point" 规则会被新 replay 规则先行改写，补 "historical 回放运行 / point" 规则保持"历史回放结果"输出。
- "占线"源文案直改：sections.tsx `占线 X`→`达线 X`；components.tsx `当前占动作线`→`已达动作线比例`；术语表解释"达线 = 当前概率 ÷ 动作线阈值，是相对位置，不是剩余天数"。
- **method 页术语对照表**：`<details>` 默认收起的"术语对照表"surface（16 条：模型头部/PIT/闸门开关/回放运行/快照桥接/当前生效版本/达线/执行节奏/L0–L4/强度分/分位/提前量/叠加层/正式数据集/尾部/运行态），白话解释。
- **audit 页顶部定位句**："本页面向版本复核与研究核对，日常监控不需要通读；只看顶栏主结论和决策页即可。"（RuleBox"页面定位"）。
- tooltip：新增交互元素（四问按钮/快速跳转/清单组按钮/驱动行按钮）均带 title 说明；未做全站逐词 hover tooltip 扫描（见偏离 3）。

---

## 回归结果

- `tsc -b`：0 错误。
- vitest：**66/66 通过**（原 62 + 批次 3 新增 4）。`renderSmoke.test.tsx` 扩展至 15 测试：
  - 决策视图：#action-checklist 存在、三组标题齐全、3 枚组内跳转按钮、4 枚四问链接按钮、4 枚快速跳转按钮、轨迹参考线标签（对冲线/准备线/防守线）进入 DOM；
  - 锚点跳转：点击"看现在做什么"→ hash `#action-plan`、视图不变；
  - 跨视图跳转：点击"看为什么"→ 切到 drivers（"近端风险驱动"出现、决策页元素消失、URL 含 view=drivers）；
  - focus 高亮：`?view=indicators&focus=<真实指标 id>` → 对应行 `.table-row-focus`；
  - 参考态路径：行动清单出现"本清单按 MVP 规则层生成"；
  - 原有 8 视图 / 恢复面板 / 芯片 / 位置条断言全部保持通过。
- `vite build`：成功（262ms，产物正常分包）。
- **测试期间发现并修复的 bug**：navigation.ts `buildViewUrl` 漏写 `?`（生成 `/view=drivers` 而非 `/?view=drivers`，导致刷新后视图参数丢失）；由跨视图测试的 URL 断言捕获，修复后全绿。

## 偏离建议之处与理由（诚实清单）

1. **常驻状态条（建议 9b）未做**：lead 将条目 2 限定为"focus 跳转联动"；9b 与建议 10（决策页结构整合，批次 4）高度耦合（长页折叠后常驻条的挂载点会变），留给批次 4 草图一并确认更稳妥。
2. **侧边栏分组（建议 13）未做**：不在 lead 的批次 3 四条清单内。
3. **tooltip 未做全站扫描**：评审 G 角度的核心诉求（术语→白话）已由 humanize 词表 + 术语表 + 源文案直改覆盖；新增交互元素带 title。全站逐词 hover 提示收益低、维护成本高，未硬凑。
4. **参考线只挂主轨迹图**：20日局部放大图纵轴是 20d 自身范围（对冲线可能不在轴内，且该图定位是"看是否直线"）；相对变化图按 0–100 归一，阈值无意义。故只挂主图，符合"概率随时间怎么变 + 离阈值多远一眼可见"的原意。
5. **超轴范围的参考线跳过渲染**：若某条进入线高于当前纵轴最大值则不画（demo 数据下三条线均可见，测试断言覆盖）。如需强行显示需扩展纵轴，会压扁轨迹形态，未做。
6. **"多可信→sources"用快速跳转排承载**：可信度 5 卡是共享 MetricGrid（heroMetrics），逐卡加链接需再扩 MetricItem.chip 式字段；快速跳转排在 hero 内同样满足"一眼可达"，且避免 5 卡重复同一跳转。
7. **行动清单放在 hero 之下而非折叠进 hero**：建议 10（批次 4）才会重构首屏三层重复；当前先以独立 surface 呈现，批次 4 草图可再决定去留与位置。
8. **`displayedUpgradeCondition` 由私有改为 export**：仅供 ActionChecklist 复用"什么条件下改口"，未改其逻辑。

## 保留的既有设计（未破坏）

- 四问结构、口径上下文习惯、参考态双轨（清单/跳转/参考线全部继承参考态降级逻辑）。
- 恢复面板体系、"辅助决策不替代决策"基调（清单脚注、参考线口径句、跳转 title 均重申）。
- 无新 UI 框架、无新图标依赖（ListChecks 为 lucide-react 既有图标集成员）、无 git commit。