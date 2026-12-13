import { useState, type PointerEvent, type ReactNode } from "react";

import type { RiskCurveEpisode, RiskCurvePoint, RiskCurveResponse } from "../../types";
import { ChartColumnIncreasing, Database } from "lucide-react";
import { SurfaceHeader } from "../shared/panelHelpers";

const WIDTH = 920;
const MARGIN = { top: 18, right: 18, bottom: 34, left: 46 };
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;

type ViewMode = "both" | "raw" | "contrast";

/** "YYYY-MM" -> 小数年份，用于线性 x 轴。 */
function monthToYear(month: string): number {
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  return year + (mon - 1) / 12;
}

/** 小数年份 -> "YYYY-MM"。 */
function yearToMonthLabel(year: number): string {
  const y = Math.floor(year);
  const m = Math.round((year - y) * 12) + 1;
  const clamped = Math.min(12, Math.max(1, m));
  return `${y}-${String(clamped).padStart(2, "0")}`;
}

interface CurvePlotProps {
  series: RiskCurvePoint[];
  episodes: { label: string; peak_month: string; peak_score: number }[];
  height: number;
  xMin: number;
  xRange: number;
  yMax: number;
  yTicks: number[];
  lineClassName: string;
  peakDotClassName: string;
  currentDotClassName: string;
  ariaLabel: string;
  showPeakLabels: boolean;
  valueName: string;
  caption?: ReactNode;
  /** 传入时绘制长期均值参考线（仅原始曲线使用）。 */
  meanValue?: number;
  hoverMonth: string | null;
  onHover: (month: string | null) => void;
}

