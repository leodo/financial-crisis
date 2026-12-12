#!/usr/bin/env node
// Offline rule action policy evaluator. It reads a formal probability slice and
// tests simple prepare-policy gates using only scored probabilities and raw
// feature values embedded in contribution JSON. It is an audit tool, not a
// runtime policy and not a label generator.

import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";

const DEFAULT_OUTPUT_DIR = "artifacts/research/rule-action-policy";
const DEFAULT_SCENARIO_CATALOG = "config/research_crisis_scenarios.us.json";
const DEFAULT_PROB_THRESHOLDS = [0.03, 0.05, 0.08, 0.1, 0.12, 0.14];
const DEFAULT_FRAGILITY_THRESHOLDS = [0.005, 0.01, 0.02, 0.05, 0.1, 0.15];
const DEFAULT_CREDIT_PERCENTILE_THRESHOLDS = [40, 50, 60, 70, 80];
const DEFAULT_TRIGGER_THRESHOLDS = [0.15, 0.25, 0.35, 0.45];
const DEFAULT_ENTRY_MODES = [
  "broad",
  "hard_trigger",
  "fragility_confirmed",
  "macro_or_banking_confirmed",
  "credit_and_trigger",
  "fragility_and_trigger"
];
const MAX_FALSE_POSITIVE_SHARE_FOR_GO = 0.5;
const DEFAULT_EPISODE_GAP_DAYS = 3;
const DEFAULT_COOLDOWN_DAYS = 90;
const DEFAULT_MAX_NO_SCENARIO_EPISODE_DAYS = 60;
const DEFAULT_CURRENT_STRESS_P20_THRESHOLD = 0.12;
const DEFAULT_LIFECYCLE_V2_RENEWAL_AFTER_DAYS = 30;
const DEFAULT_LIFECYCLE_V2_STALE_DAYS = 30;
const DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_SCORE = 0.08;
const DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_FRAGILITY = 0.05;
const DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_CREDIT_PERCENTILE = 70;
const DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_TRIGGER = 0.45;

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    sliceCsv: "",
    scenarioCatalog: DEFAULT_SCENARIO_CATALOG,
    outputDir: DEFAULT_OUTPUT_DIR,
    horizonDays: 60,
    probThresholds: DEFAULT_PROB_THRESHOLDS,
    fragilityThresholds: DEFAULT_FRAGILITY_THRESHOLDS,
    creditPercentileThresholds: DEFAULT_CREDIT_PERCENTILE_THRESHOLDS,
    triggerThresholds: DEFAULT_TRIGGER_THRESHOLDS,
    entryModes: DEFAULT_ENTRY_MODES,
    minLeadDays: 30,
    episodeGapDays: DEFAULT_EPISODE_GAP_DAYS,
    cooldownDays: DEFAULT_COOLDOWN_DAYS,
    maxNoScenarioEpisodeDays: DEFAULT_MAX_NO_SCENARIO_EPISODE_DAYS,
    currentStressP20Threshold: DEFAULT_CURRENT_STRESS_P20_THRESHOLD,
    lifecycleV2RenewalAfterDays: DEFAULT_LIFECYCLE_V2_RENEWAL_AFTER_DAYS,
    lifecycleV2StaleDays: DEFAULT_LIFECYCLE_V2_STALE_DAYS,
    lifecycleV2RenewalMinScore: DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_SCORE,
    lifecycleV2RenewalMinFragility: DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_FRAGILITY,
    lifecycleV2RenewalMinCreditPercentile: DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_CREDIT_PERCENTILE,
    lifecycleV2RenewalMinTrigger: DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_TRIGGER,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--slice-csv") {
      parsed.sliceCsv = requireValue(args, ++index, arg);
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
    } else if (arg === "--max-no-scenario-episode-days") {
      parsed.maxNoScenarioEpisodeDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--current-stress-p20-threshold") {
      parsed.currentStressP20Threshold = Number(requireValue(args, ++index, arg));
    } else if (arg === "--lifecycle-v2-renewal-after-days") {
      parsed.lifecycleV2RenewalAfterDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--lifecycle-v2-stale-days") {
      parsed.lifecycleV2StaleDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--lifecycle-v2-renewal-min-score") {
      parsed.lifecycleV2RenewalMinScore = Number(requireValue(args, ++index, arg));
    } else if (arg === "--lifecycle-v2-renewal-min-fragility") {
      parsed.lifecycleV2RenewalMinFragility = Number(requireValue(args, ++index, arg));
    } else if (arg === "--lifecycle-v2-renewal-min-credit-percentile") {
      parsed.lifecycleV2RenewalMinCreditPercentile = Number(requireValue(args, ++index, arg));
    } else if (arg === "--lifecycle-v2-renewal-min-trigger") {
      parsed.lifecycleV2RenewalMinTrigger = Number(requireValue(args, ++index, arg));
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown rule action policy eval option: ${arg}`);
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
  if (!Number.isFinite(parsed.episodeGapDays)) {
    throw new Error("--episode-gap-days must be numeric");
  }
  if (!Number.isFinite(parsed.cooldownDays)) {
    throw new Error("--cooldown-days must be numeric");
  }
  if (!Number.isFinite(parsed.maxNoScenarioEpisodeDays)) {
    throw new Error("--max-no-scenario-episode-days must be numeric");
  }
  if (!Number.isFinite(parsed.currentStressP20Threshold)) {
    throw new Error("--current-stress-p20-threshold must be numeric");
  }
  if (parsed.entryModes.length === 0) {
    throw new Error("--entry-modes must include at least one mode");
  }
  for (const mode of parsed.entryModes) {
    if (!DEFAULT_ENTRY_MODES.includes(mode)) {
      throw new Error(`unknown entry mode '${mode}', expected one of ${DEFAULT_ENTRY_MODES.join(",")}`);
    }
  }
  if (!Number.isFinite(parsed.lifecycleV2RenewalAfterDays)) {
    throw new Error("--lifecycle-v2-renewal-after-days must be numeric");
  }
  if (!Number.isFinite(parsed.lifecycleV2StaleDays)) {
    throw new Error("--lifecycle-v2-stale-days must be numeric");
  }
  if (!Number.isFinite(parsed.lifecycleV2RenewalMinScore)) {
    throw new Error("--lifecycle-v2-renewal-min-score must be numeric");
  }
  if (!Number.isFinite(parsed.lifecycleV2RenewalMinFragility)) {
    throw new Error("--lifecycle-v2-renewal-min-fragility must be numeric");
  }
  if (!Number.isFinite(parsed.lifecycleV2RenewalMinCreditPercentile)) {
    throw new Error("--lifecycle-v2-renewal-min-credit-percentile must be numeric");
  }
  if (!Number.isFinite(parsed.lifecycleV2RenewalMinTrigger)) {
    throw new Error("--lifecycle-v2-renewal-min-trigger must be numeric");
  }

  parsed.root = resolve(parsed.root);
  parsed.sliceCsv = resolve(parsed.root, parsed.sliceCsv);
  parsed.scenarioCatalog = resolve(parsed.root, parsed.scenarioCatalog);
  parsed.outputDir = resolve(parsed.root, parsed.outputDir);
  return parsed;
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
  console.log(`Usage: node scripts/formal-rule-action-policy-eval.mjs --slice-csv PATH [options]

Evaluates offline prepare policy candidates from a formal probability slice.
The slice must contain final_p_<horizon>d and contributions_<horizon>d_json.

Options:
  --horizon-days N                    Probability horizon, default 60
  --prob-thresholds LIST              final_p threshold grid
  --fragility-thresholds LIST         macro/systemic/banking proxy threshold grid
  --credit-percentile-thresholds LIST credit stress percentile threshold grid
  --trigger-thresholds LIST           trigger_score threshold grid
  --entry-modes LIST                  entry quality modes, default ${DEFAULT_ENTRY_MODES.join(",")}
  --min-lead-days N                   scenario hit lead-time target, default 30
  --episode-gap-days N                max gap to merge selected rows, default ${DEFAULT_EPISODE_GAP_DAYS}
  --cooldown-days N                   catalog post-crisis cooldown window, default ${DEFAULT_COOLDOWN_DAYS}
  --max-no-scenario-episode-days N    suppress longer no-scenario episodes, default ${DEFAULT_MAX_NO_SCENARIO_EPISODE_DAYS}
  --current-stress-p20-threshold N     online prepare stop threshold, default ${DEFAULT_CURRENT_STRESS_P20_THRESHOLD}
  --lifecycle-v2-renewal-after-days N  prepare needs renewal confirmation after N days, default ${DEFAULT_LIFECYCLE_V2_RENEWAL_AFTER_DAYS}
  --lifecycle-v2-stale-days N          stale/watch-only suppression window after failed renewal, default ${DEFAULT_LIFECYCLE_V2_STALE_DAYS}
  --lifecycle-v2-renewal-min-score N   renewal score floor, default ${DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_SCORE}
  --lifecycle-v2-renewal-min-fragility N renewal fragility floor, default ${DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_FRAGILITY}
  --lifecycle-v2-renewal-min-credit-percentile N renewal credit percentile floor, default ${DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_CREDIT_PERCENTILE}
  --lifecycle-v2-renewal-min-trigger N renewal trigger floor, default ${DEFAULT_LIFECYCLE_V2_RENEWAL_MIN_TRIGGER}
  --scenario-catalog P                Scenario catalog, default ${DEFAULT_SCENARIO_CATALOG}
  --output-dir DIR                    Output directory, default ${DEFAULT_OUTPUT_DIR}
  --root DIR                          Repository root, default current directory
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
  const [year, month, day] = dateText.split("-").map(Number);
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

function maxFeature(features, names) {
  return Math.max(...names.map((name) => feature(features, name, 0)));
}

function derivePolicyInputs(fields, indexes, scenarioStarts) {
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
    macro_proxy: feature(contributions, "family_proxy__macro_fiscal_fragility", 0),
    systemic_proxy: feature(contributions, "family_proxy__systemic_credit", 0),
    banking_proxy: feature(contributions, "family_proxy__banking_fragility", 0)
  };
}

