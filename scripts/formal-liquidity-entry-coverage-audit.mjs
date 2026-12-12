#!/usr/bin/env node
// Audits liquidity/funding entry signal coverage around COVID and lifecycle v3.
//
// Read-only diagnostic. It does not write labels, train models, or activate a
// runtime trigger.

import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";

const DEFAULT_OUTPUT_DIR = "artifacts/research/liquidity-entry-coverage";
const DEFAULT_SCENARIO_CATALOG = "config/research_crisis_scenarios.us.json";
const DEFAULT_FEATURES = [
  "us_sofr_effr_spread_level",
  "us_sofr_effr_spread_change_20d",
  "us_nfci_percentile_10y",
  "us_stlfsi_percentile_10y",
  "us_baa_10y_spread_acceleration_20d",
  "us_baa_10y_spread_percentile_10y",
  "trigger_score",
  "us_vix_level",
  "family_proxy__acute_liquidity",
  "family_proxy__banking_pre_event"
];

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    sliceCsv: "",
    bundleJson: "",
    scenarioCatalog: DEFAULT_SCENARIO_CATALOG,
    outputDir: DEFAULT_OUTPUT_DIR,
    horizonDays: 60,
    scenarioId: "us_covid_liquidity_2020",
    minLeadDays: 30,
    maxLeadDays: 120,
    features: DEFAULT_FEATURES,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--slice-csv") {
      parsed.sliceCsv = requireValue(args, ++index, arg);
    } else if (arg === "--bundle-json") {
      parsed.bundleJson = requireValue(args, ++index, arg);
    } else if (arg === "--scenario-catalog") {
      parsed.scenarioCatalog = requireValue(args, ++index, arg);
    } else if (arg === "--output-dir") {
      parsed.outputDir = requireValue(args, ++index, arg);
    } else if (arg === "--horizon-days") {
      parsed.horizonDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--scenario-id") {
      parsed.scenarioId = requireValue(args, ++index, arg);
    } else if (arg === "--min-lead-days") {
      parsed.minLeadDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--max-lead-days") {
      parsed.maxLeadDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--features") {
      parsed.features = requireValue(args, ++index, arg)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown liquidity entry coverage audit option: ${arg}`);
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
  if (parsed.features.length === 0) {
    throw new Error("--features must include at least one feature");
  }

  parsed.root = resolve(parsed.root);
  parsed.sliceCsv = resolve(parsed.root, parsed.sliceCsv);
  parsed.scenarioCatalog = resolve(parsed.root, parsed.scenarioCatalog);
  parsed.outputDir = resolve(parsed.root, parsed.outputDir);
  if (parsed.bundleJson) {
    parsed.bundleJson = resolve(parsed.root, parsed.bundleJson);
  } else {
    const releaseId = inferReleaseId(parsed.sliceCsv);
    parsed.bundleJson = releaseId
      ? resolve(parsed.root, "artifacts/research/model-bundles/generated", `${releaseId}.json`)
      : "";
  }
  return parsed;
}

function inferReleaseId(path) {
  const name = basename(path);
  const match = name.match(/^(us_formal_[^-]+(?:_[^-]+)*?_\d{8}T\d{6})-/);
  return match?.[1] ?? "";
}

function requireValue(args, index, flag) {
  const value = args[index];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function printHelp() {
  console.log(`Usage: node scripts/formal-liquidity-entry-coverage-audit.mjs --slice-csv PATH [options]

Audits liquidity/funding feature coverage and COVID pre-window signal strength.

Options:
  --bundle-json PATH       Bundle JSON, default inferred from slice release id
  --scenario-id ID         Scenario to inspect, default us_covid_liquidity_2020
  --min-lead-days N        Pre-window lower bound, default 30
  --max-lead-days N        Pre-window upper bound, default 120
  --features LIST          Comma-separated feature list
  --output-dir DIR         Output directory, default ${DEFAULT_OUTPUT_DIR}
  --scenario-catalog PATH  Scenario catalog, default ${DEFAULT_SCENARIO_CATALOG}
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
        crisis_start: scenario.crisis_start,
        crisis_start_day: dayNumber(scenario.crisis_start),
        family: scenario.family ?? null,
        training_role: scenario.training_role ?? null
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
            normalized_value: Number(item.normalized_value),
            weight: Number(item.weight)
          }
        ])
    );
  } catch {
    return new Map();
  }
}

