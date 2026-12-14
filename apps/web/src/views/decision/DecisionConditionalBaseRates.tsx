import type { ConditionalBaseRatesResponse } from "../../types";

const pct = (value?: number | null) => (value == null ? "—" : `${(value * 100).toFixed(1)}%`);
const num = (value?: number | null) => (value == null ? "—" : value.toFixed(1));

/**
 * 条件基率卡片（三期）：当前状态桶的历史结果分布。
 * 纪律：只报分布与基率，永不报「会」；held-out 时代敏感性必须可见。
 */
export default function DecisionConditionalBaseRates({
  rates
}: {
  rates?: ConditionalBaseRatesResponse;
}) {
  if (!rates || rates.available === false || !rates.current?.distribution) {
    return (
      <section className="surface base-rates-surface">
        <h3>条件基率</h3>
        <p className="base-rates-empty">
          {rates?.reason ?? "条件基率数据未生成，请运行 just conditional-base-rates。"}
        </p>
      </section>
    );
  }

  const current = rates.current;
  const dist = current.distribution!;
  const holdout = rates.holdout_check;

  return (
    <section className="surface base-rates-surface">
      <div className="base-rates-head">
        <h3>条件基率：历史上类似状态之后发生了什么</h3>
        <span className="base-rates-asof">as of {current.date}</span>
      </div>
      <p className="base-rates-discipline">{rates.discipline}</p>
      <p className="base-rates-condition">
        当前：结构 {current.structural} × 触发 {current.trigger}（{rates.condition}，桶 {current.bucket}），
        样本 n={dist.n}
      </p>

      <table className="base-rates-table">
        <thead>
          <tr>
            <th>窗口</th>
            <th>中位变化</th>
            <th>P10</th>
            <th>P90</th>
            <th>恶化占比</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>20 个交易日</th>
            <td>{num(dist.d20?.median)}</td>
            <td>{num(dist.d20?.p10)}</td>
            <td>{num(dist.d20?.p90)}</td>
            <td>{pct(dist.d20?.share_worsening)}</td>
          </tr>
          <tr>
            <th>60 个交易日</th>
            <td>{num(dist.d60?.median)}</td>
            <td>{num(dist.d60?.p10)}</td>
            <td>{num(dist.d60?.p90)}</td>
            <td>{pct(dist.d60?.share_worsening)}</td>
          </tr>
        </tbody>
      </table>

      <p className="base-rates-escalation">
        当前 posture（{current.posture}）下，历史上 +60 日进入准备/对冲/防守的比例：
        {pct(dist.escalation_share_60d)}。
      </p>

      {holdout ? (
        <p className="base-rates-holdout">
          时代敏感性检查（{holdout.train_end} 前估计 vs {holdout.validate_end} 前验证，
          {holdout.buckets_compared} 桶）：升级占比最大绝对差 {num(holdout.max_abs_escalation_share_diff)}
          ——基率对时代/体制敏感，解读时以分布而非点值为准。
        </p>
      ) : null}

      <p className="base-rates-footnote is-muted">
        变化单位为 overall_score 点数；生成：{rates.generated_by}。
      </p>
    </section>
  );
}