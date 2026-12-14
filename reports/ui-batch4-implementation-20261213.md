# task-21：批次 4（决策页结构整合）实施报告

- **日期**：2026-12-13
- **依据**：草图 `reports/ui-batch4-sketch-20261213.md` + 用户确认的 4 个决策点（Q1=B / Q2=不记忆 / Q3=滚过首屏才出现 / Q4=顺带做 10d）。
- **范围**：仅 apps/web/；无 git commit；未动 charts/navigation/view model/四问构建函数/顶栏侧边栏/其它 7 视图。
- **回归**：tsc 0 错误；vitest **68/68 通过**（原 66 + 新增 2）；vite build 成功。

---

## 1. 首屏合一（建议 10a）

- **删除**独立 `DecisionOperatorBrief`"当前操作摘要"surface（DecisionView.tsx 中函数与渲染一并移除；`HighlightedChangeValue` 局部组件、`formatPercentPrecise`/`timeBucketLabel`/`currentMvpRiskState`/`mvpRiskStateDisplayLabel`/`MetricItem` 等随之失效的导入已清理）。
- **Hero 新增"最近变化"行**（sections.tsx `DecisionHeroSummary` 新增 `recentChangeMetrics` prop）：今日总风险变化 / 近一周总风险变化 / 外部冲击变化 3 个紧凑 delta（取 `recentChangeSummary.metrics` 前 3 项），升降色复用现有 `metric-value-up/down/flat` 色值（hero 行不在 `.metric` 上下文内，补了同色值的作用域样式），右侧 **[看明细 →]** 跳 `#today-week-changes`。hero 加 `id="decision-hero"`（sticky 条回跳锚点）。
- **行动清单新增治理模式行**（ActionChecklist.tsx）：`当前治理模式：观察，不自动交易 / 可执行前复核 / 人工复核后执行`——承接原 OperatorBrief 卡 4 的 actionCopy 三态逻辑（audit→观察；auto_execution_allowed→可执行前复核；否则人工复核后执行）。
- **信息无丢失**（按草图映射表）：主判断→hero 大字（参考态显示 MVP 标签）；离动作窗口→四问格 2；预算构成→四问格 4 detail（原有）；外部冲击解释句→`#today-week-changes` 面板全文（原有）。
- 首屏顺序：顶栏状态条 → **结论块（hero）** → **行动块（清单）** → Prelude → 双列。

## 2. 左列分组（建议 10b）+ Q1=B

- 新增共享组件 `GroupHeader`（panelHelpers.tsx，复用 SurfaceHeader 排版语言：标题 + 副题小字，`role="heading" aria-level={3}`）。
- 左列 12 面板重组为 3 组（物理顺序重排，面板内容零改动）：
  - **① 为什么**（副题：结论怎么来的：证据分层、数字口径与驱动解释）：当前结论怎么来的 / 当前数字说明 / 为什么是现在 / 为什么还没更糟 / 风险层拆解（折叠，见 §3）；
  - **② 离多远**（副题：变化、强度位置、概率轨迹与历史类比）：今日与本周变化 / 总风险强度怎么读 / 概率轨迹 / 历史类比；
  - **③ 多可信**（副题：数据缺口、免费源与回测证据）：可信度与数据缺口 / 关键免费数据源是否可信（折叠，见 §3）/ 回测摘要。
- **Q1=B 落地**：「离风险还有多远」（#risk-horizon，含 3 张概率卡 5d/20d/60d）**保留右列首位**，与草图 wireframe 的"移入组②"不同——这是用户确认的偏离，renderSmoke 新增断言锁定（`#risk-horizon` 存在且含 3 张 `.probability-tile`）。右列其余顺序不变（节奏/条款/动作建议/事件/carry）。
- 8 个既有锚点（#action-checklist #today-week-changes #execution-clauses #action-plan #historical-analogs #risk-horizon #posture-playbook #probability-trend）全部保留，批次 3 跳转/快速跳转排/四问链接未受影响（批次 3 测试原样通过）。

## 3. 默认折叠（建议 10c）+ Q2=不记忆

- **风险层拆解** → `<details className="surface collapsible-surface">`：summary 为纯文本标题 + "点击展开"提示 + **[在风险驱动页查看维度解释 →]**（`navigateToView({view:"drivers"})`，onClick preventDefault+stopPropagation 避免触发折叠切换）；展开体 = 原 `SimpleHorizontalBarChart` + 原防误读话术，一字未删。
- **关键免费数据源是否可信** → 同模式，链接 → sources 视图（"在数据可信度页查看完整版 →"）；展开体 = 原 `DetailRows`。
- 折叠样式复用术语表 `.glossary-details` 的视觉基元（新 `.collapsible-*` 类）。**无 localStorage/无状态记忆**：每次加载默认收起（Q2）。
- 小偏离：折叠 summary 不再带 SurfaceHeader 图标（风险层拆解原 `Layers3` 图标随之移除）——summary 内放按钮/图标会干扰点击切换语义，属实现取舍。

## 4. Sticky 档位条（建议 9b）+ Q3=滚过首屏才出现

