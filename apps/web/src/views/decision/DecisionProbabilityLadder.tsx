import { Gauge } from "lucide-react";

import type { ProbabilityLadderPoint, ProbabilityLadderResponse } from "../../types";
import { SurfaceHeader } from "../shared/panelHelpers";

const WIDTH = 920;
const HEIGHT = 190;
const MARGIN = { top: 14, right: 16, bottom: 26, left: 48 };
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;

/** 只保留最近 N 个月的月度点：日度序列太长，画不动也不需要。 */
function monthlyTail(series: ProbabilityLadderPoint[], months: number): ProbabilityLadderPoint[] {
  const byMonth = new Map<string, ProbabilityLadderPoint>();
  for (const point of series) {
    byMonth.set(point.date.slice(0, 7), point);
  }
  return [...byMonth.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .slice(-months)
    .map(([, point]) => point);
}

function monthToYear(month: string): number {
  return Number(month.slice(0, 4)) + (Number(month.slice(5, 7)) - 1) / 12;
}

function percent(value: number, digits = 2): string {
  return `${(value * 100).toFixed(digits)}%`;
}

/**
 * 概率阶梯卡片（P3）。
 *
 * 只读展示：把 5d/20d/60d 三个互相独立的读数，改写成单一 hazard 的幂次，
 * 单调性由构造保证。卡片明确标注「不参与 posture」，且给出 Brier/AUC 与留一事件，
 * 避免把 0–100 分或未经校准的概率当成结论。
 */
export default function DecisionProbabilityLadder({
  ladder
}: {
  ladder?: ProbabilityLadderResponse;
}) {
  const header = <SurfaceHeader title="概率阶梯（P3 研究）" icon={Gauge} />;

  if (!ladder || !ladder.available || !ladder.current || !ladder.evaluation || !ladder.series) {
    return (
      <section className="surface probability-ladder-surface">
        {header}
        <p className="probability-ladder-empty">
          {ladder?.reason ?? "概率阶梯数据未生成，请运行 just probability-ladder。"}
        </p>
      </section>
    );
  }

  const { current, evaluation, series, inversion, recall_at_budget: recalls, leave_one_out: loo } =
    ladder;
  const points = monthlyTail(series, 180);
  const horizons = ["5d", "20d", "60d"] as const;
  const ladderMax = Math.max(...points.map((point) => Math.max(point.p_20d, point.p_60d)), 0.01);
  const productionMax = Math.max(
    ...points.map((point) => Math.max(point.prod_p_20d ?? 0, point.prod_p_60d ?? 0)),
    0.01
  );

  const xOf = (point: ProbabilityLadderPoint) =>
    MARGIN.left +
    ((monthToYear(point.date.slice(0, 7)) - monthToYear(points[0].date.slice(0, 7))) /
      Math.max(monthToYear(points[points.length - 1].date.slice(0, 7)) - monthToYear(points[0].date.slice(0, 7)), 1)) *
      PLOT_WIDTH;
  const yOf = (value: number, max: number) =>
    MARGIN.top + PLOT_HEIGHT - Math.min(value / max, 1.1) * PLOT_HEIGHT;

  const path = (pick: (point: ProbabilityLadderPoint) => number | null, max: number) =>
    points
      .map((point, index) => {
        const value = pick(point);
        if (value === null) return "";
        return `${index === 0 ? "M" : "L"}${xOf(point).toFixed(1)},${yOf(value, max).toFixed(1)}`;
      })
      .join(" ")
      .replace(/^M\s*/, "M");

  const ladderLine = path((point) => point.p_20d, ladderMax);
  const productionLine = path((point) => point.prod_p_20d, productionMax);
  const lastPoint = points[points.length - 1];
  const inversionRate = inversion ? (inversion.production_inversion_rate * 100).toFixed(1) : "—";
  const ladderRecall = recalls?.ladder_20d_oos;

  return (
    <section className="surface probability-ladder-surface">
      {header}

      <div className="probability-ladder-grid">
        <div className="probability-ladder-current">
          <span className="probability-ladder-label">当前读数（{current.as_of_date}）</span>
          <table className="probability-ladder-table">
            <thead>
              <tr>
                <th>期限</th>
                <th>生产</th>
                <th>阶梯</th>
                <th>倍数</th>
              </tr>
            </thead>
            <tbody>
              {horizons.map((key) => {
                const production = current[`production_p_${key}` as const];
                const ladderValue = current[`ladder_p_${key}` as const];
                const ratio = ladderValue > 0 ? production / ladderValue : null;
                return (
                  <tr key={key}>
                    <td>{key}</td>
                    <td className="is-production">{percent(production, key === "5d" ? 3 : 2)}</td>
                    <td className="is-ladder">{percent(ladderValue, key === "5d" ? 3 : 2)}</td>
                    <td>{ratio === null ? "—" : `${ratio.toFixed(1)}×`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="probability-ladder-note">
            生产读数在 {inversionRate}% 的历史日期上出现
            <strong> 60d &lt; 20d </strong>的倒挂；阶梯由同一条 hazard 推出，倒挂恒为 0。
          </p>
        </div>

        <div className="probability-ladder-metrics">
          <span className="probability-ladder-label">校准与判别力（walk-forward 样本外）</span>
          <table className="probability-ladder-table">
            <thead>
              <tr>
                <th>期限</th>
                <th>生产 Brier</th>
                <th>阶梯 Brier</th>
                <th>气候基准</th>
                <th>AUC 生产</th>
                <th>AUC 阶梯</th>
              </tr>
            </thead>
            <tbody>
              {horizons.map((key) => {
                const entry = evaluation[key];
                if (!entry) return null;
                return (
                  <tr key={key}>
                    <td>{key}</td>
                    <td className="is-production">{entry.brier_production.toFixed(4)}</td>
                    <td className="is-ladder">{entry.brier_ladder_full.toFixed(4)}</td>
                    <td>{entry.brier_climatology.toFixed(4)}</td>
                    <td className="is-production">{entry.auc_production.toFixed(3)}</td>
                    <td className="is-ladder">{entry.auc_ladder_full.toFixed(3)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="probability-ladder-note">
            阶梯的 Brier 已优于「永远输出基准率」（技能为正），但优势很小（
            {horizons
              .map((key) => `${key} ${((evaluation[key]?.skill_ladder_oos ?? 0) * 100).toFixed(1)}%`)
              .join("、")}
            ）——说明现有特征在概率层面只有微弱技能，主要价值在排序与单调性。
          </p>
        </div>
      </div>

      <div className="probability-ladder-chart">
        <span className="probability-ladder-label">
          近 15 年 20d 读数：生产（灰，各自百分比轴）vs 阶梯（蓝）
        </span>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="生产与阶梯的 20d 读数对比">
          <line
            x1={MARGIN.left}
            y1={MARGIN.top + PLOT_HEIGHT}
            x2={MARGIN.left + PLOT_WIDTH}
            y2={MARGIN.top + PLOT_HEIGHT}
            className="probability-ladder-axis"
          />
          <text x={4} y={MARGIN.top + 8} className="probability-ladder-axis-label">
            {percent(ladderMax, 0)}
          </text>
          <text x={4} y={MARGIN.top + PLOT_HEIGHT} className="probability-ladder-axis-label">
            0%
          </text>
          <path d={productionLine} className="probability-ladder-line is-production" />
          <path d={ladderLine} className="probability-ladder-line is-ladder" />
          <text
            x={xOf(lastPoint) - 6}
            y={yOf(lastPoint.p_20d, ladderMax) - 6}
            className="probability-ladder-point-label"
            textAnchor="end"
          >
            {percent(lastPoint.p_20d)}
          </text>
        </svg>
      </div>

      <p className="probability-ladder-footnote is-muted">
        #024 复算（2026-12-13）：报警精确率约为随机基准的 1.35 倍（等价配置区间 1.05–1.6x）——
        召回数字受「一年一报即覆盖全年」的饱和效应放大，不能作为先兆能力的证据。
        {loo ? ` 留一事件 ${loo.pre_warning_count}/${loo.events_total} 同样只作口径对照。` : ""}
      </p>
      <p className="probability-ladder-footnote is-muted">
        同噪声预算约 {((ladderRecall?.noise ?? 0) * 100).toFixed(1)}% 下，阶梯的 20d 事件召回{" "}
        {ladderRecall ? `${ladderRecall.pre_warning_count}/${ladderRecall.events_total}` : "—"}
        {loo ? `；留一事件复核 ${loo.pre_warning_count}/${loo.events_total}（${percent(loo.pre_warning_rate, 0)}）` : ""}
        。本卡片只读、不参与 posture 判定；若要替换生产读数，必须先在 P4 重新标定 posture 阈值。
      </p>
    </section>
  );
}
