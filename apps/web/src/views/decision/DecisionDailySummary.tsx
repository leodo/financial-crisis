import { FileText, Info, Sparkles, TrendingUp } from "lucide-react";
import type {
  DailySummaryItem,
  DailySummaryScenario,
  DailySummarySection,
  DailySummaryTldr
} from "../../types";

const TONE_CLASS: Record<string, string> = {
  ok: "daily-tone-ok",
  watch: "daily-tone-watch",
  risk: "daily-tone-risk",
  current: "daily-tone-current",
  neutral: "daily-tone-neutral"
};

function TldrHeadline({ tldr }: { tldr: DailySummaryTldr }) {
  return (
    <div className={`daily-tldr daily-tldr-${TONE_CLASS[tldr.tone] ?? "daily-tone-neutral"}`}>
      <div className="daily-tldr-icon" aria-hidden="true">
        <Sparkles size={18} />
      </div>
      <div className="daily-tldr-body">
        <span className="daily-kicker">最新总结 · 一句话结论</span>
        <p>{tldr.headline}</p>
        <div className="daily-tldr-tags">
          <span className="daily-tag">档位 {tldr.posture}</span>
          <span className="daily-tag">时距 {tldr.time_bucket}</span>
          <span className="daily-tag daily-tag-muted">as_of {tldr.as_of}</span>
        </div>
      </div>
    </div>
  );
}

function Callout({ label, text, tone }: { label: string; text: string; tone: string }) {
  return (
    <div className={`daily-callout ${TONE_CLASS[tone] ?? "daily-tone-neutral"}`}>
      <Info size={15} />
      <div>
        <strong>{label}</strong>
        <span>{text}</span>
      </div>
    </div>
  );
}

function ScenarioRow({ item }: { item: DailySummaryScenario }) {
  return (
    <article className={`daily-scenario ${TONE_CLASS[item.tone] ?? "daily-tone-neutral"}`}>
      <div className="daily-scenario-head">
        <strong>{item.name}</strong>
        <span>触发条件：{item.condition}</span>
      </div>
      <p>{item.trajectory}</p>
    </article>
  );
}

function ItemBlock({ item }: { item: DailySummaryItem }) {
  switch (item.kind) {
    case "p":
      return <p className="daily-p">{item.text}</p>;
    case "metrics":
      return (
        <div className="daily-metrics">
          {item.items.map((m) => (
            <div className="daily-metric" key={m.label}>
              <span>{m.label}</span>
              <strong>{m.value}</strong>
              <small>{m.hint}</small>
            </div>
          ))}
        </div>
      );
    case "bullets":
      return (
        <div className="daily-bullets">
          <strong className="daily-block-label">{item.label}</strong>
          <ul>
            {item.items.map((b, i) => (
              <li key={`${b.slice(0, 8)}-${i}`}>{b}</li>
            ))}
          </ul>
        </div>
      );
    case "callout":
      return <Callout label={item.label} text={item.text} tone={item.tone} />;
    case "timeline":
      return (
        <div className="daily-timeline">
          {item.items.map((t, i) => (
            <div className={`daily-timeline-row ${TONE_CLASS[t.tone] ?? ""}`} key={`${t.date}-${i}`}>
              <span className="daily-timeline-date">{t.date}</span>
              <div>
                <strong>{t.label}</strong>
                <p>{t.detail}</p>
              </div>
            </div>
          ))}
        </div>
      );
    case "scenarios":
      return (
        <div className="daily-scenarios">
          {item.items.map((s) => (
            <ScenarioRow item={s} key={s.name} />
          ))}
        </div>
      );
    case "action":
      return (
        <article className="daily-action">
          <div className="daily-action-head">
            <TrendingUp size={15} />
            <strong>{item.title}</strong>
          </div>
          <p>{item.detail}</p>
          <small>为什么：{item.why}</small>
        </article>
      );
    default:
      return null;
  }
}

function Section({ section, defaultOpen }: { section: DailySummarySection; defaultOpen: boolean }) {
  return (
    <details className="daily-section surface" open={defaultOpen}>
      <summary className="daily-section-summary">
        <span className="daily-section-title">
          <FileText size={15} />
          {section.title}
        </span>
        {section.subtitle ? <span className="daily-section-subtitle">{section.subtitle}</span> : null}
        <span className="daily-section-caret">展开 / 收起</span>
      </summary>
      <div className="daily-section-body">
        {section.items.map((item, i) => (
          <ItemBlock item={item} key={`${section.id}-${i}`} />
        ))}
      </div>
    </details>
  );
}

export default function DecisionDailySummary({
  summary
}: {
  summary: import("../../types").DailySummaryResponse | undefined;
}) {
  if (!summary || summary.available === false) {
    return null;
  }
  const { tldr, sections, quality, as_of_date, model_release, freshness } = summary;
  if (!tldr || !sections || sections.length === 0) {
    return null;
  }

  return (
    <section className={`daily-summary-surface daily-posture-${tldr.posture_code}`} aria-label="每日最新总结">
      <div className="daily-summary-head">
        <div>
          <strong>决策面板 · 最新情况总结</strong>
          <span>
            规则驱动生成 · as_of {as_of_date ?? tldr.as_of} · freshness {freshness ?? "—"} · 模型{" "}
            {model_release ?? "—"}
          </span>
        </div>
        <span className="daily-quality-chip">
          {quality?.all_pass ? "质检通过" : "质检未通过"}
          {quality ? ` ${quality.checks.filter((c) => c.ok).length}/${quality.checks.length}` : ""}
        </span>
      </div>

      <TldrHeadline tldr={tldr} />

      <div className="daily-sections">
        {sections.map((section, i) => (
          <Section section={section} defaultOpen={i === 0} key={section.id} />
        ))}
      </div>

      <div className="daily-footnote">
        每段内容均由本地规则引擎基于当日 SQLite 快照生成，数字可追溯；非自动交易指令，不构成投资建议。
      </div>
    </section>
  );
}
