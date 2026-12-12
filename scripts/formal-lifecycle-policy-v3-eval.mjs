#!/usr/bin/env node
// Forward-only lifecycle v3 policy evaluator.
//
// This is a read-only research/audit tool. It does not generate labels, does
// not use future crisis windows for state transitions, and does not activate a
// runtime policy.

import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";

const DEFAULT_OUTPUT_DIR = "artifacts/research/lifecycle-policy-v3";
const DEFAULT_SCENARIO_CATALOG = "config/research_crisis_scenarios.us.json";
const DEFAULT_PROB_THRESHOLDS = [0.03, 0.05, 0.08, 0.1];
const DEFAULT_FRAGILITY_THRESHOLDS = [0.02, 0.05, 0.1];
const DEFAULT_CREDIT_PERCENTILE_THRESHOLDS = [60, 70, 80];
const DEFAULT_TRIGGER_THRESHOLDS = [0.25, 0.35, 0.45];
const DEFAULT_ENTRY_MODES = [
  "market_or_event",
  "credit_and_trigger",
  "fragility_and_trigger",
  "strict_all",
  "liquidity_assisted",
  "lane_combined"
];
const DEFAULT_MIN_LEAD_DAYS = 30;
const DEFAULT_EPISODE_GAP_DAYS = 3;
const DEFAULT_COOLDOWN_DAYS = 90;
const DEFAULT_STALE_DAYS = 30;
const DEFAULT_MAX_PREPARE_DURATION_DAYS = 45;
const DEFAULT_RENEWAL_AFTER_DAYS = 21;
const DEFAULT_EXIT_NO_CONFIRM_DAYS = 5;
const DEFAULT_CURRENT_STRESS_P20_THRESHOLD = 0.12;
const DEFAULT_RENEWAL_MIN_P20 = 0.08;
const DEFAULT_RENEWAL_MIN_FRAGILITY = 0.1;
const DEFAULT_RENEWAL_MIN_CREDIT_PERCENTILE = 80;
const DEFAULT_RENEWAL_MIN_TRIGGER = 0.45;
const DEFAULT_RENEWAL_SCORE_DELTA = 0.01;
const DEFAULT_EVENT_ROW_COUNT_THRESHOLD = 3;
const DEFAULT_EVENT_SEVERITY_THRESHOLD = 25;
const DEFAULT_NO_SCENARIO_SHARE_GO = 0.6;
const DEFAULT_MAIN_SCENARIO_HIT_GO = 4;
const DEFAULT_LIQUIDITY_SOFR_CHANGE_PERCENTILE_THRESHOLD = 95;
const DEFAULT_LIQUIDITY_MIN_SCORE = 0.05;
const DEFAULT_LIQUIDITY_MIN_P20 = 0.044;

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    sliceCsv: "",
    eventCsv: "",
    scenarioCatalog: DEFAULT_SCENARIO_CATALOG,
    outputDir: DEFAULT_OUTPUT_DIR,
    horizonDays: 60,
    probThresholds: DEFAULT_PROB_THRESHOLDS,
    fragilityThresholds: DEFAULT_FRAGILITY_THRESHOLDS,
    creditPercentileThresholds: DEFAULT_CREDIT_PERCENTILE_THRESHOLDS,
    triggerThresholds: DEFAULT_TRIGGER_THRESHOLDS,
    entryModes: DEFAULT_ENTRY_MODES,
    minLeadDays: DEFAULT_MIN_LEAD_DAYS,
    episodeGapDays: DEFAULT_EPISODE_GAP_DAYS,
    cooldownDays: DEFAULT_COOLDOWN_DAYS,
    staleDays: DEFAULT_STALE_DAYS,
    maxPrepareDurationDays: DEFAULT_MAX_PREPARE_DURATION_DAYS,
    renewalAfterDays: DEFAULT_RENEWAL_AFTER_DAYS,
    exitNoConfirmDays: DEFAULT_EXIT_NO_CONFIRM_DAYS,
    currentStressP20Threshold: DEFAULT_CURRENT_STRESS_P20_THRESHOLD,
    renewalMinP20: DEFAULT_RENEWAL_MIN_P20,
    renewalMinFragility: DEFAULT_RENEWAL_MIN_FRAGILITY,
    renewalMinCreditPercentile: DEFAULT_RENEWAL_MIN_CREDIT_PERCENTILE,
    renewalMinTrigger: DEFAULT_RENEWAL_MIN_TRIGGER,
    renewalScoreDelta: DEFAULT_RENEWAL_SCORE_DELTA,
    eventRowCountThreshold: DEFAULT_EVENT_ROW_COUNT_THRESHOLD,
    eventSeverityThreshold: DEFAULT_EVENT_SEVERITY_THRESHOLD,
    noScenarioShareGo: DEFAULT_NO_SCENARIO_SHARE_GO,
    mainScenarioHitGo: DEFAULT_MAIN_SCENARIO_HIT_GO,
    liquiditySofrChangePercentileThreshold: DEFAULT_LIQUIDITY_SOFR_CHANGE_PERCENTILE_THRESHOLD,
    liquidityMinScore: DEFAULT_LIQUIDITY_MIN_SCORE,
    liquidityMinP20: DEFAULT_LIQUIDITY_MIN_P20,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--slice-csv") {
      parsed.sliceCsv = requireValue(args, ++index, arg);
    } else if (arg === "--event-csv") {
      parsed.eventCsv = requireValue(args, ++index, arg);
    } else if (arg === "--scenario-catalog") {
      parsed.scenarioCatalog = requireValue(args, ++index, arg);
    } else if (arg === "--output-dir") {
      parsed.outputDir = requireValue(args, ++index, arg);
    } else if (arg === "--horizon-days") {
      parsed.horizonDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--prob-thresholds") {
      parsed.probThresholds = parseNumberList(requireValue(args, ++index, arg));
    } else if (arg === "--fragility-thresholds") {
      parsed.fragilityThresholds = parseNumberList(requireValue(args, ++index, arg));
    } else if (arg === "--credit-percentile-thresholds") {
      parsed.creditPercentileThresholds = parseNumberList(requireValue(args, ++index, arg));
    } else if (arg === "--trigger-thresholds") {
      parsed.triggerThresholds = parseNumberList(requireValue(args, ++index, arg));
    } else if (arg === "--entry-modes") {
      parsed.entryModes = requireValue(args, ++index, arg)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
    } else if (arg === "--min-lead-days") {
      parsed.minLeadDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--episode-gap-days") {
      parsed.episodeGapDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--cooldown-days") {
      parsed.cooldownDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--stale-days") {
      parsed.staleDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--max-prepare-duration-days") {
      parsed.maxPrepareDurationDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--renewal-after-days") {
      parsed.renewalAfterDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--exit-no-confirm-days") {
      parsed.exitNoConfirmDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--current-stress-p20-threshold") {
      parsed.currentStressP20Threshold = Number(requireValue(args, ++index, arg));
    } else if (arg === "--renewal-min-p20") {
      parsed.renewalMinP20 = Number(requireValue(args, ++index, arg));
    } else if (arg === "--renewal-min-fragility") {
      parsed.renewalMinFragility = Number(requireValue(args, ++index, arg));
    } else if (arg === "--renewal-min-credit-percentile") {
      parsed.renewalMinCreditPercentile = Number(requireValue(args, ++index, arg));
    } else if (arg === "--renewal-min-trigger") {
      parsed.renewalMinTrigger = Number(requireValue(args, ++index, arg));
    } else if (arg === "--renewal-score-delta") {
      parsed.renewalScoreDelta = Number(requireValue(args, ++index, arg));
    } else if (arg === "--event-row-count-threshold") {
      parsed.eventRowCountThreshold = Number(requireValue(args, ++index, arg));
    } else if (arg === "--event-severity-threshold") {
      parsed.eventSeverityThreshold = Number(requireValue(args, ++index, arg));
    } else if (arg === "--no-scenario-share-go") {
      parsed.noScenarioShareGo = Number(requireValue(args, ++index, arg));
    } else if (arg === "--main-scenario-hit-go") {
      parsed.mainScenarioHitGo = Number(requireValue(args, ++index, arg));
    } else if (arg === "--liquidity-sofr-change-percentile-threshold") {
      parsed.liquiditySofrChangePercentileThreshold = Number(requireValue(args, ++index, arg));
    } else if (arg === "--liquidity-min-score") {
      parsed.liquidityMinScore = Number(requireValue(args, ++index, arg));
    } else if (arg === "--liquidity-min-p20") {
      parsed.liquidityMinP20 = Number(requireValue(args, ++index, arg));
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown lifecycle policy v3 option: ${arg}`);
    }
  }

  if (!parsed.sliceCsv) {
    throw new Error("--slice-csv is required");
  }
  for (const [name, value] of Object.entries(parsed)) {
    if (name.endsWith("Thresholds") || name === "entryModes" || name === "eventCsv") {
      continue;
    }
    if (
      [
        "horizonDays",
        "minLeadDays",
        "episodeGapDays",
        "cooldownDays",
        "staleDays",
        "maxPrepareDurationDays",
        "renewalAfterDays",
        "exitNoConfirmDays",
        "currentStressP20Threshold",
        "renewalMinP20",
        "renewalMinFragility",
        "renewalMinCreditPercentile",
        "renewalMinTrigger",
        "renewalScoreDelta",
        "eventRowCountThreshold",
        "eventSeverityThreshold",
        "noScenarioShareGo",
        "mainScenarioHitGo",
        "liquiditySofrChangePercentileThreshold",
        "liquidityMinScore",
        "liquidityMinP20"
      ].includes(name) &&
      !Number.isFinite(value)
    ) {
      throw new Error(`--${kebab(name)} must be numeric`);
    }
  }
  if (parsed.entryModes.length === 0) {
    throw new Error("--entry-modes must include at least one mode");
  }
  for (const mode of parsed.entryModes) {
    if (!DEFAULT_ENTRY_MODES.includes(mode)) {
      throw new Error(`unknown entry mode '${mode}', expected ${DEFAULT_ENTRY_MODES.join(",")}`);
    }
  }

  parsed.root = resolve(parsed.root);
  parsed.sliceCsv = resolve(parsed.root, parsed.sliceCsv);
  parsed.scenarioCatalog = resolve(parsed.root, parsed.scenarioCatalog);
  parsed.outputDir = resolve(parsed.root, parsed.outputDir);
  if (parsed.eventCsv) {
    parsed.eventCsv = resolve(parsed.root, parsed.eventCsv);
  }
  return parsed;
}

function kebab(value) {
  return value.replaceAll(/[A-Z]/g, (match) => `-${match.toLowerCase()}`);
}

function requireValue(args, index, flag) {
  const value = args[index];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function parseNumberList(raw) {
  return raw
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value));
}

function printHelp() {
  console.log(`Usage: node scripts/formal-lifecycle-policy-v3-eval.mjs --slice-csv PATH [options]

Evaluates a forward-only watch/prepare/stale/current_stress/cooldown lifecycle policy.

Options:
  --event-csv PATH                     Optional event evidence CSV with date/as_of_date, indicator_id, value
  --horizon-days N                     Probability horizon, default 60
  --prob-thresholds LIST               final_p threshold grid, default ${DEFAULT_PROB_THRESHOLDS.join(",")}
  --fragility-thresholds LIST          fragility threshold grid, default ${DEFAULT_FRAGILITY_THRESHOLDS.join(",")}
  --credit-percentile-thresholds LIST  credit percentile grid, default ${DEFAULT_CREDIT_PERCENTILE_THRESHOLDS.join(",")}
  --trigger-thresholds LIST            trigger threshold grid, default ${DEFAULT_TRIGGER_THRESHOLDS.join(",")}
  --entry-modes LIST                   modes: ${DEFAULT_ENTRY_MODES.join(",")}
  --min-lead-days N                    scenario hit lead-time target, default ${DEFAULT_MIN_LEAD_DAYS}
  --episode-gap-days N                 max gap to merge selected rows, default ${DEFAULT_EPISODE_GAP_DAYS}
  --cooldown-days N                    cooldown after stale/current stress/max duration, default ${DEFAULT_COOLDOWN_DAYS}
  --stale-days N                       stale/watch-only duration after failed renewal, default ${DEFAULT_STALE_DAYS}
  --max-prepare-duration-days N        max continuous prepare duration, default ${DEFAULT_MAX_PREPARE_DURATION_DAYS}
  --renewal-after-days N               prepare needs renewal after N days, default ${DEFAULT_RENEWAL_AFTER_DAYS}
  --exit-no-confirm-days N             exit after N non-confirming days, default ${DEFAULT_EXIT_NO_CONFIRM_DAYS}
  --current-stress-p20-threshold N      current-stress stop threshold, default ${DEFAULT_CURRENT_STRESS_P20_THRESHOLD}
  --liquidity-sofr-change-percentile-threshold N
                                       liquidity_assisted SOFR-EFFR change percentile, default ${DEFAULT_LIQUIDITY_SOFR_CHANGE_PERCENTILE_THRESHOLD}
  --liquidity-min-score N               liquidity_assisted min final_p_<horizon>d, default ${DEFAULT_LIQUIDITY_MIN_SCORE}
  --liquidity-min-p20 N                 liquidity_assisted min final_p_20d, default ${DEFAULT_LIQUIDITY_MIN_P20}
  --output-dir DIR                     Output directory, default ${DEFAULT_OUTPUT_DIR}
  --scenario-catalog PATH              Scenario catalog, default ${DEFAULT_SCENARIO_CATALOG}
  --root DIR                           Repository root, default current directory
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

function round(value, digits = 4) {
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
        pre_warning_start: scenario.pre_warning_start,
        pre_warning_start_day: dayNumber(scenario.pre_warning_start),
        crisis_start: scenario.crisis_start,
        crisis_start_day: dayNumber(scenario.crisis_start),
        crisis_end: scenario.crisis_end,
        crisis_end_day: dayNumber(scenario.crisis_end),
        family: scenario.family ?? null,
        training_role: scenario.training_role ?? null,
        protected_window: Boolean(scenario.protected_window)
      }
    ])
  );
}

