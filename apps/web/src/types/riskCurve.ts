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
    detect_window_months: number[];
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

export interface RiskCurveBacktestEntry {
  definition: string;
  threshold?: number;
  threshold_structural?: number | null;
  threshold_trigger?: number | null;
  detection: number;
  lead_months: number | null;
  noise: number;
  crisis_peak_min: number | null;
  crisis_peak_max: number | null;
}

export interface RiskCurveBacktest {
  criteria: Record<string, string>;
  raw: RiskCurveBacktestEntry;
  envelope: RiskCurveBacktestEntry;
  resonance: RiskCurveBacktestEntry;
}
