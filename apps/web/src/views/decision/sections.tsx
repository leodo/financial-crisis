import { BadgeInfo, ShieldCheck, Siren } from "lucide-react";
import {
  formatPercentPrecise,
  formatProbabilityPercentExact,
  postureClass,
  postureLabel,
  timeBucketLabel
} from "../../format";
import type { AssessmentMethodResponse, AssessmentSnapshot, PostureGuidance } from "../../types";
import { RiskLevelChip } from "../../components/RiskLevelChip";
import { ThresholdPositionBar } from "../../components/ThresholdPositionBar";
import { navigateToView, scrollToAnchor } from "../../navigation";
import type { MetricItem } from "../shared/panelHelpers";
import { MetricGrid, RuleBox, SurfaceHeader } from "../shared/panelHelpers";
import {
  formatPercentagePointGap,
  PostureLadder,
  ProbabilityTile
} from "./components";
import { decisionContent } from "./content";
import {
  findProbabilityDiagnosticAnomaly,
  probabilityDiagnosticAnomalyHorizons,
  probabilityModelFinalHorizonValues,
  probabilityModelTwentyDayIsCold,
  type ProbabilityDiagnosticAnomaly
} from "./probabilityDiagnostics";
import { describeAnalogReferenceContext } from "./logic";
import type {
  DecisionRuntimeCard,
  DecisionRuntimeNotice
} from "./useDecisionViewModel";
import {
  currentMvpRiskState,
  mvpProbabilityInputIsAuditOnly,
  mvpRiskStateDisplayCopy,
  mvpRiskStateDetail,
  mvpRiskStateDisplayLabel
} from "./mvpRiskState";

export function DecisionPrelude({
  runtimeNotice,
  runtimeChipLabel,
  runtimeCards
}: {
  runtimeNotice?: DecisionRuntimeNotice;
  runtimeChipLabel: string;
  runtimeCards: DecisionRuntimeCard[];
}) {
  return (
    <>
      <section className="callout">
        <BadgeInfo size={18} />
        <div>
          <strong>{decisionContent.prelude.calloutTitle}</strong>
          <span>{decisionContent.prelude.calloutBody}</span>
        </div>
      </section>

      {runtimeNotice ? (
        <section className={runtimeNotice.tone}>
          <strong>{runtimeNotice.title}</strong>
          <div>{runtimeNotice.body}</div>
        </section>
      ) : null}

      <section className="runtime-surface">
        <div className="runtime-header">
          <div>
            <strong>当前数据状态</strong>
            <span>{decisionContent.prelude.runtimeSummary}</span>
          </div>
          <span className={runtimeChipLabel === "Demo 样例" ? "runtime-chip runtime-chip-demo" : "runtime-chip"}>
            {runtimeChipLabel}
          </span>
        </div>

        <div className="runtime-card-grid">
          {runtimeCards.map((card) => (
            <div className="runtime-card" key={card.label}>
              <span>{card.label}</span>
              <strong>{card.value}</strong>
              <small>{card.detail}</small>
            </div>
          ))}
        </div>
        <div className="runtime-data-check">{decisionContent.prelude.dataCheckHint}</div>
      </section>
    </>
  );
}

