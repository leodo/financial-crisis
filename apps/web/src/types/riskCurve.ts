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
}
