import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { StressBreadthResponse } from "../../types";
import DecisionStressBreadth from "./DecisionStressBreadth";

const breadth: StressBreadthResponse = {
  available: true,
  as_of: "2026-12-12",
  generated_by: "scripts/stress-breadth.py",
  discipline: "广度是历史状态计数，不是预测；不承诺任何时点。",
  breadth_now: 3,
  breadth_total: 6,
  channels: [
    {
      id: "vix",
      label: "VIX",
      available: true,
      value: 20.73,
      chg20: 3.24,
      pct_rank: 66.5,
      in_stress_zone: true,
      dwell_days: 0
    },
    {
      id: "usdjpy",
      label: "USDJPY",
      available: true,
      value: 160.55,
      chg20: 2.11,
      pct_rank: 95.8,
      in_stress_zone: true,
      dwell_days: 4
    },
    {
      id: "kbe_spy",
      label: "银行股相对收益（KBE−SPY 20d）",
      available: true,
      value: 57.79,
      ret20_spread: -8.43,
      pct_rank: 91.1,
      in_stress_zone: true,
      dwell_days: 0
    }
  ],
  history: {
    method: "monthly month-end snapshot, no lookahead",
    start: "1990-01-01",
    months: 444,
    mean: 0.98,
    months_at_or_above_current: 52,
    share_at_or_above_current: 0.117,
    peak_episodes: [
      { month: "2008-02", breadth: 5, labels: [] },
      { month: "2008-10", breadth: 5, labels: [] }
    ],
    series: []
  }
};

describe("DecisionStressBreadth", () => {
  it("renders channel table, breadth count and discipline note", () => {
    render(<DecisionStressBreadth breadth={breadth} />);
    expect(screen.getByText("3/6 项进入压力区")).toBeTruthy();
    expect(screen.getByText(/不是预测/)).toBeTruthy();
    expect(screen.getByText("VIX")).toBeTruthy();
    expect(screen.getByText("-8.4")).toBeTruthy();
    expect(screen.getByText(/52 个/)).toBeTruthy();
    expect(screen.getByText(/2008-02（5\/6）/)).toBeTruthy();
  });

  it("degrades gracefully when the artifact is missing", () => {
    render(<DecisionStressBreadth breadth={{ available: false, reason: "未找到压力广度文件" }} />);
    expect(screen.getByText("未找到压力广度文件")).toBeTruthy();
  });

  it("degrades when the query has not resolved", () => {
    render(<DecisionStressBreadth breadth={undefined} />);
    expect(screen.getByText(/just stress-breadth/)).toBeTruthy();
  });
});