function rawFeatureMap(jsonText) {
  if (!jsonText) {
    return new Map();
  }
  try {
    const values = JSON.parse(jsonText);
    return new Map(
      values
        .filter((item) => item && typeof item.name === "string")
        .map((item) => [item.name, Number(item.raw_value)])
        .filter(([, value]) => Number.isFinite(value))
    );
  } catch {
    return new Map();
  }
}

function feature(features, name, fallback = 0) {
  const value = features.get(name);
  return Number.isFinite(value) ? value : fallback;
}

function featureOrNull(features, name) {
  const value = features.get(name);
  return Number.isFinite(value) ? value : null;
}

function maxFeature(features, names) {
  return Math.max(...names.map((name) => feature(features, name, 0)));
}

async function loadEventByDate(path) {
  if (!path) {
    return new Map();
  }
  const events = new Map();
  let header = null;
  let indexes = null;
  const stream = createReadStream(path, { encoding: "utf8" });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      indexes = {
        date: Math.max(header.indexOf("date"), header.indexOf("as_of_date")),
        indicator: header.indexOf("indicator_id"),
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
    const current = events.get(date) ?? {
      event_row_count: 0,
      event_value_sum: 0,
      event_max_value: 0,
      event_indicators: new Set()
    };
    current.event_row_count += 1;
    current.event_value_sum += value;
    current.event_max_value = Math.max(current.event_max_value, value);
    if (indexes.indicator >= 0 && fields[indexes.indicator]) {
      current.event_indicators.add(fields[indexes.indicator]);
    }
    events.set(date, current);
  }

  return new Map(
    [...events.entries()].map(([date, event]) => [
      date,
      {
        event_row_count: event.event_row_count,
        event_value_sum: event.event_value_sum,
        event_max_value: event.event_max_value,
        event_indicator_count: event.event_indicators.size
      }
    ])
  );
}

