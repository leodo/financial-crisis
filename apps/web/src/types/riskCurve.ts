/** 全历史风险曲线（scripts/risk-curve.py 生成，GET /api/assessment/history-curve）。 */

export interface RiskCurvePoint {
  month: string;
  score: number;
}

export interface RiskCurveEpisode {
  label: string;
  start: string;
  end: string;
  peak_month: string;
  peak_score: number;
}

/** 对比度序列的极点（无 start/end，仅用于打点）。 */
export interface RiskCurveContrastEpisode {
  label: string;
  peak_month: string;
  peak_score: number;
}

export interface RiskCurveCurrent {
  as_of_date: string;
  score: number;
  month_score: number;
  /** 当月最高单日评分（极值包络），可选。 */
  envelope?: number;
  percentile: number;
}

export interface RiskCurveStats {
  months: number;
  first_month: string;
  last_month: string;
  min: number;
  max: number;
  mean: number;
  median: number;
  p95: number;
}

/** 危机 vs 平静的区分度。d′ 越大、峰/基越高，曲线越"尖"。 */
export interface RiskCurveSeparation {
  crisis_mean: number;
  calm_mean: number;
  d_prime: number;
  peak_to_calm: number;
}

export interface RiskCurveContrastParams {
  anchor_low: number;
  anchor_high: number;
  exponent: number;
  anchor_percentile: number;
  anchor_window: string;
  /** ex_post_full_sample = 事后全样本标定，不可用于实盘阈值。 */
  anchor_basis: string;
}

/** 对比度标定序列：仅用于图表直观定位，不参与 posture / 动作预算。 */
export interface RiskCurveContrast {
  label: string;
  method: string;
  params: RiskCurveContrastParams;
  note: string;
  decision_role: string;
  current_score: number;
  stats: {
    min: number;
    max: number;
    mean: number;
    median: number;
  };
  episodes: RiskCurveContrastEpisode[];
  series: RiskCurvePoint[];
}

export interface RiskCurveResponse {
  available: boolean;
  reason?: string;
  generated_at?: string;
  source?: string;
  method?: string;
  as_of_date?: string;
  current?: RiskCurveCurrent;
  stats?: RiskCurveStats;
  separation?: {
    raw?: RiskCurveSeparation | null;
    contrast?: RiskCurveSeparation | null;
  };
  coverage_note?: string;
  episodes?: RiskCurveEpisode[];
  series?: RiskCurvePoint[];
  contrast?: RiskCurveContrast;
  envelope?: RiskCurveEnvelope;
  tracks?: RiskCurveTracks;
  backtest?: RiskCurveBacktest;
}

/** 月度极值包络（仅展示，让危机峰不被均值平滑）。 */
export interface RiskCurveEnvelope {
  label: string;
  decision_role: string;
  note: string;
  series: RiskCurvePoint[];
}

export interface RiskCurveTrack {
  label: string;
  current: number;
  threshold: number | null;
  percentile: number | null;
  series: RiskCurvePoint[];
}

/** 结构压力 / 触发强度双轨 + 共振标记（仅展示与预警研究）。 */
export interface RiskCurveTracks {
  label: string;
  decision_role: string;
  note: string;
  calibration: {
    method: string;
    window: string;
    noise_budget: number;
    /** 阈值选择时使用的命中窗口，含危机期内（[start-12, end+3]）。 */
    detect_window?: string;
    /** 严格预警窗口：危机起点之前（[start-12, start-1]）。 */
    pre_warning_window?: string;
    threshold_objective?: string;
    noise_definition: string;
  };
  structural: RiskCurveTrack;
  trigger: RiskCurveTrack;
  resonance: {
    months: string[];
    current: boolean;
    share_of_history: number;
  };
}

export type RiskCurveEpisodeStatus = "pre" | "late" | "none";

/** 逐事件判定：预警命中（危机前）/ 事后命中（危机中或之后）/ 漏报。 */
export interface RiskCurveEpisodeDetail {
  label: string;
  start: string;
  end: string;
  status: RiskCurveEpisodeStatus;
  first_alarm_month: string | null;
  /** 首次报警相对起点的月数，正为提前、负为滞后。 */
  offset_months: number | null;
}

export interface RiskCurveBacktestEntry {
  definition: string;
  threshold?: number;
  threshold_structural?: number | null;
  threshold_trigger?: number | null;
  /** 危机起点前 12 个月内报警的比例（真预警）。 */
  pre_warning_detection: number;
  /** 含危机期内命中的比例（历史可比口径）。 */
  any_detection: number;
  /** 仅危机起点之后才首次报警的比例。 */
  late_detection?: number;
  pre_warning_count?: number;
  late_count?: number;
  missed_count?: number;
  episodes_total?: number;
  lead_months: number | null;
  noise: number;
  crisis_peak_min: number | null;
  crisis_peak_max: number | null;
  episodes_detail?: RiskCurveEpisodeDetail[];
}

export interface RiskCurveWalkForwardOOS {
  pre_warning_detection: number;
  any_detection: number;
  late_detection: number;
  pre_warning_count: number;
  late_count: number;
  missed_count: number;
  episodes_total: number;
  lead_months: number | null;
  noise: number;
  episodes_detail: RiskCurveEpisodeDetail[];
}

export interface RiskCurveWalkForward {
  available: boolean;
  reason?: string;
  method?: string;
  objective?: string;
  window_months?: number;
  noise_budget?: number;
  first_eval_year?: number;
  thresholds?: {
    year: number;
    threshold?: number;
    structural_threshold?: number;
    trigger_threshold?: number;
  }[];
  stability?: {
    mean?: number;
    stdev?: number;
    min?: number;
    max?: number;
    structural_mean?: number;
    structural_stdev?: number;
    structural_min?: number;
    structural_max?: number;
    trigger_mean?: number;
    trigger_stdev?: number;
    trigger_min?: number;
    trigger_max?: number;
  };
  out_of_sample?: RiskCurveWalkForwardOOS;
  episodes_covered?: string[];
  note?: string;
}

export interface RiskCurveLeaveOneOutRow {
  label: string;
  start: string;
  status: RiskCurveEpisodeStatus | "skipped";
  first_alarm_month?: string | null;
  offset_months?: number | null;
  /** 由其余事件定出的阈值（被验证事件未参与）。 */
  threshold_from_rest?: number;
  train_noise?: number;
  train_pre_warning_detection?: number;
  reason?: string;
}

/** 留一事件交叉验证：被验证事件从未参与阈值选择。 */
export interface RiskCurveLeaveOneOut {
  method: string;
  objective: string;
  noise_budget: number;
  scored_episodes: number;
  pre_warning_detection: number;
  pre_warning_ci: { low: number; high: number };
  threshold_range: { min: number | null; max: number | null; stdev: number | null };
  episodes: RiskCurveLeaveOneOutRow[];
  note: string;
}

export interface RiskCurveBacktest {
  criteria: Record<string, string>;
  raw: RiskCurveBacktestEntry;
  envelope: RiskCurveBacktestEntry;
  resonance: RiskCurveBacktestEntry;
  walk_forward?: {
    raw?: RiskCurveWalkForward;
    envelope?: RiskCurveWalkForward;
    resonance?: RiskCurveWalkForward;
  };
  leave_one_out?: {
    raw?: RiskCurveLeaveOneOut;
  };
}
