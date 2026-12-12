#!/usr/bin/env node
// Audits which raw contribution features separate actionable pre-crisis entry
// rows from no-scenario entry rows. This is a research diagnostic only: it does
// not write labels, train models, or activate runtime policy.

import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";

const DEFAULT_OUTPUT_DIR = "artifacts/research/entry-feature-gap";
const DEFAULT_SCENARIO_CATALOG = "config/research_crisis_scenarios.us.json";

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    sliceCsv: "",
    ruleEvalJson: "",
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
    } else if (arg === "--rule-eval-json") {
      parsed.ruleEvalJson = requireValue(args, ++index, arg);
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
      throw new Error(`unknown entry feature gap audit option: ${arg}`);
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
  if (!parsed.ruleEvalJson) {
    const stem = basename(parsed.sliceCsv).replace(/\.csv$/i, "");
    parsed.ruleEvalJson = resolve(
      parsed.root,
      "artifacts/research/rule-action-policy",
      `${stem}-rule-action-policy-eval.json`
    );
  } else {
    parsed.ruleEvalJson = resolve(parsed.root, parsed.ruleEvalJson);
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
  console.log(`Usage: node scripts/formal-entry-feature-gap-audit.mjs --slice-csv PATH [options]

Compares raw contribution features between actionable pre-crisis entry rows and
no-scenario entry rows under the top policy from formal-rule-action-policy-eval.

Options:
  --horizon-days N       Probability horizon, default 60
  --min-lead-days N      Actionable lead lower bound, default 30
  --max-lead-days N      Actionable lead upper bound, default 120
  --rule-eval-json P     Rule eval JSON, default inferred from slice stem
  --scenario-catalog P   Scenario catalog, default ${DEFAULT_SCENARIO_CATALOG}
  --output-dir DIR       Output directory, default ${DEFAULT_OUTPUT_DIR}
  --root DIR             Repository root, default current directory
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

function round(value, digits = 6) {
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

function policySelects(row, policy) {
  if (row.score < policy.prob_threshold) return false;
  const fragileEnough =
    row.policyInputs.fragility >= policy.fragility_threshold ||
    row.policyInputs.credit_percentile >= policy.credit_percentile_threshold ||
    row.policyInputs.curve_pressure >= 1;
  if (!fragileEnough) return false;
  return entryModeConfirms(row, policy);
}

function entryModeConfirms(row, policy) {
  const inputs = row.policyInputs;
  const triggerConfirms = inputs.trigger >= policy.trigger_threshold;
  const hardTriggerConfirms = inputs.trigger >= Math.max(0.65, policy.trigger_threshold);
  const creditConfirms = inputs.credit_percentile >= policy.credit_percentile_threshold;
  const strongFragilityConfirms =
    inputs.fragility >= Math.max(0.05, policy.fragility_threshold * 2);
  const macroOrBankingConfirms =
    inputs.macro_proxy >= Math.max(0.05, policy.fragility_threshold) ||
    inputs.systemic_proxy >= Math.max(0.05, policy.fragility_threshold) ||
    inputs.banking_proxy >= Math.max(0.05, policy.fragility_threshold);

  switch (policy.entry_mode ?? "broad") {
    case "broad":
      return triggerConfirms || creditConfirms;
    case "hard_trigger":
      return hardTriggerConfirms || (creditConfirms && row.score >= Math.max(0.08, policy.prob_threshold));
    case "fragility_confirmed":
      return strongFragilityConfirms || inputs.curve_pressure >= 1;
    case "macro_or_banking_confirmed":
      return macroOrBankingConfirms || inputs.curve_pressure >= 1;
    case "credit_and_trigger":
      return creditConfirms && triggerConfirms;
    case "fragility_and_trigger":
      return strongFragilityConfirms && triggerConfirms;
    default:
      throw new Error(`unsupported entry mode: ${policy.entry_mode}`);
  }
}

async function loadRows() {
  const scenarioStarts = await loadScenarios(options.scenarioCatalog);
  const scoreColumn = `final_p_${options.horizonDays}d`;
  const p20Column = "final_p_20d";
  const contributionsColumn = `contributions_${options.horizonDays}d_json`;
  const baseContributionsColumn = `base_contributions_${options.horizonDays}d_json`;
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
        p20: header.indexOf(p20Column),
        contributionsJson: header.indexOf(contributionsColumn),
        baseContributionsJson: header.indexOf(baseContributionsColumn)
      };
      for (const [name, index] of Object.entries(indexes)) {
        if (index < 0 && name !== "p20" && name !== "baseContributionsJson") {
          throw new Error(`slice CSV is missing required column for ${name}`);
        }
      }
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
      p20: indexes.p20 >= 0 ? Number(fields[indexes.p20]) : 0,
      features
    };
    if (Number.isFinite(row.score)) {
      row.policyInputs = derivePolicyInputs(row);
      rows.push(row);
    }
  }
  return rows;
}

function groupRows(rows, policy) {
  const entryRows = rows.filter((row) => policySelects(row, policy));
  const actionableEntry = entryRows.filter(
    (row) =>
      row.scenario_id &&
      row.relative_day <= -options.minLeadDays &&
      row.relative_day >= -options.maxLeadDays
  );
  const noScenarioEntry = entryRows.filter((row) => !row.scenario_id);
  const mainActionableEntry = actionableEntry.filter(
    (row) =>
      row.scenario_training_role === "mandatory" ||
      row.scenario_training_role === "candidate_optional"
  );
  return { entryRows, actionableEntry, mainActionableEntry, noScenarioEntry };
}

function collectFeatureNames(groups) {
  const names = new Set();
  for (const rows of Object.values(groups)) {
    for (const row of rows) {
      for (const name of row.features.keys()) {
        names.add(name);
      }
    }
  }
  return [...names].sort();
}

function stats(rows, featureName) {
  const rawValues = [];
  const contributions = [];
  for (const row of rows) {
    const item = row.features.get(featureName);
    if (!item) continue;
    if (Number.isFinite(item.raw_value)) rawValues.push(item.raw_value);
    if (Number.isFinite(item.contribution)) contributions.push(item.contribution);
  }
  return {
    count: rawValues.length,
    coverage: rows.length === 0 ? 0 : rawValues.length / rows.length,
    mean_raw: mean(rawValues),
    sd_raw: standardDeviation(rawValues),
    p75_raw: quantile(rawValues, 0.75),
    p90_raw: quantile(rawValues, 0.9),
    max_raw: rawValues.length === 0 ? null : Math.max(...rawValues),
    mean_contribution: mean(contributions)
  };
}

function mean(values) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values) {
  if (values.length < 2) return null;
  const avg = mean(values);
  const variance =
    values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function quantile(values, q) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
  return sorted[index];
}

function featureFamily(name) {
  const lower = name.toLowerCase();
  if (/nfci|stlfsi|ted|sofr|ois|libor|repo|funding|liquidity/.test(lower)) return "funding_liquidity";
  if (/debt_gdp|deficit|federal_debt|federal_deficit|fiscal/.test(lower)) return "fiscal_debt";
  if (/baa|spread|credit|hy|debt_service/.test(lower)) return "credit";
  if (/bank|banking|deposit|cre/.test(lower)) return "banking";
  if (/curve|rate|yield|fed_funds|policy|inflation/.test(lower)) return "policy_rate";
  if (/gdp|unemployment|recession|housing/.test(lower)) return "macro_cycle";
  if (/vix|vol|drawdown|equity|spx/.test(lower)) return "market_vol";
  if (/family_proxy|trigger/.test(lower)) return "proxy";
  return "other";
}

function buildFeatureRows(groups) {
  const featureNames = collectFeatureNames(groups);
  return featureNames
    .map((feature_name) => {
      const actionable = stats(groups.actionableEntry, feature_name);
      const mainActionable = stats(groups.mainActionableEntry, feature_name);
      const noScenario = stats(groups.noScenarioEntry, feature_name);
      const rawGap = (actionable.mean_raw ?? 0) - (noScenario.mean_raw ?? 0);
      const pooledSd = pooledStandardDeviation(actionable.sd_raw, noScenario.sd_raw);
      const standardizedGap = pooledSd == null || pooledSd === 0 ? null : rawGap / pooledSd;
      const contributionGap =
        (actionable.mean_contribution ?? 0) - (noScenario.mean_contribution ?? 0);
      return {
        feature_name,
        feature_family: featureFamily(feature_name),
        actionable_coverage: round(actionable.coverage, 4),
        no_scenario_coverage: round(noScenario.coverage, 4),
        main_actionable_coverage: round(mainActionable.coverage, 4),
        actionable_mean_raw: round(actionable.mean_raw),
        no_scenario_mean_raw: round(noScenario.mean_raw),
        raw_gap_actionable_minus_no_scenario: round(rawGap),
        standardized_gap_actionable_minus_no_scenario: round(standardizedGap),
        actionable_p90_raw: round(actionable.p90_raw),
        no_scenario_p90_raw: round(noScenario.p90_raw),
        actionable_max_raw: round(actionable.max_raw),
        no_scenario_max_raw: round(noScenario.max_raw),
        actionable_mean_contribution: round(actionable.mean_contribution),
        no_scenario_mean_contribution: round(noScenario.mean_contribution),
        contribution_gap_actionable_minus_no_scenario: round(contributionGap),
        gap_score: round(
          Math.abs(standardizedGap ?? rawGap) * Math.max(actionable.coverage, noScenario.coverage)
        )
      };
    })
    .filter((row) => row.actionable_coverage > 0 || row.no_scenario_coverage > 0)
    .sort((left, right) => {
      const familyPriority = Number(isTargetFamily(right.feature_family)) - Number(isTargetFamily(left.feature_family));
      if (familyPriority !== 0) return familyPriority;
      return (right.gap_score ?? 0) - (left.gap_score ?? 0);
    });
}

function pooledStandardDeviation(left, right) {
  if (!Number.isFinite(left) && !Number.isFinite(right)) return null;
  if (!Number.isFinite(left)) return right;
  if (!Number.isFinite(right)) return left;
  return Math.sqrt((left ** 2 + right ** 2) / 2);
}

function isTargetFamily(family) {
  return ["funding_liquidity", "credit", "banking", "policy_rate", "fiscal_debt"].includes(family);
}

function summarizeFamilies(featureRows) {
  const byFamily = new Map();
  for (const row of featureRows) {
    const current = byFamily.get(row.feature_family) ?? {
      feature_family: row.feature_family,
      feature_count: 0,
      target_feature_count: 0,
      mean_abs_gap_score: 0,
      top_positive_gap_feature: "",
      top_positive_gap: null,
      top_negative_gap_feature: "",
      top_negative_gap: null
    };
    current.feature_count += 1;
    if (isTargetFamily(row.feature_family)) current.target_feature_count += 1;
    current.mean_abs_gap_score += Math.abs(row.gap_score ?? 0);
    if (
      row.raw_gap_actionable_minus_no_scenario != null &&
      (current.top_positive_gap == null ||
        row.raw_gap_actionable_minus_no_scenario > current.top_positive_gap)
    ) {
      current.top_positive_gap = row.raw_gap_actionable_minus_no_scenario;
      current.top_positive_gap_feature = row.feature_name;
    }
    if (
      row.raw_gap_actionable_minus_no_scenario != null &&
      (current.top_negative_gap == null ||
        row.raw_gap_actionable_minus_no_scenario < current.top_negative_gap)
    ) {
      current.top_negative_gap = row.raw_gap_actionable_minus_no_scenario;
      current.top_negative_gap_feature = row.feature_name;
    }
    byFamily.set(row.feature_family, current);
  }
  return [...byFamily.values()]
    .map((row) => ({
      ...row,
      mean_abs_gap_score: round(row.feature_count === 0 ? 0 : row.mean_abs_gap_score / row.feature_count)
    }))
    .sort((left, right) => (right.mean_abs_gap_score ?? 0) - (left.mean_abs_gap_score ?? 0));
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
  const ruleEval = JSON.parse(await readFile(options.ruleEvalJson, "utf8"));
  const policy = ruleEval.top_policy;
  if (!policy) {
    throw new Error(`rule eval JSON has no top_policy: ${options.ruleEvalJson}`);
  }
  const rows = await loadRows();
  const groups = groupRows(rows, policy);
  const featureRows = buildFeatureRows(groups);
  const familyRows = summarizeFamilies(featureRows);
  const stem = basename(options.sliceCsv).replace(/\.csv$/i, "");
  await mkdir(options.outputDir, { recursive: true });

  const jsonPath = resolve(options.outputDir, `${stem}-entry-feature-gap-audit.json`);
  const featurePath = resolve(options.outputDir, `${stem}-entry-feature-gap-features.csv`);
  const familyPath = resolve(options.outputDir, `${stem}-entry-feature-gap-families.csv`);

  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        slice_csv: options.sliceCsv,
        rule_eval_json: options.ruleEvalJson,
        scenario_catalog: options.scenarioCatalog,
        policy,
        row_counts: {
          total: rows.length,
          entry_selected: groups.entryRows.length,
          actionable_entry: groups.actionableEntry.length,
          main_actionable_entry: groups.mainActionableEntry.length,
          no_scenario_entry: groups.noScenarioEntry.length
        },
        top_features_by_gap: featureRows.slice(0, 50),
        feature_family_summary: familyRows
      },
      null,
      2
    )
  );
  await writeFile(
    featurePath,
    toCsv(featureRows, [
      "feature_name",
      "feature_family",
      "actionable_coverage",
      "no_scenario_coverage",
      "main_actionable_coverage",
      "actionable_mean_raw",
      "no_scenario_mean_raw",
      "raw_gap_actionable_minus_no_scenario",
      "standardized_gap_actionable_minus_no_scenario",
      "actionable_p90_raw",
      "no_scenario_p90_raw",
      "actionable_max_raw",
      "no_scenario_max_raw",
      "actionable_mean_contribution",
      "no_scenario_mean_contribution",
      "contribution_gap_actionable_minus_no_scenario",
      "gap_score"
    ])
  );
  await writeFile(
    familyPath,
    toCsv(familyRows, [
      "feature_family",
      "feature_count",
      "target_feature_count",
      "mean_abs_gap_score",
      "top_positive_gap_feature",
      "top_positive_gap",
      "top_negative_gap_feature",
      "top_negative_gap"
    ])
  );

  console.log("Formal entry feature gap audit exported.");
  console.log(`  rows          : ${rows.length}`);
  console.log(`  policy        : ${policy.policy_id} mode=${policy.entry_mode}`);
  console.log(
    `  entry rows    : total=${groups.entryRows.length} actionable=${groups.actionableEntry.length} main_actionable=${groups.mainActionableEntry.length} no_scenario=${groups.noScenarioEntry.length}`
  );
  console.log(`  json          : ${jsonPath}`);
  console.log(`  features      : ${featurePath}`);
  console.log(`  families      : ${familyPath}`);
}

main().catch((error) => {
  console.error(`Formal entry feature gap audit failed: ${error?.message ?? error}`);
  process.exit(1);
});