function deriveInputs(fields, indexes, scenarioStarts, eventByDate) {
  const asOfDate = fields[indexes.asOfDate];
  const asOfDay = dayNumber(asOfDate);
  const scenarioId = fields[indexes.scenarioId] || null;
  const scenario = scenarioId ? scenarioStarts.get(scenarioId) : null;
  const relativeDay = scenario ? asOfDay - scenario.crisis_start_day : null;
  let contributions = rawFeatureMap(fields[indexes.contributionsJson]);
  if (contributions.size === 0 && indexes.baseContributionsJson >= 0) {
    contributions = rawFeatureMap(fields[indexes.baseContributionsJson]);
  }
  const score = Number(fields[indexes.score]);
  const p20 = indexes.score20d >= 0 ? Number(fields[indexes.score20d]) : 0;
  const events = eventByDate.get(asOfDate) ?? {
    event_row_count: 0,
    event_value_sum: 0,
    event_max_value: 0,
    event_indicator_count: 0
  };

  const creditPercentile = maxFeature(contributions, [
    "us_baa_10y_spread_percentile_10y",
    "us_nfci_percentile_10y",
    "us_stlfsi_percentile_10y"
  ]);
  const fragility = maxFeature(contributions, [
    "family_proxy__macro_fiscal_fragility",
    "family_proxy__systemic_credit",
    "family_proxy__banking_fragility",
    "family_proxy__banking_pre_event",
    "family_proxy__mixed_systemic"
  ]);
  const curvePressure = Math.max(
    feature(contributions, "us_curve_10y2y_inversion_duration", 0) / 120,
    feature(contributions, "us_curve_10y2y_inversion_depth_integral", 0) / 20
  );
  const trigger = Math.max(
    feature(contributions, "trigger_score", 0),
    feature(contributions, "us_vix_level", 0) >= 24 ? 0.65 : 0,
    p20 >= 0.08 ? 0.55 : 0
  );

  return {
    as_of_date: asOfDate,
    as_of_day: asOfDay,
    split_name: fields[indexes.splitName],
    scenario_id: scenarioId,
    scenario_family: fields[indexes.scenarioFamily] || scenario?.family || null,
    scenario_training_role: scenario?.training_role ?? null,
    protected_window: scenario?.protected_window ?? false,
    relative_day: relativeDay,
    score,
    p20,
    fragility,
    credit_percentile: creditPercentile,
    curve_pressure: curvePressure,
    trigger,
    sofr_effr_spread_level: featureOrNull(contributions, "us_sofr_effr_spread_level"),
    sofr_effr_spread_change_20d: featureOrNull(contributions, "us_sofr_effr_spread_change_20d"),
    macro_proxy: feature(contributions, "family_proxy__macro_fiscal_fragility", 0),
    systemic_proxy: feature(contributions, "family_proxy__systemic_credit", 0),
    banking_proxy: feature(contributions, "family_proxy__banking_fragility", 0),
    ...events
  };
}

