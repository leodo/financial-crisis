#!/usr/bin/env node
// Audits whether a formal probability bundle has the feature shapes required
// for a macro / fragility prior. This is a coverage diagnostic, not a training
// step and not an adjudication shortcut.

import { createReadStream, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";

const DEFAULT_OUTPUT_DIR = "artifacts/research/macro-prior-audit";

const MACRO_GROUPS = [
  {
    group: "growth_cycle",
    level: ["us_real_gdp_growth_level", "us_recession_indicator", "us_unemployment_level"],
    desired: [
      "us_real_gdp_growth_change_2y",
      "us_real_gdp_growth_deceleration_2y",
      "us_unemployment_change_12m",
      "us_unemployment_acceleration_6m",
      "us_recession_duration"
    ]
  },
  {
    group: "fiscal_debt",
    level: ["us_federal_debt_gdp_level", "us_federal_deficit_gdp_level"],
    desired: [
      "us_federal_debt_gdp_change_5y",
      "us_federal_debt_gdp_change_8y",
      "us_federal_deficit_gdp_impulse_3y",
      "us_federal_deficit_gdp_rolling_sum_5y"
    ]
  },
  {
    group: "household_balance_sheet",
    level: ["us_household_debt_service_level"],
    desired: [
      "us_household_debt_service_change_3y",
      "us_household_debt_service_percentile_10y"
    ]
  },
  {
    group: "curve_credit_conditions",
    level: ["us_curve_10y2y_level", "us_baa_10y_spread_level", "us_nfci_level", "us_stlfsi_level"],
    desired: [
      "us_curve_10y2y_inversion_duration",
      "us_curve_10y2y_inversion_depth_integral",
      "us_baa_10y_spread_percentile_10y",
      "us_nfci_percentile_10y",
      "us_stlfsi_percentile_10y"
    ]
  },
  {
    group: "macro_fragility_context",
    level: ["family_proxy__macro_fiscal_fragility"],
    desired: [
      "family_context__macro_fiscal_fragility__trigger_score",
      "family_context__macro_fiscal_fragility__structural_score",
      "family_context__macro_fiscal_fragility__credit_conditions"
    ]
  }
];

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    bundleJson: "",
    sliceCsv: "",
    outputDir: DEFAULT_OUTPUT_DIR,
    root: process.cwd()
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--bundle-json") {
      parsed.bundleJson = requireValue(args, ++index, arg);
    } else if (arg === "--slice-csv") {
      parsed.sliceCsv = requireValue(args, ++index, arg);
    } else if (arg === "--output-dir") {
      parsed.outputDir = requireValue(args, ++index, arg);
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown macro-prior audit option: ${arg}`);
    }
  }
  if (!parsed.bundleJson) {
    throw new Error("--bundle-json is required");
  }
  parsed.root = resolve(parsed.root);
  parsed.bundleJson = resolve(parsed.root, parsed.bundleJson);
  parsed.outputDir = resolve(parsed.root, parsed.outputDir);
  if (parsed.sliceCsv) {
    parsed.sliceCsv = resolve(parsed.root, parsed.sliceCsv);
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
  console.log(`Usage: node scripts/formal-macro-prior-audit.mjs --bundle-json PATH [options]

Audits macro / fragility prior feature-shape coverage in a formal bundle.

Options:
  --slice-csv PATH   Optional scored formal-probability-slice CSV; if supplied,
                     counts how often macro features appear in top contributions.
  --output-dir DIR   Output directory, default ${DEFAULT_OUTPUT_DIR}
  --root DIR         Repository root, default current directory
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

function featureShape(featureName) {
  if (featureName.includes("context__")) return "context";
  if (featureName.includes("percentile")) return "percentile";
  if (featureName.includes("duration")) return "integral";
  if (featureName.includes("rolling_sum") || featureName.includes("integral")) return "integral";
  if (featureName.includes("impulse") || featureName.includes("acceleration")) return "derivative";
  if (featureName.includes("deceleration")) return "derivative";
  if (featureName.includes("_change_")) return "change";
  if (featureName.endsWith("_level") || featureName.endsWith("_indicator")) return "level";
  if (featureName.includes("family_proxy__")) return "proxy";
  return "other";
}

function macroKind(featureName) {
  for (const group of MACRO_GROUPS) {
    if (group.level.includes(featureName) || group.desired.includes(featureName)) {
      return group.group;
    }
  }
  if (featureName.includes("macro_fiscal_fragility")) return "macro_fragility_context";
  if (featureName.includes("gdp") || featureName.includes("unemployment") || featureName.includes("recession")) {
    return "growth_cycle";
  }
  if (featureName.includes("debt") || featureName.includes("deficit")) return "fiscal_debt";
  if (featureName.includes("curve_10y2y") || featureName.includes("baa_10y") || featureName.includes("nfci") || featureName.includes("stlfsi")) {
    return "curve_credit_conditions";
  }
  return "";
}

function loadBundleFeatures(path) {
  const bundle = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(bundle.feature_names)) {
    throw new Error(`bundle ${path} does not contain feature_names`);
  }
  return {
    bundle_id: bundle.bundle_id ?? "",
    model_family: bundle.model_family ?? "",
    feature_transform: bundle.feature_transform ?? "",
    feature_names: bundle.feature_names
  };
}

function contributionFeatureName(entry) {
  if (entry && typeof entry === "object" && typeof entry.name === "string") {
    return entry.name;
  }
  return "";
}

