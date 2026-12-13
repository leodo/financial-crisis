import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ProbabilityLadderResponse } from "../../types";
import DecisionProbabilityLadder from "./DecisionProbabilityLadder";

const series = Array.from({ length: 24 }, (_, index) => {
  const year = 2025 + Math.floor(index / 12);
  const month = (index % 12) + 1;
  const date = `${year}-${String(month).padStart(2, "0")}-28`;
  return {
    date,
    q_5d: 0.0012,
    p_5d: 0.0012,
    p_20d: 0.012 + index * 0.0006,
    p_60d: 0.03 + index * 0.001,
    prod_p_20d: 0.62 + index * 0.004,
    prod_p_60d: 0.34 + index * 0.002,
    oos_p_20d: null
  };
});

const ladder: ProbabilityLadderResponse = {
  available: true,
  method: "single_hazard_ladder_joint_label_fit",
  as_of_date: "2026-12-13",
  dense_from: "1985-01",
  features: ["overall", "structural", "trigger", "external", "acute"],
  fit: {
    l2: 1,
    event_equal: false,
    lead_time_weight: false,
    full_sample_coefficients: { intercept: -5.707, overall: -1.353 }
  },
  evaluation: {
    "5d": {
      rows: 15322,
      positive_rate: 0.0039,
      bias_ratio: 24.2,
      auc_production: 0.595,
      auc_ladder_full: 0.764,
      brier_production: 0.00773,
      brier_climatology: 0.00384,
      brier_ladder_full: 0.00383,
      skill_ladder_oos: 0.002
    },
    "20d": {
      rows: 15322,
      positive_rate: 0.0152,
      bias_ratio: 21.5,
      auc_production: 0.674,
      auc_ladder_full: 0.754,
      brier_production: 0.079,
      brier_climatology: 0.01477,
      brier_ladder_full: 0.01469,
      skill_ladder_oos: 0.006
    },
    "60d": {
      rows: 15322,
      positive_rate: 0.0462,
      bias_ratio: 9.1,
      auc_production: 0.685,
      auc_ladder_full: 0.722,
      brier_production: 0.15443,
      brier_climatology: 0.04335,
      brier_ladder_full: 0.04285,
      skill_ladder_oos: 0.012
    }
  },
  inversion: { ladder_inversions: 0, production_inversions: 6806, production_inversion_rate: 0.444 },
  recall_at_budget: {
    ladder_20d_oos: {
      events_total: 9,
      pre_warning_count: 3,
      pre_warning_rate: 0.333,
      pre_warning_ci: [0.121, 0.646],
      lead_days_median: 268,
      threshold: 0.0318,
      noise: 0.025
    }
  },
  leave_one_out: {
    events_total: 12,
    pre_warning_count: 5,
    pre_warning_rate: 0.417,
    pre_warning_ci: [0.193, 0.68]
  },
  current: {
    as_of_date: "2026-12-13",
    ladder_p_5d: 0.0084,
    ladder_p_20d: 0.0331,
    ladder_p_60d: 0.0961,
    production_p_5d: 0.002066,
    production_p_20d: 0.819542,
    production_p_60d: 0.404864
  },
  series
};

describe("DecisionProbabilityLadder", () => {
  it("同时展示生产与阶梯读数，并标出倒挂率", () => {
    render(<DecisionProbabilityLadder ladder={ladder} />);
    expect(screen.getByText("概率阶梯（P3 研究）")).toBeInTheDocument();
    expect(screen.getByText("81.95%")).toBeInTheDocument();
    expect(screen.getByText("3.31%")).toBeInTheDocument();
    expect(screen.getByText(/44.4% 的历史日期上出现/)).toBeInTheDocument();
  });

  it("给出 Brier、气候基准与技能，避免把概率当成结论", () => {
    render(<DecisionProbabilityLadder ladder={ladder} />);
    expect(screen.getByText("0.0790")).toBeInTheDocument();
    expect(screen.getByText("0.0147")).toBeInTheDocument();
    expect(screen.getByText(/只有微弱技能/)).toBeInTheDocument();
  });

  it("标注不参与 posture 判定，并给出留一事件复核", () => {
    render(<DecisionProbabilityLadder ladder={ladder} />);
    expect(screen.getByText(/不参与 posture 判定/)).toBeInTheDocument();
    expect(screen.getByText(/留一事件复核 5\/12/)).toBeInTheDocument();
  });

  it("数据缺失时优雅降级", () => {
    render(<DecisionProbabilityLadder ladder={{ available: false, reason: "未生成" }} />);
    expect(screen.getByText("未生成")).toBeInTheDocument();
  });
});