async function loadRows() {
  const scenarioStarts = await loadScenarios(options.scenarioCatalog);
  const eventByDate = await loadEventByDate(options.eventCsv);
  const scoreColumn = `final_p_${options.horizonDays}d`;
  const contributionsColumn = `contributions_${options.horizonDays}d_json`;
  const rows = [];
  let header = null;
  let indexes = null;
  const stream = createReadStream(options.sliceCsv, { encoding: "utf8" });
  const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });

  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      indexes = {
        asOfDate: header.indexOf("as_of_date"),
        splitName: header.indexOf("split_name"),
        scenarioId: header.indexOf("primary_scenario_id"),
        scenarioFamily: header.indexOf("scenario_family"),
        score: header.indexOf(scoreColumn),
        score20d: header.indexOf("final_p_20d"),
        contributionsJson: header.indexOf(contributionsColumn),
        baseContributionsJson: header.indexOf(`base_contributions_${options.horizonDays}d_json`)
      };
      for (const [name, index] of Object.entries(indexes)) {
        if (index < 0 && name !== "score20d" && name !== "baseContributionsJson") {
          throw new Error(`slice CSV is missing required column for ${name}`);
        }
      }
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    const fields = parseCsvLine(line);
    const row = deriveInputs(fields, indexes, scenarioStarts, eventByDate);
    if (Number.isFinite(row.score)) {
      rows.push(row);
    }
  }
  attachLiquidityPercentiles(rows);
  return { rows, scenarioStarts, eventDateCount: eventByDate.size };
}

function attachLiquidityPercentiles(rows) {
  const levelValues = rows
    .map((row) => row.sofr_effr_spread_level)
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right);
  const changeValues = rows
    .map((row) => row.sofr_effr_spread_change_20d)
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right);
  for (const row of rows) {
    row.sofr_effr_spread_level_percentile = percentileRank(levelValues, row.sofr_effr_spread_level);
    row.sofr_effr_spread_change_20d_percentile = percentileRank(
      changeValues,
      row.sofr_effr_spread_change_20d
    );
  }
}

function policyGrid() {
  const policies = [];
  for (const prob of options.probThresholds) {
    for (const fragility of options.fragilityThresholds) {
      for (const credit of options.creditPercentileThresholds) {
        for (const trigger of options.triggerThresholds) {
          for (const mode of options.entryModes) {
            policies.push({
              policy_id: `v3_p${prob}_f${fragility}_c${credit}_t${trigger}_${mode}`.replaceAll(
                /[^a-zA-Z0-9]+/g,
                "_"
              ),
              entry_mode: mode,
              prob_threshold: prob,
              fragility_threshold: fragility,
              credit_percentile_threshold: credit,
              trigger_threshold: trigger
            });
          }
        }
      }
    }
  }
  return policies;
}

function probabilityPlateau(row, policy) {
  return row.score >= policy.prob_threshold;
}

function fragilityPriorNotLow(row, policy) {
  return (
    row.fragility >= policy.fragility_threshold ||
    row.credit_percentile >= policy.credit_percentile_threshold ||
    row.curve_pressure >= 1
  );
}

function marketTriggerConfirmed(row, policy) {
  return (
    row.trigger >= policy.trigger_threshold ||
    (row.credit_percentile >= policy.credit_percentile_threshold &&
      row.score >= Math.max(policy.prob_threshold, 0.05))
  );
}

function eventBreadthConfirmed(row) {
  return (
    row.event_row_count >= options.eventRowCountThreshold ||
    row.event_max_value >= options.eventSeverityThreshold
  );
}

function liquidityStressConfirmed(row) {
  return (
    row.sofr_effr_spread_change_20d_percentile >=
      options.liquiditySofrChangePercentileThreshold &&
    (row.score >= options.liquidityMinScore || row.p20 >= options.liquidityMinP20)
  );
}

function systemicCreditLaneConfirmed(row, policy) {
  return fragilityPriorNotLow(row, policy) && (marketTriggerConfirmed(row, policy) || eventBreadthConfirmed(row));
}

function acuteLiquidityLaneConfirmed(row, policy) {
  return (
    liquidityStressConfirmed(row) &&
    (marketTriggerConfirmed(row, policy) ||
      eventBreadthConfirmed(row) ||
      row.score >= options.liquidityMinScore ||
      row.p20 >= options.liquidityMinP20)
  );
}

function watchGate(row, policy) {
  return probabilityPlateau(row, policy) || fragilityPriorNotLow(row, policy) || marketTriggerConfirmed(row, policy);
}

function prepareGate(row, policy) {
  if (!probabilityPlateau(row, policy)) {
    return false;
  }
  const liquidity = liquidityStressConfirmed(row);
  if (
    !fragilityPriorNotLow(row, policy) &&
    !((policy.entry_mode === "liquidity_assisted" || policy.entry_mode === "lane_combined") && liquidity)
  ) {
    return false;
  }
  const market = marketTriggerConfirmed(row, policy);
  const event = eventBreadthConfirmed(row);
  const strongFragility =
    row.fragility >= Math.max(options.renewalMinFragility, policy.fragility_threshold * 2);

  switch (policy.entry_mode) {
    case "market_or_event":
      return market || event;
    case "credit_and_trigger":
      return row.credit_percentile >= policy.credit_percentile_threshold && row.trigger >= policy.trigger_threshold;
    case "fragility_and_trigger":
      return strongFragility && row.trigger >= policy.trigger_threshold;
    case "strict_all":
      return strongFragility && market && (row.trigger >= policy.trigger_threshold || event);
    case "liquidity_assisted":
      return acuteLiquidityLaneConfirmed(row, policy);
    case "lane_combined":
      return systemicCreditLaneConfirmed(row, policy) || acuteLiquidityLaneConfirmed(row, policy);
    default:
      throw new Error(`unsupported entry mode: ${policy.entry_mode}`);
  }
}

function currentStress(row) {
  return row.p20 >= options.currentStressP20Threshold;
}

