/** 压力广度工件（scripts/stress-breadth.py 生成，GET /api/assessment/stress-breadth）。 */

export interface StressBreadthChannel {
  id: string;
  label: string;
  available: boolean;
  value?: number | null;
  chg20?: number | null;
  ret20_spread?: number | null;
  pct_rank?: number | null;
  in_stress_zone?: boolean;
  dwell_days?: number;
}

export interface StressBreadthPeakEpisode {
  month: string;
  breadth: number;
  labels: string[];
}

export interface StressBreadthHistory {
  method: string;
  start: string;
  months: number;
  mean: number;
  months_at_or_above_current: number;
  share_at_or_above_current: number | null;
  peak_episodes: StressBreadthPeakEpisode[];
  series: StressBreadthPeakEpisode[];
}

export interface StressBreadthResponse {
  available: boolean;
  reason?: string;
  path?: string;
  as_of?: string;
  generated_by?: string;
  discipline?: string;
  channels?: StressBreadthChannel[];
  breadth_now?: number;
  breadth_total?: number;
  history?: StressBreadthHistory;
}