function parseContributionJson(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function contributionCounts(sliceCsv) {
  const counts = new Map();
  let rows = 0;
  let header = null;
  let indexes = null;
  const lines = readline.createInterface({
    input: createReadStream(sliceCsv, { encoding: "utf8" }),
    crlfDelay: Infinity
  });
  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      indexes = {
        base5: header.indexOf("base_contributions_5d_json"),
        base20: header.indexOf("base_contributions_20d_json"),
        base60: header.indexOf("base_contributions_60d_json"),
        overlay5: header.indexOf("contributions_5d_json"),
        overlay20: header.indexOf("contributions_20d_json"),
        overlay60: header.indexOf("contributions_60d_json")
      };
      continue;
    }
    if (!line.trim()) continue;
    rows += 1;
    const fields = parseCsvLine(line);
    for (const index of Object.values(indexes)) {
      if (index < 0) continue;
      for (const entry of parseContributionJson(fields[index])) {
        const name = contributionFeatureName(entry);
        if (!name || !macroKind(name)) continue;
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
  }
  return { rows, counts };
}

function buildRows(featureNames, contributionSummary) {
  const featureSet = new Set(featureNames);
  const contributionCountsByFeature = contributionSummary?.counts ?? new Map();
  const known = new Set([
    ...MACRO_GROUPS.flatMap((group) => [...group.level, ...group.desired]),
    ...featureNames.filter((name) => macroKind(name))
  ]);
  return [...known].sort().map((feature_name) => {
    const group = macroKind(feature_name) || "unknown";
    const present = featureSet.has(feature_name);
    return {
      group,
      feature_name,
      shape: featureShape(feature_name),
      present_in_bundle: present,
      contribution_top_count: contributionCountsByFeature.get(feature_name) ?? 0
    };
  });
}

function groupSummary(rows) {
  return MACRO_GROUPS.map((group) => {
    const groupRows = rows.filter((row) => row.group === group.group);
    const present = groupRows.filter((row) => row.present_in_bundle);
    const shapes = [...new Set(present.map((row) => row.shape))].sort();
    const missingDesired = group.desired.filter((name) => !present.some((row) => row.feature_name === name));
    return {
      group: group.group,
      present_count: present.length,
      present_shapes: shapes.join("|") || "(none)",
      missing_desired_count: missingDesired.length,
      missing_desired: missingDesired.join("|")
    };
  });
}

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function renderCsv(rows) {
  if (rows.length === 0) return "";
  const header = Object.keys(rows[0]);
  return [
    header.join(","),
    ...rows.map((row) => header.map((name) => csvEscape(row[name])).join(","))
  ].join("\n");
}

function decision(summary) {
  const hasMissingDerivative = summary.some((row) =>
    row.missing_desired.split("|").some((name) => /change|impulse|acceleration|deceleration/.test(name))
  );
  const hasMissingIntegral = summary.some((row) =>
    row.missing_desired.split("|").some((name) => /duration|integral|rolling_sum/.test(name))
  );
  if (hasMissingDerivative || hasMissingIntegral) {
    return "macro_prior_v2_required_before_more_action_head_training";
  }
  return "macro_prior_shape_coverage_sufficient_for_next_gate";
}

async function main() {
  const bundle = loadBundleFeatures(options.bundleJson);
  const contributions = options.sliceCsv ? await contributionCounts(options.sliceCsv) : null;
  const rows = buildRows(bundle.feature_names, contributions);
  const summary = groupSummary(rows);
  const audit = {
    bundle_json: options.bundleJson,
    slice_csv: options.sliceCsv || null,
    bundle_id: bundle.bundle_id,
    model_family: bundle.model_family,
    feature_transform: bundle.feature_transform,
    feature_count: bundle.feature_names.length,
    slice_rows: contributions?.rows ?? null,
    decision: decision(summary),
    summary,
    rows
  };

  await mkdir(options.outputDir, { recursive: true });
  const stem = basename(options.bundleJson, ".json");
  const jsonPath = resolve(options.outputDir, `${stem}-macro-prior-audit.json`);
  const rowsPath = resolve(options.outputDir, `${stem}-macro-prior-audit-rows.csv`);
  const summaryPath = resolve(options.outputDir, `${stem}-macro-prior-audit-summary.csv`);
  await writeFile(jsonPath, `${JSON.stringify(audit, null, 2)}\n`);
  await writeFile(rowsPath, renderCsv(rows));
  await writeFile(summaryPath, renderCsv(summary));

  console.log("Formal macro prior audit exported.");
  console.log(`  bundle   : ${options.bundleJson}`);
  console.log(`  features : ${bundle.feature_names.length}`);
  if (contributions) {
    console.log(`  slice    : ${options.sliceCsv}`);
    console.log(`  rows     : ${contributions.rows}`);
  }
  console.log(`  decision : ${audit.decision}`);
  for (const row of summary) {
    console.log(
      `  ${row.group}: present=${row.present_count} shapes=${row.present_shapes} missing_desired=${row.missing_desired_count}`
    );
  }
  console.log(`  json     : ${jsonPath}`);
  console.log(`  rows csv : ${rowsPath}`);
  console.log(`  sum csv  : ${summaryPath}`);
}

main().catch((error) => {
  console.error(`Formal macro prior audit failed: ${error?.message ?? error}`);
  process.exit(1);
});
