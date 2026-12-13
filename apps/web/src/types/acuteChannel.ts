export interface AcuteChannelFeature {
  id: string;
  label: string;
  family: string;
  family_label: string;
  unit: string;
  source: string;
  rationale: string;
  first_rank_month: string | null;
  observations: number;
  current_percentile: number | null;
  current_value: number;
}

export interface AcuteChannelPoint {
  month: string;
  score: number;
}

export interface AcuteChannelEpisodeDetail {
  label: string;
  start: string;
  end: string;
  status: "pre" | "late" | "none";
  first_alarm_month: string | null;
  offset_months: number | null;
}

export interface AcuteChannelBacktest {
  definition: string;
  threshold: number;
  episodes_total: number;
  pre_warning_count: number;
  late_count: number;
  missed_count: number;
  pre_warning_detection: number;
  any_detection: number;
  pre_warning_ci: { low: number; high: number };
  lead_months: number | null;
  lead_months_median: number | null;
  noise: number;
  episodes_detail: AcuteChannelEpisodeDetail[];
}

export interface AcuteChannelFrontierPoint {
  pre_warning_count: number;
  noise: number;
  threshold: number;
  within_budget: boolean;
  events: string[];
  min_lead_months: number;
}

export interface AcuteChannelSide {
  status: "pre" | "late" | "none";
  first_alarm_month: string | null;
  offset_months: number | null;
}

export interface AcuteChannelDualEpisode {
  label: string;
  structural: AcuteChannelSide;
  acute: AcuteChannelSide;
  union: AcuteChannelSide;
}

export interface AcuteChannelWalkForward {
  available: boolean;
  reason?: string;
  first_eval_year?: number;
  stability?: { mean: number; stdev: number; min: number; max: number };
  out_of_sample?: {
    episodes_total: number;
    pre_warning_count: number;
    late_count: number;
    missed_count: number;
    noise: number;
  };
}

export interface AcuteChannelLeaveOneOut {
  available: boolean;
  scored_episodes?: number;
  pre_warning_count?: number;
  late_count?: number;
  missed_count?: number;
  pre_warning_ci?: { low: number; high: number };
  threshold_range?: { min: number; max: number; stdev: number };
}

export interface AcuteChannelDual {
  slow_channel: { label: string; source: string; threshold: number };
  thresholds: { structural: number; acute: number };
  union: {
    episodes_total: number;
    pre_warning_count: number;
    late_count: number;
    missed_count: number;
    noise: number;
  };
  episodes: AcuteChannelDualEpisode[];
}

export interface AcuteChannelResponse {
  available: boolean;
  reason?: string;
  as_of_date?: string;
  decision_role?: string;
  note?: string;
  calibration?: {
    noise_budget: number;
    threshold_objective: string;
    normalization: string;
    min_features: number;
    min_families: number;
    aggregation: string;
    window: string;
    noise_definition: string;
  };
  stats?: {
    scored_months: number;
    first_month: string;
    last_month: string;
    min: number;
    max: number;
    median: number;
  };
  current?: {
    as_of_date: string;
    score: number;
    threshold: number;
    triggered: boolean;
    family_percentiles: Record<string, number>;
    contributions: Record<string, number>;
  };
  features?: AcuteChannelFeature[];
  series?: AcuteChannelPoint[];
  backtest?: {
    acute: AcuteChannelBacktest;
    efficiency_frontier: AcuteChannelFrontierPoint[];
    walk_forward: AcuteChannelWalkForward;
    leave_one_out: AcuteChannelLeaveOneOut;
    criteria: Record<string, string>;
  };
  dual?: AcuteChannelDual;
}
