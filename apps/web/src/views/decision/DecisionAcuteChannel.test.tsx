import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import DecisionAcuteChannel from "./DecisionAcuteChannel";
import type { AcuteChannelResponse } from "../../types";

const channel: AcuteChannelResponse = {
  available: true,
  as_of_date: "2026-12",
  decision_role: "display_only",
  calibration: {
    noise_budget: 0.025,
    threshold_objective: "pre_warning_detection",
    normalization: "expanding_percentile_min_obs_36",
    min_features: 4,
    min_families: 2,
    aggregation: "top2",
    window: "1985-01..2026-12",
    noise_definition: "平静期月份被标记的比例"
  },
  stats: {
    scored_months: 454,
    first_month: "1989-03",
    last_month: "2026-12",
    min: 12.1,
    max: 100,
    median: 46.2
  },
  current: {
    as_of_date: "2026-12",
    score: 66.9,
    threshold: 91.5,
    triggered: false,
    family_percentiles: { funding: 44.7, credit: 75.8, market: 58 },
    contributions: { baa_chg_3m: 70.9 }
  },
  features: [],
  series: [
    { month: "2026-01", score: 44.2 },
    { month: "2026-06", score: 58.1 },
    { month: "2026-12", score: 66.9 }
  ],
  backtest: {
    criteria: { pre_warning_detection: "危机起点前 12 个月内至少报警一次" },
    acute: {
      definition: "急性综合分 ≥ 阈值",
      threshold: 91.5,
      episodes_total: 9,
      pre_warning_count: 3,
      late_count: 4,
      missed_count: 2,
      pre_warning_detection: 0.333,
      any_detection: 0.778,
      pre_warning_ci: { low: 0.12, high: 0.65 },
      lead_months: 9,
      lead_months_median: 11,
      noise: 0.017,
      episodes_detail: [
        {
          label: "1990 衰退",
          start: "1990-07",
          end: "1991-03",
          status: "none",
          first_alarm_month: null,
          offset_months: null
        },
        {
          label: "2022 通胀熊市",
          start: "2022-01",
          end: "2022-10",
          status: "pre",
          first_alarm_month: "2021-09",
          offset_months: 4
        }
      ]
    },
    efficiency_frontier: [
      { pre_warning_count: 3, noise: 0.017, threshold: 91.5, within_budget: true, events: ["2022"], min_lead_months: 4 },
      { pre_warning_count: 4, noise: 0.047, threshold: 85.5, within_budget: false, events: ["2008"], min_lead_months: 7 }
    ],
    walk_forward: { available: true, first_eval_year: 1995 },
    leave_one_out: { available: true, scored_episodes: 9, pre_warning_count: 2 }
  },
  dual: {
    slow_channel: { label: "结构 / 慢通道（overall 月均分）", source: "data/risk-curve.json", threshold: 58.5 },
    thresholds: { structural: 58.5, acute: 91.5 },
    union: {
      episodes_total: 9,
      pre_warning_count: 3,
      late_count: 4,
      missed_count: 2,
      noise: 0.036
    },
    episodes: [
      {
        label: "1990 衰退",
        structural: { status: "none", first_alarm_month: null, offset_months: null },
        acute: { status: "none", first_alarm_month: null, offset_months: null },
        union: { status: "none", first_alarm_month: null, offset_months: null }
      },
      {
        label: "2022 通胀熊市",
        structural: { status: "late", first_alarm_month: "2022-07", offset_months: -6 },
        acute: { status: "pre", first_alarm_month: "2021-09", offset_months: 4 },
        union: { status: "pre", first_alarm_month: "2021-09", offset_months: 4 }
      }
    ]
  }
};

describe("DecisionAcuteChannel", () => {
  it("展示当前分数、阈值与触发状态", () => {
    render(<DecisionAcuteChannel channel={channel} />);
    expect(screen.getByText("急性通道（预警研究）")).toBeInTheDocument();
    expect(screen.getByText("66.9")).toBeInTheDocument();
    expect(screen.getByText("91.5")).toBeInTheDocument();
    expect(screen.getByText("未触发")).toBeInTheDocument();
    expect(screen.getByText(/不参与 posture 判定/)).toBeInTheDocument();
  });

  it("展示全样本真预警与效率前沿", () => {
    render(<DecisionAcuteChannel channel={channel} />);
    expect(screen.getByText("3/9")).toBeInTheDocument();
    expect(screen.getByText(/4\/9 · 噪声 4\.7%/)).toBeInTheDocument();
    expect(screen.getByText(/多抓 1 个事件需接受 4\.7% 的误报/)).toBeInTheDocument();
  });

  it("逐事件表同时给出结构、急性与并集状态", () => {
    render(<DecisionAcuteChannel channel={channel} />);
    expect(screen.getByText("2022 通胀熊市")).toBeInTheDocument();
    expect(screen.getByText("滞后 6 月")).toBeInTheDocument();
    expect(screen.getAllByText("提前 4 月").length).toBe(2);
    expect(screen.getAllByText("漏报").length).toBe(3);
  });

  it("并集噪声单独披露", () => {
    render(<DecisionAcuteChannel channel={channel} />);
    expect(screen.getByText(/并集真预警 3\/9、噪声 3\.6%/)).toBeInTheDocument();
  });

  it("数据缺失时优雅降级", () => {
    render(<DecisionAcuteChannel channel={{ available: false, reason: "未找到急性通道文件" }} />);
    expect(screen.getByText("未找到急性通道文件")).toBeInTheDocument();
  });
});
