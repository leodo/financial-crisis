#!/usr/bin/env node
// Builds a human adjudication target for rule-policy false-positive episodes.
//
// This is evidence formatting only. It does not infer adjudicated_class values
// and it never feeds adjudication back into model training.

import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";
import { createHash } from "node:crypto";

const DEFAULT_OUTPUT_DIR = "artifacts/research/leadtime-audit/episode-adjudication";
const DEFAULT_SCENARIO_CATALOG = "config/research_crisis_scenarios.us.json";

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    episodeCsv: "",
    sliceCsv: "",
    scenarioCatalog: DEFAULT_SCENARIO_CATALOG,
    outputDir: DEFAULT_OUTPUT_DIR,
    horizonDays: 60,
    maxEpisodes: 50,
    fromDate: "",
    toDate: "",
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--episode-csv") {
      parsed.episodeCsv = requireValue(args, ++index, arg);
    } else if (arg === "--slice-csv") {
      parsed.sliceCsv = requireValue(args, ++index, arg);
    } else if (arg === "--scenario-catalog") {
      parsed.scenarioCatalog = requireValue(args, ++index, arg);
    } else if (arg === "--output-dir") {
      parsed.outputDir = requireValue(args, ++index, arg);
    } else if (arg === "--horizon-days") {
      parsed.horizonDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--max-episodes") {
      parsed.maxEpisodes = Number(requireValue(args, ++index, arg));
    } else if (arg === "--from-date") {
      parsed.fromDate = requireValue(args, ++index, arg);
    } else if (arg === "--to-date") {
      parsed.toDate = requireValue(args, ++index, arg);
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown FP episode adjudication option: ${arg}`);
    }
  }

  if (!parsed.episodeCsv) {
    throw new Error("--episode-csv is required");
  }
  if (!parsed.sliceCsv) {
    throw new Error("--slice-csv is required");
  }
  if (!Number.isFinite(parsed.horizonDays) || parsed.horizonDays <= 0) {
    throw new Error("--horizon-days must be a positive number");
  }
  if (!Number.isFinite(parsed.maxEpisodes) || parsed.maxEpisodes <= 0) {
    throw new Error("--max-episodes must be a positive number");
  }

  parsed.root = resolve(parsed.root);
  parsed.episodeCsv = resolve(parsed.root, parsed.episodeCsv);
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

function printHelp() {
  console.log(`Usage: node scripts/formal-fp-episode-adjudication.mjs --episode-csv PATH --slice-csv PATH [options]

Creates a manual-review CSV for rule-policy false-positive episodes.

Options:
  --scenario-catalog P  Scenario catalog, default ${DEFAULT_SCENARIO_CATALOG}
  --output-dir DIR      Output directory, default ${DEFAULT_OUTPUT_DIR}
  --horizon-days N      Forward context shown in review fields, default 60
  --max-episodes N      Number of FP episodes to include, default 50
  --from-date YYYY-MM-DD Include episodes overlapping this date or later
  --to-date YYYY-MM-DD   Include episodes overlapping this date or earlier
  --root DIR            Repository root, default current directory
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

async function loadCsv(path) {
  const rows = [];
  let header = null;
  const lines = readline.createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity
  });

  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    const fields = parseCsvLine(line);
    rows.push(Object.fromEntries(header.map((name, index) => [name, fields[index] ?? ""])));
  }
  return rows;
}

async function loadSliceRowsForEpisodeDays(path, episodeDays) {
  const rows = [];
  let header = null;
  let asOfDateIndex = -1;
  const lines = readline.createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity
  });

  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      asOfDateIndex = header.indexOf("as_of_date");
      if (asOfDateIndex < 0) {
        throw new Error(`slice CSV ${path} is missing as_of_date`);
      }
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    const fields = parseCsvLine(line);
    const asOfDate = fields[asOfDateIndex] ?? "";
    if (!episodeDays.has(dayNumber(asOfDate))) {
      continue;
    }
    rows.push(Object.fromEntries(header.map((name, index) => [name, fields[index] ?? ""])));
  }
  return rows;
}