export function DecisionHeroSummary({
  assessment,
  posture,
  heroMetrics,
  recentChangeMetrics
}: {
  assessment: AssessmentSnapshot;
  posture: PostureGuidance;
  heroMetrics: MetricItem[];
  /** 批次 4 / 建议 10a：原 OperatorBrief"今日/本周"卡并入 hero 的最近变化摘要行。 */
  recentChangeMetrics: MetricItem[];
}) {
  const anomalyHorizons = probabilityDiagnosticAnomalyHorizons(assessment);
  const mvpRiskState = currentMvpRiskState(assessment);
  const probabilityAuditActive = mvpProbabilityInputIsAuditOnly(assessment);
  const auditReason =
    anomalyHorizons.length > 0
      ? `${anomalyHorizons.join(" / ")} 正式概率读数命中模型方向异常`
      : "当前正式概率先按参考值解读";
  const heroClassName = `hero-surface ${postureClass(assessment.posture)}${
    probabilityAuditActive ? " probability-audit" : ""
  }`;
  const heroValue = probabilityAuditActive
    ? mvpRiskStateDisplayLabel(mvpRiskState.label)
    : postureLabel(assessment.posture);
  const heroSubtitle = probabilityAuditActive
    ? `当前主结论按 MVP 规则层显示；正式风险窗口先按参考值解读（原模型桶：${timeBucketLabel(assessment.time_to_risk_bucket)}）`
    : `风险窗口判断：${timeBucketLabel(assessment.time_to_risk_bucket)}`;
  const heroSummary = probabilityAuditActive
    ? `${mvpRiskStateDisplayCopy(mvpRiskState.summary)}${auditReason}；当前主结论优先看规则层、数据新鲜度和事件确认，正式概率保留为参考输入。`
    : posture.summary;
  const decisionAnswers = buildDecisionAnswerItems(
    assessment,
    posture,
    probabilityAuditActive,
    mvpRiskState
  );

  return (
    <section className={heroClassName} id="decision-hero">
      <span className="kicker">{probabilityAuditActive ? "当前 MVP 风险状态" : "当前执行节奏"}</span>
      <div className="hero-value">{heroValue}</div>
      <div className="hero-chip-row" aria-label="风险档位芯片">
        <RiskLevelChip
          scale="posture"
          level={assessment.posture}
          label={postureLabel(assessment.posture)}
          auditOnly={probabilityAuditActive}
        />
        <RiskLevelChip
          scale="timeBucket"
          level={assessment.time_to_risk_bucket}
          label={timeBucketLabel(assessment.time_to_risk_bucket)}
          auditOnly={probabilityAuditActive}
        />
      </div>
      <div className="hero-subtitle">{heroSubtitle}</div>
      {recentChangeMetrics.length > 0 ? (
        <div className="hero-recent-changes" aria-label="最近变化摘要">
          {recentChangeMetrics.map((item) => (
            <span className="hero-recent-change-item" key={item.label} title={item.hint}>
              <span className="hero-recent-change-label">{item.label}</span>
              <strong className={item.valueClassName}>{item.value}</strong>
            </span>
          ))}
          <button
            className="hero-recent-change-link"
            onClick={() => {
              scrollToAnchor("today-week-changes");
            }}
            title="跳到“今日与本周变化”看完整数字与解读"
            type="button"
          >
            看明细 →
          </button>
        </div>
      ) : null}
      <div className="decision-answer-grid" aria-label="首屏四问摘要">
        {decisionAnswers.map((item) => (
          <div className={`decision-answer ${item.tone}`} key={item.id}>
            <span>{item.question}</span>
            <strong>{item.answer}</strong>
            <small>{item.detail}</small>
            {item.link ? (
              <button
                className="decision-answer-link"
                onClick={() => {
                  if (item.link?.kind === "view") {
                    navigateToView({ view: item.link.view });
                  } else if (item.link?.kind === "anchor") {
                    scrollToAnchor(item.link.anchor);
                  }
                }}
                title={item.link.kind === "view" ? "跳转到风险驱动拆解页" : "跳转到本页对应面板"}
                type="button"
              >
                {item.link.label}
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <div className="hero-quick-links" aria-label="快速跳转">
        <button
          onClick={() => {
            navigateToView({ view: "sources" });
          }}
          title="看数据覆盖率、源健康与生产可用性约束"
          type="button"
        >
          数据可信度 →
        </button>
        <button
          onClick={() => {
            navigateToView({ view: "indicators" });
          }}
          title="看全部关键指标的当前状态与历史分位"
          type="button"
        >
          指标细项 →
        </button>
        <button
          onClick={() => {
            scrollToAnchor("historical-analogs");
          }}
          title="看历史类比结构与提前量（模板参照口径）"
          type="button"
        >
          历史类比 →
        </button>
        <button
          onClick={() => {
            scrollToAnchor("probability-trend");
          }}
          title="看概率轨迹与进入线参考线"
          type="button"
        >
          概率轨迹 →
        </button>
      </div>
      <p>{heroSummary}</p>
      <MetricGrid className="hero-metrics" items={heroMetrics} />
    </section>
  );
}

interface DecisionAnswerItem {
  id: string;
  question: string;
  answer: string;
  detail: string;
  tone: "answer-observe" | "answer-prepare" | "answer-hedge" | "answer-defend" | "answer-audit";
  /** 批次 3 / 建议 9a：四问从死文字变为可点击跳转（锚点或跨视图）。 */
  link?: { kind: "anchor"; anchor: string; label: string } | { kind: "view"; view: "drivers"; label: string };
}

function buildDecisionAnswerItems(
  assessment: AssessmentSnapshot,
  posture: PostureGuidance,
  probabilityAuditActive: boolean,
  mvpRiskState: ReturnType<typeof currentMvpRiskState>
): DecisionAnswerItem[] {
  const postureTone = decisionAnswerTone(assessment.posture);
  const action = decisionActionCopy(probabilityAuditActive ? mvpRiskState.code : assessment.posture);
  const distanceAnswer = probabilityAuditActive
    ? referenceOnlyRiskDistanceAnswer(mvpRiskState)
    : timeBucketLabel(assessment.time_to_risk_bucket);
  const distanceDetail = probabilityAuditActive
    ? "不按 5d / 20d / 60d 低概率判断“风险很远”；当前主看规则层、关键数据和事件确认是否共振。"
    : "按正式概率、事件确认和数据新鲜度合成，不等于自动交易倒计时。";
  const whyDetail = probabilityAuditActive
    ? firstReadableBlocker(mvpRiskState.blockers) ??
      "正式概率当前只作参考，主结论先按规则层、数据新鲜度和事件确认解释。"
    : posture.summary;

  return [
    {
      id: "danger-now",
      question: "当前是否危险",
      answer: probabilityAuditActive
        ? mvpRiskStateDisplayLabel(mvpRiskState.label)
        : postureLabel(assessment.posture),
      detail: probabilityAuditActive
        ? "当前不会把正式小概率直接当成低风险证明。"
        : "这是当前执行节奏，不是危机发生概率。",
      tone: probabilityAuditActive ? "answer-audit" : postureTone,
      link: { kind: "anchor", anchor: "posture-playbook", label: "看档位说明 →" }
    },
    {
      id: "risk-distance",
      question: "离风险多远",
      answer: distanceAnswer,
      detail: distanceDetail,
      tone: probabilityAuditActive ? "answer-audit" : postureTone,
      link: { kind: "anchor", anchor: "risk-horizon", label: "看离风险多远 →" }
    },
    {
      id: "primary-reason",
      question: "为什么",
      answer: probabilityAuditActive ? "规则层 + 参考概率" : "证据分层合成",
      detail: whyDetail,
      tone: probabilityAuditActive ? "answer-audit" : postureTone,
      link: { kind: "view", view: "drivers", label: "看为什么（驱动拆解）→" }
    },
    {
      id: "current-action",
      question: "现在做什么",
      answer: action.label,
      detail: `${action.detail} 当前预算：${positionBudgetCopy(assessment)}。`,
      tone: action.tone,
      link: { kind: "anchor", anchor: "action-plan", label: "看现在做什么 →" }
    }
  ];
}

function referenceOnlyRiskDistanceAnswer(
  mvpRiskState: ReturnType<typeof currentMvpRiskState>
): string {
  if (mvpRiskState.code === "observe") {
    return "未进入动作窗口";
  }

  return mvpRiskStateDisplayLabel(mvpRiskState.label);
}

function decisionAnswerTone(
  posture: AssessmentSnapshot["posture"]
): DecisionAnswerItem["tone"] {
  if (posture === "prepare") {
    return "answer-prepare";
  }
  if (posture === "hedge") {
    return "answer-hedge";
  }
  if (posture === "defend") {
    return "answer-defend";
  }
  return "answer-observe";
}

function decisionActionCopy(code: string): {
  label: string;
  detail: string;
  tone: DecisionAnswerItem["tone"];
} {
  if (code === "prepare") {
    return {
      label: "准备",
      detail: "补现金、降脆弱性，先准备保护工具",
      tone: "answer-prepare"
    };
  }
  if (code === "hedge") {
    return {
      label: "对冲",
      detail: "开始落地保护性对冲和净敞口收缩",
      tone: "answer-hedge"
    };
  }
  if (code === "defend") {
    return {
      label: "防守",
      detail: "资本保全、流动性和去杠杆优先",
      tone: "answer-defend"
    };
  }
  return {
    label: "观察",
    detail: "维持核心仓位，重点监控触发层和数据复核",
    tone: "answer-observe"
  };
}

function firstReadableBlocker(blockers: string[]): string | null {
  const blocker = blockers.find((item) => !item.includes("正式 5d/20d/60d"));
  return blocker ?? blockers[0] ?? null;
}

function positionBudgetCopy(assessment: AssessmentSnapshot): string {
  const guidance = assessment.position_guidance;
  return [
    `风险资产 ${formatPercentPrecise(guidance.target_equity_exposure_pct / 100)}`,
    `现金 ${formatPercentPrecise(guidance.target_cash_pct / 100)}`,
    `对冲 ${formatPercentPrecise(guidance.hedge_ratio_pct / 100)}`,
    `期权 ${formatPercentPrecise(guidance.option_overlay_pct / 100)}`
  ].join(" / ");
}

export function DecisionRiskHorizon({
  assessment,
  method,
  actionMetrics,
  timeBucketDescription,
  analogWindowDescription
}: {
  assessment: AssessmentSnapshot;
  method: AssessmentMethodResponse;
  actionMetrics: MetricItem[];
  timeBucketDescription: string;
  analogWindowDescription: string;
}) {
  const horizonDiagnostic = (horizonDays: number) =>
    assessment.probability_diagnostics.horizon_overlays.find(
      (diagnostic) => diagnostic.horizon_days === horizonDays
    );
  const riskDistanceSummary = buildRiskDistanceSummary(assessment, method);
  const riskHorizonSanityNote = buildRiskHorizonSanityNote(assessment, method);
  const probabilityAuditActive = mvpProbabilityInputIsAuditOnly(assessment);
  const nearestAnalog = assessment.historical_analogs[0];
  const analogReferenceContext = describeAnalogReferenceContext(nearestAnalog);

  return (
    <section className="surface" id="risk-horizon">
      <SurfaceHeader title="离风险还有多远" icon={Siren} />
      <div className="risk-horizon-summary">
        <div>
          <span>风险时距</span>
          <strong>{riskDistanceSummary.bucketLabel}</strong>
          <RiskLevelChip
            scale="timeBucket"
            level={assessment.time_to_risk_bucket}
            label={timeBucketLabel(assessment.time_to_risk_bucket)}
            auditOnly={probabilityAuditActive}
          />
          <small>{riskDistanceSummary.bucketDetail}</small>
        </div>
        <div>
          <span>{riskDistanceSummary.nearestLabel}</span>
          <strong>{riskDistanceSummary.nearestValue}</strong>
          {riskDistanceSummary.nearestBar ? (
            <ThresholdPositionBar
              value={riskDistanceSummary.nearestBar.value}
              threshold={riskDistanceSummary.nearestBar.threshold}
              thresholdLabel={riskDistanceSummary.nearestBar.thresholdLabel}
            />
          ) : null}
          <small>{riskDistanceSummary.nearestDetail}</small>
        </div>
        <div>
          <span>模型读数状态</span>
          <strong>{riskDistanceSummary.modelStatus}</strong>
          <small>{riskDistanceSummary.modelDetail}</small>
        </div>
      </div>
      {probabilityAuditActive ? (
        <RuleBox label="MVP 决策口径">{mvpRiskStateDetail(assessment)}</RuleBox>
      ) : null}
      <div className="probability-grid">
        <ProbabilityTile
          label="5 个交易日"
          value={assessment.probabilities.p_5d}
          hint={decisionContent.riskHorizon.tileHints.p5d}
          threshold={method.runtime_thresholds.defend_p5d}
          thresholdLabel="防守线"
          diagnostic={horizonDiagnostic(5)}
          forceAuditOnly={probabilityAuditActive}
        />
        <ProbabilityTile
          label="20 个交易日"
          value={assessment.probabilities.p_20d}
          hint={decisionContent.riskHorizon.tileHints.p20d}
          threshold={method.runtime_thresholds.hedge_p20d}
          thresholdLabel="对冲线"
          diagnostic={horizonDiagnostic(20)}
          forceAuditOnly={probabilityAuditActive}
        />
        <ProbabilityTile
          label="60 个交易日"
          value={assessment.probabilities.p_60d}
          hint={decisionContent.riskHorizon.tileHints.p60d}
          threshold={method.runtime_thresholds.prepare_p60d}
          thresholdLabel="准备线"
          diagnostic={horizonDiagnostic(60)}
          forceAuditOnly={probabilityAuditActive}
        />
      </div>
      {riskHorizonSanityNote ? (
        <RuleBox label="模型一致性复核">{riskHorizonSanityNote}</RuleBox>
      ) : null}
      <div className="legend-note">{decisionContent.riskHorizon.bandLegend}</div>
      <RuleBox label={decisionContent.riskHorizon.priorVsAction.title}>
        {decisionContent.riskHorizon.priorVsAction.body}
      </RuleBox>
      <MetricGrid items={actionMetrics} />
      <RuleBox label="时距判断">
        {probabilityAuditActive
          ? "正式概率当前先按参考值解读；页面主结论优先按 MVP 规则层判断是否需要观察、准备、对冲或防守。"
          : timeBucketDescription}
      </RuleBox>
      <RuleBox label="历史参照">
        {probabilityAuditActive
          ? `${analogWindowDescription} 当前历史类比只作为结构参照，不把偏低的正式概率直接解释成风险已经远离。${analogReferenceContext}`
          : `${analogWindowDescription}${analogReferenceContext}`}
      </RuleBox>
    </section>
  );
}

function buildRiskDistanceSummary(
  assessment: AssessmentSnapshot,
  method: AssessmentMethodResponse
) {
  const mvpRiskState = currentMvpRiskState(assessment);
  const { p_5d: p5d, p_20d: p20d, p_60d: p60d } = assessment.probabilities;
  const thresholds = method.runtime_thresholds;
  const anomalyHorizons = assessment.probability_diagnostics.horizon_overlays
    .map((diagnostic) => ({
      horizonDays: diagnostic.horizon_days,
      anomaly: findProbabilityDiagnosticAnomaly(diagnostic)
    }))
    .filter((row): row is { horizonDays: number; anomaly: ProbabilityDiagnosticAnomaly } =>
      row.anomaly !== null
    );
  const rows = [
    { label: "5d 防守线", value: p5d, threshold: thresholds.defend_p5d },
    { label: "20d 对冲线", value: p20d, threshold: thresholds.hedge_p20d },
    { label: "60d 准备线", value: p60d, threshold: thresholds.prepare_p60d }
  ].map((row) => ({
    ...row,
    gap: Math.max(0, row.threshold - row.value),
    share: row.threshold > 0 ? row.value / row.threshold : null,
    multiple: row.threshold > 0 && row.value > 0 ? row.threshold / row.value : null
  }));
  const rankedRows = rows
    .filter((row): row is typeof row & { share: number } => row.share !== null)
    .sort((left, right) => right.share - left.share);
  const nearest = rankedRows[0];
  const allShares = rows
    .map((row) => row.share)
    .filter((value): value is number => value !== null);
  const allFarBelowEntry = allShares.length === 3 && allShares.every((share) => share < 0.03);
  const twentyDayIsCold = probabilityModelTwentyDayIsCold(assessment);
  const auditOnly = mvpProbabilityInputIsAuditOnly(assessment);
  const mvpBlockers = mvpRiskState.blockers.length
    ? mvpRiskState.blockers.map((item) => mvpRiskStateDisplayCopy(item)).join("；")
    : "MVP 规则层尚未看到足够证据支持动作升级。";
  const mvpNextActions = mvpRiskState.next_actions.length
    ? mvpRiskState.next_actions.map((item) => mvpRiskStateDisplayCopy(item)).join("；")
    : "继续观察关键指标、事件确认和历史类比是否共振。";

  const bucketDetail: Record<AssessmentSnapshot["time_to_risk_bucket"], string> = {
    normal: "当前没有形成数月、数周或当下风险窗口；这不是零风险证明。",
    months: "风险更像数月级脆弱性，适合先准备现金、执行顺序和保护工具。",
    weeks: "风险已经压缩到数周级别，应重点看对冲和减仓执行节奏。",
    now: "近端窗口已经打开，应优先确认流动性、杠杆和保护动作。"
  };

  const modelStatus = twentyDayIsCold
    ? "20d 偏冷"
    : allFarBelowEntry
      ? "未捕捉临近窗口"
      : "读数可解释";
  const modelStatusWithAnomaly = auditOnly ? "正式概率参考值" : modelStatus;
  const modelDetail =
    auditOnly && anomalyHorizons.length > 0
      ? `${anomalyHorizons
          .map((row) => `${row.horizonDays}d`)
          .join(" / ")} 命中 USDJPY 高位 tail 压低概率的语义异常；这些小数只能说明 active release 当前输出偏冷，不能当成风险已远离。`
      : auditOnly
        ? "后端 MVP 状态当前把正式概率降为参考输入；这些小数不能单独决定风险时距、减仓或对冲结论。"
        : twentyDayIsCold
          ? `${probabilityModelTwentyDayColdCopy(assessment)}；先按参考异常处理，不在运行时硬抬概率。`
        : allFarBelowEntry
          ? "三期限都远低于动作进入线，系统因此给出常态观察；仍需结合关键指标和事件确认复核。"
          : "当前概率和动作进入线之间没有明显显示层异常。";

  return {
    bucketLabel: auditOnly
      ? mvpRiskStateDisplayLabel(mvpRiskState.label)
      : timeBucketLabel(assessment.time_to_risk_bucket),
    bucketDetail:
      auditOnly
        ? `${mvpRiskStateDisplayCopy(mvpRiskState.summary)} 原模型桶是 ${timeBucketLabel(
            assessment.time_to_risk_bucket
          )}，但 ${
            anomalyHorizons.length > 0
              ? `${anomalyHorizons.map((row) => `${row.horizonDays}d`).join(" / ")} 概率读数命中方向异常`
              : "正式概率当前仅作参考"
          }，因此页面优先展示规则层结论。`
        : bucketDetail[assessment.time_to_risk_bucket],
    nearestLabel: auditOnly ? "阈值距离" : "最接近的动作线",
    nearestValue:
      auditOnly
        ? "当前不按阈值解读"
        : nearest
          ? nearest.gap === 0
            ? "已触线"
            : `达线 ${formatProbabilityPercentExact(nearest.share)}`
          : "未配置",
    nearestBar:
      auditOnly || !nearest
        ? null
        : {
            value: nearest.value,
            threshold: nearest.threshold,
            thresholdLabel: nearest.label
          },
    nearestDetail:
      auditOnly
        ? `当前不计算阈值占比、放大倍数或仓位时距，避免把模型偏冷的小概率误读成“风险很远”。阻断项：${mvpBlockers} 下一步：${mvpNextActions}`
        : nearest
          ? `${nearest.label} 最接近；离动作线差 ${formatPercentagePointGap(
              nearest.gap
            )}，当前读数约为动作线的 ${formatProbabilityPercentExact(
              nearest.share
            )}。这只是阈值相对位置，不代表剩余天数，动作升级还要看事件确认、数据新鲜度和历史类比。`
          : "当前 release 没有返回可比较的动作进入线。",
    modelStatus: modelStatusWithAnomaly,
    modelDetail
  };
}

function buildRiskHorizonSanityNote(
  assessment: AssessmentSnapshot,
  method: AssessmentMethodResponse
): string | null {
  const { p_5d: p5d, p_20d: p20d, p_60d: p60d } = assessment.probabilities;
  const thresholds = method.runtime_thresholds;
  const thresholdShares = [
    thresholds.defend_p5d > 0 ? p5d / thresholds.defend_p5d : null,
    thresholds.hedge_p20d > 0 ? p20d / thresholds.hedge_p20d : null,
    thresholds.prepare_p60d > 0 ? p60d / thresholds.prepare_p60d : null
  ].filter((value): value is number => value !== null);
  const allFarBelowEntry =
    thresholdShares.length === 3 && thresholdShares.every((share) => share < 0.03);
  const twentyDayIsCold = probabilityModelTwentyDayIsCold(assessment);
  const auditOnly = mvpProbabilityInputIsAuditOnly(assessment);
  const anomalyHorizons = assessment.probability_diagnostics.horizon_overlays
    .map((diagnostic) => ({
      horizonDays: diagnostic.horizon_days,
      anomaly: findProbabilityDiagnosticAnomaly(diagnostic)
    }))
    .filter((row): row is { horizonDays: number; anomaly: ProbabilityDiagnosticAnomaly } =>
      row.anomaly !== null
    );

  if (anomalyHorizons.length > 0) {
    return `当前 ${anomalyHorizons
      .map((row) => `${row.horizonDays}日`)
      .join(" / ")} 概率命中模型语义异常：高 USDJPY tail 在 active release 中反而压低概率。页面保留正式输出作为参考，但这些极小数不应被解释成“离风险很远”；下一步应修训练约束和 release review，而不是在运行时硬抬概率。${
      thresholdShares.length === 3
        ? "阈值占比在异常状态下会降为辅助参考，避免把模型偏冷误读成可决策时距。"
        : ""
    }`;
  }

  if (auditOnly) {
    return "正式概率已被 MVP 降为参考输入；页面不把低概率、小数或阈值占比直接解释成“离风险很远”，当前主结论看规则层、关键数据、事件确认和历史类比。";
  }

  if (twentyDayIsCold && allFarBelowEntry) {
    return `当前三条正式概率都远低于进入线，且 ${probabilityModelTwentyDayColdCopy(
      assessment
    )}。这不是“风险被证明为 0”，而是活跃正式模型当前没有捕捉到临近危机信号，同时 20d head 输出偏冷；决策上仍要结合关键指标、事件确认、历史类比和动作层。`;
  }

  if (twentyDayIsCold) {
    return `${probabilityModelTwentyDayColdCopy(
      assessment
    )}；这说明当前 20d head 输出偏冷。它不是画图错误，后续应通过训练和 release review 修复模型，而不是运行时硬抬概率。`;
  }

  if (allFarBelowEntry) {
    return `当前三条正式概率都远低于进入线，系统因此判断风险时距仍在 normal 区间；这表示当前模型没有看到临近危机证据，不等于市场风险为 0。`;
  }

  return null;
}

function probabilityModelTwentyDayColdCopy(assessment: AssessmentSnapshot): string {
  const values = probabilityModelFinalHorizonValues(assessment);
  if (!values) {
    return "模型原始 20d head 当前偏冷";
  }

  return `模型原始 20d ${formatProbabilityPercentExact(
    values.p20d
  )} 明显低于模型原始 5d ${formatProbabilityPercentExact(
    values.p5d
  )} 和 60d ${formatProbabilityPercentExact(values.p60d)}`;
}

export function DecisionPosturePlaybook({
  assessment
}: {
  assessment: AssessmentSnapshot;
}) {
  return (
    <section className="surface" id="posture-playbook">
      <SurfaceHeader title="四档执行节奏在做什么" icon={ShieldCheck} />
      <p className="body-copy">{decisionContent.posture.intro}</p>
      <PostureLadder current={assessment.posture} />
    </section>
  );
}
