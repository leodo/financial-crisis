import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import DecisionRiskCurve from "./DecisionRiskCurve";
import type { RiskCurveResponse } from "../../types";

const curve: RiskCurveResponse = {
  available: true,
  as_of_date: "2026-12-13",
  generated_at: "2026-12-13T06:00:00+00:00",
  source: "analytics_historical_assessment_points",
  method: "latest_release_per_date_then_monthly_mean",
  current: {
    as_of_date: "2026-12-13",
    score: 57.9,
    month_score: 56.5,
    percentile: 87.1
  },
  stats: {
    months: 529,
    first_month: "1960-12",
    last_month: "2026-12",
    min: 4.1,
    max: 68.7,
    mean: 44.5,
    median: 44.3,
    p95: 60.8
  },
  separation: {
    raw: { crisis_mean: 60.2, calm_mean: 42.6, d_prime: 1.48, peak_to_calm: 1.6 },
    contrast: { crisis_mean: 68.4, calm_mean: 3.9, d_prime: 2.91, peak_to_calm: 17.4 }
  },
  coverage_note: "早期数据较稀疏。",
  episodes: [
    { label: "2008 全球金融危机", start: "2007-08", end: "2009-06", peak_month: "2009-02", peak_score: 68.7 },
    { label: "2020 COVID", start: "2020-02", end: "2020-05", peak_month: "2020-04", peak_score: 63.7 }
  ],
  series: [
    { month: "2008-09", score: 65.3 },
    { month: "2009-02", score: 68.7 },
    { month: "2020-04", score: 63.7 },
    { month: "2026-12", score: 56.5 }
  ],
  contrast: {
    label: "对比度标定",
    method: "percentile_anchor_power",
    params: {
      anchor_low: 38.7,
      anchor_high: 68.7,
      exponent: 2.2,
      anchor_percentile: 0.2,
      anchor_window: "1985-01..2026-12",
      anchor_basis: "ex_post_full_sample"
    },
    note: "仅用于图表直观定位。",
    decision_role: "display_only",
    current_score: 31.5,
    stats: { min: 0, max: 100, mean: 12.4, median: 6.8 },
    episodes: [
      { label: "2008 全球金融危机", peak_month: "2009-02", peak_score: 100 },
      { label: "2020 COVID", peak_month: "2020-04", peak_score: 90.2 }
    ],
    series: [
      { month: "2008-09", score: 85.6 },
      { month: "2009-02", score: 100 },
      { month: "2020-04", score: 90.2 },
      { month: "2026-12", score: 31.5 }
    ]
  }
};

describe("DecisionRiskCurve", () => {
  it("默认同时渲染原始与对比度两条曲线", () => {
    render(<DecisionRiskCurve curve={curve} />);
    expect(screen.getByText("历史风险定位")).toBeInTheDocument();
    expect(screen.getByText("57.9")).toBeInTheDocument();
    expect(screen.getByText("31.5")).toBeInTheDocument();
    expect(screen.getByText("87.1%")).toBeInTheDocument();
    expect(screen.getByText("68.7")).toBeInTheDocument();
    expect(screen.getByText("原始评分（主口径）")).toBeInTheDocument();
    expect(screen.getByText("对比度评分（仅展示）")).toBeInTheDocument();
    expect(screen.getAllByLabelText(/系统性风险|对比度标定后的系统性风险/)).toHaveLength(2);
  });

  it("标注危机极点与对比度口径说明", () => {
    render(<DecisionRiskCurve curve={curve} />);
    expect(screen.getAllByText("2008 全球金融危机").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2020 COVID").length).toBeGreaterThan(0);
    expect(screen.getByText(/不参与 posture 判定/)).toBeInTheDocument();
    expect(screen.getByText(/区分度 d′/)).toBeInTheDocument();
  });

  it("对比度数据缺失时退回单曲线且不报错", () => {
    const { contrast: _contrast, ...rawOnly } = curve;
    render(<DecisionRiskCurve curve={rawOnly as RiskCurveResponse} />);
    expect(screen.getByText("原始评分（主口径）")).toBeInTheDocument();
    expect(screen.queryByText("对比度评分（仅展示）")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "曲线显示方式" })).not.toBeInTheDocument();
  });

  it("数据不可用时优雅降级", () => {
    render(<DecisionRiskCurve curve={{ available: false, reason: "未找到风险曲线文件" }} />);
    expect(screen.getByText("历史风险定位")).toBeInTheDocument();
    expect(screen.getByText("未找到风险曲线文件")).toBeInTheDocument();
  });

  it("未传数据时显示默认提示", () => {
    render(<DecisionRiskCurve />);
    expect(screen.getByText(/暂无历史风险曲线数据/)).toBeInTheDocument();
  });
});