async function loadRows() {
  const scenarioStarts = await loadScenarios(options.scenarioCatalog);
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
    const fields = parseCsvLine(line);
    const row = derivePolicyInputs(fields, indexes, scenarioStarts);
    if (Number.isFinite(row.score)) {
      rows.push(row);
    }
  }
  return { rows, scenarioStarts };
}

function policySelects(row, policy) {
  if (row.score < policy.prob_threshold) {
    return false;
  }
  const fragileEnough =
    row.fragility >= policy.fragility_threshold ||
    row.credit_percentile >= policy.credit_percentile_threshold ||
    row.curve_pressure >= 1;
  if (!fragileEnough) {
    return false;
  }
  return entryModeConfirms(row, policy);
}

function entryModeConfirms(row, policy) {
  const triggerConfirms = row.trigger >= policy.trigger_threshold;
  const hardTriggerConfirms = row.trigger >= Math.max(0.65, policy.trigger_threshold);
  const creditConfirms = row.credit_percentile >= policy.credit_percentile_threshold;
  const fragilityConfirms = row.fragility >= policy.fragility_threshold;
  const strongFragilityConfirms =
    row.fragility >= Math.max(0.05, policy.fragility_threshold * 2);
  const macroOrBankingConfirms =
    row.macro_proxy >= Math.max(0.05, policy.fragility_threshold) ||
    row.systemic_proxy >= Math.max(0.05, policy.fragility_threshold) ||
    row.banking_proxy >= Math.max(0.05, policy.fragility_threshold);

  switch (policy.entry_mode) {
    case "broad":
      return triggerConfirms || creditConfirms;
    case "hard_trigger":
      return hardTriggerConfirms || (creditConfirms && row.score >= Math.max(0.08, policy.prob_threshold));
    case "fragility_confirmed":
      return strongFragilityConfirms || row.curve_pressure >= 1;
    case "macro_or_banking_confirmed":
      return macroOrBankingConfirms || row.curve_pressure >= 1;
    case "credit_and_trigger":
      return creditConfirms && triggerConfirms;
    case "fragility_and_trigger":
      return strongFragilityConfirms && triggerConfirms;
    default:
      throw new Error(`unsupported entry mode: ${policy.entry_mode}`);
  }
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

function clusterNoScenarioRows(rows) {
  const selected = rows
    .filter((row) => !row.scenario_id)
    .sort((left, right) => left.as_of_day - right.as_of_day);
  const clusters = [];
  for (const row of selected) {
    const day = row.as_of_day;
    const last = clusters.at(-1);
    if (!last || day - last.end_day > options.episodeGapDays) {
      clusters.push({
        start_day: day,
        end_day: day,
        start_date: row.as_of_date,
        end_date: row.as_of_date,
        episode_rows: [row]
      });
    } else {
      last.end_day = day;
      last.end_date = row.as_of_date;
      last.episode_rows.push(row);
    }
  }
  return clusters.map((cluster) => summarizeNoScenarioCluster(cluster));
}

function maxOf(rows, selector) {
  return Math.max(...rows.map(selector).filter((value) => Number.isFinite(value)));
}

function summarizeNoScenarioCluster(cluster) {
  const rows = cluster.episode_rows;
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
    max_macro_proxy: round(maxOf(rows, (row) => row.macro_proxy)),
    max_systemic_proxy: round(maxOf(rows, (row) => row.systemic_proxy)),
    max_banking_proxy: round(maxOf(rows, (row) => row.banking_proxy))
  };
}

