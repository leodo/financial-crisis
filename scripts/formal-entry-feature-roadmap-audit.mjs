#!/usr/bin/env node
// Audits proposed entry-quality features against the current formal bundle,
// formal observation specs, and seeded free data sources. This is a planning
// diagnostic only; it does not modify feature definitions or train models.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { basename, resolve } from "node:path";

const DEFAULT_BUNDLE_JSON =
  "artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260705T183517.json";
const DEFAULT_OUTPUT_DIR = "artifacts/research/entry-feature-roadmap";

const options = parseArgs(process.argv.slice(2));

const CANDIDATES = [
  {
    feature_name: "us_baa_10y_spread_acceleration_20d",
    family: "credit_acceleration",
    priority: "P0",
    source_indicator_ids: ["us_credit_baa_10y_spread"],
    depends_on_features: ["us_baa_10y_spread_change_20d"],
    suggested_formula: "20d change minus prior 20d change on BAA-10Y spread",
    rationale: "Current credit level/percentile is noisy in no-scenario rows; acceleration may isolate fresh widening.",
    model_use: "entry_confirmation"
  },
  {
    feature_name: "interaction__us_baa_10y_spread_acceleration_20d__us_federal_debt_gdp_change_8y",
    family: "credit_acceleration",
    priority: "P0",
    source_indicator_ids: ["us_credit_baa_10y_spread", "us_fiscal_federal_debt_gdp"],
    depends_on_features: [
      "us_baa_10y_spread_acceleration_20d",
      "us_federal_debt_gdp_change_8y"
    ],
    suggested_formula: "credit spread acceleration gated by multi-year debt/GDP increase",
    rationale: "Entry audit says fiscal fragility separates actionable rows, while credit spread alone is noisy.",
    model_use: "entry_confirmation"
  },
  {
    feature_name: "us_sofr_effr_spread_level",
    family: "funding_event",
    priority: "P0",
    source_indicator_ids: ["us_liquidity_sofr", "us_liquidity_effr"],
    depends_on_features: [],
    suggested_formula: "SOFR minus EFFR",
    rationale: "Short-term secured funding dislocation is closer to event timing than NFCI/STLFSI levels.",
    model_use: "entry_confirmation"
  },
  {
    feature_name: "us_sofr_effr_spread_change_20d",
    family: "funding_event",
    priority: "P0",
    source_indicator_ids: ["us_liquidity_sofr", "us_liquidity_effr"],
    depends_on_features: ["us_sofr_effr_spread_level"],
    suggested_formula: "20d change in SOFR-EFFR spread",
    rationale: "Acceleration/event form should reduce broad funding false positives.",
    model_use: "entry_confirmation"
  },
  {
    feature_name: "us_stlfsi_percentile_10y_x_fiscal_debt_fragility",
    family: "funding_event",
    priority: "P1",
    source_indicator_ids: ["us_liquidity_financial_stress_stl", "us_fiscal_federal_debt_gdp"],
    depends_on_features: ["us_stlfsi_percentile_10y", "us_federal_debt_gdp_change_8y"],
    suggested_formula: "STLFSI 10y percentile multiplied by capped debt/GDP 8y change",
    rationale: "STLFSI percentile is one of the few funding features higher in actionable rows, but needs fragility context.",
    model_use: "entry_context"
  },
  {
    feature_name: "us_high_yield_oas_change_20d",
    family: "credit_acceleration",
    priority: "P1",
    source_indicator_ids: ["us_credit_high_yield_oas"],
    depends_on_features: [],
    suggested_formula: "20d change in HY OAS",
    rationale: "HY OAS can capture broader credit stress than BAA, but free history coverage must be gated.",
    model_use: "review_or_recent_only"
  },
  {
    feature_name: "us_high_yield_oas_percentile_10y",
    family: "credit_acceleration",
    priority: "P2",
    source_indicator_ids: ["us_credit_high_yield_oas"],
    depends_on_features: [],
    suggested_formula: "10y percentile rank of HY OAS",
    rationale: "Useful if coverage is sufficient; current docs warn public free history may be short.",
    model_use: "review_or_recent_only"
  },
  {
    feature_name: "us_m2_growth_6m",
    family: "liquidity_cycle",
    priority: "P2",
    source_indicator_ids: ["us_liquidity_money_supply_m2"],
    depends_on_features: [],
    suggested_formula: "6m or YoY M2 growth / contraction",
    rationale: "Potential liquidity-cycle prior, not an entry trigger; monthly series limits timing.",
    model_use: "fragility_prior"
  },
  {
    feature_name: "global_news_financial_stress_count_change_14d",
    family: "banking_breadth",
    priority: "P1",
    source_indicator_ids: ["global_news_financial_stress_count"],
    depends_on_features: [],
    suggested_formula: "14d change or percentile of GDELT banking/liquidity stress count",
    rationale: "Can proxy breadth of banking/funding events, but remains prototype / research-only.",
    model_use: "adjudication_support"
  },
  {
    feature_name: "global_news_financial_stress_density_percentile_90d",
    family: "banking_breadth",
    priority: "P1",
    source_indicator_ids: ["global_news_financial_stress_count"],
    depends_on_features: [],
    suggested_formula: "90d percentile of GDELT normalized density",
    rationale: "Breadth/event proxy for near-miss review; do not let it alone drive formal action.",
    model_use: "adjudication_support"
  },
  {
    feature_name: "us_banking_pre_event_breadth",
    family: "banking_breadth",
    priority: "P0",
    source_indicator_ids: ["global_news_financial_stress_count"],
    depends_on_features: [
      "family_proxy__banking_pre_event",
      "global_news_financial_stress_count_change_14d"
    ],
    suggested_formula: "banking pre-event proxy confirmed by event/news breadth or filing stress",
    rationale: "Entry gap audit shows current banking proxy has almost no separation; breadth is the missing signal.",
    model_use: "entry_confirmation"
  }
];

