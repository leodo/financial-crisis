import {
  dimensionLabel,
  formatDate,
  formatNumber,
  frequencyLabel,
  humanizeNarrativeCopy,
  indicatorRefLabel,
  indicatorQualityTierLabel,
  levelLabel,
  qualityDetailLabel,
  riskDirectionLabel,
  scoreBasisLabel,
  sourceLabel,
  formatSignedNumber,
  unitLabel
} from "../../format";
import type { IndicatorRisk } from "../../types";
import { RiskLevelChip, riskChipTier } from "../../components/RiskLevelChip";
import type { DetailRowItem, MetricItem } from "../shared/panelHelpers";

function formatValue(value: number | null | undefined, unit: string | null | undefined) {
  const numeric = formatNumber(value);
  const suffix = unitLabel(unit);
  return suffix ? `${numeric} ${suffix}` : numeric;
}

function formatSignedValue(value: number | null | undefined, unit: string | null | undefined) {
  const numeric = formatSignedNumber(value, 2);
  const suffix = unitLabel(unit);
  return suffix ? `${numeric} ${suffix}` : numeric;
}

function isDerivedScoreBasis(scoreBasis: string | null | undefined) {
  const basis = scoreBasisLabel(scoreBasis);
  const lower = basis.toLowerCase();
  return (
    basis.includes("变化") ||
    basis.includes("同比") ||
    basis.includes("振幅") ||
    lower.includes("change") ||
    lower.includes("delta") ||
    lower.includes("yoy")
  );
}

function nearTermFrequencyRank(frequency: string) {
  switch (frequency) {
    case "daily":
      return 0;
    case "weekly":
      return 1;
    default:
      return 2;
  }
}

