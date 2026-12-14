import type { StressBreadthResponse } from "../../types";

/**
 * 压力广度卡片（二期）：六通道状态 + 驻留天数 + 当前广度在历史中的位置。
 * 纪律：广度是历史状态计数，不是预测；卡片必须展示工件里的 discipline 声明。
 */
export default function DecisionStressBreadth({
  breadth
}: {
  breadth?: StressBreadthResponse;
}) {
  if (!breadth || breadth.available === false || !breadth.channels?.length) {
    return (
      <section className="surface stress-breadth-surface">
        <h3>压力广度</h3>
        <p className="stress-breadth-empty">
          {breadth?.reason ?? "压力广度数据未生成，请运行 just stress-breadth。"}
        </p>
      </section>
    );
  }

  const channels = breadth.channels;
  const history = breadth.history;
  const share = history?.share_at_or_above_current;

  return (
    <section className="surface stress-breadth-surface">
      <div className="stress-breadth-head">
        <h3>压力广度</h3>
        <span className="stress-breadth-count">
          {breadth.breadth_now}/{breadth.breadth_total} 项进入压力区
        </span>
        <span className="stress-breadth-asof">as of {breadth.as_of}</span>
      </div>
      <p className="stress-breadth-discipline">{breadth.discipline}</p>

      <table className="stress-breadth-table">
        <thead>
          <tr>
            <th>通道</th>
            <th>当前值</th>
            <th>20日变化</th>
            <th>历史分位</th>
            <th>压力区</th>
            <th>驻留（天）</th>
          </tr>
        </thead>
        <tbody>
          {channels.map((channel) => (
            <tr key={channel.id}>
              <th>{channel.label}</th>
              <td>
                {channel.available
                  ? channel.ret20_spread !== undefined && channel.ret20_spread !== null
                    ? channel.ret20_spread.toFixed(1)
                    : channel.value !== null && channel.value !== undefined
                      ? channel.value.toFixed(2)
                      : "—"
                  : "不可用"}
              </td>
              <td>{channel.chg20 !== null && channel.chg20 !== undefined ? channel.chg20.toFixed(2) : "—"}</td>
              <td>{channel.pct_rank !== null && channel.pct_rank !== undefined ? `${channel.pct_rank}%` : "—"}</td>
              <td>
                {channel.in_stress_zone ? (
                  <span className="stress-breadth-chip is-on">进入</span>
                ) : (
                  <span className="stress-breadth-chip is-off">未进入</span>
                )}
              </td>
              <td>{channel.dwell_days ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {history ? (
        <div className="stress-breadth-history">
          <p>
            历史（{history.start} 起 {history.months} 个月）：平均广度 {history.mean}；
            不低于当前广度的月份 {history.months_at_or_above_current} 个
            {share != null ? `（${(share * 100).toFixed(1)}%）` : ""}。
          </p>
          {history.peak_episodes.length > 0 ? (
            <p className="stress-breadth-peaks">
              历史峰值月份：
              {history.peak_episodes
                .slice(0, 6)
                .map((episode) => `${episode.month}（${episode.breadth}/${breadth.breadth_total}）`)
                .join("、")}
            </p>
          ) : null}
        </div>
      ) : null}

      <p className="stress-breadth-footnote is-muted">
        通道规则与日报共振检测同源（scripts/daily-summary.py）；KBE−SPY 为 20 日收益差。
        生成：{breadth.generated_by}。
      </p>
    </section>
  );
}