function parseArgs(args) {
  const parsed = {
    bundleJson: DEFAULT_BUNDLE_JSON,
    outputDir: DEFAULT_OUTPUT_DIR,
    root: process.cwd()
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--bundle-json") {
      parsed.bundleJson = requireValue(args, ++index, arg);
    } else if (arg === "--output-dir") {
      parsed.outputDir = requireValue(args, ++index, arg);
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown entry feature roadmap audit option: ${arg}`);
    }
  }
  parsed.root = resolve(parsed.root);
  parsed.bundleJson = resolve(parsed.root, parsed.bundleJson);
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

function printHelp() {
  console.log(`Usage: node scripts/formal-entry-feature-roadmap-audit.mjs [options]

Options:
  --bundle-json PATH  Current formal bundle JSON, default ${DEFAULT_BUNDLE_JSON}
  --output-dir DIR    Output directory, default ${DEFAULT_OUTPUT_DIR}
  --root DIR          Repository root, default current directory
`);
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

function formalSpecFeatureNames(formalFeatureSource, constantValues) {
  const names = new Set();
  const specBlocks = formalFeatureSource.matchAll(/feature_name:\s*([^,\n]+)/g);
  for (const match of specBlocks) {
    const raw = match[1].trim();
    if (raw.startsWith('"')) {
      names.add(raw.replaceAll('"', ""));
    } else if (constantValues.has(raw)) {
      names.add(constantValues.get(raw));
    }
  }
  return names;
}

function probabilityFeatureConstants(probabilityFeatureSource) {
  const values = new Map();
  const matches = probabilityFeatureSource.matchAll(/pub const ([A-Z0-9_]+): &str = "([^"]+)";/g);
  for (const match of matches) {
    values.set(match[1], match[2]);
  }
  return values;
}

function sourceRegisteredFeatureNames(probabilityFeatureSource, constantValues) {
  const names = new Set();
  const formalBlock =
    probabilityFeatureSource.match(
      /pub const FORMAL_PROBABILITY_BUNDLE_FEATURES: &\[&str\] = &\[([\s\S]*?)\];/
    )?.[1] ?? "";
  for (const match of formalBlock.matchAll(/\b(FEATURE_[A-Z0-9_]+)\b/g)) {
    const value = constantValues.get(match[1]);
    if (value) names.add(value);
  }
  for (const match of probabilityFeatureSource.matchAll(/"((?:interaction|tail|family)_[^"]+)"/g)) {
    names.add(match[1]);
  }
  return names;
}

function seededIndicatorIds(...sources) {
  const ids = new Set();
  for (const source of sources) {
    for (const match of source.matchAll(/indicator_id:\s*"([^"]+)"/g)) {
      ids.add(match[1]);
    }
  }
  return ids;
}

function bundleFeatureNames(bundle) {
  return new Set(bundle.feature_names ?? []);
}

function statusForCandidate(candidate, context) {
  const inBundle = context.bundleFeatures.has(candidate.feature_name);
  const sourceRegistered = context.sourceRegisteredFeatures.has(candidate.feature_name);
  const formalSpecPresent = context.formalSpecs.has(candidate.feature_name);
  const sourceSeeded = candidate.source_indicator_ids.every((id) => context.seededIndicators.has(id));
  const dependencyPresent =
    candidate.depends_on_features.length === 0 ||
    candidate.depends_on_features.every((name) => context.bundleFeatures.has(name));
  let implementationStatus = "blocked_missing_source";
  if (inBundle) {
    implementationStatus = "already_in_bundle";
  } else if (sourceRegistered) {
    implementationStatus = "source_registered_not_in_artifact";
  } else if (formalSpecPresent) {
    implementationStatus = "formal_spec_present_not_in_bundle";
  } else if (dependencyPresent && candidate.depends_on_features.length > 0) {
    implementationStatus = "derivable_from_current_bundle";
  } else if (sourceSeeded) {
    implementationStatus = "source_seeded_feature_missing";
  }
  if (candidate.model_use.includes("review_or_recent_only")) {
    implementationStatus = `${implementationStatus}_coverage_guard_required`;
  }
  if (
    candidate.model_use.includes("adjudication_support") ||
    candidate.source_indicator_ids.some((id) => id.startsWith("global_news_"))
  ) {
    implementationStatus = `${implementationStatus}_research_only`;
  }
  return {
    ...candidate,
    source_indicator_ids: candidate.source_indicator_ids.join("|"),
    depends_on_features: candidate.depends_on_features.join("|"),
    in_current_bundle: inBundle,
    source_registered: sourceRegistered,
    formal_spec_present: formalSpecPresent,
    all_sources_seeded: sourceSeeded,
    dependencies_in_current_bundle: dependencyPresent,
    implementation_status: implementationStatus
  };
}

async function main() {
  const bundle = JSON.parse(await readFile(options.bundleJson, "utf8"));
  const probabilityFeatureSource = await readFile(
    resolve(options.root, "crates/domain/src/probability_bundle/features.rs"),
    "utf8"
  );
  const formalFeatureSource = await readFile(
    resolve(options.root, "crates/domain/src/formal_feature.rs"),
    "utf8"
  );
  const fredSeedSource = await readFile(
    resolve(options.root, "crates/storage/src/sqlite/seeds/indicator_catalog/fred.rs"),
    "utf8"
  );
  const gdeltSeedSource = await readFile(
    resolve(options.root, "crates/storage/src/sqlite/seeds/indicator_catalog/gdelt.rs"),
    "utf8"
  );

  const constantValues = probabilityFeatureConstants(probabilityFeatureSource);
  const context = {
    bundleFeatures: bundleFeatureNames(bundle),
    sourceRegisteredFeatures: sourceRegisteredFeatureNames(probabilityFeatureSource, constantValues),
    formalSpecs: formalSpecFeatureNames(formalFeatureSource, constantValues),
    seededIndicators: seededIndicatorIds(fredSeedSource, gdeltSeedSource)
  };
  const rows = CANDIDATES.map((candidate) => statusForCandidate(candidate, context));
  const summary = rows.reduce((acc, row) => {
    acc[row.implementation_status] = (acc[row.implementation_status] ?? 0) + 1;
    return acc;
  }, {});

  await mkdir(options.outputDir, { recursive: true });
  const stem = basename(options.bundleJson).replace(/\.json$/i, "");
  const jsonPath = resolve(options.outputDir, `${stem}-entry-feature-roadmap-audit.json`);
  const csvPath = resolve(options.outputDir, `${stem}-entry-feature-roadmap-audit.csv`);
  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        bundle_json: options.bundleJson,
        bundle_id: bundle.bundle_id ?? null,
        summary,
        candidates: rows
      },
      null,
      2
    )
  );
  await writeFile(
    csvPath,
    toCsv(rows, [
      "priority",
      "feature_name",
      "family",
      "implementation_status",
      "in_current_bundle",
      "source_registered",
      "formal_spec_present",
      "all_sources_seeded",
      "dependencies_in_current_bundle",
      "source_indicator_ids",
      "depends_on_features",
      "model_use",
      "suggested_formula",
      "rationale"
    ])
  );

  console.log("Formal entry feature roadmap audit exported.");
  console.log(`  bundle  : ${bundle.bundle_id ?? options.bundleJson}`);
  console.log(`  rows    : ${rows.length}`);
  console.log(`  summary : ${JSON.stringify(summary)}`);
  console.log(`  json    : ${jsonPath}`);
  console.log(`  csv     : ${csvPath}`);
}

main().catch((error) => {
  console.error(`Formal entry feature roadmap audit failed: ${error?.message ?? error}`);
  process.exit(1);
});
