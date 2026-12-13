/** 规则驱动每日总结 —— 与 scripts/daily-summary.py 输出结构对齐。 */

export interface DailySummaryMetric {
  label: string;
  value: string;
  hint: string;
}

export interface DailySummaryTimelineItem {
  date: string;
  label: string;
  detail: string;
  tone: string;
}

export interface DailySummaryScenario {
  name: string;
  tone: "neutral" | "risk" | "ok";
  condition: string;
  trajectory: string;
}

export type DailySummaryItem =
  | { kind: "p"; text: string }
  | { kind: "metrics"; items: DailySummaryMetric[] }
  | { kind: "bullets"; label: string; items: string[] }
  | { kind: "callout"; label: string; text: string; tone: string }
  | { kind: "timeline"; items: DailySummaryTimelineItem[] }
  | { kind: "scenarios"; items: DailySummaryScenario[] }
  | { kind: "action"; title: string; detail: string; why: string };

export interface DailySummarySection {
  id: string;
  title: string;
  subtitle?: string;
  items: DailySummaryItem[];
}

export interface DailySummaryQualityCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DailySummaryTldr {
  headline: string;
  posture: string;
  posture_code: string;
  time_bucket: string;
  time_bucket_code: string;
  tone: "ok" | "watch" | "risk";
  as_of: string;
}

/**
 * available=false 时后端只返回 available/reason/path，其余字段缺省。
 * 前端据此优雅降级，不渲染总结卡片。
 */
export interface DailySummaryResponse {
  available: boolean;
  reason?: string;
  path?: string;
  source?: string;
  schema_version?: string;
  as_of_date?: string;
  generated_at?: string;
  model_release?: string;
  data_mode?: string;
  freshness?: string;
  coverage?: number;
  tldr?: DailySummaryTldr;
  sections?: DailySummarySection[];
  markdown?: string;
  quality?: {
    all_pass: boolean;
    checks: DailySummaryQualityCheck[];
  };
}
