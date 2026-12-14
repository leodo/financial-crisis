import { formatPercentPrecise } from "../format";
import { probabilityBandTier } from "./RiskLevelChip";

/**
 * 阈值位置条 / "温度计"（task-19 批次 1 / 评审建议 3）。
 *
 * 背景按现有 describeProbabilityBand 四带（低位 <15% / 准备区 15-30% /
 * 对冲区 30-50% / 防守区 >=50%）着色，叠加当前值游标 + 进入线刻度。
 * 文字口径（占线比例、差值、倍数）仍由 ProbabilityTile 原有文案保留，
 * 这里只把同一信息变得可扫读。
 */

const BAND_BOUNDARIES = [0.15, 0.3, 0.5] as const;
const BAND_CLASS_NAMES = ["band-low", "band-prepare", "band-hedge", "band-defend"] as const;

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, value));
}

export function ThresholdPositionBar({
  value,
  threshold,
  thresholdLabel
}: {
  value: number;
  threshold: number;
  thresholdLabel: string;
}) {
  if (threshold <= 0) {
    return (
      <div className="threshold-position-bar" data-state="no-threshold">
        <div className="threshold-bar-track">
          <span className="threshold-bar-bands">
            <span
              className="threshold-bar-band threshold-bar-band-band-low"
              style={{ left: "0%", width: "100%" }}
            />
          </span>
          <span
            className="threshold-bar-cursor"
            style={{ left: `${clampPercent((value / Math.max(value, 0.0001)) * 100)}%` }}
          />
        </div>
        <small className="threshold-bar-caption">
          当前 release 未配置进入线，位置条只标出当前读数。
        </small>
      </div>
    );
  }

  const domainMax = Math.max(threshold * 1.3, value * 1.2, 0.3);
  const toPercent = (x: number) => clampPercent((x / domainMax) * 100);
  const valuePercent = toPercent(value);
  const thresholdPercent = toPercent(threshold);
  const cursorTier = probabilityBandTier(value);
  const boundaries = [0, ...BAND_BOUNDARIES.map(toPercent), 100];
  const bandSegments = BAND_CLASS_NAMES.map((name, index) => ({
    name,
    left: boundaries[index],
    width: boundaries[index + 1] - boundaries[index]
  }));

  return (
    <div
      className="threshold-position-bar"
      role="img"
      aria-label={`阈值位置条：当前 ${formatPercentPrecise(
        value
      )}，${thresholdLabel} ${formatPercentPrecise(threshold)}；阈值相对位置，不是剩余天数。`}
    >
      <div className="threshold-bar-track">
        <span className="threshold-bar-bands">
          {bandSegments.map((segment) => (
            <span
              className={`threshold-bar-band threshold-bar-${segment.name}`}
              key={segment.name}
              style={{ left: `${segment.left}%`, width: `${segment.width}%` }}
            />
          ))}
        </span>
        <span
          className="threshold-bar-threshold"
          style={{ left: `${thresholdPercent}%` }}
          title={`${thresholdLabel} ${formatPercentPrecise(threshold)}`}
        >
          <span className="threshold-bar-threshold-label">
            {thresholdLabel} {formatPercentPrecise(threshold)}
          </span>
        </span>
        <span
          className={`threshold-bar-cursor threshold-bar-cursor-${cursorTier}`}
          style={{ left: `${valuePercent}%` }}
          title={`当前 ${formatPercentPrecise(value)}`}
        />
      </div>
      <small className="threshold-bar-caption">
        当前 {formatPercentPrecise(value)} · {thresholdLabel}{" "}
        {formatPercentPrecise(threshold)}；阈值相对位置，不是剩余天数，也不是自动交易信号。
      </small>
    </div>
  );
}