function CurvePlot({
  series,
  episodes,
  height,
  xMin,
  xRange,
  yMax,
  yTicks,
  lineClassName,
  peakDotClassName,
  currentDotClassName,
  ariaLabel,
  showPeakLabels,
  valueName,
  caption,
  meanValue,
  hoverMonth,
  onHover
}: CurvePlotProps) {
  const plotHeight = height - MARGIN.top - MARGIN.bottom;

  const x = (month: string) => MARGIN.left + ((monthToYear(month) - xMin) / xRange) * PLOT_WIDTH;
  const y = (value: number) =>
    MARGIN.top + plotHeight - (Math.min(yMax, Math.max(0, value)) / yMax) * plotHeight;

  const linePath = series
    .map((point, index) => `${index === 0 ? "M" : "L"}${x(point.month).toFixed(1)},${y(point.score).toFixed(1)}`)
    .join(" ");

  const xTicks: number[] = [];
  for (let year = Math.ceil(xMin / 10) * 10; year <= xMin + xRange; year += 10) {
    xTicks.push(year);
  }

  const lastPoint = series[series.length - 1];
  const hoverPoint = hoverMonth === null ? null : series.find((point) => point.month === hoverMonth) ?? null;
  const hoverX = hoverPoint === null ? null : x(hoverPoint.month);
  const hoverY = hoverPoint === null ? null : y(hoverPoint.score);

  function handleMove(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = ((event.clientX - rect.left) / rect.width) * WIDTH;
    if (relative < MARGIN.left || relative > MARGIN.left + PLOT_WIDTH) {
      onHover(null);
      return;
    }
    const yearAtCursor = xMin + ((relative - MARGIN.left) / PLOT_WIDTH) * xRange;
    let nearest = series[0];
    let bestDiff = Infinity;
    for (const point of series) {
      const diff = Math.abs(monthToYear(point.month) - yearAtCursor);
      if (diff < bestDiff) {
        bestDiff = diff;
        nearest = point;
      }
    }
    onHover(nearest.month);
  }

  return (
    <div className="risk-curve-plot">
      {caption ? <div className="risk-curve-plot-caption">{caption}</div> : null}
      <div className="risk-curve-canvas">
        <svg
          className="risk-curve-svg"
          viewBox={`0 0 ${WIDTH} ${height}`}
          role="img"
          aria-label={ariaLabel}
          onPointerMove={handleMove}
          onPointerLeave={() => onHover(null)}
        >
          {yTicks.map((tick) => (
            <g key={`y-${tick}`}>
              <line
                className="risk-curve-grid"
                x1={MARGIN.left}
                x2={MARGIN.left + PLOT_WIDTH}
                y1={y(tick)}
                y2={y(tick)}
              />
              <text className="risk-curve-axis-text" x={MARGIN.left - 8} y={y(tick) + 4} textAnchor="end">
                {tick}
              </text>
            </g>
          ))}

          {xTicks.map((year) => {
            const px = MARGIN.left + ((year - xMin) / xRange) * PLOT_WIDTH;
            return (
              <text
                key={`x-${year}`}
                className="risk-curve-axis-text"
                x={px}
                y={MARGIN.top + plotHeight + 20}
                textAnchor="middle"
              >
                {year}
              </text>
            );
          })}

          <path className={lineClassName} d={linePath} />

          {meanValue !== undefined ? (
            <line
              className="risk-curve-mean-line"
              x1={MARGIN.left}
              x2={MARGIN.left + PLOT_WIDTH}
              y1={y(meanValue)}
              y2={y(meanValue)}
            />
          ) : null}

          {episodes.map((episode, index) => {
            const px = x(episode.peak_month);
            const py = y(episode.peak_score);
            // 顶部空间不足时一律标在下方，避免文字被裁掉
            const above = index % 2 === 0 && py - 9 > MARGIN.top;
            const labelY = above ? py - 9 : py + 16;
            const labelX = Math.min(
              MARGIN.left + PLOT_WIDTH - 30,
              Math.max(MARGIN.left + 30, px)
            );
            return (
              <g key={`${episode.label}-${episode.peak_month}`}>
                <circle className={peakDotClassName} cx={px} cy={py} r={3.6} />
                {showPeakLabels ? (
                  <text className="risk-curve-peak-label" x={labelX} y={labelY} textAnchor="middle">
                    {episode.label}
                  </text>
                ) : null}
              </g>
            );
          })}

          <g>
            <line
              className="risk-curve-current-guide"
              x1={x(lastPoint.month)}
              x2={x(lastPoint.month)}
              y1={MARGIN.top}
              y2={MARGIN.top + plotHeight}
            />
            <circle className={currentDotClassName} cx={x(lastPoint.month)} cy={y(lastPoint.score)} r={5.5} />
          </g>

          {hoverPoint !== null && hoverX !== null && hoverY !== null ? (
            <g>
              <line
                className="risk-curve-hover-line"
                x1={hoverX}
                x2={hoverX}
                y1={MARGIN.top}
                y2={MARGIN.top + plotHeight}
              />
              <circle className="risk-curve-hover-dot" cx={hoverX} cy={hoverY} r={3.6} />
            </g>
          ) : null}
        </svg>

        {hoverPoint !== null && hoverX !== null && hoverY !== null ? (
          <div
            className="risk-curve-tooltip"
            style={{
              left: `${(hoverX / WIDTH) * 100}%`,
              top: `${(hoverY / height) * 100}%`
            }}
          >
            <strong>{hoverPoint.month}</strong>
            <span>
              {valueName} {hoverPoint.score.toFixed(1)}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function DecisionRiskCurve({ curve }: { curve?: RiskCurveResponse }) {
  const [hoverMonth, setHoverMonth] = useState<string | null>(null);
  const [mode, setMode] = useState<ViewMode>("both");

  if (!curve || !curve.available || !curve.series || !curve.stats || !curve.current) {
    return (
      <section className="surface risk-curve-surface" id="risk-curve">
        <SurfaceHeader title="历史风险定位" icon={ChartColumnIncreasing} />
        <p className="risk-curve-empty">
          {curve?.reason ?? "暂无历史风险曲线数据。请运行 just risk-curve 生成后刷新。"}
        </p>
      </section>
    );
  }

  const series = curve.series;
  const stats = curve.stats;
  const current = curve.current;
  const episodes: RiskCurveEpisode[] = curve.episodes ?? [];
  const contrast = curve.contrast;

  // 对比度数据缺失时自动退回单曲线，不出现空白图表
  const effectiveMode: ViewMode = contrast ? mode : "raw";
  const showRaw = effectiveMode !== "contrast";
  const showContrast = effectiveMode !== "raw" && Boolean(contrast);
  const plotHeight = effectiveMode === "both" ? 196 : 300;

  const xMin = monthToYear(series[0].month);
  const xMax = monthToYear(series[series.length - 1].month);
  const xRange = Math.max(xMax - xMin, 1);

  const rawYMax = Math.max(80, Math.ceil(stats.max / 20) * 20);
  const rawYTicks = Array.from({ length: rawYMax / 20 + 1 }, (_, i) => i * 20);

  const metrics = [
    {
      label: "当前原始评分",
      value: current.score.toFixed(1),
      hint: current.as_of_date
    },
    ...(contrast
      ? [
          {
            label: "当前对比度",
            value: contrast.current_score.toFixed(1),
            hint: "仅定位展示"
          }
        ]
      : []),
    {
      label: "历史分位",
      value: `${current.percentile.toFixed(1)}%`,
      hint: `高于 ${current.percentile.toFixed(0)}% 的历史月份`
    },
    {
      label: "历史最高",
      value: stats.max.toFixed(1),
      hint: "2008-2009 金融危机"
    }
  ];

  const sepRaw = curve.separation?.raw ?? null;
  const sepContrast = curve.separation?.contrast ?? null;

  return (
    <section className="surface risk-curve-surface" id="risk-curve">
      <SurfaceHeader title="历史风险定位" icon={ChartColumnIncreasing} />

      <div className="risk-curve-metrics" style={{ gridTemplateColumns: `repeat(${metrics.length}, minmax(0, 1fr))` }}>
        {metrics.map((metric) => (
          <div className="risk-curve-metric" key={metric.label}>
            <span className="risk-curve-metric-label">{metric.label}</span>
            <strong className="risk-curve-metric-value">{metric.value}</strong>
            <span className="risk-curve-metric-hint">{metric.hint}</span>
          </div>
        ))}
      </div>

      {contrast ? (
        <div className="risk-curve-toolbar">
          <div className="risk-curve-toggle" role="group" aria-label="曲线显示方式">
            <button
              type="button"
              className={effectiveMode === "both" ? "is-active" : ""}
              onClick={() => setMode("both")}
            >
              双曲线
            </button>
            <button
              type="button"
              className={effectiveMode === "raw" ? "is-active" : ""}
              onClick={() => setMode("raw")}
            >
              仅原始
            </button>
            <button
              type="button"
              className={effectiveMode === "contrast" ? "is-active" : ""}
              onClick={() => setMode("contrast")}
            >
              仅对比度
            </button>
          </div>
          {sepRaw && sepContrast ? (
            <span className="risk-curve-separation">
              区分度 d′：{sepRaw.d_prime.toFixed(2)} → {sepContrast.d_prime.toFixed(2)}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="risk-curve-legend">
        {showRaw ? (
          <span className="risk-curve-legend-item">
            <span className="risk-curve-swatch risk-curve-swatch-line" /> 原始评分（主口径）
          </span>
        ) : null}
        {showContrast ? (
          <span className="risk-curve-legend-item">
            <span className="risk-curve-swatch risk-curve-swatch-line-contrast" /> 对比度评分（仅展示）
          </span>
        ) : null}
        <span className="risk-curve-legend-item">
          <span className="risk-curve-swatch risk-curve-swatch-peak" /> 历史危机极点
        </span>
        <span className="risk-curve-legend-item">
          <span className="risk-curve-swatch risk-curve-swatch-current" /> 当前位置
        </span>
        {showRaw ? (
          <span className="risk-curve-legend-item">
            <span className="risk-curve-swatch risk-curve-swatch-mean" /> 长期均值
          </span>
        ) : null}
      </div>

      <div className={`risk-curve-plots ${effectiveMode === "both" ? "is-dual" : "is-single"}`}>
        {showRaw ? (
          <CurvePlot
            series={series}
            episodes={episodes}
            height={plotHeight}
            xMin={xMin}
            xRange={xRange}
            yMax={rawYMax}
            yTicks={rawYTicks}
            lineClassName="risk-curve-line"
            peakDotClassName="risk-curve-peak-dot"
            currentDotClassName="risk-curve-current-dot"
            ariaLabel="1960 至 2026 年系统性风险原始评分月度曲线，标注历史危机极点与当前位置"
            showPeakLabels
            valueName="原始评分"
            meanValue={stats.mean}
            caption={
              effectiveMode === "both" ? (
                <>
                  <span className="risk-curve-plot-tag">主口径</span>
                  原始评分 · 参与 posture 与动作预算
                  <span className="risk-curve-plot-range">0–{rawYMax}</span>
                </>
              ) : null
            }
            hoverMonth={hoverMonth}
            onHover={setHoverMonth}
          />
        ) : null}

        {showContrast && contrast ? (
          <CurvePlot
            series={contrast.series}
            episodes={contrast.episodes ?? []}
            height={plotHeight}
            xMin={xMin}
            xRange={xRange}
            yMax={100}
            yTicks={[0, 25, 50, 75, 100]}
            lineClassName="risk-curve-line risk-curve-line-contrast"
            peakDotClassName="risk-curve-peak-dot risk-curve-peak-dot-contrast"
            currentDotClassName="risk-curve-current-dot risk-curve-current-dot-contrast"
            ariaLabel="对比度标定后的系统性风险月度曲线，仅用于直观定位，不参与档位判定"
            showPeakLabels={effectiveMode === "contrast"}
            valueName="对比度"
            caption={
              <span className="risk-curve-plot-caption-row">
                <span className="risk-curve-plot-tag is-muted">仅展示</span>
                对比度评分 · 分位锚点 + 幂次 {contrast.params.exponent} · 不参与判定
                <span className="risk-curve-plot-range">0–100</span>
              </span>
            }
            hoverMonth={hoverMonth}
            onHover={setHoverMonth}
          />
        ) : null}
      </div>

      <p className="risk-curve-footnote">
        <Database size={14} />
        {curve.coverage_note ?? "历史回放评估点月度聚合；早期数据较稀疏，跨年比较需注意。"}
        {` 当前位置 ${current.score.toFixed(1)}（${yearToMonthLabel(monthToYear(series[series.length - 1].month))} 快照），`}
        {`历史分位 ${current.percentile.toFixed(1)}%。`}
      </p>

      {contrast ? (
        <p className="risk-curve-footnote is-muted">
          对比度锚点 p{Math.round(contrast.params.anchor_percentile * 100)} = {contrast.params.anchor_low.toFixed(1)}、
          历史最高 = {contrast.params.anchor_high.toFixed(1)}（窗口 {contrast.params.anchor_window}），属事后标定：
          只让历史危机在图上更易辨识，不参与 posture 判定，也不作为实盘阈值。原始评分仍为主口径，后续若调整评分模型，图示以本区原始曲线为准。
        </p>
      ) : null}
    </section>
  );
}
