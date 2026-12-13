export interface ProbabilityLadderHorizon {
  rows: number;
  positive_rate: number;
  bias_ratio: number | null;
  auc_production: number;
  auc_ladder_full: number;
  brier_production: number;
  brier_climatology: number;
  brier_ladder_full: number;
  brier_ladder_oos?: number | null;
  brier_production_oos?: number | null;
  brier_climatology_oos?: number | null;
  skill_ladder_oos?: number | null;
  skill_production_oos?: number | null;
  oos_rows?: number;
}

export interface ProbabilityLadderPoint {
  date: string;
  q_5d: number;
  p_5d: number;
  p_20d: number;
  p_60d: number;
  prod_p_20d: number | null;
  prod_p_60d: number | null;
  oos_p_20d: number | null;
}

export interface ProbabilityLadderRecall {
  events_total: number;
  pre_warning_count: number;
  pre_warning_rate: number;
  pre_warning_ci: number[];
  lead_days_median: number | null;
  threshold: number;
  noise: number;
}

export interface ProbabilityLadderLeaveOneOut {
  events_total: number;
  pre_warning_count: number;
  pre_warning_rate: number;
  pre_warning_ci: number[];
}

export interface ProbabilityLadderResponse {
  available: boolean;
  reason?: string;
  method?: string;
  as_of_date?: string;
  dense_from?: string;
  features?: string[];
  fit?: {
    l2: number;
    event_equal: boolean;
    lead_time_weight: boolean;
    full_sample_coefficients: Record<string, number>;
  };
  evaluation?: Record<string, ProbabilityLadderHorizon>;
  inversion?: {
    ladder_inversions: number;
    production_inversions: number;
    production_inversion_rate: number;
  };
  recall_at_budget?: Record<string, ProbabilityLadderRecall>;
  leave_one_out?: ProbabilityLadderLeaveOneOut | null;
  current?: {
    as_of_date: string;
    ladder_p_5d: number;
    ladder_p_20d: number;
    ladder_p_60d: number;
    production_p_5d: number;
    production_p_20d: number;
    production_p_60d: number;
  };
  series?: ProbabilityLadderPoint[];
}
