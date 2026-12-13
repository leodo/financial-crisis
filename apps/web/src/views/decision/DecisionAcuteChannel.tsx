import { Activity } from "lucide-react";

import type { AcuteChannelDualEpisode, AcuteChannelResponse } from "../../types";
import { SurfaceHeader } from "../shared/panelHelpers";

const WIDTH = 920;
const HEIGHT = 176;
const MARGIN = { top: 14, right: 16, bottom: 26, left: 40 };
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;

/** "YYYY-MM" -> 小数年份，用于线性 x 轴。 */
function monthToYear(month: string): number {
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  return year + (mon - 1) / 12;
}

function statusText(side: { status: string; offset_months: number | null }): string {
  if (side.status === "none" || side.offset_months === null) return "漏报";
  if (side.offset_months > 0) return `提前 ${side.offset_months} 月`;
  if (side.offset_months < 0) return `滞后 ${Math.abs(side.offset_months)} 月`;
  return "当期报警";
}

function statusClass(side: { status: string }): string {
  if (side.status === "pre") return "is-pre";
  if (side.status === "late") return "is-late";
  return "is-miss";
}

/**
 * 急性通道卡片（P2）。
 *
 * 只读展示：用速度/加速度类特征构建的快速预警通道，与结构（慢）通道互补。
 * 不参与 overall_score / posture 判定，卡片内明确标注这一点与回测口径。
 */