function catalogContext(row, scenarioStarts) {
  if (row.scenario_id) {
    if (row.relative_day == null) {
      return "primary_unknown";
    }
    if (row.relative_day < 0) {
      return "primary_pre_crisis";
    }
    if (row.relative_day <= 30) {
      return "primary_current_stress";
    }
    return "primary_after_30";
  }

  const matches = [...scenarioStarts.values()].filter(
    (scenario) =>
      row.as_of_day >= scenario.pre_warning_start_day &&
      row.as_of_day <= scenario.crisis_end_day + options.cooldownDays
  );
  if (matches.length === 0) {
    return "outside_catalog";
  }
  matches.sort(
    (left, right) =>
      Math.abs(row.as_of_day - left.crisis_start_day) -
      Math.abs(row.as_of_day - right.crisis_start_day)
  );
  const nearest = matches[0];
  if (row.as_of_day < nearest.crisis_start_day) {
    return "catalog_prewarning_gap";
  }
  if (row.as_of_day <= nearest.crisis_end_day) {
    return "catalog_current_stress";
  }
  return "catalog_cooldown";
}

function clusterRows(rows, predicate = () => true) {
  const selected = rows
    .filter(predicate)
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
        rows: [row],
        max_score: row.score
      });
    } else {
      last.end_day = row.as_of_day;
      last.end_date = row.as_of_date;
      last.rows.push(row);
      last.max_score = Math.max(last.max_score, row.score);
    }
  }
  return clusters.map((cluster) => ({
    ...cluster,
    row_count: cluster.rows.length,
    duration_days: cluster.end_day - cluster.start_day + 1,
    max_score: round(cluster.max_score)
  }));
}

function applySuppressions(selected, scenarioStarts) {
  const rowsWithContext = selected.map((row) => ({
    ...row,
    catalog_context: catalogContext(row, scenarioStarts)
  }));
  const longOutsideNoScenarioDays = new Set();
  for (const cluster of clusterRows(
    rowsWithContext,
    (row) => !row.scenario_id && row.catalog_context === "outside_catalog"
  )) {
    if (cluster.duration_days > options.maxNoScenarioEpisodeDays) {
      for (const row of cluster.rows) {
        longOutsideNoScenarioDays.add(row.as_of_day);
      }
    }
  }

  let suppressed_current_or_cooldown = 0;
  let suppressed_long_no_scenario = 0;
  const kept = [];
  for (const row of rowsWithContext) {
    if (
      row.catalog_context === "primary_current_stress" ||
      row.catalog_context === "primary_after_30" ||
      row.catalog_context === "catalog_current_stress" ||
      row.catalog_context === "catalog_cooldown"
    ) {
      suppressed_current_or_cooldown += 1;
      continue;
    }
    if (!row.scenario_id && longOutsideNoScenarioDays.has(row.as_of_day)) {
      suppressed_long_no_scenario += 1;
      continue;
    }
    kept.push(row);
  }
  return {
    rows: kept,
    suppressed_current_or_cooldown,
    suppressed_long_no_scenario,
    suppressed_count: rowsWithContext.length - kept.length
  };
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
  const pre60 =
    (bucketCounts.get("-120_-90") ?? 0) +
    (bucketCounts.get("-90_-60") ?? 0) +
    (bucketCounts.get("-60_-30") ?? 0);
  const pre30 =
    (bucketCounts.get("-120_-90") ?? 0) +
    (bucketCounts.get("-90_-60") ?? 0) +
    (bucketCounts.get("-60_-30") ?? 0) +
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
    pre120_30_count: pre60,
    pre0_count: pre30,
    actionable_scenario_hit_count: actionableHits.length,
    main_actionable_scenario_hit_count: mainActionableHits.length,
    first_actionable_scenarios: actionableHits.map((row) => row.scenario_id).sort().join("|"),
    no_scenario_episode_count: noScenarioClusters.length,
    longest_no_scenario_episode_days: Math.max(0, ...noScenarioClusters.map((row) => row.duration_days)),
    scenarioHits,
    noScenarioClusters
  };
}

