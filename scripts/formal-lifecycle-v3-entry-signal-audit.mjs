#!/usr/bin/env node
// Audits entry-quality signal gaps for the top lifecycle v3 policy.
//
// This is read-only. It does not infer labels, train models, or activate a
// runtime policy. Its job is to explain what the v3 top policy is missing.

import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";

const DEFAULT_SCENARIO_CATALOG = "config/research_crisis_scenarios.us.json";
const DEFAULT_OUTPUT_DIR = "artifacts/research/lifecycle-v3-entry-signal";

const SIGNALS = [
  { name: "final_p_60d", family: "probability", source: "row", key: "score" },
  { name: "final_p_20d", family: "probability", source: "row", key: "p20" },
  { name: "trigger_score", family: "trigger", source: "feature" },
  { name: "us_vix_level", family: "volatility", source: "feature" },
  { name: "us_baa_10y_spread_level", family: "credit_level", source: "feature" },
  { name: "us_baa_10y_spread_change_20d", family: "credit_acceleration", source: "feature" },
  { name: "us_baa_10y_spread_acceleration_20d", family: "credit_acceleration", source: "feature" },
  { name: "us_baa_10y_spread_percentile_10y", family: "credit_level", source: "feature" },
  { name: "us_nfci_percentile_10y", family: "funding_level", source: "feature" },
  { name: "us_stlfsi_percentile_10y", family: "funding_level", source: "feature" },
  { name: "us_sofr_effr_spread_level", family: "funding_event", source: "feature" },
  { name: "us_sofr_effr_spread_change_20d", family: "funding_event", source: "feature" },
  { name: "us_curve_10y2y_inversion_duration", family: "rates_curve", source: "feature" },
  { name: "us_curve_10y2y_inversion_depth_integral", family: "rates_curve", source: "feature" },
  { name: "family_proxy__macro_fiscal_fragility", family: "macro_fragility", source: "feature" },
  { name: "family_proxy__systemic_credit", family: "systemic_credit", source: "feature" },
  { name: "family_proxy__banking_fragility", family: "banking_breadth", source: "feature" },
  { name: "family_proxy__banking_pre_event", family: "banking_breadth", source: "feature" },
  { name: "family_proxy__mixed_systemic", family: "systemic_credit", source: "feature" },
  { name: "event_row_count", family: "event_evidence", source: "row", key: "event_row_count" },
  { name: "event_max_value", family: "event_evidence", source: "row", key: "event_max_value" }
];

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    sliceCsv: "",
    lifecycleEvalJson: "",
    eventCsv: "",
    scenarioCatalog: DEFAULT_SCENARIO_CATALOG,
    outputDir: DEFAULT_OUTPUT_DIR,
    horizonDays: 60,
    minLeadDays: 30,
    maxLeadDays: 120,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--slice-csv") {
      parsed.sliceCsv = requireValue(args, ++index, arg);
    } else if (arg === "--lifecycle-eval-json") {
      parsed.lifecycleEvalJson = requireValue(args, ++index, arg);
    } else if (arg === "--event-csv") {
      parsed.eventCsv = requireValue(args, ++index, arg);
    } else if (arg === "--scenario-catalog") {
      parsed.scenarioCatalog = requireValue(args, ++index, arg);
    } else if (arg === "--output-dir") {
      parsed.outputDir = requireValue(args, ++index, arg);
    } else if (arg === "--horizon-days") {
      parsed.horizonDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--min-lead-days") {
      parsed.minLeadDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--max-lead-days") {
      parsed.maxLeadDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown lifecycle v3 entry signal audit option: ${arg}`);
    }
  }

  if (!parsed.sliceCsv) {
    throw new Error("--slice-csv is required");
  }
  if (!Number.isFinite(parsed.horizonDays)) {
    throw new Error("--horizon-days must be numeric");
  }
  if (!Number.isFinite(parsed.minLeadDays)) {
    throw new Error("--min-lead-days must be numeric");
  }
  if (!Number.isFinite(parsed.maxLeadDays)) {
    throw new Error("--max-lead-days must be numeric");
  }

  parsed.root = resolve(parsed.root);
  parsed.sliceCsv = resolve(parsed.root, parsed.sliceCsv);
  parsed.scenarioCatalog = resolve(parsed.root, parsed.scenarioCatalog);
  parsed.outputDir = resolve(parsed.root, parsed.outputDir);
  if (!parsed.lifecycleEvalJson) {
    const stem = basename(parsed.sliceCsv).replace(/\.csv$/i, "");
    parsed.lifecycleEvalJson = resolve(
      parsed.root,
      "artifacts/research/lifecycle-policy-v3",
      `${stem}-lifecycle-policy-v3-eval.json`
    );
  } else {
    parsed.lifecycleEvalJson = resolve(parsed.root, parsed.lifecycleEvalJson);
  }
  if (parsed.eventCsv) {
    parsed.eventCsv = resolve(parsed.root, parsed.eventCsv);
  }
  return parsed;
}

function requireValue(args, index, flag) {
  const value = args[index];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function printHelp() {
  console.log(`Usage: node scripts/formal-lifecycle-v3-entry-signal-audit.mjs --slice-csv PATH [options]

Audits why the top lifecycle v3 policy misses main scenarios or keeps FP episodes.

Options:
  --lifecycle-eval-json P  Lifecycle v3 eval JSON, default inferred from slice stem
  --event-csv P            Optional event evidence CSV
  --horizon-days N         Probability horizon, default 60
  --min-lead-days N        Actionable lead lower bound, default 30
  --max-lead-days N        Pre-window upper bound, default 120
  --scenario-catalog P     Scenario catalog, default ${DEFAULT_SCENARIO_CATALOG}
  --output-dir DIR         Output directory, default ${DEFAULT_OUTPUT_DIR}
  --root DIR               Repository root, default current directory
`);
}

function parseCsvLine(line) {
  const fields = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

function dayNumber(dateText) {
  const [year, month, day] = String(dateText).split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function dateFromDay(day) {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

function round(value, digits = 6) {
  if (value == null || !Number.isFinite(value)) {
    return null;
  }
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function percentileRank(sortedValues, value) {
  if (!Number.isFinite(value) || sortedValues.length === 0) {
    return null;
  }
  let low = 0;
  let high = sortedValues.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (sortedValues[mid] <= value) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return (low / sortedValues.length) * 100;
}

async function loadScenarios(path) {
  const catalog = JSON.parse(await readFile(path, "utf8"));
  return new Map(
    (catalog.scenarios ?? []).map((scenario) => [
      scenario.scenario_id,
      {
        scenario_id: scenario.scenario_id,
        crisis_start_day: dayNumber(scenario.crisis_start),
        family: scenario.family ?? null,
        training_role: scenario.training_role ?? null,
        protected_window: Boolean(scenario.protected_window)
      }
    ])
  );
}

function contributionMap(jsonText) {
  if (!jsonText) {
    return new Map();
  }
  try {
    const values = JSON.parse(jsonText);
    return new Map(
      values
        .filter((item) => item && typeof item.name === "string")
        .map((item) => [
          item.name,
          {
            raw_value: Number(item.raw_value),
            contribution: Number(item.contribution),
            normalized_value: Number(item.normalized_value)
          }
        ])
    );
  } catch {
    return new Map();
  }
}

function featureValue(features, name, key = "raw_value", fallback = 0) {
  const value = features.get(name)?.[key];
  return Number.isFinite(value) ? value : fallback;
}

function maxFeature(features, names) {
  return Math.max(...names.map((name) => featureValue(features, name, "raw_value", 0)));
}

async function loadEventByDate(path) {
  if (!path) {
    return new Map();
  }
  const events = new Map();
  let header = null;
  let indexes = null;
  const lines = readline.createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity
  });
  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      indexes = {
        date: Math.max(header.indexOf("date"), header.indexOf("as_of_date")),
        value: header.indexOf("value")
      };
      if (indexes.date < 0 || indexes.value < 0) {
        throw new Error("event CSV must include date/as_of_date and value columns");
      }
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    const fields = parseCsvLine(line);
    const date = fields[indexes.date] ?? "";
    const value = Number(fields[indexes.value]);
    if (!date || !Number.isFinite(value)) {
      continue;
    }
    const current = events.get(date) ?? { event_row_count: 0, event_max_value: 0 };
    current.event_row_count += 1;
    current.event_max_value = Math.max(current.event_max_value, value);
    events.set(date, current);
  }
  return events;
}

function derivePolicyInputs(row) {
  const creditPercentile = maxFeature(row.features, [
    "us_baa_10y_spread_percentile_10y",
    "us_nfci_percentile_10y",
    "us_stlfsi_percentile_10y"
  ]);
  const fragility = maxFeature(row.features, [
    "family_proxy__macro_fiscal_fragility",
    "family_proxy__systemic_credit",
    "family_proxy__banking_fragility",
    "family_proxy__banking_pre_event",
    "family_proxy__mixed_systemic"
  ]);
  const curvePressure = Math.max(
    featureValue(row.features, "us_curve_10y2y_inversion_duration") / 120,
    featureValue(row.features, "us_curve_10y2y_inversion_depth_integral") / 20
  );
  const trigger = Math.max(
    featureValue(row.features, "trigger_score"),
    featureValue(row.features, "us_vix_level") >= 24 ? 0.65 : 0,
    row.p20 >= 0.08 ? 0.55 : 0
  );
  return {
    credit_percentile: creditPercentile,
    fragility,
    curve_pressure: curvePressure,
    trigger,
    macro_proxy: featureValue(row.features, "family_proxy__macro_fiscal_fragility"),
    systemic_proxy: featureValue(row.features, "family_proxy__systemic_credit"),
    banking_proxy: featureValue(row.features, "family_proxy__banking_fragility")
  };
}

function attachLiquidityPercentiles(rows) {
  const changeValues = rows
    .map((row) => featureValue(row.features, "us_sofr_effr_spread_change_20d"))
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right);
  for (const row of rows) {
    row.sofr_effr_spread_change_20d_percentile = percentileRank(
      changeValues,
      featureValue(row.features, "us_sofr_effr_spread_change_20d")
    );
  }
}

async function loadRows(scenarioStarts, eventByDate) {
  const scoreColumn = `final_p_${options.horizonDays}d`;
  const contributionsColumn = `contributions_${options.horizonDays}d_json`;
  const baseContributionsColumn = `base_contributions_${options.horizonDays}d_json`;
  const rows = [];
  let header = null;
  let indexes = null;
  const lines = readline.createInterface({
    input: createReadStream(options.sliceCsv, { encoding: "utf8" }),
    crlfDelay: Infinity
  });

  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      indexes = {
        asOfDate: header.indexOf("as_of_date"),
        splitName: header.indexOf("split_name"),
        scenarioId: header.indexOf("primary_scenario_id"),
        scenarioFamily: header.indexOf("scenario_family"),
        score: header.indexOf(scoreColumn),
        p20: header.indexOf("final_p_20d"),
        contributionsJson: header.indexOf(contributionsColumn),
        baseContributionsJson: header.indexOf(baseContributionsColumn)
      };
      for (const [name, index] of Object.entries(indexes)) {
        if (index < 0 && name !== "baseContributionsJson") {
          throw new Error(`slice CSV is missing required column for ${name}`);
        }
      }
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    const fields = parseCsvLine(line);
    const asOfDate = fields[indexes.asOfDate];
    const asOfDay = dayNumber(asOfDate);
    const scenarioId = fields[indexes.scenarioId] || null;
    const scenario = scenarioId ? scenarioStarts.get(scenarioId) : null;
    let features = contributionMap(fields[indexes.contributionsJson]);
    if (features.size === 0 && indexes.baseContributionsJson >= 0) {
      features = contributionMap(fields[indexes.baseContributionsJson]);
    }
    const event = eventByDate.get(asOfDate) ?? { event_row_count: 0, event_max_value: 0 };
    const row = {
      as_of_date: asOfDate,
      as_of_day: asOfDay,
      split_name: fields[indexes.splitName],
      scenario_id: scenarioId,
      scenario_family: fields[indexes.scenarioFamily] || scenario?.family || "",
      scenario_training_role: scenario?.training_role ?? "",
      protected_window: scenario?.protected_window ?? false,
      relative_day: scenario ? asOfDay - scenario.crisis_start_day : null,
      score: Number(fields[indexes.score]),
      p20: Number(fields[indexes.p20]),
      event_row_count: event.event_row_count,
      event_max_value: event.event_max_value,
      features
    };
    row.policyInputs = derivePolicyInputs(row);
    if (Number.isFinite(row.score)) {
      rows.push(row);
    }
  }
  attachLiquidityPercentiles(rows);
  return rows;
}

function lifecycleOptions(evalJson) {
  const opts = evalJson.options ?? {};
  return {
    minLeadDays: opts.min_lead_days ?? options.minLeadDays,
    episodeGapDays: opts.episode_gap_days ?? 3,
    cooldownDays: opts.cooldown_days ?? 90,
    staleDays: opts.stale_days ?? 30,
    maxPrepareDurationDays: opts.max_prepare_duration_days ?? 45,
    renewalAfterDays: opts.renewal_after_days ?? 21,
    exitNoConfirmDays: opts.exit_no_confirm_days ?? 5,
    currentStressP20Threshold: opts.current_stress_p20_threshold ?? 0.12,
    renewalMinP20: opts.renewal_min_p20 ?? 0.08,
    renewalMinFragility: opts.renewal_min_fragility ?? 0.1,
    renewalMinCreditPercentile: opts.renewal_min_credit_percentile ?? 80,
    renewalMinTrigger: opts.renewal_min_trigger ?? 0.45,
    renewalScoreDelta: opts.renewal_score_delta ?? 0.01,
    eventRowCountThreshold: opts.event_row_count_threshold ?? 3,
    eventSeverityThreshold: opts.event_severity_threshold ?? 25,
    liquiditySofrChangePercentileThreshold:
      opts.liquidity_sofr_change_percentile_threshold ?? 95,
    liquidityMinScore: opts.liquidity_min_score ?? 0.05,
    liquidityMinP20: opts.liquidity_min_p20 ?? 0.044
  };
}

function probabilityPlateau(row, policy) {
  return row.score >= policy.prob_threshold;
}

function fragilityPriorNotLow(row, policy) {
  const inputs = row.policyInputs;
  return (
    inputs.fragility >= policy.fragility_threshold ||
    inputs.credit_percentile >= policy.credit_percentile_threshold ||
    inputs.curve_pressure >= 1
  );
}

function marketTriggerConfirmed(row, policy) {
  const inputs = row.policyInputs;
  return (
    inputs.trigger >= policy.trigger_threshold ||
    (inputs.credit_percentile >= policy.credit_percentile_threshold &&
      row.score >= Math.max(policy.prob_threshold, 0.05))
  );
}

function eventBreadthConfirmed(row, opts) {
  return (
    row.event_row_count >= opts.eventRowCountThreshold ||
    row.event_max_value >= opts.eventSeverityThreshold
  );
}

function liquidityStressConfirmed(row, opts) {
  return (
    row.sofr_effr_spread_change_20d_percentile >=
      opts.liquiditySofrChangePercentileThreshold &&
    (row.score >= opts.liquidityMinScore || row.p20 >= opts.liquidityMinP20)
  );
}

function systemicCreditLaneConfirmed(row, policy, opts) {
  return fragilityPriorNotLow(row, policy) && (marketTriggerConfirmed(row, policy) || eventBreadthConfirmed(row, opts));
}

function acuteLiquidityLaneConfirmed(row, policy, opts) {
  return (
    liquidityStressConfirmed(row, opts) &&
    (marketTriggerConfirmed(row, policy) ||
      eventBreadthConfirmed(row, opts) ||
      row.score >= opts.liquidityMinScore ||
      row.p20 >= opts.liquidityMinP20)
  );
}

function watchGate(row, policy) {
  return probabilityPlateau(row, policy) || fragilityPriorNotLow(row, policy) || marketTriggerConfirmed(row, policy);
}

function prepareGate(row, policy, opts) {
  if (!probabilityPlateau(row, policy)) {
    return false;
  }
  const liquidity = liquidityStressConfirmed(row, opts);
  if (
    !fragilityPriorNotLow(row, policy) &&
    !((policy.entry_mode === "liquidity_assisted" || policy.entry_mode === "lane_combined") && liquidity)
  ) {
    return false;
  }
  const inputs = row.policyInputs;
  const market = marketTriggerConfirmed(row, policy);
  const event = eventBreadthConfirmed(row, opts);
  const strongFragility =
    inputs.fragility >= Math.max(opts.renewalMinFragility, policy.fragility_threshold * 2);
  switch (policy.entry_mode) {
    case "market_or_event":
      return market || event;
    case "credit_and_trigger":
      return inputs.credit_percentile >= policy.credit_percentile_threshold && inputs.trigger >= policy.trigger_threshold;
    case "fragility_and_trigger":
      return strongFragility && inputs.trigger >= policy.trigger_threshold;
    case "strict_all":
      return strongFragility && market && (inputs.trigger >= policy.trigger_threshold || event);
    case "liquidity_assisted":
      return acuteLiquidityLaneConfirmed(row, policy, opts);
    case "lane_combined":
      return systemicCreditLaneConfirmed(row, policy, opts) || acuteLiquidityLaneConfirmed(row, policy, opts);
    default:
      throw new Error(`unsupported entry mode: ${policy.entry_mode}`);
  }
}

function currentStress(row, opts) {
  return row.p20 >= opts.currentStressP20Threshold;
}

function renewalConfirms(row, episodeHighScore, policy, opts) {
  const inputs = row.policyInputs;
  return (
    row.score >= episodeHighScore + opts.renewalScoreDelta ||
    row.p20 >= opts.renewalMinP20 ||
    inputs.fragility >= Math.max(opts.renewalMinFragility, policy.fragility_threshold * 2) ||
    inputs.credit_percentile >= Math.max(opts.renewalMinCreditPercentile, policy.credit_percentile_threshold) ||
    inputs.curve_pressure >= 1 ||
    inputs.trigger >= Math.max(opts.renewalMinTrigger, policy.trigger_threshold + 0.1) ||
    eventBreadthConfirmed(row, opts) ||
    liquidityStressConfirmed(row, opts)
  );
}

function simulateLifecycle(rows, policy, opts) {
  const selected = [];
  const stateByDate = new Map();
  const sorted = [...rows].sort((left, right) => left.as_of_day - right.as_of_day);
  let state = "normal";
  let activeStartDay = null;
  let episodeHighScore = 0;
  let noConfirmDays = 0;
  let staleUntilDay = null;
  let cooldownUntilDay = null;

  function record(row, lifecycleState, reason) {
    state = lifecycleState;
    stateByDate.set(row.as_of_date, { lifecycle_state: lifecycleState, lifecycle_reason: reason });
  }

  for (const row of sorted) {
    const watch = watchGate(row, policy);
    const prepare = prepareGate(row, policy, opts);
    if (staleUntilDay != null && row.as_of_day > staleUntilDay) staleUntilDay = null;
    if (cooldownUntilDay != null && row.as_of_day > cooldownUntilDay) {
      cooldownUntilDay = null;
      if (state === "cooldown") state = "normal";
    }
    if (currentStress(row, opts)) {
      activeStartDay = null;
      episodeHighScore = 0;
      noConfirmDays = 0;
      staleUntilDay = null;
      cooldownUntilDay = row.as_of_day + opts.cooldownDays;
      record(row, "current_stress", "p20_current_stress");
      continue;
    }
    if (cooldownUntilDay != null && row.as_of_day <= cooldownUntilDay) {
      record(row, "cooldown", "cooldown_active");
      continue;
    }
    if (staleUntilDay != null && row.as_of_day <= staleUntilDay) {
      record(row, "stale", "stale_watch_only");
      continue;
    }
    if (state === "prepare") {
      const duration = row.as_of_day - activeStartDay + 1;
      if (duration > opts.maxPrepareDurationDays) {
        staleUntilDay = row.as_of_day + opts.staleDays;
        cooldownUntilDay = staleUntilDay + opts.cooldownDays;
        activeStartDay = null;
        episodeHighScore = 0;
        noConfirmDays = 0;
        record(row, "stale", "max_prepare_duration");
        continue;
      }
      if (!prepare) {
        noConfirmDays += 1;
        if (noConfirmDays >= opts.exitNoConfirmDays) {
          staleUntilDay = row.as_of_day + opts.staleDays;
          cooldownUntilDay = staleUntilDay + opts.cooldownDays;
          activeStartDay = null;
          episodeHighScore = 0;
          noConfirmDays = 0;
          record(row, "stale", "exit_no_confirmation");
          continue;
        }
        record(row, "prepare", watch ? "prepare_waiting_confirmation" : "prepare_no_gate");
        continue;
      }
      if (duration > opts.renewalAfterDays && !renewalConfirms(row, episodeHighScore, policy, opts)) {
        staleUntilDay = row.as_of_day + opts.staleDays;
        cooldownUntilDay = staleUntilDay + opts.cooldownDays;
        activeStartDay = null;
        episodeHighScore = 0;
        noConfirmDays = 0;
        record(row, "stale", "renewal_failed");
        continue;
      }
      episodeHighScore = Math.max(episodeHighScore, row.score);
      noConfirmDays = 0;
      selected.push(row);
      record(row, "prepare", "prepare_renewed");
      continue;
    }
    if (prepare) {
      activeStartDay = row.as_of_day;
      episodeHighScore = row.score;
      noConfirmDays = 0;
      selected.push(row);
      record(row, "prepare", "prepare_entry");
    } else if (watch) {
      record(row, "watch", "watch_gate");
    } else {
      record(row, "normal", "no_gate");
    }
  }
  return { selected, stateByDate };
}

function isMainScenario(row) {
  return row.scenario_training_role === "mandatory" || row.scenario_training_role === "candidate_optional";
}

function isActionablePrewindow(row) {
  return (
    row.scenario_id &&
    isMainScenario(row) &&
    row.relative_day <= -options.minLeadDays &&
    row.relative_day >= -options.maxLeadDays
  );
}

function signalValue(row, signal) {
  if (signal.source === "row") {
    return Number(row[signal.key]);
  }
  const item = row.features.get(signal.name);
  if (!item || !Number.isFinite(item.raw_value)) {
    return null;
  }
  return item.raw_value;
}

function stats(rows, signal) {
  const values = rows.map((row) => signalValue(row, signal)).filter((value) => Number.isFinite(value));
  return {
    count: rows.length,
    coverage: rows.length === 0 ? 0 : values.length / rows.length,
    mean: mean(values),
    p50: quantile(values, 0.5),
    p90: quantile(values, 0.9),
    max: values.length === 0 ? null : Math.max(...values)
  };
}

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function quantile(values, q) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
  return sorted[index];
}

function signalRows(groups) {
  return SIGNALS.map((signal) => {
    const hit = stats(groups.mainActionablePrepare, signal);
    const fp = stats(groups.noScenarioPrepare, signal);
    const missed = stats(groups.missedMainPrewindow, signal);
    const hitMinusFp = (hit.mean ?? 0) - (fp.mean ?? 0);
    const missedMinusHit = (missed.mean ?? 0) - (hit.mean ?? 0);
    return {
      signal_name: signal.name,
      signal_family: signal.family,
      hit_count: hit.count,
      fp_count: fp.count,
      missed_count: missed.count,
      hit_coverage: round(hit.coverage, 4),
      fp_coverage: round(fp.coverage, 4),
      missed_coverage: round(missed.coverage, 4),
      hit_mean: round(hit.mean),
      fp_mean: round(fp.mean),
      missed_mean: round(missed.mean),
      hit_p90: round(hit.p90),
      fp_p90: round(fp.p90),
      missed_p90: round(missed.p90),
      hit_max: round(hit.max),
      fp_max: round(fp.max),
      missed_max: round(missed.max),
      hit_minus_fp_mean: round(hitMinusFp),
      missed_minus_hit_mean: round(missedMinusHit),
      audit_read: classifySignalRead(signal, hit, fp, missed)
    };
  });
}

function classifySignalRead(signal, hit, fp, missed) {
  const hitMean = hit.mean ?? 0;
  const fpMean = fp.mean ?? 0;
  const missedMean = missed.mean ?? 0;
  if (hit.coverage === 0 && missed.coverage === 0) {
    return "not_present_in_current_slice";
  }
  if (hitMean > fpMean && missedMean < hitMean) {
    return "potential_separator_but_missing_in_missed";
  }
  if (fpMean >= hitMean && fpMean > 0) {
    return "noisy_or_fp_dominated";
  }
  if (missedMean >= hitMean && missedMean > 0) {
    return "signal_present_but_policy_not_using_it";
  }
  if (signal.family === "event_evidence" && missed.coverage === 0) {
    return "event_coverage_gap";
  }
  return "weak_or_inconclusive";
}

function gateReasons(row, policy, opts, lifecycle) {
  const inputs = row.policyInputs;
  const reasons = [];
  if (!probabilityPlateau(row, policy)) reasons.push("score_below_threshold");
  if (!fragilityPriorNotLow(row, policy)) reasons.push("fragility_context_low");
  if (!marketTriggerConfirmed(row, policy) && !eventBreadthConfirmed(row, opts)) {
    reasons.push("no_market_or_event_confirmation");
  }
  if (
    (policy.entry_mode === "liquidity_assisted" || policy.entry_mode === "lane_combined") &&
    !liquidityStressConfirmed(row, opts)
  ) {
    reasons.push("no_liquidity_stress_confirmation");
  }
  if (currentStress(row, opts)) reasons.push("current_stress_p20");
  if (lifecycle?.lifecycle_state && lifecycle.lifecycle_state !== "prepare") {
    reasons.push(`lifecycle_${lifecycle.lifecycle_state}:${lifecycle.lifecycle_reason}`);
  }
  return reasons.join("|") || "would_prepare_or_already_prepare";
}

function missedScenarioRows(rows, selected, stateByDate, policy, opts, lifecycleEval) {
  const actionableHitIds = new Set(
    (lifecycleEval.top_policy?.scenarioHits ?? [])
      .filter((row) => row.actionable_hit)
      .map((row) => row.scenario_id)
  );
  const missedIds = new Set(
    (lifecycleEval.top_policy?.scenarioHits ?? [])
      .filter(
        (row) =>
          !row.actionable_hit &&
          (row.training_role === "mandatory" || row.training_role === "candidate_optional")
      )
      .map((row) => row.scenario_id)
  );
  for (const row of selected) {
    if (row.scenario_id && isMainScenario(row) && row.relative_day <= -options.minLeadDays) {
      actionableHitIds.add(row.scenario_id);
    }
  }
  const rowsByScenario = new Map();
  for (const row of rows) {
    if (!row.scenario_id || !missedIds.has(row.scenario_id)) continue;
    if (row.relative_day > -options.minLeadDays || row.relative_day < -options.maxLeadDays) continue;
    const current = rowsByScenario.get(row.scenario_id) ?? [];
    current.push(row);
    rowsByScenario.set(row.scenario_id, current);
  }
  return [...rowsByScenario.entries()].map(([scenarioId, scenarioRows]) => {
    const best = [...scenarioRows].sort((left, right) => right.score - left.score).at(0);
    const bestLifecycle = stateByDate.get(best.as_of_date);
    return {
      scenario_id: scenarioId,
      family: best.scenario_family,
      training_role: best.scenario_training_role,
      prewindow_rows: scenarioRows.length,
      best_date: best.as_of_date,
      best_lead_days: -best.relative_day,
      best_score: round(best.score),
      best_p20: round(best.p20),
      best_fragility: round(best.policyInputs.fragility),
      best_credit_percentile: round(best.policyInputs.credit_percentile),
      best_trigger: round(best.policyInputs.trigger),
      best_curve_pressure: round(best.policyInputs.curve_pressure),
      best_event_row_count: best.event_row_count,
      best_event_max_value: round(best.event_max_value),
      lifecycle_state: bestLifecycle?.lifecycle_state ?? "",
      lifecycle_reason: bestLifecycle?.lifecycle_reason ?? "",
      prepare_gate: prepareGate(best, policy, opts),
      gate_reasons: gateReasons(best, policy, opts, bestLifecycle)
    };
  });
}

function csvEscape(value) {
  if (value == null) return "";
  const text = String(value);
  if (/[",\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function toCsv(rows, columns) {
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => csvEscape(row[column])).join(","))
  ].join("\n");
}

async function main() {
  const lifecycleEval = JSON.parse(await readFile(options.lifecycleEvalJson, "utf8"));
  const policy = lifecycleEval.top_policy;
  if (!policy) {
    throw new Error("lifecycle eval JSON is missing top_policy");
  }
  const opts = lifecycleOptions(lifecycleEval);
  const scenarioStarts = await loadScenarios(options.scenarioCatalog);
  const eventByDate = await loadEventByDate(options.eventCsv);
  const rows = await loadRows(scenarioStarts, eventByDate);
  const lifecycle = simulateLifecycle(rows, policy, opts);
  const selected = lifecycle.selected;
  const groups = {
    mainActionablePrepare: selected.filter(isActionablePrewindow),
    noScenarioPrepare: selected.filter((row) => !row.scenario_id),
    missedMainPrewindow: rows.filter(
      (row) =>
        row.scenario_id &&
        isMainScenario(row) &&
        row.relative_day <= -options.minLeadDays &&
        row.relative_day >= -options.maxLeadDays &&
        !(lifecycleEval.top_policy?.scenarioHits ?? []).some(
          (hit) => hit.scenario_id === row.scenario_id && hit.actionable_hit
        )
    )
  };
  const signals = signalRows(groups);
  const missedScenarios = missedScenarioRows(rows, selected, lifecycle.stateByDate, policy, opts, lifecycleEval);
  const stem = basename(options.sliceCsv).replace(/\.csv$/i, "");
  await mkdir(options.outputDir, { recursive: true });

  const jsonPath = resolve(options.outputDir, `${stem}-lifecycle-v3-entry-signal-audit.json`);
  const signalPath = resolve(options.outputDir, `${stem}-lifecycle-v3-entry-signal-audit-signals.csv`);
  const missedPath = resolve(options.outputDir, `${stem}-lifecycle-v3-entry-signal-audit-missed-scenarios.csv`);
  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        note: "read-only lifecycle v3 entry signal gap audit; no labels inferred or written",
        slice_csv: options.sliceCsv,
        lifecycle_eval_json: options.lifecycleEvalJson,
        event_csv: options.eventCsv || null,
        policy,
        rows: rows.length,
        selected_prepare_rows: selected.length,
        main_actionable_prepare_rows: groups.mainActionablePrepare.length,
        no_scenario_prepare_rows: groups.noScenarioPrepare.length,
        missed_main_prewindow_rows: groups.missedMainPrewindow.length,
        signals,
        missed_scenarios: missedScenarios
      },
      null,
      2
    )
  );
  await writeFile(
    signalPath,
    toCsv(signals, [
      "signal_name",
      "signal_family",
      "hit_count",
      "fp_count",
      "missed_count",
      "hit_coverage",
      "fp_coverage",
      "missed_coverage",
      "hit_mean",
      "fp_mean",
      "missed_mean",
      "hit_p90",
      "fp_p90",
      "missed_p90",
      "hit_max",
      "fp_max",
      "missed_max",
      "hit_minus_fp_mean",
      "missed_minus_hit_mean",
      "audit_read"
    ])
  );
  await writeFile(
    missedPath,
    toCsv(missedScenarios, [
      "scenario_id",
      "family",
      "training_role",
      "prewindow_rows",
      "best_date",
      "best_lead_days",
      "best_score",
      "best_p20",
      "best_fragility",
      "best_credit_percentile",
      "best_trigger",
      "best_curve_pressure",
      "best_event_row_count",
      "best_event_max_value",
      "lifecycle_state",
      "lifecycle_reason",
      "prepare_gate",
      "gate_reasons"
    ])
  );

  console.log("Formal lifecycle v3 entry signal audit exported.");
  console.log(`  policy      : ${policy.policy_id} mode=${policy.entry_mode}`);
  console.log(`  rows        : ${rows.length}`);
  console.log(
    `  groups      : main_actionable=${groups.mainActionablePrepare.length} no_scenario=${groups.noScenarioPrepare.length} missed_prewindow=${groups.missedMainPrewindow.length}`
  );
  console.log(`  missed      : ${missedScenarios.map((row) => row.scenario_id).join("|") || "(none)"}`);
  console.log(`  json        : ${jsonPath}`);
  console.log(`  signals     : ${signalPath}`);
  console.log(`  missed csv  : ${missedPath}`);
}

main().catch((error) => {
  console.error(`Formal lifecycle v3 entry signal audit failed: ${error?.message ?? error}`);
  process.exit(1);
});
