import { useState, type PointerEvent, type ReactNode } from "react";

import type { RiskCurveEpisodeDetail, RiskCurvePoint, RiskCurveResponse } from "../../types";
import { ChartColumnIncreasing, Database } from "lucide-react";
import { SurfaceHeader } from "../shared/panelHelpers";

const WIDTH = 920;
const MARGIN = { top: 18, right: 18, bottom: 34, left: 46 };
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;

type ViewMode = "both" | "raw" | "contrast" | "tracks";

interface PlotLine {
  points: RiskCurvePoint[];
  className: string;
  name: string;
  /** 是否在曲线末端画"当前"点。 */
  markCurrent?: boolean;
}

interface PlotBand {
  start: string;
  end: string;
  label?: string;
}

interface RefLine {
  value: number;
  label: string;
  className: string;
}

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

/** 逐事件口径文案：提前 / 滞后 / 漏报。 */
function describeEpisode(item: RiskCurveEpisodeDetail): string {
  if (item.status === "none" || item.offset_months === null) {
    return `${item.label} 漏报`;
  }
  if (item.offset_months > 0) return `${item.label} 提前 ${item.offset_months} 月`;
  if (item.offset_months < 0) return `${item.label} 滞后 ${Math.abs(item.offset_months)} 月`;
  return `${item.label} 当期报警`;
}

interface CurvePlotProps {
  lines: PlotLine[];
  bands: PlotBand[];
  episodes: { label: string; peak_month: string; peak_score: number }[];
  height: number;
  xMin: number;
  xRange: number;
  yMax: number;
  yTicks: number[];
  peakDotClassName: string;
  ariaLabel: string;
  showPeakLabels: boolean;
  caption?: ReactNode;
  meanValue?: number;
  refLines?: RefLine[];
  /** 底部共振标记（月份），用于双轨视图。 */
  bottomMarks?: string[];
  hoverMonth: string | null;
  onHover: (month: string | null) => void;
}