function simulateOnlinePolicy(rows, policy) {
  const selected = [];
  const sorted = [...rows].sort((left, right) => left.as_of_day - right.as_of_day);
  let active = false;
  let activeStartDay = null;
  let activeStartDate = "";
  let lastGateDay = null;
  let cooldownUntilDay = null;
  let suppressedCooldown = 0;
  let suppressedCurrentStress = 0;
  let suppressedMaxDuration = 0;
  const suppressionEvents = [];

  for (const row of sorted) {
    const gate = policySelects(row, policy);
    const currentStress = row.p20 >= options.currentStressP20Threshold;

    if (active && lastGateDay != null && row.as_of_day - lastGateDay > options.episodeGapDays) {
      active = false;
      activeStartDay = null;
      activeStartDate = "";
      lastGateDay = null;
    }

    if (!gate) {
      continue;
    }

    if (cooldownUntilDay != null && row.as_of_day <= cooldownUntilDay) {
      suppressedCooldown += 1;
      suppressionEvents.push(onlineSuppressionEvent(row, "cooldown", {
        cooldown_until_date: dateFromDay(cooldownUntilDay)
      }));
      continue;
    }

    if (currentStress) {
      active = false;
      activeStartDay = null;
      activeStartDate = "";
      lastGateDay = null;
      cooldownUntilDay = row.as_of_day + options.cooldownDays;
      suppressedCurrentStress += 1;
      suppressionEvents.push(onlineSuppressionEvent(row, "current_stress", {
        cooldown_until_date: dateFromDay(cooldownUntilDay),
        current_stress_p20_threshold: options.currentStressP20Threshold
      }));
      continue;
    }

    if (!active) {
      active = true;
      activeStartDay = row.as_of_day;
      activeStartDate = row.as_of_date;
    }

    const duration = row.as_of_day - activeStartDay + 1;
    if (duration > options.maxNoScenarioEpisodeDays) {
      active = false;
      activeStartDay = null;
      const suppressedActiveStartDate = activeStartDate;
      activeStartDate = "";
      lastGateDay = null;
      cooldownUntilDay = row.as_of_day + options.cooldownDays;
      suppressedMaxDuration += 1;
      suppressionEvents.push(onlineSuppressionEvent(row, "max_duration", {
        active_start_date: suppressedActiveStartDate,
        active_duration_days: duration,
        cooldown_until_date: dateFromDay(cooldownUntilDay)
      }));
      continue;
    }

    lastGateDay = row.as_of_day;
    selected.push(row);
  }

  return {
    rows: selected,
    online_suppressed_count: suppressedCooldown + suppressedCurrentStress + suppressedMaxDuration,
    online_suppressed_cooldown: suppressedCooldown,
    online_suppressed_current_stress: suppressedCurrentStress,
    online_suppressed_max_duration: suppressedMaxDuration,
    onlineSuppressionEvents: suppressionEvents
  };
}

function simulateLifecycleV2Policy(rows, policy) {
  const selected = [];
  const sorted = [...rows].sort((left, right) => left.as_of_day - right.as_of_day);
  let active = false;
  let activeStartDay = null;
  let activeStartDate = "";
  let lastGateDay = null;
  let staleUntilDay = null;
  let cooldownUntilDay = null;
  let suppressedCooldown = 0;
  let suppressedCurrentStress = 0;
  let suppressedMaxDuration = 0;
  let suppressedStale = 0;
  let suppressedRenewal = 0;
  const suppressionEvents = [];

  for (const row of sorted) {
    const gate = policySelects(row, policy);
    const currentStress = row.p20 >= options.currentStressP20Threshold;

    if (active && lastGateDay != null && row.as_of_day - lastGateDay > options.episodeGapDays) {
      active = false;
      activeStartDay = null;
      activeStartDate = "";
      lastGateDay = null;
      staleUntilDay = row.as_of_day + options.lifecycleV2StaleDays;
      cooldownUntilDay = staleUntilDay + options.cooldownDays;
    }

    if (!gate) {
      continue;
    }

    if (staleUntilDay != null && row.as_of_day <= staleUntilDay) {
      suppressedStale += 1;
      suppressionEvents.push(onlineSuppressionEvent(row, "lifecycle_v2_stale_watch_only", {
        stale_until_date: dateFromDay(staleUntilDay)
      }));
      continue;
    }
    if (staleUntilDay != null && row.as_of_day > staleUntilDay) {
      staleUntilDay = null;
    }

    if (cooldownUntilDay != null && row.as_of_day <= cooldownUntilDay) {
      suppressedCooldown += 1;
      suppressionEvents.push(onlineSuppressionEvent(row, "lifecycle_v2_cooldown", {
        cooldown_until_date: dateFromDay(cooldownUntilDay)
      }));
      continue;
    }

    if (currentStress) {
      active = false;
      activeStartDay = null;
      activeStartDate = "";
      lastGateDay = null;
      staleUntilDay = null;
      cooldownUntilDay = row.as_of_day + options.cooldownDays;
      suppressedCurrentStress += 1;
      suppressionEvents.push(onlineSuppressionEvent(row, "lifecycle_v2_current_stress", {
        cooldown_until_date: dateFromDay(cooldownUntilDay),
        current_stress_p20_threshold: options.currentStressP20Threshold
      }));
      continue;
    }

    if (!active) {
      active = true;
      activeStartDay = row.as_of_day;
      activeStartDate = row.as_of_date;
    }

    const duration = row.as_of_day - activeStartDay + 1;
    if (duration > options.maxNoScenarioEpisodeDays) {
      active = false;
      activeStartDay = null;
      const suppressedActiveStartDate = activeStartDate;
      activeStartDate = "";
      lastGateDay = null;
      staleUntilDay = null;
      cooldownUntilDay = row.as_of_day + options.cooldownDays;
      suppressedMaxDuration += 1;
      suppressionEvents.push(onlineSuppressionEvent(row, "lifecycle_v2_max_duration", {
        active_start_date: suppressedActiveStartDate,
        active_duration_days: duration,
        cooldown_until_date: dateFromDay(cooldownUntilDay)
      }));
      continue;
    }

    if (
      duration > options.lifecycleV2RenewalAfterDays &&
      !lifecycleV2RenewalConfirms(row, policy)
    ) {
      active = false;
      activeStartDay = null;
      const suppressedActiveStartDate = activeStartDate;
      activeStartDate = "";
      lastGateDay = null;
      staleUntilDay = row.as_of_day + options.lifecycleV2StaleDays;
      cooldownUntilDay = staleUntilDay + options.cooldownDays;
      suppressedRenewal += 1;
      suppressionEvents.push(onlineSuppressionEvent(row, "lifecycle_v2_no_renewal", {
        active_start_date: suppressedActiveStartDate,
        active_duration_days: duration,
        stale_until_date: dateFromDay(staleUntilDay),
        cooldown_until_date: dateFromDay(cooldownUntilDay)
      }));
      continue;
    }

    lastGateDay = row.as_of_day;
    selected.push(row);
  }

  return {
    rows: selected,
    lifecycle_v2_suppressed_count:
      suppressedCooldown +
      suppressedCurrentStress +
      suppressedMaxDuration +
      suppressedStale +
      suppressedRenewal,
    lifecycle_v2_suppressed_cooldown: suppressedCooldown,
    lifecycle_v2_suppressed_current_stress: suppressedCurrentStress,
    lifecycle_v2_suppressed_max_duration: suppressedMaxDuration,
    lifecycle_v2_suppressed_stale: suppressedStale,
    lifecycle_v2_suppressed_no_renewal: suppressedRenewal,
    lifecycleV2SuppressionEvents: suppressionEvents
  };
}

