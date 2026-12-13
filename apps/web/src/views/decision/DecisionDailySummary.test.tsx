import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import DecisionDailySummary from "./DecisionDailySummary";
import type { DailySummaryResponse } from "../../types";

const summary: DailySummaryResponse = {
  schema_version: "1.0",
  as_of_date: "2026-12-13",
  generated_at: "2026-12-13T06:00:00+00:00",
  model_release: "test-release",
  data_mode: "sqlite",
  freshness: "stale",
  coverage: 0.74,
  source: "rule_based_generator",
  available: true,
  tldr: {
    headline: "系统处于防守准备档，风险更接近数周。",
    posture: "防守准备",
    posture_code: "prepare",
    time_bucket: "数周",
    time_bucket_code: "weeks",
    tone: "watch",
    as_of: "2026-12-13"
  },
  sections: [
    {
      id: "now",
      title: "现在是什么情况",
      subtitle: "当前 posture、概率、驱动与抑制因素",
      items: [
        { kind: "p", text: "总风险强度 57.9 分。" },
        {
          kind: "metrics",
          items: [{ label: "20日概率", value: "82%", hint: "校准后概率" }]
        }
      ]
    },
    {
      id: "advice",
      title: "对当前有什么建议",
      items: [
        {
          kind: "action",
          title: "把准备度对齐到防守准备",
          detail: "适度提高现金目标。",
          why: "系统已升级。"
        }
      ]
    }
  ],
  quality: {
    all_pass: true,
    checks: [{ name: "六段结构完整", ok: true, detail: "" }]
  }
};

describe("DecisionDailySummary", () => {
  it("summary 不可用时渲染为空，不污染面板", () => {
    const { container } = render(
      <DecisionDailySummary summary={{ available: false, reason: "missing" }} />
    );
    expect(container.querySelector(".daily-summary-surface")).toBeNull();
  });

  it("无数据时渲染为空", () => {
    const { container } = render(<DecisionDailySummary summary={undefined} />);
    expect(container.querySelector(".daily-summary-surface")).toBeNull();
  });

  it("可用时渲染一句话结论、分段与质检标记", () => {
    render(<DecisionDailySummary summary={summary} />);
    expect(screen.getByText(/最新情况总结/)).toBeTruthy();
    expect(screen.getByText(/系统处于防守准备档/)).toBeTruthy();
    expect(screen.getByText(/现在是什么情况/)).toBeTruthy();
    expect(screen.getByText(/把准备度对齐到防守准备/)).toBeTruthy();
    expect(screen.getByText(/质检通过/)).toBeTruthy();
  });
});