function observationDateValue(risk: IndicatorRisk) {
  const date = risk.latest_observation?.as_of_date;
  if (!date) {
    return 0;
  }
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isNearTermMonitorCandidate(risk: IndicatorRisk) {
  return (
    risk.latest_observation !== null &&
    nearTermFrequencyRank(risk.indicator.frequency) < 2 &&
    risk.score > 0
  );
}

function focusTrackingScope(risk: IndicatorRisk) {
  return isNearTermMonitorCandidate(risk) ? "近端监控" : "背景跟踪";
}

function scoreInputTitle(risk: IndicatorRisk) {
  const basis = scoreBasisLabel(risk.score_basis);
  if (risk.score_input_value === null) {
    return isDerivedScoreBasis(risk.score_basis) ? "评分输入缺失" : "当前读数缺失";
  }
  if (isDerivedScoreBasis(risk.score_basis)) {
    return `评分输入 ${formatSignedValue(risk.score_input_value, risk.score_input_unit)}`;
  }
  return `当前读数 ${formatValue(risk.score_input_value, risk.score_input_unit)}`;
}

function scoreInputDetails(risk: IndicatorRisk) {
  const basis = scoreBasisLabel(risk.score_basis);
  if (!isDerivedScoreBasis(risk.score_basis)) {
    return [basis, riskDirectionLabel(risk.indicator.risk_direction)];
  }

  return [
    `${basis}，不是 ${humanizeNarrativeCopy(risk.indicator.display_name)} 当前水平`,
    "当前水平请看左侧最近读数",
    riskDirectionLabel(risk.indicator.risk_direction)
  ];
}

/**
 * 建议 7：30 天变化箭头/颜色。
 * 注意口径：当前只有 change_30d 方向，没有历史指标快照（N1 数据需求），
 * 因此用方向近似"升温/降温"，并在文案注明"不是升档/降档事件"。
 */
function change30dCell(risk: IndicatorRisk) {
  if (risk.change_30d === null) {
    return (
      <span className="indicator-change indicator-change-flat">
        30d → 无可比变化
        <span className="indicator-change-note">缺历史可比点</span>
      </span>
    );
  }

  const value = risk.change_30d;
  const direction = value > 0.05 ? "up" : value < -0.05 ? "down" : "flat";
  const arrow = direction === "up" ? "↑" : direction === "down" ? "↓" : "→";
  const word = direction === "up" ? "升温" : direction === "down" ? "降温" : "基本持平";

  return (
    <span className={`indicator-change indicator-change-${direction}`}>
      {`30d ${arrow} ${formatNumber(value)}（${word}）`}
      <span className="indicator-change-note">方向近似，不是升档/降档事件</span>
    </span>
  );
}

/** 建议 7：历史分位 0-100 微型位置条，按 level 着色（复用批次 1 芯片色阶）。 */
function percentilePositionBar(risk: IndicatorRisk) {
  if (risk.percentile === null) {
    return (
      <span className="indicator-change indicator-change-flat">
        历史分位缺失
        <span className="indicator-change-note">无法定位历史位置</span>
      </span>
    );
  }

  const tier = riskChipTier("riskLevel", risk.level);
  const width = Math.min(100, Math.max(0, risk.percentile));

  return (
    <span className="percentile-bar" aria-hidden="true">
      <span
        className={`percentile-bar-fill risk-chip-${tier}`}
        style={{ width: `${width}%` }}
      />
    </span>
  );
}

export function useIndicatorsViewModel({ indicators }: { indicators: IndicatorRisk[] }) {
  const rows = [...indicators].sort((left, right) => right.score - left.score);
  const nearTermRows = rows
    .filter(isNearTermMonitorCandidate)
    .sort((left, right) => {
      const frequencyDelta =
        nearTermFrequencyRank(left.indicator.frequency) -
        nearTermFrequencyRank(right.indicator.frequency);
      if (frequencyDelta !== 0) {
        return frequencyDelta;
      }
      const scoreDelta = right.score - left.score;
      if (scoreDelta !== 0) {
        return scoreDelta;
      }
      return observationDateValue(right) - observationDateValue(left);
    });
  const highRiskRows = rows.filter((risk) => risk.score >= 75);
  const stressRows = rows.filter((risk) => risk.score >= 60 && risk.score < 75);
  const missingRows = rows.filter(
    (risk) => risk.latest_observation === null || risk.quality_grade === "f"
  );
  const indicatorTitle = (risk: IndicatorRisk) => {
    const label = indicatorRefLabel(risk.indicator.indicator_id);
    return label !== risk.indicator.indicator_id
      ? label
      : humanizeNarrativeCopy(risk.indicator.display_name);
  };

  const warmingCount = rows.filter(
    (risk) => risk.change_30d !== null && risk.change_30d > 0.05
  ).length;
  const coolingCount = rows.filter(
    (risk) => risk.change_30d !== null && risk.change_30d < -0.05
  ).length;

  const summaryMetrics: MetricItem[] = [
    { label: "跟踪指标", value: `${rows.length}` },
    {
      label: "高压指标",
      value: `${highRiskRows.length}`,
      hint:
        highRiskRows.length > 0
          ? `最高分项是 ${indicatorTitle(highRiskRows[0])}；若为月频/年频，应按结构背景解释。`
          : "当前没有指标落在 75 分以上。"
    },
    {
      label: "压力积累",
      value: `${stressRows.length}`,
      hint: `60-75 分表示更像风险在积累，而不是已经进入极端高压。其中 30 天升温 ${warmingCount} 个 / 降温 ${coolingCount} 个（按 change_30d 方向近似，不是升档/降档事件）。`
    },
    {
      label: "缺测/降级",
      value: `${missingRows.length}`,
      hint: "这部分指标更适合当作观察项，不宜单独支撑强动作。"
    }
  ];

  const focusCandidates = [
    ...nearTermRows,
    ...rows.filter((risk) => !nearTermRows.some((nearTerm) => nearTerm.indicator.indicator_id === risk.indicator.indicator_id))
  ].slice(0, 3);
  const focusRows: DetailRowItem[] = focusCandidates.map((risk) => ({
    id: risk.indicator.indicator_id,
    title: indicatorTitle(risk),
    detail: `${frequencyLabel(risk.indicator.frequency)}${focusTrackingScope(risk)} · ${scoreInputTitle(
      risk
    )} · ${scoreBasisLabel(risk.score_basis)}`,
    meta: formatNumber(risk.score),
    note: `${
      isDerivedScoreBasis(risk.score_basis)
        ? `最近读数 ${formatValue(risk.latest_observation?.value, risk.indicator.unit)} · `
        : ""
    }${formatDate(risk.latest_observation?.as_of_date)} · ${sourceLabel(
      risk.latest_observation?.source_id ?? risk.indicator.default_source_id
    )}`
  }));

  const tableRows = rows.map((risk) => ({
    id: risk.indicator.indicator_id,
    indicatorTitle: indicatorTitle(risk),
    indicatorDetails: [
      dimensionLabel(risk.indicator.dimension),
      `${frequencyLabel(risk.indicator.frequency)} · ${indicatorQualityTierLabel(
        risk.indicator.quality_tier
      )}`
    ],
    latestValueTitle:
      risk.latest_observation !== null
        ? formatValue(risk.latest_observation.value, risk.indicator.unit)
        : "暂无观测",
    latestValueDetail:
      risk.latest_observation !== null
        ? `${formatDate(risk.latest_observation.as_of_date)} · ${sourceLabel(
            risk.latest_observation.source_id
          )}`
        : "这项指标当前没有落库观测。",
    basisTitle: scoreInputTitle(risk),
    basisDetails: scoreInputDetails(risk),
    scoreTitle: formatNumber(risk.score),
    scoreDetail: (
      <RiskLevelChip
        scale="riskLevel"
        level={risk.level}
        label={levelLabel(risk.level)}
        title="指标风险层级（L0-L4），颜色与全站风险档位一致"
      />
    ),
    percentileTitle:
      risk.percentile !== null ? `${formatNumber(risk.percentile, "%")} 分位` : "—",
    percentileDetail: [percentilePositionBar(risk), change30dCell(risk)],
    qualityTitle: `指标级 ${qualityDetailLabel(risk.quality_grade)}`,
    qualityDetails: [
      sourceLabel(risk.indicator.default_source_id),
      risk.latest_observation !== null
        ? `单项观测质量分 ${formatNumber(risk.latest_observation.quality_score)}`
        : "当前无单项观测质量分",
      "不是整体结论可信度"
    ]
  }));

  return {
    summaryMetrics,
    focusRows,
    tableRows
  };
}