function dayNumber(dateText) {
  const [year, month, day] = dateText.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function addDays(dateText, offset) {
  return new Date((dayNumber(dateText) + offset) * 86_400_000).toISOString().slice(0, 10);
}

function numberOrNull(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function round(value, digits = 4) {
  if (value == null || !Number.isFinite(value)) {
    return "";
  }
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

async function loadScenarios(path) {
  const catalog = JSON.parse(await readFile(path, "utf8"));
  return (catalog.scenarios ?? []).map((scenario) => ({
    scenario_id: scenario.scenario_id,
    family: scenario.family ?? "",
    training_role: scenario.training_role ?? "",
    protected_window: Boolean(scenario.protected_window),
    pre_warning_start: scenario.pre_warning_start,
    crisis_start: scenario.crisis_start,
    crisis_end: scenario.crisis_end,
    pre_warning_day: dayNumber(scenario.pre_warning_start),
    crisis_start_day: dayNumber(scenario.crisis_start),
    crisis_end_day: dayNumber(scenario.crisis_end)
  }));
}

function scenarioContext(startDay, endDay, peakDay, scenarios) {
  const overlaps = scenarios
    .filter((scenario) => endDay >= scenario.pre_warning_day && startDay <= scenario.crisis_end_day)
    .sort(
      (left, right) =>
        Math.abs(peakDay - left.crisis_start_day) - Math.abs(peakDay - right.crisis_start_day)
    );
  if (overlaps.length > 0) {
    const scenario = overlaps[0];
    return {
      catalog_relation:
        peakDay < scenario.crisis_start_day
          ? "overlaps_catalog_prewarning"
          : "overlaps_catalog_crisis_or_cooldown",
      nearest_scenario_id: scenario.scenario_id,
      nearest_scenario_family: scenario.family,
      nearest_scenario_training_role: scenario.training_role,
      nearest_scenario_protected_window: scenario.protected_window,
      nearest_days_to_crisis_start: scenario.crisis_start_day - peakDay
    };
  }

  let nearest = null;
  for (const scenario of scenarios) {
    const distance = Math.min(
      Math.abs(peakDay - scenario.pre_warning_day),
      Math.abs(peakDay - scenario.crisis_start_day),
      Math.abs(peakDay - scenario.crisis_end_day)
    );
    if (!nearest || distance < nearest.distance) {
      nearest = { scenario, distance };
    }
  }
  return {
    catalog_relation: "outside_catalog_window",
    nearest_scenario_id: nearest?.scenario.scenario_id ?? "",
    nearest_scenario_family: nearest?.scenario.family ?? "",
    nearest_scenario_training_role: nearest?.scenario.training_role ?? "",
    nearest_scenario_protected_window: nearest?.scenario.protected_window ?? "",
    nearest_days_to_crisis_start: nearest ? nearest.scenario.crisis_start_day - peakDay : ""
  };
}

function episodeId(startDate, endDate, peakDate) {
  const digest = createHash("sha1").update(`${startDate}|${endDate}|${peakDate}`).digest("hex");
  return `fp-ep-${peakDate}-${digest.slice(0, 6)}`;
}

function topContributions(jsonText, limit = 8) {
  if (!jsonText) {
    return "";
  }
  try {
    const rows = JSON.parse(jsonText);
    if (!Array.isArray(rows)) {
      return "";
    }
    return rows
      .filter((row) => Number.isFinite(Number(row.contribution)))
      .sort((left, right) => Math.abs(right.contribution) - Math.abs(left.contribution))
      .slice(0, limit)
      .map((row) => {
        const contribution = round(Number(row.contribution), 4);
        const raw = round(Number(row.raw_value), 4);
        return `${row.name}:${contribution}@raw=${raw}`;
      })
      .join("|");
  } catch {
    return "";
  }
}

function provisionalClass(context, episode) {
  if (context.catalog_relation === "overlaps_catalog_prewarning") {
    return {
      provisional_class: "catalog_window_mapping_review",
      provisional_action:
        "review whether the episode is a scenario-window mapping issue before counting it as FP",
      provisional_rationale:
        "episode overlaps a configured pre-warning window while policy output classifies it as no_scenario"
    };
  }
  if (context.catalog_relation === "overlaps_catalog_crisis_or_cooldown") {
    return {
      provisional_class: "catalog_current_or_cooldown_review",
      provisional_action:
        "route through current-stress/cooldown review before using it as prepare false-positive pressure",
      provisional_rationale:
        "episode overlaps a known scenario crisis/cooldown window and may not represent a prepare decision"
    };
  }
  const startYear = Number(episode.start_date.slice(0, 4));
  return {
    provisional_class:
      startYear >= 2020
        ? "requires_current_stress_or_near_miss_review"
        : "requires_historical_near_miss_review",
    provisional_action:
      "human adjudication required before using this episode as either a negative or protected/near-miss positive",
    provisional_rationale:
      "episode is outside configured scenario windows; no_scenario status is not enough to decide policy correctness"
  };
}

function csvEscape(value) {
  if (value == null) {
    return "";
  }
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function renderCsv(rows) {
  if (rows.length === 0) {
    return "";
  }
  const header = Object.keys(rows[0]);
  return [header.join(","), ...rows.map((row) => header.map((name) => csvEscape(row[name])).join(","))].join("\n");
}

function allowedClasses() {
  return [
    "near_miss_prepare_positive",
    "true_false_positive",
    "current_stress_watch",
    "ignore_for_prepare_eval",
    "protected_context_positive",
    "post_crisis_cooldown"
  ].join("|");
}

function buildEpisodeRows(episodes, sliceRows, scenarios) {
  const sliceByDay = new Map(sliceRows.map((row) => [dayNumber(row.as_of_date), row]));
  return episodes.slice(0, options.maxEpisodes).map((episode) => {
    const startDay = dayNumber(episode.start_date);
    const endDay = dayNumber(episode.end_date);
    const rows = [];
    for (let day = startDay; day <= endDay; day += 1) {
      const row = sliceByDay.get(day);
      if (row) {
        rows.push(row);
      }
    }
    const peak = rows
      .filter((row) => !row.primary_scenario_id)
      .sort((left, right) => Number(right.final_p_60d) - Number(left.final_p_60d))[0];
    const peakDate = peak?.as_of_date ?? episode.start_date;
    const peakDay = dayNumber(peakDate);
    const context = scenarioContext(startDay, endDay, peakDay, scenarios);
    const provisional = provisionalClass(context, episode);
    const splitNames = [...new Set(rows.map((row) => row.split_name).filter(Boolean))]
      .sort()
      .join("|");
    const regimes = [...new Set(rows.map((row) => row.regime_60d).filter(Boolean))]
      .sort()
      .join("|");

    return {
      cluster_id: episodeId(episode.start_date, episode.end_date, peakDate),
      start_date: episode.start_date,
      end_date: episode.end_date,
      day_count: episode.rows,
      calendar_span_days: dayNumber(episode.end_date) - dayNumber(episode.start_date) + 1,
      peak_date: peakDate,
      peak_score: round(numberOrNull(peak?.final_p_60d) ?? numberOrNull(episode.max_score)),
      avg_score: "",
      split_names: splitNames,
      regime_60d_values: regimes,
      catalog_relation: context.catalog_relation,
      nearest_scenario_id: context.nearest_scenario_id,
      nearest_scenario_family: context.nearest_scenario_family,
      nearest_scenario_training_role: context.nearest_scenario_training_role,
      nearest_scenario_protected_window: context.nearest_scenario_protected_window,
      nearest_days_to_crisis_start: context.nearest_days_to_crisis_start,
      provisional_class: provisional.provisional_class,
      provisional_action: provisional.provisional_action,
      provisional_rationale: provisional.provisional_rationale,
      episode_max_p20: episode.max_p20,
      episode_max_fragility: episode.max_fragility,
      episode_max_credit_percentile: episode.max_credit_percentile,
      episode_max_curve_pressure: episode.max_curve_pressure,
      episode_max_trigger: episode.max_trigger,
      episode_max_macro_proxy: episode.max_macro_proxy,
      episode_max_systemic_proxy: episode.max_systemic_proxy,
      episode_max_banking_proxy: episode.max_banking_proxy,
      peak_top_base_contributions: topContributions(peak?.base_contributions_60d_json),
      peak_top_overlay_contributions: topContributions(peak?.contributions_60d_json)
    };
  });
}

function episodeOverlapsFilter(episode) {
  const startDay = dayNumber(episode.start_date);
  const endDay = dayNumber(episode.end_date);
  if (options.fromDate && endDay < dayNumber(options.fromDate)) {
    return false;
  }
  if (options.toDate && startDay > dayNumber(options.toDate)) {
    return false;
  }
  return true;
}

function manualReviewRows(rows) {
  return rows.map((row) => ({
    cluster_id: row.cluster_id,
    adjudicated_class: "",
    allowed_classes: allowedClasses(),
    start_date: row.start_date,
    end_date: row.end_date,
    day_count: row.day_count,
    peak_date: row.peak_date,
    peak_score: row.peak_score,
    split_names: row.split_names,
    regime_60d_values: row.regime_60d_values,
    provisional_class: row.provisional_class,
    nearest_scenario_id: row.nearest_scenario_id,
    nearest_days_to_crisis_start: row.nearest_days_to_crisis_start,
    nearest_scenario_training_role: row.nearest_scenario_training_role,
    peak_top_base_contributions: row.peak_top_base_contributions,
    peak_top_overlay_contributions: row.peak_top_overlay_contributions,
    adjudication_notes: ""
  }));
}

function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.catalog_relation}:${row.provisional_class}`;
    const existing = groups.get(key) ?? {
      catalog_relation: row.catalog_relation,
      provisional_class: row.provisional_class,
      episode_count: 0,
      day_count: 0,
      max_peak_score: 0,
      nearest_scenarios: new Set()
    };
    existing.episode_count += 1;
    existing.day_count += Number(row.day_count) || 0;
    existing.max_peak_score = Math.max(existing.max_peak_score, Number(row.peak_score) || 0);
    if (row.nearest_scenario_id) {
      existing.nearest_scenarios.add(row.nearest_scenario_id);
    }
    groups.set(key, existing);
  }
  return [...groups.values()]
    .map((row) => ({
      catalog_relation: row.catalog_relation,
      provisional_class: row.provisional_class,
      episode_count: row.episode_count,
      day_count: row.day_count,
      max_peak_score: round(row.max_peak_score),
      nearest_scenarios: [...row.nearest_scenarios].sort().join("|")
    }))
    .sort((left, right) => right.day_count - left.day_count);
}

async function main() {
  const [episodes, scenarios] = await Promise.all([
    loadCsv(options.episodeCsv),
    loadScenarios(options.scenarioCatalog)
  ]);
  const filteredEpisodes = episodes.filter(episodeOverlapsFilter);
  const selectedEpisodes = filteredEpisodes.slice(0, options.maxEpisodes);
  const episodeDays = new Set();
  for (const episode of selectedEpisodes) {
    const startDay = dayNumber(episode.start_date);
    const endDay = dayNumber(episode.end_date);
    for (let day = startDay; day <= endDay; day += 1) {
      episodeDays.add(day);
    }
  }
  const sliceRows = await loadSliceRowsForEpisodeDays(options.sliceCsv, episodeDays);

  const rows = buildEpisodeRows(selectedEpisodes, sliceRows, scenarios);
  const manualRows = manualReviewRows(rows);
  const summary = summarize(rows);
  const stem = basename(options.episodeCsv, ".csv").replace(
    "rule-action-policy-eval-top-lifecycle-v2-fp-episodes",
    `fp-episode-adjudication-${options.horizonDays}d`
  );

  await mkdir(options.outputDir, { recursive: true });
  const jsonPath = resolve(options.outputDir, `${stem}.json`);
  const episodesPath = resolve(options.outputDir, `${stem}-episodes.csv`);
  const summaryPath = resolve(options.outputDir, `${stem}-summary.csv`);
  const manualPath = resolve(options.outputDir, `${stem}-manual-review.csv`);

  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generated_at: new Date().toISOString(),
        episode_csv: options.episodeCsv,
        slice_csv: options.sliceCsv,
        scenario_catalog: options.scenarioCatalog,
        horizon_days: options.horizonDays,
        max_episodes: options.maxEpisodes,
        from_date: options.fromDate || null,
        to_date: options.toDate || null,
        input_episode_count: episodes.length,
        filtered_episode_count: filteredEpisodes.length,
        episode_count: rows.length,
        manual_review_count: manualRows.length,
        summary,
        episodes: rows
      },
      null,
      2
    )
  );
  await writeFile(episodesPath, renderCsv(rows));
  await writeFile(summaryPath, renderCsv(summary));
  await writeFile(manualPath, renderCsv(manualRows));

  console.log("Formal FP episode adjudication exported.");
  console.log(`  episodes input : ${options.episodeCsv}`);
  console.log(`  slice input    : ${options.sliceCsv}`);
  console.log(`  episodes       : ${rows.length}`);
  console.log(`  manual review  : ${manualRows.length}`);
  console.log(`  json           : ${jsonPath}`);
  console.log(`  episodes csv   : ${episodesPath}`);
  console.log(`  summary csv    : ${summaryPath}`);
  console.log(`  manual csv     : ${manualPath}`);
}

main().catch((error) => {
  console.error(`Formal FP episode adjudication failed: ${error?.message ?? error}`);
  process.exit(1);
});
