/** 条件基率工件（scripts/conditional-base-rates.py 生成，GET /api/assessment/conditional-base-rates）。 */

export interface BaseRateDistribution {
  n?: number;
  d20?: { median: number; p10: number; p90: number; share_worsening: number };
  d60?: { median: number; p10: number; p90: number; share_worsening: number };
  escalation_share_now?: number;
  escalation_share_60d?: number | null;
}

export interface ConditionalBaseRatesResponse {
  available: boolean;
  reason?: string;
  path?: string;
  as_of?: string;
  generated_by?: string;
  discipline?: string;
  condition?: string;
  current?: {
    date: string;
    structural: number;
    trigger: number;
    posture: string;
    bucket: number;
    distribution?: BaseRateDistribution;
  };
  buckets?: Record<string, BaseRateDistribution>;
  holdout_check?: {
    train_end: string;
    validate_end: string;
    max_abs_escalation_share_diff: number | null;
    buckets_compared: number;
  };
}