function renewalConfirms(row, episodeHighScore, policy) {
  return (
    row.score >= episodeHighScore + options.renewalScoreDelta ||
    row.p20 >= options.renewalMinP20 ||
    row.fragility >= Math.max(options.renewalMinFragility, policy.fragility_threshold * 2) ||
    row.credit_percentile >= Math.max(options.renewalMinCreditPercentile, policy.credit_percentile_threshold) ||
    row.curve_pressure >= 1 ||
    row.trigger >= Math.max(options.renewalMinTrigger, policy.trigger_threshold + 0.1) ||
    eventBreadthConfirmed(row) ||
    liquidityStressConfirmed(row)
  );
}

function rowBucket(row) {
  if (row.relative_day == null) {
    return "no_scenario";
  }
  if (row.relative_day >= -120 && row.relative_day < -90) return "-120_-90";
  if (row.relative_day >= -90 && row.relative_day < -60) return "-90_-60";
  if (row.relative_day >= -60 && row.relative_day < -30) return "-60_-30";
  if (row.relative_day >= -30 && row.relative_day < -14) return "-30_-14";
  if (row.relative_day >= -14 && row.relative_day < 0) return "-14_0";
  if (row.relative_day >= 0 && row.relative_day < 14) return "0_14";
  if (row.relative_day >= 14 && row.relative_day < 30) return "14_30";
  if (row.relative_day < -120) return "scenario_before_-120";
  return "scenario_after_30";
}

function transitionEvent(row, fromState, toState, reason, policy, extra = {}) {
  return {
    as_of_date: row.as_of_date,
    from_state: fromState,
    to_state: toState,
    reason,
    policy_id: policy.policy_id,
    scenario_id: row.scenario_id ?? "",
    relative_day: row.relative_day ?? "",
    score: round(row.score),
    p20: round(row.p20),
    fragility: round(row.fragility),
    credit_percentile: round(row.credit_percentile),
    curve_pressure: round(row.curve_pressure),
    trigger: round(row.trigger),
    sofr_effr_spread_level: round(row.sofr_effr_spread_level),
    sofr_effr_spread_level_percentile: round(row.sofr_effr_spread_level_percentile),
    sofr_effr_spread_change_20d: round(row.sofr_effr_spread_change_20d),
    sofr_effr_spread_change_20d_percentile: round(row.sofr_effr_spread_change_20d_percentile),
    event_row_count: row.event_row_count,
    event_max_value: round(row.event_max_value),
    ...extra
  };
}

function stateRow(row, state, reason) {
  return {
    ...row,
    lifecycle_state: state,
    lifecycle_reason: reason
  };
}

function simulateLifecycleV3(rows, policy) {
  const selected = [];
  const states = [];
  const transitions = [];
  const sorted = [...rows].sort((left, right) => left.as_of_day - right.as_of_day);
  let state = "normal";
  let activeStartDay = null;
  let activeStartDate = "";
  let episodeHighScore = 0;
  let noConfirmDays = 0;
  let staleUntilDay = null;
  let cooldownUntilDay = null;
  const stateCounts = new Map();

  function setState(row, nextState, reason, extra = {}) {
    if (state !== nextState) {
      transitions.push(transitionEvent(row, state, nextState, reason, policy, extra));
    }
    state = nextState;
    stateCounts.set(nextState, (stateCounts.get(nextState) ?? 0) + 1);
    states.push(stateRow(row, nextState, reason));
  }

  for (const row of sorted) {
    const watch = watchGate(row, policy);
    const prepare = prepareGate(row, policy);

    if (staleUntilDay != null && row.as_of_day > staleUntilDay) {
      staleUntilDay = null;
    }
    if (cooldownUntilDay != null && row.as_of_day > cooldownUntilDay) {
      cooldownUntilDay = null;
      if (state === "cooldown") {
        state = "normal";
      }
    }

    if (currentStress(row)) {
      activeStartDay = null;
      activeStartDate = "";
      episodeHighScore = 0;
      noConfirmDays = 0;
      staleUntilDay = null;
      cooldownUntilDay = row.as_of_day + options.cooldownDays;
      setState(row, "current_stress", "p20_current_stress", {
        cooldown_until_date: dateFromDay(cooldownUntilDay)
      });
      continue;
    }

    if (cooldownUntilDay != null && row.as_of_day <= cooldownUntilDay) {
      setState(row, "cooldown", "cooldown_active", {
        cooldown_until_date: dateFromDay(cooldownUntilDay)
      });
      continue;
    }

    if (staleUntilDay != null && row.as_of_day <= staleUntilDay) {
      setState(row, "stale", "stale_watch_only", {
        stale_until_date: dateFromDay(staleUntilDay)
      });
      continue;
    }

    if (state === "prepare") {
      const duration = row.as_of_day - activeStartDay + 1;
      if (duration > options.maxPrepareDurationDays) {
        staleUntilDay = row.as_of_day + options.staleDays;
        cooldownUntilDay = staleUntilDay + options.cooldownDays;
        const startDate = activeStartDate;
        activeStartDay = null;
        activeStartDate = "";
        episodeHighScore = 0;
        noConfirmDays = 0;
        setState(row, "stale", "max_prepare_duration", {
          active_start_date: startDate,
          active_duration_days: duration,
          stale_until_date: dateFromDay(staleUntilDay),
          cooldown_until_date: dateFromDay(cooldownUntilDay)
        });
        continue;
      }

      if (!prepare) {
        noConfirmDays += 1;
        if (noConfirmDays >= options.exitNoConfirmDays) {
          staleUntilDay = row.as_of_day + options.staleDays;
          cooldownUntilDay = staleUntilDay + options.cooldownDays;
          const startDate = activeStartDate;
          activeStartDay = null;
          activeStartDate = "";
          episodeHighScore = 0;
          noConfirmDays = 0;
          setState(row, "stale", "exit_no_confirmation", {
            active_start_date: startDate,
            active_duration_days: duration,
            stale_until_date: dateFromDay(staleUntilDay),
            cooldown_until_date: dateFromDay(cooldownUntilDay)
          });
          continue;
        }
        setState(row, "prepare", watch ? "prepare_waiting_confirmation" : "prepare_no_gate", {
          active_start_date: activeStartDate,
          active_duration_days: duration,
          no_confirm_days: noConfirmDays
        });
        continue;
      }

      if (duration > options.renewalAfterDays && !renewalConfirms(row, episodeHighScore, policy)) {
        staleUntilDay = row.as_of_day + options.staleDays;
        cooldownUntilDay = staleUntilDay + options.cooldownDays;
        const startDate = activeStartDate;
        activeStartDay = null;
        activeStartDate = "";
        episodeHighScore = 0;
        noConfirmDays = 0;
        setState(row, "stale", "renewal_failed", {
          active_start_date: startDate,
          active_duration_days: duration,
          stale_until_date: dateFromDay(staleUntilDay),
          cooldown_until_date: dateFromDay(cooldownUntilDay)
        });
        continue;
      }

      episodeHighScore = Math.max(episodeHighScore, row.score);
      noConfirmDays = 0;
      selected.push(row);
      setState(row, "prepare", "prepare_renewed", {
        active_start_date: activeStartDate,
        active_duration_days: duration
      });
      continue;
    }

    if (prepare) {
      activeStartDay = row.as_of_day;
      activeStartDate = row.as_of_date;
      episodeHighScore = row.score;
      noConfirmDays = 0;
      selected.push(row);
      setState(row, "prepare", "prepare_entry", {
        active_start_date: activeStartDate,
        active_duration_days: 1
      });
    } else if (watch) {
      setState(row, "watch", "watch_gate");
    } else {
      setState(row, "normal", "no_gate");
    }
  }

  return {
    rows: selected,
    states,
    transitions,
    state_counts: Object.fromEntries([...stateCounts.entries()].sort())
  };
}

