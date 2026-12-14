import { describePostureClause, formatDate, postureLabel, timeBucketLabel } from "../../format";
import type { AssessmentHistoryPoint } from "../../types";

/**
 * "最近档位变化"（task-19 批次 2 / 评审建议 5）。
 *
 * 对 assessmentHistory 做相邻点 diff：找出最近一次 posture / time_to_risk_bucket
 * 变化的时间点，给出"从什么变到什么、因为什么条款、之后稳定了多少天"。
 * 历史点带 posture_trigger_codes / posture_blocker_codes（已验证 API 数据形态），
 * 纯前端计算，无新接口。
 */

const DAY_MS = 86_400_000;

export interface RecentPostureChange {
  found: boolean;
  headline: string | null;
  detail: string | null;
  emptyText: string;
  fromDate: string | null;
  toDate: string | null;
  sampleCount: number;
}

function parseDate(value: string): number | null {
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function clauseCopy(codes: string[], prefix: string): string {
  const labels = codes.map((code) => describePostureClause(code).label);
  if (labels.length === 0) {
    return "";
  }
  return `${prefix}${labels.join("、")}。`;
}

export function describeRecentPostureChange(
  history: AssessmentHistoryPoint[]
): RecentPostureChange {
  const sorted = [...history].sort((left, right) =>
    left.as_of_date.localeCompare(right.as_of_date)
  );
  const latest = sorted.at(-1) ?? null;
  if (sorted.length < 2 || !latest) {
    return {
      found: false,
      headline: null,
      detail: null,
      emptyText: "历史截面不足，暂不能判断档位变化；等本地历史点累积后再给出。",
      fromDate: null,
      toDate: null,
      sampleCount: sorted.length
    };
  }

  let changeIndex = -1;
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (previous.posture !== current.posture || previous.time_to_risk_bucket !== current.time_to_risk_bucket) {
      changeIndex = index;
    }
  }

  if (changeIndex === -1) {
    return {
      found: false,
      headline: null,
      detail: null,
      emptyText: `历史窗口内（${sorted.length} 个截面，${formatDate(sorted[0].as_of_date)} 至 ${formatDate(
        latest.as_of_date
      )}）未观察到档位变化；当前档位在整个窗口内保持稳定。`,
      fromDate: null,
      toDate: null,
      sampleCount: sorted.length
    };
  }

  const from = sorted[changeIndex - 1];
  const to = sorted[changeIndex];
  const postureChanged = from.posture !== to.posture;
  const bucketChanged = from.time_to_risk_bucket !== to.time_to_risk_bucket;
  const changeParts: string[] = [];
  if (postureChanged) {
    changeParts.push(`执行节奏 ${postureLabel(from.posture)} → ${postureLabel(to.posture)}`);
  }
  if (bucketChanged) {
    changeParts.push(
      `风险时距 ${timeBucketLabel(from.time_to_risk_bucket)} → ${timeBucketLabel(to.time_to_risk_bucket)}`
    );
  }

  const fromTime = parseDate(from.as_of_date);
  const toTime = parseDate(to.as_of_date);
  const latestTime = parseDate(latest.as_of_date);
  const stableDays =
    toTime !== null && latestTime !== null && latestTime > toTime
      ? Math.round((latestTime - toTime) / DAY_MS)
      : null;

  const triggerCopy = clauseCopy(to.posture_trigger_codes, "变化点生效条款：");
  const blockerCopy = clauseCopy(to.posture_blocker_codes, "阻断条款：");
  const stabilityCopy =
    stableDays !== null
      ? `此后档位已保持稳定约 ${stableDays} 天（按历史截面推算）。`
      : "";
  const detail = [
    triggerCopy,
    blockerCopy,
    stabilityCopy,
    "档位与条款来自历史评估截面（posture / trigger codes），不是逐指标因果归因；当前档位以最新评估为准。"
  ]
    .filter(Boolean)
    .join("");

  return {
    found: true,
    headline: `${formatDate(from.as_of_date)} → ${formatDate(to.as_of_date)}：${changeParts.join("；")}`,
    detail,
    emptyText: "",
    fromDate: from.as_of_date,
    toDate: to.as_of_date,
    sampleCount: sorted.length
  };
}