export default function DecisionAcuteChannel({ channel }: { channel?: AcuteChannelResponse }) {
  const header = <SurfaceHeader title="急性通道（预警研究）" icon={Activity} />;

  if (
    !channel ||
    !channel.available ||
    !channel.series ||
    !channel.backtest ||
    !channel.current ||
    !channel.stats
  ) {
    return (
      <section className="surface acute-channel-surface">
        {header}
        <p className="acute-channel-empty">
          {channel?.reason ?? "急性通道数据未生成，请运行 just acute-channel。"}
        </p>
      </section>
    );
  }

  const { series, current, backtest, stats, dual, calibration } = channel;
  const acute = backtest.acute;
  const frontier = backtest.efficiency_frontier ?? [];
  const xMin = monthToYear(series[0].month);
  const xMax = monthToYear(series[series.length - 1].month);
  const xRange = Math.max(0.5, xMax - xMin);
  const scaleX = (month: string) => MARGIN.left + ((monthToYear(month) - xMin) / xRange) * PLOT_WIDTH;
  const scaleY = (score: number) => MARGIN.top + PLOT_HEIGHT - (Math.max(0, Math.min(100, score)) / 100) * PLOT_HEIGHT;

  const path = series
    .map((point, index) => `${index === 0 ? "M" : "L"}${scaleX(point.month).toFixed(1)},${scaleY(point.score).toFixed(1)}`)
    .join(" ");
  const thresholdY = scaleY(current.threshold);
  const bands = acute.episodes_detail ?? [];
  const episodes: AcuteChannelDualEpisode[] =
    dual?.episodes ??
    acute.episodes_detail.map((item) => ({
      label: item.label,
      structural: { status: item.status, first_alarm_month: item.first_alarm_month, offset_months: item.offset_months },
      acute: { status: item.status, first_alarm_month: item.first_alarm_month, offset_months: item.offset_months },
      union: { status: item.status, first_alarm_month: item.first_alarm_month, offset_months: item.offset_months }
    }));

  const budget = calibration?.noise_budget ?? 0.025;
  const stateLabel = current.triggered ? "触发" : "未触发";
  const firstOver = frontier.find((point) => !point.within_budget);

  return (
    <section className="surface acute-channel-surface">
      {header}

      <p className="acute-channel-note">
        用「变化速度」类特征（利率/利差/波动的 3 月变化、M2 增速回落等）合成的独立通道，专门捕捉突发与政策转向型压力；
        与上方结构（慢）通道互补，<strong>不参与 posture 判定</strong>。
      </p>

      <div className="acute-channel-metrics">
        <div className="acute-channel-metric">
          <span className="acute-channel-metric-label">当前综合分</span>
          <span className="acute-channel-metric-value">{current.score}</span>
          <span className="acute-channel-metric-hint">满分 100（扩张窗口百分位合成）</span>
        </div>
        <div className="acute-channel-metric">
          <span className="acute-channel-metric-label">触发阈值</span>
          <span className="acute-channel-metric-value">{current.threshold}</span>
          <span className="acute-channel-metric-hint">噪声预算 {(budget * 100).toFixed(1)}%</span>
        </div>
        <div className="acute-channel-metric">
          <span className="acute-channel-metric-label">当前状态</span>
          <span className={`acute-channel-metric-value acute-channel-state is-${current.triggered ? "on" : "off"}`}>
            {stateLabel}
          </span>
          <span className="acute-channel-metric-hint">
            距阈值 {Math.round(current.threshold - current.score)} 分
          </span>
        </div>
        <div className="acute-channel-metric">
          <span className="acute-channel-metric-label">全样本真预警</span>
          <span className="acute-channel-metric-value">
            {acute.pre_warning_count}/{acute.episodes_total}
          </span>
          <span className="acute-channel-metric-hint">噪声 {(acute.noise * 100).toFixed(1)}%</span>
        </div>
      </div>

      <svg
        className="acute-channel-chart"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label="急性通道综合分与触发阈值"
      >
        {bands.map((item) => {
          const x1 = scaleX(item.start);
          const x2 = Math.max(x1 + 2, scaleX(item.end));
          return (
            <rect
              key={`band-${item.label}`}
              className="acute-channel-band"
              x={x1}
              y={MARGIN.top}
              width={x2 - x1}
              height={PLOT_HEIGHT}
            />
          );
        })}
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={`tick-${tick}`}>
            <line
              className="acute-channel-grid"
              x1={MARGIN.left}
              x2={WIDTH - MARGIN.right}
              y1={scaleY(tick)}
              y2={scaleY(tick)}
            />
            <text className="acute-channel-axis" x={MARGIN.left - 6} y={scaleY(tick) + 4} textAnchor="end">
              {tick}
            </text>
          </g>
        ))}
        <line
          className="acute-channel-threshold"
          x1={MARGIN.left}
          x2={WIDTH - MARGIN.right}
          y1={thresholdY}
          y2={thresholdY}
        />
        <text
          className="acute-channel-threshold-label"
          x={WIDTH - MARGIN.right}
          y={thresholdY - 5}
          textAnchor="end"
        >
          阈值 {current.threshold}
        </text>
        <path className="acute-channel-line" d={path} />
        <circle
          className="acute-channel-current"
          cx={scaleX(series[series.length - 1].month)}
          cy={scaleY(series[series.length - 1].score)}
          r={3.5}
        />
        <text
          className="acute-channel-axis"
          x={MARGIN.left}
          y={HEIGHT - 8}
        >
          {series[0].month}
        </text>
        <text
          className="acute-channel-axis"
          x={WIDTH - MARGIN.right}
          y={HEIGHT - 8}
          textAnchor="end"
        >
          {series[series.length - 1].month}
        </text>
      </svg>

      <div className="acute-channel-frontier">
        <span className="acute-channel-frontier-title">效率前沿（多抓一个事件要付多少误报）</span>
        <div className="acute-channel-frontier-row">
          {frontier.map((point) => (
            <span
              key={point.pre_warning_count}
              className={`acute-channel-chip ${point.within_budget ? "is-budget" : "is-over"}`}
            >
              {point.pre_warning_count}/9 · 噪声 {(point.noise * 100).toFixed(1)}%
            </span>
          ))}
        </div>
        <span className="acute-channel-frontier-hint">
          预算内最高 {acute.pre_warning_count}/9
          {firstOver
            ? `；多抓 ${firstOver.pre_warning_count - acute.pre_warning_count} 个事件需接受 ${(firstOver.noise * 100).toFixed(1)}% 的误报。`
            : "。"}
        </span>
      </div>

      <div className="acute-channel-episodes">
        <table>
          <thead>
            <tr>
              <th scope="col">危机事件</th>
              <th scope="col">结构（慢）</th>
              <th scope="col">急性（快）</th>
              <th scope="col">并集</th>
            </tr>
          </thead>
          <tbody>
            {episodes.map((item) => (
              <tr key={item.label}>
                <th scope="row">{item.label}</th>
                <td className={statusClass(item.structural)}>{statusText(item.structural)}</td>
                <td className={statusClass(item.acute)}>{statusText(item.acute)}</td>
                <td className={statusClass(item.union)}>{statusText(item.union)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="acute-channel-footnote">
        口径：真预警 = 危机起点前 12 个月内至少报警一次，事后命中不计入。样本{" "}
        {stats.first_month}–{stats.last_month}（{stats.scored_months} 个可打分月），
        特征按扩张窗口百分位归一化（只用当期及之前数据）。
        {dual
          ? ` 并集真预警 ${dual.union.pre_warning_count}/${dual.union.episodes_total}、噪声 ${(dual.union.noise * 100).toFixed(1)}%（两通道错误月份取并集，通常高于单通道）。`
          : ""}
      </p>
      <p className="acute-channel-footnote is-muted">
        #024 复算（2026-12-13）：报警精确率 23.1%，低于 26.0% 的窗内月基准（0.84x，p=0.79）——
        报警月更多落在危机期内而不是预警窗，因此本条通道只宜作同期压力监测，不能当先兆预警。
      </p>
    </section>
  );
}