function CurvePlot({
  lines,
  bands,
  episodes,
  height,
  xMin,
  xRange,
  yMax,
  yTicks,
  peakDotClassName,
  ariaLabel,
  showPeakLabels,
  caption,
  meanValue,
  refLines,
  bottomMarks,
  hoverMonth,
  onHover
}: CurvePlotProps) {
  const plotHeight = height - MARGIN.top - MARGIN.bottom;
  const primary = lines[0];

  const x = (month: string) => MARGIN.left + ((monthToYear(month) - xMin) / xRange) * PLOT_WIDTH;
  const y = (value: number) =>
    MARGIN.top + plotHeight - (Math.min(yMax, Math.max(0, value)) / yMax) * plotHeight;

  const paths = lines.map((line) =>
    line.points
      .map(
        (point, index) =>
          `${index === 0 ? "M" : "L"}${x(point.month).toFixed(1)},${y(point.score).toFixed(1)}`
      )
      .join(" ")
  );

  const xTicks: number[] = [];
  for (let year = Math.ceil(xMin / 10) * 10; year <= xMin + xRange; year += 10) {
    xTicks.push(year);
  }

  const hoverPoint =
    hoverMonth === null ? null : primary.points.find((p) => p.month === hoverMonth) ?? null;
  const hoverX = hoverPoint === null ? null : x(hoverPoint.month);
  const hoverY = hoverPoint === null ? null : y(hoverPoint.score);
  const hoverValues =
    hoverMonth === null
      ? []
      : lines
          .map((line) => {
            const point = line.points.find((p) => p.month === hoverMonth);
            return point ? { name: line.name, value: point.score } : null;
          })
          .filter((v): v is { name: string; value: number } => v !== null);

  function handleMove(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = ((event.clientX - rect.left) / rect.width) * WIDTH;
    if (relative < MARGIN.left || relative > MARGIN.left + PLOT_WIDTH) {
      onHover(null);
      return;
    }
    const yearAtCursor = xMin + ((relative - MARGIN.left) / PLOT_WIDTH) * xRange;
    let nearest = primary.points[0];
    let bestDiff = Infinity;
    for (const point of primary.points) {
      const diff = Math.abs(monthToYear(point.month) - yearAtCursor);
      if (diff < bestDiff) {
        bestDiff = diff;
        nearest = point;
      }
    }
    onHover(nearest.month);
  }

  const slotWidth = Math.max(PLOT_WIDTH / (xRange * 12), 1.6);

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
          {/* 危机窗口色带 */}
          {bands.map((band) => {
            const left = x(band.start);
            const right = x(band.end) + slotWidth;
            return (
              <rect
                key={`band-${band.start}-${band.end}`}
                className="risk-curve-band"
                x={left}
                y={MARGIN.top}
                width={Math.max(right - left, 3)}
                height={plotHeight}
              />
            );
          })}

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

          {refLines?.map((ref) => (
            <g key={`ref-${ref.label}`}>
              <line
                className={ref.className}
                x1={MARGIN.left}
                x2={MARGIN.left + PLOT_WIDTH}
                y1={y(ref.value)}
                y2={y(ref.value)}
              />
              <text
                className="risk-curve-ref-label"
                x={MARGIN.left + PLOT_WIDTH - 4}
                y={y(ref.value) - 4}
                textAnchor="end"
              >
                {ref.label}
              </text>
            </g>
          ))}

          {meanValue !== undefined ? (
            <line
              className="risk-curve-mean-line"
              x1={MARGIN.left}
              x2={MARGIN.left + PLOT_WIDTH}
              y1={y(meanValue)}
              y2={y(meanValue)}
            />
          ) : null}

          {paths.map((path, index) => (
            <path key={`line-${index}`} className={lines[index].className} d={path} />
          ))}

          {episodes.map((episode, index) => {
            const px = x(episode.peak_month);
            const py = y(episode.peak_score);
            const above = index % 2 === 0 && py - 9 > MARGIN.top;
            const labelY = above ? py - 9 : py + 16;
            const labelX = Math.min(MARGIN.left + PLOT_WIDTH - 30, Math.max(MARGIN.left + 30, px));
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

          {lines.map((line, index) =>
            line.markCurrent ? (
              <g key={`current-${index}`}>
                <line
                  className="risk-curve-current-guide"
                  x1={x(line.points[line.points.length - 1].month)}
                  x2={x(line.points[line.points.length - 1].month)}
                  y1={MARGIN.top}
                  y2={MARGIN.top + plotHeight}
                />
                <circle
                  className={
                    index === 0
                      ? "risk-curve-current-dot"
                      : "risk-curve-current-dot risk-curve-current-dot-alt"
                  }
                  cx={x(line.points[line.points.length - 1].month)}
                  cy={y(line.points[line.points.length - 1].score)}
                  r={5.5}
                />
              </g>
            ) : null
          )}

          {/* 底部共振标记：结构 + 触发同时越阈的月份 */}
          {bottomMarks?.length
            ? bottomMarks.map((month) => (
                <rect
                  key={`res-${month}`}
                  className="risk-curve-resonance-bar"
                  x={x(month)}
                  y={MARGIN.top + plotHeight + 4}
                  width={slotWidth}
                  height={4}
                />
              ))
            : null}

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
            {hoverValues.map((entry) => (
              <span key={entry.name}>
                {entry.name} {entry.value.toFixed(1)}
              </span>
            ))}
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
  const episodes = curve.episodes ?? [];
  const contrast = curve.contrast;
  const tracks = curve.tracks;
  const envelope = curve.envelope;
  const backtest = curve.backtest;

  const hasTracks = Boolean(tracks);
  const effectiveMode: ViewMode =
    mode === "contrast" && !contrast ? "raw" : mode === "tracks" && !hasTracks ? "raw" : mode;
  const showRaw = effectiveMode === "both" || effectiveMode === "raw";
  const showContrast = effectiveMode === "both" || effectiveMode === "contrast";
  const showTracks = effectiveMode === "tracks" && hasTracks;
  const plotHeight = effectiveMode === "both" ? 196 : 300;

  const xMin = monthToYear(series[0].month);
  const xMax = monthToYear(series[series.length - 1].month);
  const xRange = Math.max(xMax - xMin, 1);

  const rawYMax = Math.max(80, Math.ceil(stats.max / 20) * 20);
  const rawYTicks = Array.from({ length: rawYMax / 20 + 1 }, (_, i) => i * 20);
  const bands: PlotBand[] = episodes.map((ep) => ({
    start: ep.start,
    end: ep.end,
    label: ep.label
  }));

  const metrics = [
    { label: "当前原始评分", value: current.score.toFixed(1), hint: current.as_of_date },
    ...(contrast
      ? [{ label: "当前对比度", value: contrast.current_score.toFixed(1), hint: "仅定位展示" }]
      : []),
    {
      label: "历史分位",
      value: `${current.percentile.toFixed(1)}%`,
      hint: `高于 ${current.percentile.toFixed(0)}% 的历史月份`
    },
    { label: "历史最高", value: stats.max.toFixed(1), hint: "2008-2009 金融危机" }
  ];

  const sepRaw = curve.separation?.raw ?? null;
  const sepContrast = curve.separation?.contrast ?? null;

  const rawDetail = backtest?.raw.episodes_detail ?? [];
  const wf = backtest?.walk_forward?.raw;
  const wfOos = wf?.available ? wf.out_of_sample : undefined;
  const wfStability = wf?.stability;
  const walkForwardNote =
    wf?.available && wfOos && wfStability && wfStability.min !== undefined
      ? `滚动原点复核：每年只用该年之前的月份重选阈值（${wf.first_eval_year} 起，原始阈值 ${wfStability.min}–${wfStability.max}、σ ${wfStability.stdev}），样本外真预警 ${wfOos.pre_warning_count}/${wfOos.episodes_total}、噪声 ${(wfOos.noise * 100).toFixed(1)}%。阈值能随时间漂移说明全样本单一阈值偏乐观，实盘应以滚动阈值为准。`
      : null;

  const loo = backtest?.leave_one_out?.raw;
  const looNote =
    loo && loo.scored_episodes > 0
      ? `留一事件复核（每次剔除一个事件，再由其余事件重选阈值）：泛化预警 ${Math.round(loo.pre_warning_detection * loo.scored_episodes)}/${loo.scored_episodes}，95% CI ${Math.round(loo.pre_warning_ci.low * 100)}%–${Math.round(loo.pre_warning_ci.high * 100)}%，阈值在 ${loo.threshold_range.min}–${loo.threshold_range.max} 间摆动（σ ${loo.threshold_range.stdev}）。被验证事件从未参与阈值选择，因此这更接近真实泛化能力。`
      : null;

  const legend: { className: string; text: string }[] = [];
  if (showRaw) legend.push({ className: "risk-curve-swatch-line", text: "原始评分（主口径）" });
  if (showRaw && envelope)
    legend.push({ className: "risk-curve-swatch-envelope", text: "月度极值包络" });
  if (showContrast && contrast)
    legend.push({ className: "risk-curve-swatch-line-contrast", text: "对比度评分（仅展示）" });
  if (showTracks) {
    legend.push({ className: "risk-curve-swatch-structural", text: "结构压力" });
    legend.push({ className: "risk-curve-swatch-trigger", text: "触发强度" });
    legend.push({ className: "risk-curve-swatch-band", text: "危机窗口" });
    legend.push({ className: "risk-curve-swatch-resonance", text: "共振月份" });
  } else {
    legend.push({ className: "risk-curve-swatch-peak", text: "历史危机极点" });
    legend.push({ className: "risk-curve-swatch-current", text: "当前位置" });
  }
  if (showRaw) legend.push({ className: "risk-curve-swatch-mean", text: "长期均值" });

  let resonanceStatus: string | null = null;
  if (tracks) {
    const s = tracks.structural.current;
    const t = tracks.trigger.current;
    const sThr = tracks.structural.threshold;
    const tThr = tracks.trigger.threshold;
    if (tracks.resonance.current) {
      resonanceStatus = `当前共振：结构 ${s.toFixed(1)} ≥ ${sThr}，触发 ${t.toFixed(1)} ≥ ${tThr}`;
    } else {
      const reasons: string[] = [];
      if (sThr !== null && s < sThr) reasons.push(`结构 ${s.toFixed(1)} < ${sThr}`);
      if (tThr !== null && t < tThr) reasons.push(`触发 ${t.toFixed(1)} < ${tThr}`);
      resonanceStatus = `当前未共振：${reasons.join(" · ") || "未达双阈"}`;
    }
  }

  return (
    <section className="surface risk-curve-surface" id="risk-curve">
      <SurfaceHeader title="历史风险定位" icon={ChartColumnIncreasing} />

      <div
        className="risk-curve-metrics"
        style={{ gridTemplateColumns: `repeat(${metrics.length}, minmax(0, 1fr))` }}
      >
        {metrics.map((metric) => (
          <div className="risk-curve-metric" key={metric.label}>
            <span className="risk-curve-metric-label">{metric.label}</span>
            <strong className="risk-curve-metric-value">{metric.value}</strong>
            <span className="risk-curve-metric-hint">{metric.hint}</span>
          </div>
        ))}
      </div>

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
          {hasTracks ? (
            <button
              type="button"
              className={effectiveMode === "tracks" ? "is-active" : ""}
              onClick={() => setMode("tracks")}
            >
              双轨共振
            </button>
          ) : null}
          {contrast ? (
            <button
              type="button"
              className={effectiveMode === "contrast" ? "is-active" : ""}
              onClick={() => setMode("contrast")}
            >
              仅对比度
            </button>
          ) : null}
        </div>
        <div className="risk-curve-toolbar-meta">
          {resonanceStatus ? (
            <span className={`risk-curve-chip ${tracks?.resonance.current ? "is-hot" : ""}`}>
              {resonanceStatus}
            </span>
          ) : null}
          {sepRaw && sepContrast ? (
            <span className="risk-curve-separation">
              区分度 d′：{sepRaw.d_prime.toFixed(2)} → {sepContrast.d_prime.toFixed(2)}
            </span>
          ) : null}
        </div>
      </div>

      <div className="risk-curve-legend">
        {legend.map((item) => (
          <span className="risk-curve-legend-item" key={item.text}>
            <span className={`risk-curve-swatch ${item.className}`} /> {item.text}
          </span>
        ))}
      </div>

      <div className={`risk-curve-plots ${effectiveMode === "both" ? "is-dual" : "is-single"}`}>
        {showRaw ? (
          <CurvePlot
            lines={[
              {
                points: series,
                className: "risk-curve-line",
                name: "原始评分",
                markCurrent: true
              },
              ...(envelope
                ? [
                    {
                      points: envelope.series,
                      className: "risk-curve-line risk-curve-line-envelope",
                      name: "极值包络"
                    }
                  ]
                : [])
            ]}
            bands={bands}
            episodes={episodes}
            height={plotHeight}
            xMin={xMin}
            xRange={xRange}
            yMax={rawYMax}
            yTicks={rawYTicks}
            peakDotClassName="risk-curve-peak-dot"
            ariaLabel="1960 至 2026 年系统性风险原始评分月度曲线，阴影为历史危机窗口，虚线为月度极值包络"
            showPeakLabels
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
            lines={[
              {
                points: contrast.series,
                className: "risk-curve-line risk-curve-line-contrast",
                name: "对比度",
                markCurrent: true
              }
            ]}
            bands={bands}
            episodes={contrast.episodes ?? []}
            height={plotHeight}
            xMin={xMin}
            xRange={xRange}
            yMax={100}
            yTicks={[0, 25, 50, 75, 100]}
            peakDotClassName="risk-curve-peak-dot risk-curve-peak-dot-contrast"
            ariaLabel="对比度标定后的系统性风险月度曲线，仅用于直观定位，不参与档位判定"
            showPeakLabels={effectiveMode === "contrast"}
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

        {showTracks && tracks ? (
          <CurvePlot
            lines={[
              {
                points: tracks.structural.series,
                className: "risk-curve-line risk-curve-line-structural",
                name: "结构压力",
                markCurrent: true
              },
              {
                points: tracks.trigger.series,
                className: "risk-curve-line risk-curve-line-trigger",
                name: "触发强度",
                markCurrent: true
              }
            ]}
            bands={bands}
            episodes={[]}
            height={plotHeight}
            xMin={xMin}
            xRange={xRange}
            yMax={100}
            yTicks={[0, 20, 40, 60, 80, 100]}
            peakDotClassName="risk-curve-peak-dot"
            ariaLabel="结构压力与触发强度双轨曲线，两条同时越阈的月份在底部标为共振"
            showPeakLabels={false}
            refLines={[
              ...(tracks.structural.threshold !== null
                ? [
                    {
                      value: tracks.structural.threshold,
                      label: `结构阈值 ${tracks.structural.threshold}`,
                      className: "risk-curve-threshold risk-curve-threshold-structural"
                    }
                  ]
                : []),
              ...(tracks.trigger.threshold !== null
                ? [
                    {
                      value: tracks.trigger.threshold,
                      label: `触发阈值 ${tracks.trigger.threshold}`,
                      className: "risk-curve-threshold risk-curve-threshold-trigger"
                    }
                  ]
                : [])
            ]}
            bottomMarks={tracks.resonance.months}
            caption={
              <span className="risk-curve-plot-caption-row">
                <span className="risk-curve-plot-tag is-track">双轨</span>
                结构压力 × 触发强度 · 同时越阈即共振 · 仅展示不参与判定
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

      {backtest ? (
        <p className="risk-curve-footnote is-muted">
          回测（噪声预算约 {Math.round(backtest.raw.noise * 100)}%）：真预警（危机起点前 12
          个月内报警）原始 {backtest.raw.pre_warning_count}/{backtest.raw.episodes_total} · 包络{" "}
          {backtest.envelope.pre_warning_count}/{backtest.envelope.episodes_total} · 双轨共振{" "}
          {backtest.resonance.pre_warning_count}/{backtest.resonance.episodes_total}；事后确认（爆发后才报警）
          {backtest.raw.late_count}/{backtest.envelope.late_count}/{backtest.resonance.late_count}，
          漏报 {backtest.raw.missed_count}/{backtest.envelope.missed_count}/
          {backtest.resonance.missed_count}。含事后命中的"检测率"为{" "}
          {Math.round(backtest.raw.any_detection * 100)}% /{" "}
          {Math.round(backtest.envelope.any_detection * 100)}% /{" "}
          {Math.round(backtest.resonance.any_detection * 100)}
          %，不代表预警能力。
        </p>
      ) : null}

      {rawDetail.length ? (
        <p className="risk-curve-footnote is-muted">
          逐事件：{rawDetail.map((item) => describeEpisode(item)).join(" · ")}
        </p>
      ) : null}

      {walkForwardNote ? (
        <p className="risk-curve-footnote is-muted">{walkForwardNote}</p>
      ) : null}

      {looNote ? <p className="risk-curve-footnote is-muted">{looNote}</p> : null}

      {contrast ? (
        <p className="risk-curve-footnote is-muted">
          对比度锚点 p{Math.round(contrast.params.anchor_percentile * 100)} ={" "}
          {contrast.params.anchor_low.toFixed(1)}、历史最高 ={" "}
          {contrast.params.anchor_high.toFixed(1)}（窗口 {contrast.params.anchor_window}），属事后标定：
          只让历史危机在图上更易辨识，不参与 posture 判定，也不作为实盘阈值。原始评分仍为主口径，后续若调整评分模型，图示以本区原始曲线为准。
        </p>
      ) : null}
    </section>
  );
}