function maxOf(rows, selector) {
  return Math.max(...rows.map(selector).filter((value) => Number.isFinite(value)));
}

function clusterNoScenarioRows(rows) {
  const selected = rows
    .filter((row) => !row.scenario_id)
    .sort((left, right) => left.as_of_day - right.as_of_day);
  const clusters = [];
  for (const row of selected) {
    const last = clusters.at(-1);
    if (!last || row.as_of_day - last.end_day > options.episodeGapDays) {
      clusters.push({
        start_day: row.as_of_day,
        end_day: row.as_of_day,
        start_date: row.as_of_date,
        end_date: row.as_of_date,
        rows: [row]
      });
    } else {
      last.end_day = row.as_of_day;
      last.end_date = row.as_of_date;
      last.rows.push(row);
    }
  }
  return clusters.map((cluster) => {
    const rows = cluster.rows;
    return {
      start_date: cluster.start_date,
      end_date: cluster.end_date,
      rows: rows.length,
      duration_days: cluster.end_day - cluster.start_day + 1,
      max_score: round(maxOf(rows, (row) => row.score)),
      max_p20: round(maxOf(rows, (row) => row.p20)),
      max_fragility: round(maxOf(rows, (row) => row.fragility)),
      max_credit_percentile: round(maxOf(rows, (row) => row.credit_percentile)),
      max_curve_pressure: round(maxOf(rows, (row) => row.curve_pressure)),
      max_trigger: round(maxOf(rows, (row) => row.trigger)),
      max_sofr_effr_spread_level: round(maxOf(rows, (row) => row.sofr_effr_spread_level)),
      max_sofr_effr_spread_level_percentile: round(
        maxOf(rows, (row) => row.sofr_effr_spread_level_percentile)
      ),
      max_sofr_effr_spread_change_20d: round(
        maxOf(rows, (row) => row.sofr_effr_spread_change_20d)
      ),
      max_sofr_effr_spread_change_20d_percentile: round(
        maxOf(rows, (row) => row.sofr_effr_spread_change_20d_percentile)
      ),
      max_event_row_count: maxOf(rows, (row) => row.event_row_count),
      max_event_value: round(maxOf(rows, (row) => row.event_max_value)),
      max_macro_proxy: round(maxOf(rows, (row) => row.macro_proxy)),
      max_systemic_proxy: round(maxOf(rows, (row) => row.systemic_proxy)),
      max_banking_proxy: round(maxOf(rows, (row) => row.banking_proxy))
    };
  });
}

function summarizeSelected(rows, scenarioStarts) {
  const bucketCounts = new Map();
  for (const row of rows) {
    const bucket = rowBucket(row);
    bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
  }

  const scenarioHits = [];
  for (const scenario of scenarioStarts.values()) {
    const hits = rows
      .filter((row) => row.scenario_id === scenario.scenario_id && row.relative_day < 0)
      .sort((left, right) => left.as_of_day - right.as_of_day);
    const first = hits.at(0) ?? null;
    const firstActionable = hits.find((row) => row.relative_day <= -options.minLeadDays) ?? null;
    scenarioHits.push({
      scenario_id: scenario.scenario_id,
      family: scenario.family,
      training_role: scenario.training_role,
      protected_window: scenario.protected_window,
      hit: Boolean(first),
      actionable_hit: Boolean(firstActionable),
      first_hit_date: first?.as_of_date ?? "",
      first_hit_lead_days: first ? -first.relative_day : null,
      first_actionable_date: firstActionable?.as_of_date ?? "",
      first_actionable_lead_days: firstActionable ? -firstActionable.relative_day : null
    });
  }

  const noScenario = bucketCounts.get("no_scenario") ?? 0;
  const pre12030 =
    (bucketCounts.get("-120_-90") ?? 0) +
    (bucketCounts.get("-90_-60") ?? 0) +
    (bucketCounts.get("-60_-30") ?? 0);
  const pre0 =
    pre12030 +
    (bucketCounts.get("-30_-14") ?? 0) +
    (bucketCounts.get("-14_0") ?? 0);
  const noScenarioClusters = clusterNoScenarioRows(rows);
  const actionableHits = scenarioHits.filter((row) => row.actionable_hit);
  const mainActionableHits = actionableHits.filter(
    (row) => row.training_role === "mandatory" || row.training_role === "candidate_optional"
  );
  const noScenarioShare = rows.length === 0 ? 0 : noScenario / rows.length;

  return {
    selected_count: rows.length,
    no_scenario_count: noScenario,
    no_scenario_share: round(noScenarioShare),
    pre120_30_count: pre12030,
    pre0_count: pre0,
    actionable_scenario_hit_count: actionableHits.length,
    main_actionable_scenario_hit_count: mainActionableHits.length,
    first_actionable_scenarios: actionableHits.map((row) => row.scenario_id).sort().join("|"),
    no_scenario_episode_count: noScenarioClusters.length,
    longest_no_scenario_episode_days: Math.max(0, ...noScenarioClusters.map((row) => row.duration_days)),
    scenarioHits,
    noScenarioClusters
  };
}

