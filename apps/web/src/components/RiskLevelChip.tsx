import type { ReactNode } from "react";
import type { DecisionPosture, RiskLevel, TimeToRiskBucket } from "../types";

/**
 * 统一风险档位芯片（task-19 批次 1 / 评审建议 2）。
 *
 * 复用现有 posture 四色调色板（surfaces.css hero 顶边色）：
 * low=灰蓝 #5b6874 / mid=蓝 #245ea8 / high=橙 #ba6b11 / critical=红 #b24335。
 * 三套刻度（执行节奏 / 风险时距 / 指标风险层级 L0-L4）映射到同一四档色阶，
 * 让"状态一眼可见"，不再依赖纯文字阅读。
 *
 * 参考态（auditOnly）角标内建在组件里，避免各接入点重蹈 tone 错位。
 */

export type RiskChipTier = "low" | "mid" | "high" | "critical";
export type RiskChipScale = "posture" | "timeBucket" | "riskLevel";

const POSTURE_TIER: Record<DecisionPosture, RiskChipTier> = {
  normal: "low",
  prepare: "mid",
  hedge: "high",
  defend: "critical"
};

const TIME_BUCKET_TIER: Record<TimeToRiskBucket, RiskChipTier> = {
  normal: "low",
  months: "mid",
  weeks: "high",
  now: "critical"
};

const RISK_LEVEL_TIER: Record<RiskLevel, RiskChipTier> = {
  normal: "low",
  watch: "mid",
  stress: "high",
  warning: "critical",
  crisis: "critical"
};

export function riskChipTier(scale: RiskChipScale, level: string): RiskChipTier {
  if (scale === "posture") {
    return POSTURE_TIER[level as DecisionPosture] ?? "low";
  }
  if (scale === "timeBucket") {
    return TIME_BUCKET_TIER[level as TimeToRiskBucket] ?? "low";
  }
  return RISK_LEVEL_TIER[level as RiskLevel] ?? "low";
}

/** 顶栏红绿灯语义：low=ok，mid/high=watch，critical=risk。 */
export function riskChipTone(tier: RiskChipTier): "ok" | "watch" | "risk" {
  if (tier === "critical") {
    return "risk";
  }
  if (tier === "low") {
    return "ok";
  }
  return "watch";
}

const SCALE_DEFAULT_TITLE: Record<RiskChipScale, string> = {
  posture: "执行节奏档位",
  timeBucket: "风险时距档位",
  riskLevel: "指标风险层级"
};

export function RiskLevelChip({
  scale,
  level,
  label,
  auditOnly = false,
  title,
  className
}: {
  scale: RiskChipScale;
  level: string;
  label: ReactNode;
  auditOnly?: boolean;
  title?: string;
  className?: string;
}) {
  const tier = riskChipTier(scale, level);
  return (
    <span
      className={`risk-level-chip risk-chip-${tier}${
        auditOnly ? " risk-chip-audit" : ""
      }${className ? ` ${className}` : ""}`}
      title={title ?? `${SCALE_DEFAULT_TITLE[scale]}${auditOnly ? "（参考态）" : ""}`}
    >
      {label}
      {auditOnly ? <em className="risk-chip-audit-mark">参考</em> : null}
    </span>
  );
}

/** 概率分位带（低位/准备区/对冲区/防守区）→ 芯片色阶，与 ProbabilityTile 四带一致。 */
export function probabilityBandTier(value: number): RiskChipTier {
  if (value < 0.15) {
    return "low";
  }
  if (value < 0.3) {
    return "mid";
  }
  if (value < 0.5) {
    return "high";
  }
  return "critical";
}