function featureValue(row, featureName, key = "raw_value") {
  const value = row.features.get(featureName)?.[key];
  return Number.isFinite(value) ? value : null;
}

async function loadRows(scenarios) {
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
    const scenarioId = fields[indexes.scenarioId] || null;
    const scenario = scenarioId ? scenarios.get(scenarioId) : null;
    let features = contributionMap(fields[indexes.contributionsJson]);
    if (features.size === 0 && indexes.baseContributionsJson >= 0) {
      features = contributionMap(fields[indexes.baseContributionsJson]);
    }
    rows.push({
      as_of_date: asOfDate,
      as_of_day: dayNumber(asOfDate),
      split_name: fields[indexes.splitName],
      scenario_id: scenarioId,
      scenario_family: fields[indexes.scenarioFamily] || scenario?.family || "",
      scenario_training_role: scenario?.training_role ?? "",
      relative_day: scenario ? dayNumber(asOfDate) - scenario.crisis_start_day : null,
      score: Number(fields[indexes.score]),
      p20: Number(fields[indexes.p20]),
      features
    });
  }
  return rows.filter((row) => Number.isFinite(row.score));
}

async function loadBundleStatus(path) {
  if (!path) {
    return { bundle_path: "", bundle_exists: false, feature_status: [] };
  }
  try {
    const bundle = JSON.parse(await readFile(path, "utf8"));
    const names = new Set(bundle.feature_names ?? []);
    return {
      bundle_path: path,
      bundle_exists: true,
      release_id: bundle.release_id ?? basename(path, ".json"),
      feature_status: options.features.map((feature) => ({
        feature_name: feature,
        in_bundle: names.has(feature)
      }))
    };
  } catch (error) {
    return {
      bundle_path: path,
      bundle_exists: false,
      load_error: error?.message ?? String(error),
      feature_status: options.features.map((feature) => ({ feature_name: feature, in_bundle: false }))
    };
  }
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

function attachPercentiles(rows) {
  const distributions = new Map();
  for (const feature of options.features) {
    const values = rows
      .map((row) => featureValue(row, feature))
      .filter((value) => Number.isFinite(value))
      .sort((left, right) => left - right);
    distributions.set(feature, values);
  }
  for (const row of rows) {
    row.feature_percentiles = new Map();
    for (const feature of options.features) {
      row.feature_percentiles.set(feature, percentileRank(distributions.get(feature) ?? [], featureValue(row, feature)));
    }
  }
  return distributions;
}

function groupDefinitions(rows) {
  return [
    { group: "all_rows", rows },
    {
      group: "2019_2020_rows",
      rows: rows.filter((row) => row.as_of_date >= "2019-01-01" && row.as_of_date <= "2020-12-31")
    },
    {
      group: `${options.scenarioId}_pre${options.maxLeadDays}_${options.minLeadDays}`,
      rows: rows.filter(
        (row) =>
          row.scenario_id === options.scenarioId &&
          row.relative_day <= -options.minLeadDays &&
          row.relative_day >= -options.maxLeadDays
      )
    },
    {
      group: `${options.scenarioId}_pre60_30`,
      rows: rows.filter(
        (row) =>
          row.scenario_id === options.scenarioId &&
          row.relative_day <= -options.minLeadDays &&
          row.relative_day >= -60
      )
    },
    {
      group: "no_scenario_rows",
      rows: rows.filter((row) => !row.scenario_id)
    }
  ];
}

function stats(values) {
  const clean = values.filter((value) => Number.isFinite(value));
  return {
    count: clean.length,
    mean: mean(clean),
    p50: quantile(clean, 0.5),
    p90: quantile(clean, 0.9),
    p95: quantile(clean, 0.95),
    max: clean.length > 0 ? Math.max(...clean) : null,
    min: clean.length > 0 ? Math.min(...clean) : null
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

function coverageRows(groups) {
  const rows = [];
  for (const group of groups) {
    for (const feature of options.features) {
      const rawValues = group.rows.map((row) => featureValue(row, feature));
      const normalizedValues = group.rows.map((row) => featureValue(row, feature, "normalized_value"));
      const contributionValues = group.rows.map((row) => featureValue(row, feature, "contribution"));
      const percentileValues = group.rows.map((row) => row.feature_percentiles.get(feature));
      const rawStats = stats(rawValues);
      const normalizedStats = stats(normalizedValues);
      const contributionStats = stats(contributionValues);
      const pctStats = stats(percentileValues);
      const pct90Count = percentileValues.filter((value) => Number.isFinite(value) && value >= 90).length;
      const pct95Count = percentileValues.filter((value) => Number.isFinite(value) && value >= 95).length;
      const positiveRawCount = rawValues.filter((value) => Number.isFinite(value) && value > 0).length;
      const nonzeroNormalizedCount = normalizedValues.filter(
        (value) => Number.isFinite(value) && Math.abs(value) > 1e-12
      ).length;
      const nonzeroContributionCount = contributionValues.filter(
        (value) => Number.isFinite(value) && Math.abs(value) > 1e-12
      ).length;
      rows.push({
        group: group.group,
        feature_name: feature,
        row_count: group.rows.length,
        value_count: rawStats.count,
        coverage: round(group.rows.length === 0 ? 0 : rawStats.count / group.rows.length, 4),
        raw_gt_0_count: positiveRawCount,
        raw_gt_0_share: round(group.rows.length === 0 ? 0 : positiveRawCount / group.rows.length, 4),
        percentile_ge_90_count: pct90Count,
        percentile_ge_90_share: round(group.rows.length === 0 ? 0 : pct90Count / group.rows.length, 4),
        percentile_ge_95_count: pct95Count,
        percentile_ge_95_share: round(group.rows.length === 0 ? 0 : pct95Count / group.rows.length, 4),
        normalized_nonzero_count: nonzeroNormalizedCount,
        normalized_nonzero_share: round(group.rows.length === 0 ? 0 : nonzeroNormalizedCount / group.rows.length, 4),
        contribution_nonzero_count: nonzeroContributionCount,
        contribution_nonzero_share: round(group.rows.length === 0 ? 0 : nonzeroContributionCount / group.rows.length, 4),
        mean_raw: round(rawStats.mean),
        p50_raw: round(rawStats.p50),
        p90_raw: round(rawStats.p90),
        p95_raw: round(rawStats.p95),
        max_raw: round(rawStats.max),
        min_raw: round(rawStats.min),
        mean_percentile: round(pctStats.mean),
        p90_percentile: round(pctStats.p90),
        p95_percentile: round(pctStats.p95),
        max_percentile: round(pctStats.max),
        mean_normalized: round(normalizedStats.mean),
        p95_normalized: round(normalizedStats.p95),
        mean_contribution: round(contributionStats.mean),
        p95_contribution: round(contributionStats.p95)
      });
    }
  }
  return rows;
}

function covidRows(rows) {
  return rows
    .filter(
      (row) =>
        row.scenario_id === options.scenarioId &&
        row.relative_day <= -options.minLeadDays &&
        row.relative_day >= -options.maxLeadDays
    )
    .sort((left, right) => left.as_of_day - right.as_of_day)
    .map((row) => {
      const output = {
        as_of_date: row.as_of_date,
        lead_days: -row.relative_day,
        final_p_60d: round(row.score),
        final_p_20d: round(row.p20)
      };
      for (const feature of options.features) {
        output[feature] = round(featureValue(row, feature));
        output[`${feature}_percentile`] = round(row.feature_percentiles.get(feature));
      }
      return output;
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

function covidColumns() {
  const columns = ["as_of_date", "lead_days", "final_p_60d", "final_p_20d"];
  for (const feature of options.features) {
    columns.push(feature, `${feature}_percentile`);
  }
  return columns;
}

async function main() {
  const scenarios = await loadScenarios(options.scenarioCatalog);
  const rows = await loadRows(scenarios);
  const bundleStatus = await loadBundleStatus(options.bundleJson);
  const distributions = attachPercentiles(rows);
  const groups = groupDefinitions(rows);
  const coverage = coverageRows(groups);
  const covid = covidRows(rows);
  const stem = basename(options.sliceCsv).replace(/\.csv$/i, "");
  await mkdir(options.outputDir, { recursive: true });

  const jsonPath = resolve(options.outputDir, `${stem}-liquidity-entry-coverage-audit.json`);
  const coveragePath = resolve(options.outputDir, `${stem}-liquidity-entry-coverage.csv`);
  const covidPath = resolve(options.outputDir, `${stem}-${options.scenarioId}-liquidity-prewindow.csv`);
  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        note: "read-only liquidity entry coverage audit; no labels inferred or written",
        slice_csv: options.sliceCsv,
        scenario_catalog: options.scenarioCatalog,
        scenario_id: options.scenarioId,
        horizon_days: options.horizonDays,
        min_lead_days: options.minLeadDays,
        max_lead_days: options.maxLeadDays,
        rows: rows.length,
        features: options.features,
        bundle_status: bundleStatus,
        distribution_counts: Object.fromEntries(
          [...distributions.entries()].map(([feature, values]) => [feature, values.length])
        ),
        group_row_counts: Object.fromEntries(groups.map((group) => [group.group, group.rows.length])),
        coverage_summary: coverage
      },
      null,
      2
    )
  );
  await writeFile(
    coveragePath,
    toCsv(coverage, [
      "group",
      "feature_name",
      "row_count",
      "value_count",
      "coverage",
      "raw_gt_0_count",
      "raw_gt_0_share",
      "percentile_ge_90_count",
      "percentile_ge_90_share",
      "percentile_ge_95_count",
      "percentile_ge_95_share",
      "normalized_nonzero_count",
      "normalized_nonzero_share",
      "contribution_nonzero_count",
      "contribution_nonzero_share",
      "mean_raw",
      "p50_raw",
      "p90_raw",
      "p95_raw",
      "max_raw",
      "min_raw",
      "mean_percentile",
      "p90_percentile",
      "p95_percentile",
      "max_percentile",
      "mean_normalized",
      "p95_normalized",
      "mean_contribution",
      "p95_contribution"
    ])
  );
  await writeFile(covidPath, toCsv(covid, covidColumns()));

  const sofrLevelCoverage = coverage.find(
    (row) => row.group.includes(options.scenarioId) && row.feature_name === "us_sofr_effr_spread_level"
  );
  const sofrChangeCoverage = coverage.find(
    (row) => row.group.includes(options.scenarioId) && row.feature_name === "us_sofr_effr_spread_change_20d"
  );
  console.log("Formal liquidity entry coverage audit exported.");
  console.log(`  rows        : ${rows.length}`);
  console.log(`  scenario    : ${options.scenarioId} prewindow_rows=${covid.length}`);
  console.log(`  bundle      : ${bundleStatus.bundle_exists ? bundleStatus.release_id : "missing"}`);
  console.log(
    `  SOFR level  : coverage=${sofrLevelCoverage?.coverage ?? ""} p95_pct=${sofrLevelCoverage?.p95_percentile ?? ""} max_raw=${sofrLevelCoverage?.max_raw ?? ""}`
  );
  console.log(
    `  SOFR change : coverage=${sofrChangeCoverage?.coverage ?? ""} p95_pct=${sofrChangeCoverage?.p95_percentile ?? ""} max_raw=${sofrChangeCoverage?.max_raw ?? ""}`
  );
  console.log(`  json        : ${jsonPath}`);
  console.log(`  coverage    : ${coveragePath}`);
  console.log(`  prewindow   : ${covidPath}`);
}

main().catch((error) => {
  console.error(`Formal liquidity entry coverage audit failed: ${error?.message ?? error}`);
  process.exit(1);
});
