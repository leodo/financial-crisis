import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ConditionalBaseRatesResponse } from "../../types";
import DecisionConditionalBaseRates from "./DecisionConditionalBaseRates";

const rates: ConditionalBaseRatesResponse = {
  available: true,
  as_of: "2026-12-14",
  generated_by: "scripts/conditional-base-rates.py",
  discipline: "条件基率是历史状态下的结果分布，不是点预测。",
  condition: "structural_score x trigger_score 四分位（16 桶）",
  current: {
    date: "2026-12-14",
    structural: 59.7,
    trigger: 55.7,
    posture: "prepare",
    bucket: 11,
    distribution: {
      n: 1152,
      d20: { median: 0, p10: -3.8, p90: 3.8, share_worsening: 0.495 },
      d60: { median: 0.4, p10: -4.4, p90: 4.4, share_worsening: 0.526 },
      escalation_share_now: 0.328,
      escalation_share_60d: 0.321
    }
  },
  holdout_check: {
    train_end: "2015-01-01",
    validate_end: "2019-12-31",
    max_abs_escalation_share_diff: 0.518,
    buckets_compared: 12
  }
};

describe("DecisionConditionalBaseRates", () => {
  it("renders distribution, escalation share and holdout caveat", () => {
    render(<DecisionConditionalBaseRates rates={rates} />);
    expect(screen.getByText(/不是点预测/)).toBeTruthy();
    expect(screen.getByText(/n=1152/)).toBeTruthy();
    expect(screen.getByText("49.5%")).toBeTruthy();
    expect(screen.getByText(/32\.1%/)).toBeTruthy();
    expect(screen.getByText(/0\.5/)).toBeTruthy();
    expect(screen.getByText(/时代敏感性/)).toBeTruthy();
  });

  it("degrades gracefully when the artifact is missing", () => {
    render(
      <DecisionConditionalBaseRates rates={{ available: false, reason: "未找到条件基率文件" }} />
    );
    expect(screen.getByText("未找到条件基率文件")).toBeTruthy();
  });

  it("degrades when the query has not resolved", () => {
    render(<DecisionConditionalBaseRates rates={undefined} />);
    expect(screen.getByText(/just conditional-base-rates/)).toBeTruthy();
  });
});