function lifecycleV2RenewalConfirms(row, policy) {
  const scoreFloor = Math.max(options.lifecycleV2RenewalMinScore, policy.prob_threshold * 2);
  const fragilityFloor = Math.max(
    options.lifecycleV2RenewalMinFragility,
    policy.fragility_threshold * 2
  );
  const creditFloor = Math.max(
    options.lifecycleV2RenewalMinCreditPercentile,
    policy.credit_percentile_threshold + 20
  );
  const triggerFloor = Math.max(
    options.lifecycleV2RenewalMinTrigger,
    policy.trigger_threshold + 0.1
  );
  return (
    row.score >= scoreFloor ||
    row.fragility >= fragilityFloor ||
    row.credit_percentile >= creditFloor ||
    row.curve_pressure >= 1 ||
    (row.trigger >= triggerFloor && row.score >= Math.max(0.05, policy.prob_threshold * 1.5))
  );
}

function onlineSuppressionEvent(row, reason, extra = {}) {
  return {
    as_of_date: row.as_of_date,
    reason,
    scenario_id: row.scenario_id ?? "",
    relative_day: row.relative_day ?? "",
    score: round(row.score),
    p20: round(row.p20),
    fragility: round(row.fragility),
    credit_percentile: round(row.credit_percentile),
    curve_pressure: round(row.curve_pressure),
    trigger: round(row.trigger),
    macro_proxy: round(row.macro_proxy),
    systemic_proxy: round(row.systemic_proxy),
    banking_proxy: round(row.banking_proxy),
    ...extra
  };
}

function evaluatePolicy(rows, scenarioStarts, policy) {
  const selected = rows.filter((row) => policySelects(row, policy));
  const base = summarizeSelected(selected, scenarioStarts);
  const suppression = applySuppressions(selected, scenarioStarts);
  const post = summarizeSelected(suppression.rows, scenarioStarts);
  const online = simulateOnlinePolicy(rows, policy);
  const onlineSummary = summarizeSelected(online.rows, scenarioStarts);
  const lifecycleV2 = simulateLifecycleV2Policy(rows, policy);
  const lifecycleV2Summary = summarizeSelected(lifecycleV2.rows, scenarioStarts);
  const falsePositiveShare = lifecycleV2Summary.no_scenario_share ?? 0;
  const decision =
    lifecycleV2Summary.actionable_scenario_hit_count >= 4 &&
    falsePositiveShare <= MAX_FALSE_POSITIVE_SHARE_FOR_GO
      ? "rule_policy_candidate_for_review"
      : "rule_policy_no_go";

  return {
    ...policy,
    ...base,
    post_suppression_selected_count: post.selected_count,
    post_suppression_no_scenario_count: post.no_scenario_count,
    post_suppression_no_scenario_share: post.no_scenario_share,
    post_suppression_pre120_30_count: post.pre120_30_count,
    post_suppression_pre0_count: post.pre0_count,
    post_suppression_actionable_scenario_hit_count: post.actionable_scenario_hit_count,
    post_suppression_main_actionable_scenario_hit_count: post.main_actionable_scenario_hit_count,
    post_suppression_first_actionable_scenarios: post.first_actionable_scenarios,
    post_suppression_no_scenario_episode_count: post.no_scenario_episode_count,
    post_suppression_longest_no_scenario_episode_days: post.longest_no_scenario_episode_days,
    suppressed_count: suppression.suppressed_count,
    suppressed_current_or_cooldown: suppression.suppressed_current_or_cooldown,
    suppressed_long_no_scenario: suppression.suppressed_long_no_scenario,
    online_selected_count: onlineSummary.selected_count,
    online_no_scenario_count: onlineSummary.no_scenario_count,
    online_no_scenario_share: onlineSummary.no_scenario_share,
    online_pre120_30_count: onlineSummary.pre120_30_count,
    online_pre0_count: onlineSummary.pre0_count,
    online_actionable_scenario_hit_count: onlineSummary.actionable_scenario_hit_count,
    online_main_actionable_scenario_hit_count: onlineSummary.main_actionable_scenario_hit_count,
    online_first_actionable_scenarios: onlineSummary.first_actionable_scenarios,
    online_no_scenario_episode_count: onlineSummary.no_scenario_episode_count,
    online_longest_no_scenario_episode_days: onlineSummary.longest_no_scenario_episode_days,
    online_suppressed_count: online.online_suppressed_count,
    online_suppressed_cooldown: online.online_suppressed_cooldown,
    online_suppressed_current_stress: online.online_suppressed_current_stress,
    online_suppressed_max_duration: online.online_suppressed_max_duration,
    lifecycle_v2_selected_count: lifecycleV2Summary.selected_count,
    lifecycle_v2_no_scenario_count: lifecycleV2Summary.no_scenario_count,
    lifecycle_v2_no_scenario_share: lifecycleV2Summary.no_scenario_share,
    lifecycle_v2_pre120_30_count: lifecycleV2Summary.pre120_30_count,
    lifecycle_v2_pre0_count: lifecycleV2Summary.pre0_count,
    lifecycle_v2_actionable_scenario_hit_count: lifecycleV2Summary.actionable_scenario_hit_count,
    lifecycle_v2_main_actionable_scenario_hit_count:
      lifecycleV2Summary.main_actionable_scenario_hit_count,
    lifecycle_v2_first_actionable_scenarios: lifecycleV2Summary.first_actionable_scenarios,
    lifecycle_v2_no_scenario_episode_count: lifecycleV2Summary.no_scenario_episode_count,
    lifecycle_v2_longest_no_scenario_episode_days:
      lifecycleV2Summary.longest_no_scenario_episode_days,
    lifecycle_v2_suppressed_count: lifecycleV2.lifecycle_v2_suppressed_count,
    lifecycle_v2_suppressed_cooldown: lifecycleV2.lifecycle_v2_suppressed_cooldown,
    lifecycle_v2_suppressed_current_stress:
      lifecycleV2.lifecycle_v2_suppressed_current_stress,
    lifecycle_v2_suppressed_max_duration: lifecycleV2.lifecycle_v2_suppressed_max_duration,
    lifecycle_v2_suppressed_stale: lifecycleV2.lifecycle_v2_suppressed_stale,
    lifecycle_v2_suppressed_no_renewal: lifecycleV2.lifecycle_v2_suppressed_no_renewal,
    decision,
    scenarioHits: lifecycleV2Summary.scenarioHits,
    onlineScenarioHits: onlineSummary.scenarioHits,
    lifecycleV2ScenarioHits: lifecycleV2Summary.scenarioHits,
    noScenarioClusters: onlineSummary.noScenarioClusters,
    rawNoScenarioClusters: base.noScenarioClusters,
    postSuppressionNoScenarioClusters: post.noScenarioClusters,
    onlineNoScenarioClusters: onlineSummary.noScenarioClusters,
    lifecycleV2NoScenarioClusters: lifecycleV2Summary.noScenarioClusters,
    onlineSuppressionEvents: online.onlineSuppressionEvents,
    lifecycleV2SuppressionEvents: lifecycleV2.lifecycleV2SuppressionEvents
  };
}