function evaluatePolicy(rows, scenarioStarts, policy) {
  const lifecycle = simulateLifecycleV3(rows, policy);
  const summary = summarizeSelected(lifecycle.rows, scenarioStarts);
  const decision =
    summary.main_actionable_scenario_hit_count >= options.mainScenarioHitGo &&
    summary.no_scenario_share <= options.noScenarioShareGo &&
    summary.longest_no_scenario_episode_days <= options.maxPrepareDurationDays
      ? "lifecycle_v3_candidate_for_review"
      : "lifecycle_v3_no_go";

  return {
    ...policy,
    ...summary,
    decision,
    state_counts: lifecycle.state_counts,
    transitions: lifecycle.transitions,
    scenarioHits: summary.scenarioHits,
    noScenarioClusters: summary.noScenarioClusters
  };
}

function rankEvaluations(evaluations) {
  return [...evaluations].sort((left, right) => {
    const hitDelta = right.main_actionable_scenario_hit_count - left.main_actionable_scenario_hit_count;
    if (hitDelta !== 0) return hitDelta;
    const allHitDelta = right.actionable_scenario_hit_count - left.actionable_scenario_hit_count;
    if (allHitDelta !== 0) return allHitDelta;
    const noiseDelta = left.no_scenario_share - right.no_scenario_share;
    if (noiseDelta !== 0) return noiseDelta;
    const longestDelta = left.longest_no_scenario_episode_days - right.longest_no_scenario_episode_days;
    if (longestDelta !== 0) return longestDelta;
    return left.selected_count - right.selected_count;
  });
}