- 新组件 `src/components/StickyStageBar.tsx`：
  - 仅 decision / drivers / indicators 三长页启用；其余视图返回 null（测试断言 events 等视图无此条）。
  - 可见性纯函数 `shouldShowStickyStageBar(scrollY, anchorBottom)`（App.test.ts 新增 2 个单测：阈值内隐藏/严格边界/滚过显示）。
  - 触发：decision 以 `#decision-hero` 底部为锚，其它视图以 `.workspace > section` 首块为锚；passive scroll + resize 监听 + rAF 节流；`scrollY > anchorBottom - 48` 才显示（Q3：顶部时不显示，hero 已显示档位）。
  - 内容（36px）：档位芯片（与顶栏主结论卡同源 `operationalStatusItems[0].chip`，参考态自带角标）+ `评估口径日期 {as_of_date}` + **[回到主结论 ↑]**（decision 内 `scrollToAnchor("decision-hero")`，其它视图 `navigateToView({view:"decision"})`）。不重复顶栏 meta-strip 其它信息。
  - assessment 未就绪不渲染（恢复面板路径测试断言 `.sticky-stage-bar` 为 null）。
- **实现机制偏离说明**：草图写"sticky"，实现用 `position: fixed; top:0; left:248px; right:0`（≙ 主列宽度，≤1024px 断点下 left:0）+ transform/opacity 过渡。原因：sticky 元素在流内，出现/消失会造成 36px 布局跳动；fixed 覆盖主列、不遮侧边栏、零布局位移。视觉与交互语义与草图一致。
- **jsdom 守卫**：jsdom 中 `getBoundingClientRect()` 全零会导致误判"已滚过首屏"，组件加了 `anchorBottom <= 0 → 隐藏` 守卫（真实浏览器 hero 必有正高度，不影响生产行为）。这是测试阶段发现的实现细节，非草图缺陷。

## 5. 10d 灰字文字分级（Q4）

- **色值**：5 个 CSS 文件（base/surfaces/analysis/decision-summary/risk-level）共 36 处 `#62707b` → `#55636d`（评审建议的"微调级别"，全量统一）。
- **字号**：base.css 共享灰字选择器组（`.brand span / .meta-strip span / .body-copy / .legend-note / .table-note / td span / .list-row span / .bullet-row span / .version-row span`）与 `.dimension-caption` 由 12px → **12.5px**。
- 有意不动：芯片/角标等 11.5px 小字号（尺寸语义不同）；其它孤立 12px 非灰字场景未盲改，避免误伤布局。

## 6. 回归结果

| 检查 | 结果 |
|---|---|
| `tsc -b` | 0 错误 |
| `vitest run` | **68/68 通过**（4 文件：api 4 / DecisionView 27 / App 22 / renderSmoke 15） |
| `vite build` | 成功（225ms） |
| 新增测试 | App.test +2（sticky 可见性纯函数）；renderSmoke 断言扩展（见下） |

renderSmoke 扩展断言（在既有用例内，用例数不变）：
- 8 视图循环：三个长页视图 `.sticky-stage-bar` 挂载且为隐藏态、带芯片；非长页视图为 null。
- decision：`.operator-brief-surface` 消失；hero 最近变化行 3 项 + "看明细"；治理模式行存在；3 个组标题（① 为什么/② 离多远/③ 多可信）；2 个折叠面板默认收起；#risk-horizon 在且含 3 张概率卡（Q1=B 锁定）。
- 参考态：`.sticky-stage-bar .risk-chip-audit` 存在（sticky 芯片参考态角标）。
- 恢复面板：assessment 不可用时 `.sticky-stage-bar` 为 null。

## 7. 偏离与诚实清单

1. **Q1=B 与草图 wireframe 不同**（草图把"离风险还有多远"画在组②首位）：按用户确认保留右列，已用测试锁定。
2. **sticky 实现为 fixed 覆盖层而非流内 sticky**（避免布局跳动），机制偏离已在 §4 说明，视觉语义一致。
3. **折叠 summary 无图标**（点击语义取舍）。
4. **jsdom 零布局守卫**为测试驱动的实现细节（§4）。
5. `.operator-brief-grid/.operator-brief-card` 等 CSS 类在 surfaces.css/responsive.css 中残留未删（无引用的死选择器，无害；后续清理批次可顺手删除）。
6. 未做浏览器人工截图回归（本会话无 dev server 截图通道）；8 视图/参考态/恢复面板回归由 renderSmoke 覆盖，建议用户在本机 `just dev` 下肉眼复核一次首屏与 sticky 条滚动态。

## 8. 改动文件清单

- `apps/web/src/views/decision/DecisionView.tsx` — 删 OperatorBrief、3 组 GroupHeader 重排、2 面板折叠、清理失效导入
- `apps/web/src/views/decision/sections.tsx` — hero 最近变化行 + `id="decision-hero"`
- `apps/web/src/views/decision/ActionChecklist.tsx` — 治理模式行
- `apps/web/src/views/shared/panelHelpers.tsx` — 新增 GroupHeader
- `apps/web/src/components/StickyStageBar.tsx` — 新组件（含纯函数）
- `apps/web/src/App.tsx` — 渲染 StickyStageBar
- `apps/web/src/styles/risk-level.css` — 批次 4 新元素样式 + 灰字色值
- `apps/web/src/styles/base.css` / `surfaces.css` / `analysis.css` / `decision-summary.css` — 10d 色值/字号
- `apps/web/src/App.test.ts` / `renderSmoke.test.tsx` — 测试扩展

**1→2→3→4 四批 UI 优化至此全部落地。**