function policyGrid() {
  const policies = [];
  for (const prob of options.probThresholds) {
    for (const fragility of options.fragilityThresholds) {
      for (const credit of options.creditPercentileThresholds) {
        for (const trigger of options.triggerThresholds) {
          for (const entryMode of options.entryModes) {
            policies.push({
              policy_id: `p${prob}_f${fragility}_c${credit}_t${trigger}_${entryMode}`.replaceAll(
                ".",
                "p"
              ),
              entry_mode: entryMode,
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

function rankEvaluations(evaluations) {
  return [...evaluations].sort((left, right) => {
    const hitDelta =
      right.lifecycle_v2_actionable_scenario_hit_count -
      left.lifecycle_v2_actionable_scenario_hit_count;
    if (hitDelta !== 0) return hitDelta;
    const mainDelta =
      right.lifecycle_v2_main_actionable_scenario_hit_count -
      left.lifecycle_v2_main_actionable_scenario_hit_count;
    if (mainDelta !== 0) return mainDelta;
    const fpDelta = left.lifecycle_v2_no_scenario_share - right.lifecycle_v2_no_scenario_share;
    if (Math.abs(fpDelta) > 0.000001) return fpDelta;
    return left.lifecycle_v2_selected_count - right.lifecycle_v2_selected_count;
  });
}

function entryModeSummary(evaluations) {
  const modes = [...new Set(evaluations.map((row) => row.entry_mode))].sort();
  return modes.map((mode) => {
    const rows = evaluations.filter((row) => row.entry_mode === mode);
    const nonempty = rows.filter((row) => row.lifecycle_v2_selected_count > 0);
    const pass = rows.filter(
      (row) =>
        row.lifecycle_v2_actionable_scenario_hit_count >= 4 &&
        row.lifecycle_v2_no_scenario_share <= 0.6
    );
    const bestHit = rankEvaluations(rows).at(0) ?? null;
    const lowestNoise = [...nonempty]
      .sort((left, right) => {
        const fpDelta = left.lifecycle_v2_no_scenario_share - right.lifecycle_v2_no_scenario_share;
        if (Math.abs(fpDelta) > 0.000001) return fpDelta;
        return (
          right.lifecycle_v2_actionable_scenario_hit_count -
          left.lifecycle_v2_actionable_scenario_hit_count
        );
      })
      .at(0) ?? null;
    const bestHitAtLeast4LowestNoise = [...nonempty]
      .filter((row) => row.lifecycle_v2_actionable_scenario_hit_count >= 4)
      .sort((left, right) => {
        const fpDelta = left.lifecycle_v2_no_scenario_share - right.lifecycle_v2_no_scenario_share;
        if (Math.abs(fpDelta) > 0.000001) return fpDelta;
        return (
          right.lifecycle_v2_actionable_scenario_hit_count -
          left.lifecycle_v2_actionable_scenario_hit_count
        );
      })
      .at(0) ?? null;

    return {
      entry_mode: mode,
      policy_count: rows.length,
      nonempty_policy_count: nonempty.length,
      pass_hit4_share60_count: pass.length,
      best_hit_policy_id: bestHit?.policy_id ?? "",
      best_hit_actionable_scenarios: bestHit?.lifecycle_v2_actionable_scenario_hit_count ?? "",
      best_hit_main_actionable_scenarios:
        bestHit?.lifecycle_v2_main_actionable_scenario_hit_count ?? "",
      best_hit_no_scenario_share: bestHit?.lifecycle_v2_no_scenario_share ?? "",
      best_hit_selected_count: bestHit?.lifecycle_v2_selected_count ?? "",
      lowest_noise_policy_id: lowestNoise?.policy_id ?? "",
      lowest_noise_actionable_scenarios:
        lowestNoise?.lifecycle_v2_actionable_scenario_hit_count ?? "",
      lowest_noise_main_actionable_scenarios:
        lowestNoise?.lifecycle_v2_main_actionable_scenario_hit_count ?? "",
      lowest_noise_no_scenario_share: lowestNoise?.lifecycle_v2_no_scenario_share ?? "",
      lowest_noise_selected_count: lowestNoise?.lifecycle_v2_selected_count ?? "",
      hit4_lowest_noise_policy_id: bestHitAtLeast4LowestNoise?.policy_id ?? "",
      hit4_lowest_noise_actionable_scenarios:
        bestHitAtLeast4LowestNoise?.lifecycle_v2_actionable_scenario_hit_count ?? "",
      hit4_lowest_noise_main_actionable_scenarios:
        bestHitAtLeast4LowestNoise?.lifecycle_v2_main_actionable_scenario_hit_count ?? "",
      hit4_lowest_noise_no_scenario_share:
        bestHitAtLeast4LowestNoise?.lifecycle_v2_no_scenario_share ?? "",
      hit4_lowest_noise_selected_count:
        bestHitAtLeast4LowestNoise?.lifecycle_v2_selected_count ?? ""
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
  const { rows, scenarioStarts } = await loadRows();
  const evaluations = policyGrid().map((policy) => evaluatePolicy(rows, scenarioStarts, policy));
  const ranked = rankEvaluations(evaluations);
  const entryModeSummaryRows = entryModeSummary(evaluations);
  const stem = basename(options.sliceCsv).replace(/\.csv$/i, "");
  await mkdir(options.outputDir, { recursive: true });

  const summaryRows = ranked.map(
    ({
      scenarioHits,
      noScenarioClusters,
      rawNoScenarioClusters,
      postSuppressionNoScenarioClusters,
      onlineNoScenarioClusters,
      lifecycleV2NoScenarioClusters,
      onlineSuppressionEvents,
      lifecycleV2SuppressionEvents,
      onlineScenarioHits,
      lifecycleV2ScenarioHits,
      ...row
    }) => row
  );
  const topPolicy = ranked.at(0);
  const jsonPath = resolve(options.outputDir, `${stem}-rule-action-policy-eval.json`);
  const summaryPath = resolve(options.outputDir, `${stem}-rule-action-policy-eval-summary.csv`);
  const entryModeSummaryPath = resolve(
    options.outputDir,
    `${stem}-rule-action-policy-eval-entry-mode-summary.csv`
  );
  const scenarioPath = resolve(options.outputDir, `${stem}-rule-action-policy-eval-top-scenarios.csv`);
  const episodesPath = resolve(options.outputDir, `${stem}-rule-action-policy-eval-top-fp-episodes.csv`);
  const rawEpisodesPath = resolve(options.outputDir, `${stem}-rule-action-policy-eval-top-raw-fp-episodes.csv`);
  const postEpisodesPath = resolve(
    options.outputDir,
    `${stem}-rule-action-policy-eval-top-post-suppression-fp-episodes.csv`
  );
  const onlineEpisodesPath = resolve(
    options.outputDir,
    `${stem}-rule-action-policy-eval-top-online-fp-episodes.csv`
  );
  const lifecycleV2EpisodesPath = resolve(
    options.outputDir,
    `${stem}-rule-action-policy-eval-top-lifecycle-v2-fp-episodes.csv`
  );
  const onlineSuppressionsPath = resolve(
    options.outputDir,
    `${stem}-rule-action-policy-eval-top-online-suppressions.csv`
  );
  const lifecycleV2SuppressionsPath = resolve(
    options.outputDir,
    `${stem}-rule-action-policy-eval-top-lifecycle-v2-suppressions.csv`
  );

  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        slice_csv: options.sliceCsv,
        scenario_catalog: options.scenarioCatalog,
        rows: rows.length,
        policy_count: evaluations.length,
        options: {
          horizon_days: options.horizonDays,
          min_lead_days: options.minLeadDays,
          episode_gap_days: options.episodeGapDays,
          cooldown_days: options.cooldownDays,
          max_no_scenario_episode_days: options.maxNoScenarioEpisodeDays,
          current_stress_p20_threshold: options.currentStressP20Threshold,
          lifecycle_v2_renewal_after_days: options.lifecycleV2RenewalAfterDays,
          lifecycle_v2_stale_days: options.lifecycleV2StaleDays,
          lifecycle_v2_renewal_min_score: options.lifecycleV2RenewalMinScore,
          lifecycle_v2_renewal_min_fragility: options.lifecycleV2RenewalMinFragility,
          lifecycle_v2_renewal_min_credit_percentile:
            options.lifecycleV2RenewalMinCreditPercentile,
          lifecycle_v2_renewal_min_trigger: options.lifecycleV2RenewalMinTrigger,
          prob_thresholds: options.probThresholds,
          fragility_thresholds: options.fragilityThresholds,
          credit_percentile_thresholds: options.creditPercentileThresholds,
          trigger_thresholds: options.triggerThresholds,
          entry_modes: options.entryModes
        },
        top_policy: topPolicy,
        top_20: ranked.slice(0, 20),
        entry_mode_summary: entryModeSummaryRows
      },
      null,
      2
    )
  );
  await writeFile(
    entryModeSummaryPath,
    toCsv(entryModeSummaryRows, [
      "entry_mode",
      "policy_count",
      "nonempty_policy_count",
      "pass_hit4_share60_count",
      "best_hit_policy_id",
      "best_hit_actionable_scenarios",
      "best_hit_main_actionable_scenarios",
      "best_hit_no_scenario_share",
      "best_hit_selected_count",
      "lowest_noise_policy_id",
      "lowest_noise_actionable_scenarios",
      "lowest_noise_main_actionable_scenarios",
      "lowest_noise_no_scenario_share",
      "lowest_noise_selected_count",
      "hit4_lowest_noise_policy_id",
      "hit4_lowest_noise_actionable_scenarios",
      "hit4_lowest_noise_main_actionable_scenarios",
      "hit4_lowest_noise_no_scenario_share",
      "hit4_lowest_noise_selected_count"
    ])
  );
  await writeFile(
    summaryPath,
    toCsv(summaryRows, [
      "policy_id",
      "entry_mode",
      "prob_threshold",
      "fragility_threshold",
      "credit_percentile_threshold",
      "trigger_threshold",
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
      "post_suppression_selected_count",
      "post_suppression_no_scenario_count",
      "post_suppression_no_scenario_share",
      "post_suppression_pre120_30_count",
      "post_suppression_pre0_count",
      "post_suppression_actionable_scenario_hit_count",
      "post_suppression_main_actionable_scenario_hit_count",
      "post_suppression_first_actionable_scenarios",
      "post_suppression_no_scenario_episode_count",
      "post_suppression_longest_no_scenario_episode_days",
      "suppressed_count",
      "suppressed_current_or_cooldown",
      "suppressed_long_no_scenario",
      "online_selected_count",
      "online_no_scenario_count",
      "online_no_scenario_share",
      "online_pre120_30_count",
      "online_pre0_count",
      "online_actionable_scenario_hit_count",
      "online_main_actionable_scenario_hit_count",
      "online_first_actionable_scenarios",
      "online_no_scenario_episode_count",
      "online_longest_no_scenario_episode_days",
      "online_suppressed_count",
      "online_suppressed_cooldown",
      "online_suppressed_current_stress",
      "online_suppressed_max_duration",
      "lifecycle_v2_selected_count",
      "lifecycle_v2_no_scenario_count",
      "lifecycle_v2_no_scenario_share",
      "lifecycle_v2_pre120_30_count",
      "lifecycle_v2_pre0_count",
      "lifecycle_v2_actionable_scenario_hit_count",
      "lifecycle_v2_main_actionable_scenario_hit_count",
      "lifecycle_v2_first_actionable_scenarios",
      "lifecycle_v2_no_scenario_episode_count",
      "lifecycle_v2_longest_no_scenario_episode_days",
      "lifecycle_v2_suppressed_count",
      "lifecycle_v2_suppressed_cooldown",
      "lifecycle_v2_suppressed_current_stress",
      "lifecycle_v2_suppressed_max_duration",
      "lifecycle_v2_suppressed_stale",
      "lifecycle_v2_suppressed_no_renewal"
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
    episodesPath,
    toCsv(topPolicy.onlineNoScenarioClusters.slice(0, 100), episodeColumns())
  );
  await writeFile(
    rawEpisodesPath,
    toCsv(topPolicy.rawNoScenarioClusters.slice(0, 100), episodeColumns())
  );
  await writeFile(
    postEpisodesPath,
    toCsv(topPolicy.postSuppressionNoScenarioClusters.slice(0, 100), episodeColumns())
  );
  await writeFile(
    onlineEpisodesPath,
    toCsv(topPolicy.onlineNoScenarioClusters.slice(0, 100), episodeColumns())
  );
  await writeFile(
    lifecycleV2EpisodesPath,
    toCsv(topPolicy.lifecycleV2NoScenarioClusters.slice(0, 100), episodeColumns())
  );
  await writeFile(
    onlineSuppressionsPath,
    toCsv(topPolicy.onlineSuppressionEvents, [
      "as_of_date",
      "reason",
      "scenario_id",
      "relative_day",
      "score",
      "p20",
      "fragility",
      "credit_percentile",
      "curve_pressure",
      "trigger",
      "macro_proxy",
      "systemic_proxy",
      "banking_proxy",
      "active_start_date",
      "active_duration_days",
      "cooldown_until_date",
      "current_stress_p20_threshold"
    ])
  );
  await writeFile(
    lifecycleV2SuppressionsPath,
    toCsv(topPolicy.lifecycleV2SuppressionEvents, [
      "as_of_date",
      "reason",
      "scenario_id",
      "relative_day",
      "score",
      "p20",
      "fragility",
      "credit_percentile",
      "curve_pressure",
      "trigger",
      "macro_proxy",
      "systemic_proxy",
      "banking_proxy",
      "active_start_date",
      "active_duration_days",
      "stale_until_date",
      "cooldown_until_date",
      "current_stress_p20_threshold"
    ])
  );

  console.log("Formal rule action policy evaluation exported.");
  console.log(`  rows        : ${rows.length}`);
  console.log(`  policies    : ${evaluations.length}`);
  console.log(`  decision    : ${topPolicy.decision}`);
  console.log(
    `  top policy  : ${topPolicy.policy_id} mode=${topPolicy.entry_mode} online_selected=${topPolicy.online_selected_count}/${topPolicy.selected_count} actionable_scenarios=${topPolicy.online_actionable_scenario_hit_count} no_scenario_share=${topPolicy.online_no_scenario_share}`
  );
  console.log(
    `  lifecycle v2: selected=${topPolicy.lifecycle_v2_selected_count}/${topPolicy.selected_count} actionable_scenarios=${topPolicy.lifecycle_v2_actionable_scenario_hit_count} no_scenario_share=${topPolicy.lifecycle_v2_no_scenario_share}`
  );
  console.log(
    `  suppressions: total=${topPolicy.online_suppressed_count} cooldown=${topPolicy.online_suppressed_cooldown} current_stress=${topPolicy.online_suppressed_current_stress} max_duration=${topPolicy.online_suppressed_max_duration}`
  );
  console.log(
    `  v2 stops    : total=${topPolicy.lifecycle_v2_suppressed_count} cooldown=${topPolicy.lifecycle_v2_suppressed_cooldown} current_stress=${topPolicy.lifecycle_v2_suppressed_current_stress} max_duration=${topPolicy.lifecycle_v2_suppressed_max_duration} stale=${topPolicy.lifecycle_v2_suppressed_stale} no_renewal=${topPolicy.lifecycle_v2_suppressed_no_renewal}`
  );
  console.log(`  json        : ${jsonPath}`);
  console.log(`  summary     : ${summaryPath}`);
  console.log(`  entry modes : ${entryModeSummaryPath}`);
  console.log(`  scenarios   : ${scenarioPath}`);
  console.log(`  fp episodes : ${episodesPath}`);
  console.log(`  raw fp      : ${rawEpisodesPath}`);
  console.log(`  post fp     : ${postEpisodesPath}`);
  console.log(`  online fp   : ${onlineEpisodesPath}`);
  console.log(`  online stop : ${onlineSuppressionsPath}`);
  console.log(`  v2 fp       : ${lifecycleV2EpisodesPath}`);
  console.log(`  v2 stop     : ${lifecycleV2SuppressionsPath}`);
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
      "max_macro_proxy",
      "max_systemic_proxy",
      "max_banking_proxy"
    ];
}

main().catch((error) => {
  console.error(`Formal rule action policy evaluation failed: ${error?.message ?? error}`);
  process.exit(1);
});