function entryModeSummary(evaluations) {
  return [...new Set(evaluations.map((row) => row.entry_mode))].sort().map((mode) => {
    const rows = evaluations.filter((row) => row.entry_mode === mode);
    const nonempty = rows.filter((row) => row.selected_count > 0);
    const pass = rows.filter((row) => row.decision === "lifecycle_v3_candidate_for_review");
    const bestHit = rankEvaluations(rows).at(0) ?? null;
    const lowestNoise = [...nonempty].sort((left, right) => {
      const noiseDelta = left.no_scenario_share - right.no_scenario_share;
      if (noiseDelta !== 0) return noiseDelta;
      return right.main_actionable_scenario_hit_count - left.main_actionable_scenario_hit_count;
    }).at(0);
    return {
      entry_mode: mode,
      policy_count: rows.length,
      nonempty_policy_count: nonempty.length,
      pass_count: pass.length,
      best_hit_policy_id: bestHit?.policy_id ?? "",
      best_hit_main_actionable_scenarios: bestHit?.main_actionable_scenario_hit_count ?? "",
      best_hit_actionable_scenarios: bestHit?.actionable_scenario_hit_count ?? "",
      best_hit_no_scenario_share: bestHit?.no_scenario_share ?? "",
      best_hit_longest_no_scenario_episode_days: bestHit?.longest_no_scenario_episode_days ?? "",
      best_hit_selected_count: bestHit?.selected_count ?? "",
      lowest_noise_policy_id: lowestNoise?.policy_id ?? "",
      lowest_noise_main_actionable_scenarios: lowestNoise?.main_actionable_scenario_hit_count ?? "",
      lowest_noise_no_scenario_share: lowestNoise?.no_scenario_share ?? "",
      lowest_noise_selected_count: lowestNoise?.selected_count ?? ""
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

function flattenSummary(row) {
  const { state_counts: stateCounts } = row;
  return {
    policy_id: row.policy_id,
    entry_mode: row.entry_mode,
    prob_threshold: row.prob_threshold,
    fragility_threshold: row.fragility_threshold,
    credit_percentile_threshold: row.credit_percentile_threshold,
    trigger_threshold: row.trigger_threshold,
    liquidity_sofr_change_percentile_threshold: options.liquiditySofrChangePercentileThreshold,
    liquidity_min_score: options.liquidityMinScore,
    liquidity_min_p20: options.liquidityMinP20,
    selected_count: row.selected_count,
    no_scenario_count: row.no_scenario_count,
    no_scenario_share: row.no_scenario_share,
    pre120_30_count: row.pre120_30_count,
    pre0_count: row.pre0_count,
    actionable_scenario_hit_count: row.actionable_scenario_hit_count,
    main_actionable_scenario_hit_count: row.main_actionable_scenario_hit_count,
    first_actionable_scenarios: row.first_actionable_scenarios,
    no_scenario_episode_count: row.no_scenario_episode_count,
    longest_no_scenario_episode_days: row.longest_no_scenario_episode_days,
    decision: row.decision,
    state_normal_count: stateCounts.normal ?? 0,
    state_watch_count: stateCounts.watch ?? 0,
    state_prepare_count: stateCounts.prepare ?? 0,
    state_stale_count: stateCounts.stale ?? 0,
    state_current_stress_count: stateCounts.current_stress ?? 0,
    state_cooldown_count: stateCounts.cooldown ?? 0
  };
}

function summaryColumns() {
  return [
    "policy_id",
    "entry_mode",
    "prob_threshold",
    "fragility_threshold",
    "credit_percentile_threshold",
    "trigger_threshold",
    "liquidity_sofr_change_percentile_threshold",
    "liquidity_min_score",
    "liquidity_min_p20",
    "selected_count",
    "no_scenario_count",
    "no_scenario_share",
    "pre120_30_count",
    "pre0_count",
    "actionable_scenario_hit_count",
    "main_actionable_scenario_hit_count",
    "first_actionable_scenarios",
    "no_scenario_episode_count",
    "longest_no_scenario_episode_days",
    "decision",
    "state_normal_count",
    "state_watch_count",
    "state_prepare_count",
    "state_stale_count",
    "state_current_stress_count",
    "state_cooldown_count"
  ];
}

function episodeColumns() {
  return [
    "start_date",
    "end_date",
    "rows",
    "duration_days",
    "max_score",
    "max_p20",
    "max_fragility",
    "max_credit_percentile",
    "max_curve_pressure",
    "max_trigger",
    "max_sofr_effr_spread_level",
    "max_sofr_effr_spread_level_percentile",
    "max_sofr_effr_spread_change_20d",
    "max_sofr_effr_spread_change_20d_percentile",
    "max_event_row_count",
    "max_event_value",
    "max_macro_proxy",
    "max_systemic_proxy",
    "max_banking_proxy"
  ];
}

function transitionColumns() {
  return [
    "as_of_date",
    "from_state",
    "to_state",
    "reason",
    "policy_id",
    "scenario_id",
    "relative_day",
    "score",
    "p20",
    "fragility",
    "credit_percentile",
    "curve_pressure",
    "trigger",
    "sofr_effr_spread_level",
    "sofr_effr_spread_level_percentile",
    "sofr_effr_spread_change_20d",
    "sofr_effr_spread_change_20d_percentile",
    "event_row_count",
    "event_max_value",
    "active_start_date",
    "active_duration_days",
    "stale_until_date",
    "cooldown_until_date"
  ];
}

async function main() {
  const { rows, scenarioStarts, eventDateCount } = await loadRows();
  const evaluations = policyGrid().map((policy) => evaluatePolicy(rows, scenarioStarts, policy));
  const ranked = rankEvaluations(evaluations);
  const entryModeRows = entryModeSummary(evaluations);
  const topPolicy = ranked.at(0);
  const stem = basename(options.sliceCsv).replace(/\.csv$/i, "");
  await mkdir(options.outputDir, { recursive: true });

  const jsonPath = resolve(options.outputDir, `${stem}-lifecycle-policy-v3-eval.json`);
  const summaryPath = resolve(options.outputDir, `${stem}-lifecycle-policy-v3-summary.csv`);
  const entryModePath = resolve(options.outputDir, `${stem}-lifecycle-policy-v3-entry-mode-summary.csv`);
  const scenarioPath = resolve(options.outputDir, `${stem}-lifecycle-policy-v3-top-scenarios.csv`);
  const fpEpisodePath = resolve(options.outputDir, `${stem}-lifecycle-policy-v3-top-fp-episodes.csv`);
  const transitionPath = resolve(options.outputDir, `${stem}-lifecycle-policy-v3-top-transitions.csv`);

  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        note: "read-only forward-only lifecycle v3 eval; no labels inferred or written",
        slice_csv: options.sliceCsv,
        event_csv: options.eventCsv || null,
        event_date_count: eventDateCount,
        scenario_catalog: options.scenarioCatalog,
        rows: rows.length,
        policy_count: evaluations.length,
        options: {
          horizon_days: options.horizonDays,
          min_lead_days: options.minLeadDays,
          episode_gap_days: options.episodeGapDays,
          cooldown_days: options.cooldownDays,
          stale_days: options.staleDays,
          max_prepare_duration_days: options.maxPrepareDurationDays,
          renewal_after_days: options.renewalAfterDays,
          exit_no_confirm_days: options.exitNoConfirmDays,
          current_stress_p20_threshold: options.currentStressP20Threshold,
          renewal_min_p20: options.renewalMinP20,
          renewal_min_fragility: options.renewalMinFragility,
          renewal_min_credit_percentile: options.renewalMinCreditPercentile,
          renewal_min_trigger: options.renewalMinTrigger,
          renewal_score_delta: options.renewalScoreDelta,
          event_row_count_threshold: options.eventRowCountThreshold,
          event_severity_threshold: options.eventSeverityThreshold,
          liquidity_sofr_change_percentile_threshold:
            options.liquiditySofrChangePercentileThreshold,
          liquidity_min_score: options.liquidityMinScore,
          liquidity_min_p20: options.liquidityMinP20,
          no_scenario_share_go: options.noScenarioShareGo,
          main_scenario_hit_go: options.mainScenarioHitGo,
          prob_thresholds: options.probThresholds,
          fragility_thresholds: options.fragilityThresholds,
          credit_percentile_thresholds: options.creditPercentileThresholds,
          trigger_thresholds: options.triggerThresholds,
          entry_modes: options.entryModes
        },
        top_policy: topPolicy,
        top_20: ranked.slice(0, 20),
        entry_mode_summary: entryModeRows
      },
      null,
      2
    )
  );
  await writeFile(summaryPath, toCsv(ranked.map(flattenSummary), summaryColumns()));
  await writeFile(
    entryModePath,
    toCsv(entryModeRows, [
      "entry_mode",
      "policy_count",
      "nonempty_policy_count",
      "pass_count",
      "best_hit_policy_id",
      "best_hit_main_actionable_scenarios",
      "best_hit_actionable_scenarios",
      "best_hit_no_scenario_share",
      "best_hit_longest_no_scenario_episode_days",
      "best_hit_selected_count",
      "lowest_noise_policy_id",
      "lowest_noise_main_actionable_scenarios",
      "lowest_noise_no_scenario_share",
      "lowest_noise_selected_count"
    ])
  );
  await writeFile(
    scenarioPath,
    toCsv(topPolicy.scenarioHits, [
      "scenario_id",
      "family",
      "training_role",
      "protected_window",
      "hit",
      "actionable_hit",
      "first_hit_date",
      "first_hit_lead_days",
      "first_actionable_date",
      "first_actionable_lead_days"
    ])
  );
  await writeFile(
    fpEpisodePath,
    toCsv(topPolicy.noScenarioClusters.slice(0, 100), episodeColumns())
  );
  await writeFile(
    transitionPath,
    toCsv(topPolicy.transitions.slice(0, 1000), transitionColumns())
  );

  console.log("Formal lifecycle policy v3 evaluation exported.");
  console.log(`  rows        : ${rows.length}`);
  console.log(`  event dates : ${eventDateCount}`);
  console.log(`  policies    : ${evaluations.length}`);
  console.log(`  decision    : ${topPolicy.decision}`);
  console.log(
    `  top policy  : ${topPolicy.policy_id} mode=${topPolicy.entry_mode} selected=${topPolicy.selected_count} main_actionable=${topPolicy.main_actionable_scenario_hit_count} no_scenario_share=${topPolicy.no_scenario_share} longest_fp=${topPolicy.longest_no_scenario_episode_days}`
  );
  console.log(`  json        : ${jsonPath}`);
  console.log(`  summary     : ${summaryPath}`);
  console.log(`  entry modes : ${entryModePath}`);
  console.log(`  scenarios   : ${scenarioPath}`);
  console.log(`  fp episodes : ${fpEpisodePath}`);
  console.log(`  transitions : ${transitionPath}`);
}

main().catch((error) => {
  console.error(`Formal lifecycle policy v3 evaluation failed: ${error?.message ?? error}`);
  process.exit(1);
});
