#!/usr/bin/env node
import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";

const DEFAULT_BUCKETS = [
  [-120, -90],
  [-90, -60],
  [-60, -30],
  [-30, -14],
  [-14, 0],
  [0, 14],
  [14, 30]
];
const DEFAULT_K = [50, 100, 200, 500];
const DEFAULT_OUTPUT_DIR = "artifacts/research/leadtime-audit/curves";
const DEFAULT_SCENARIO_CATALOG = "config/research_crisis_scenarios.us.json";

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    sliceCsv: "",
    scenarioCatalog: DEFAULT_SCENARIO_CATALOG,
    outputDir: DEFAULT_OUTPUT_DIR,
    horizonDays: 60,
    kValues: DEFAULT_K,
    thresholds: [0.05, 0.1, 0.2, 0.3, 0.5],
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
    } else if (arg === "--k") {
      parsed.kValues = requireValue(args, ++index, arg)
        .split(",")
        .map((value) => Number(value.trim()))
        .filter((value) => Number.isFinite(value) && value > 0);
    } else if (arg === "--thresholds") {
      parsed.thresholds = requireValue(args, ++index, arg)
        .split(",")
        .map((value) => Number(value.trim()))
        .filter((value) => Number.isFinite(value));
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown formal lead-time curve option: ${arg}`);
    }
  }

  if (!parsed.sliceCsv) {
    throw new Error("--slice-csv is required");
  }
  if (!Number.isFinite(parsed.horizonDays)) {
    throw new Error("--horizon-days must be numeric");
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

function printHelp() {
  console.log(`Usage: node scripts/formal-leadtime-curve.mjs --slice-csv PATH [options]

Computes lead-time precision@k/recall curves from a scored formal-probability-slice CSV.
The slice must contain as_of_date, primary_scenario_id, and final_p_<horizon>d.

Options:
  --horizon-days N       Probability horizon, default 60
  --k 50,100,200        Top-k cutoffs, default ${DEFAULT_K.join(",")}
  --thresholds LIST     Score thresholds for selected-row diagnostics
  --scenario-catalog P  Scenario catalog, default ${DEFAULT_SCENARIO_CATALOG}
  --output-dir DIR      Output directory, default ${DEFAULT_OUTPUT_DIR}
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

function dayNumber(dateText) {
  const [year, month, day] = dateText.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function bucketName(bucket) {
  return `${bucket[0]}_${bucket[1]}`;
}

function rowBucket(row) {
  if (row.bucket) {
    return row.bucket;
  }
  if (row.scenario_id && row.relative_day != null) {
    return row.relative_day < DEFAULT_BUCKETS[0][0]
      ? "scenario_before_-120"
      : "scenario_after_30";
  }
  return "no_scenario";
}

function findBucket(relativeDay) {
  return DEFAULT_BUCKETS.find(([start, end]) => relativeDay >= start && relativeDay < end) ?? null;
}

function round(value, digits = 4) {
  if (value == null || !Number.isFinite(value)) {
    return null;
  }
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function quantile(sortedValues, q) {
  if (sortedValues.length === 0) {
    return null;
  }
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil(q * sortedValues.length) - 1)
  );
  return sortedValues[index];
}

async function loadScenarioStarts(path) {
  const catalog = JSON.parse(await readFile(path, "utf8"));
  return new Map(
    (catalog.scenarios ?? []).map((scenario) => [
      scenario.scenario_id,
      {
        crisisStart: scenario.crisis_start,
        crisisStartDay: dayNumber(scenario.crisis_start),
        trainingRole: scenario.training_role ?? null,
        family: scenario.family ?? null,
        protectedWindow: Boolean(scenario.protected_window)
      }
    ])
  );
}

async function loadRows() {
  const scenarioStarts = await loadScenarioStarts(options.scenarioCatalog);
  const scoreColumn = `final_p_${options.horizonDays}d`;
  const rows = [];
  let header = null;
  let indexes = null;
  let skipped = 0;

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
        regime60d: header.indexOf("regime_60d"),
        prepareEpisodeLabel: header.indexOf("prepare_episode_label"),
        primaryActionLevel: header.indexOf("primary_action_level"),
        score: header.indexOf(scoreColumn)
      };
      for (const [name, index] of Object.entries(indexes)) {
        if (index < 0 && name !== "primaryActionLevel") {
          throw new Error(`slice CSV is missing required column for ${name}`);
        }
      }
      continue;
    }

    const fields = parseCsvLine(line);
    const asOfDate = fields[indexes.asOfDate];
    const scenarioId = fields[indexes.scenarioId] || null;
    const score = Number(fields[indexes.score]);
    if (!Number.isFinite(score)) {
      skipped += 1;
      continue;
    }

    const scenario = scenarioId ? scenarioStarts.get(scenarioId) : null;
    const relativeDay = scenario ? dayNumber(asOfDate) - scenario.crisisStartDay : null;
    const bucket = relativeDay == null ? null : findBucket(relativeDay);
    rows.push({
      as_of_date: asOfDate,
      split_name: fields[indexes.splitName],
      scenario_id: scenarioId,
      scenario_family: fields[indexes.scenarioFamily] || scenario?.family || null,
      scenario_training_role: scenario?.trainingRole ?? null,
      protected_window: scenario?.protectedWindow ?? false,
      regime_60d: fields[indexes.regime60d],
      prepare_episode_label: Number(fields[indexes.prepareEpisodeLabel] || 0),
      primary_action_level:
        indexes.primaryActionLevel >= 0 ? fields[indexes.primaryActionLevel] || null : null,
      score,
      relative_day: relativeDay,
      bucket: bucket ? bucketName(bucket) : null
    });
  }

  return { rows, skipped, scoreColumn };
}

function summarizeBuckets(rows) {
  return DEFAULT_BUCKETS.map((bucket) => {
    const name = bucketName(bucket);
    const bucketRows = rows.filter((row) => row.bucket === name);
    const scores = bucketRows.map((row) => row.score).sort((left, right) => left - right);
    return {
      bucket: name,
      start_day: bucket[0],
      end_day: bucket[1],
      row_count: bucketRows.length,
      scenario_count: new Set(bucketRows.map((row) => row.scenario_id).filter(Boolean)).size,
      avg_score: round(scores.reduce((sum, value) => sum + value, 0) / Math.max(1, scores.length)),
      p50_score: round(quantile(scores, 0.5)),
      p90_score: round(quantile(scores, 0.9)),
      p95_score: round(quantile(scores, 0.95)),
      max_score: round(scores.at(-1))
    };
  });
}

function precisionAtK(rows, bucketSummaries) {
  const ranked = [...rows].sort((left, right) => right.score - left.score);
  const bucketTotals = new Map(bucketSummaries.map((row) => [row.bucket, row.row_count]));
  return options.kValues.flatMap((k) => {
    const top = ranked.slice(0, k);
    return DEFAULT_BUCKETS.map((bucket) => {
      const name = bucketName(bucket);
      const hits = top.filter((row) => row.bucket === name);
      const scenarios = new Set(hits.map((row) => row.scenario_id).filter(Boolean));
      const total = bucketTotals.get(name) ?? 0;
      return {
        k,
        bucket: name,
        start_day: bucket[0],
        end_day: bucket[1],
        top_k_hit_count: hits.length,
        precision_at_k: round(hits.length / Math.max(1, k)),
        recall_at_k: round(hits.length / Math.max(1, total)),
        scenario_hit_count: scenarios.size,
        first_hit_date: hits.at(0)?.as_of_date ?? null,
        first_hit_score: round(hits.at(0)?.score ?? null)
      };
    });
  });
}

function thresholdRows(rows, bucketSummaries) {
  const bucketTotals = new Map(bucketSummaries.map((row) => [row.bucket, row.row_count]));
  return options.thresholds.flatMap((threshold) => {
    const selected = rows.filter((row) => row.score >= threshold);
    return DEFAULT_BUCKETS.map((bucket) => {
      const name = bucketName(bucket);
      const hits = selected.filter((row) => row.bucket === name);
      const scenarios = new Set(hits.map((row) => row.scenario_id).filter(Boolean));
      return {
        threshold,
        bucket: name,
        selected_count: selected.length,
        bucket_hit_count: hits.length,
        precision_share: round(hits.length / Math.max(1, selected.length)),
        recall_at_threshold: round(hits.length / Math.max(1, bucketTotals.get(name) ?? 0)),
        scenario_hit_count: scenarios.size
      };
    });
  });
}

function summarizeTopKComposition(rows) {
  const ranked = [...rows].sort((left, right) => right.score - left.score);
  return options.kValues.flatMap((k) => {
    const top = ranked.slice(0, k);
    const groups = new Map();
    for (const row of top) {
      const bucket = rowBucket(row);
      const group = groups.get(bucket) ?? {
        k,
        bucket,
        row_count: 0,
        share: 0,
        scenario_count: 0,
        no_scenario_count: 0,
        first_date: null,
        first_score: null,
        scenario_ids: new Set()
      };
      group.row_count += 1;
      if (row.scenario_id) {
        group.scenario_ids.add(row.scenario_id);
      } else {
        group.no_scenario_count += 1;
      }
      if (!group.first_date) {
        group.first_date = row.as_of_date;
        group.first_score = row.score;
      }
      groups.set(bucket, group);
    }
    return [...groups.values()]
      .map((group) => ({
        k: group.k,
        bucket: group.bucket,
        row_count: group.row_count,
        share: round(group.row_count / Math.max(1, k)),
        scenario_count: group.scenario_ids.size,
        no_scenario_count: group.no_scenario_count,
        first_date: group.first_date,
        first_score: round(group.first_score),
        scenario_ids: [...group.scenario_ids].sort().join("|")
      }))
      .sort((left, right) => right.row_count - left.row_count || left.bucket.localeCompare(right.bucket));
  });
}

function summarizeTopScenarios(rows) {
  const maxK = Math.max(...options.kValues);
  const top = [...rows].sort((left, right) => right.score - left.score).slice(0, maxK);
  const groups = new Map();
  for (const row of top) {
    const key = row.scenario_id ?? "no_scenario";
    const group = groups.get(key) ?? {
      scenario_id: key,
      scenario_family: row.scenario_family ?? null,
      scenario_training_role: row.scenario_training_role ?? null,
      protected_window: row.protected_window,
      row_count: 0,
      max_score: 0,
      first_date: row.as_of_date,
      first_relative_day: row.relative_day,
      bucket_counts: new Map()
    };
    group.row_count += 1;
    group.max_score = Math.max(group.max_score, row.score);
    const bucket = rowBucket(row);
    group.bucket_counts.set(bucket, (group.bucket_counts.get(bucket) ?? 0) + 1);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({
      scenario_id: group.scenario_id,
      scenario_family: group.scenario_family,
      scenario_training_role: group.scenario_training_role,
      protected_window: group.protected_window,
      row_count_top_max_k: group.row_count,
      share_top_max_k: round(group.row_count / Math.max(1, maxK)),
      max_score: round(group.max_score),
      first_date: group.first_date,
      first_relative_day: group.first_relative_day,
      bucket_counts: [...group.bucket_counts.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([bucket, count]) => `${bucket}=${count}`)
        .join("|")
    }))
    .sort((left, right) => right.row_count_top_max_k - left.row_count_top_max_k);
}

function decisiveRead(bucketSummaries, thresholdRowsByBucket) {
  const early = bucketSummaries.filter((row) =>
    ["-120_-90", "-90_-60", "-60_-30"].includes(row.bucket)
  );
  const weakEarly = early.every((row) => (row.p95_score ?? 0) < 0.3);
  const selectedEarly = thresholdRowsByBucket
    .filter((row) => row.threshold === 0.3 && ["-120_-90", "-90_-60"].includes(row.bucket))
    .reduce((sum, row) => sum + row.bucket_hit_count, 0);
  if (weakEarly && selectedEarly === 0) {
    return "no_go_current_feature_space_pre60_signal_weak";
  }
  return "investigate_pre0_signal_before_relabel";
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
  return [
    header.join(","),
    ...rows.map((row) => header.map((name) => csvEscape(row[name])).join(","))
  ].join("\n");
}

function renderSvg(bucketSummaries, thresholdRowsByBucket) {
  const width = 920;
  const height = 360;
  const margin = { left: 70, right: 30, top: 25, bottom: 70 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const buckets = bucketSummaries.map((row) => row.bucket);
  const x = (index) => margin.left + (index + 0.5) * (plotWidth / buckets.length);
  const y = (value) => margin.top + plotHeight - Math.max(0, Math.min(1, value)) * plotHeight;
  const p95Path = bucketSummaries
    .map((row, index) => `${index === 0 ? "M" : "L"} ${x(index)} ${y(row.p95_score ?? 0)}`)
    .join(" ");
  const recall03 = buckets.map((bucket) => {
    const row = thresholdRowsByBucket.find(
      (candidate) => candidate.threshold === 0.3 && candidate.bucket === bucket
    );
    return row?.recall_at_threshold ?? 0;
  });
  const recallPath = recall03
    .map((value, index) => `${index === 0 ? "M" : "L"} ${x(index)} ${y(value)}`)
    .join(" ");
  const labels = buckets
    .map(
      (bucket, index) =>
        `<text x="${x(index)}" y="${height - 35}" text-anchor="middle" font-size="11">${bucket}</text>`
    )
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="white"/>
  <text x="${margin.left}" y="18" font-size="14" font-family="Arial">Lead-time curve: p95 score and recall@threshold=0.30</text>
  <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${height - margin.bottom}" stroke="#444"/>
  <line x1="${margin.left}" y1="${height - margin.bottom}" x2="${width - margin.right}" y2="${height - margin.bottom}" stroke="#444"/>
  ${[0, 0.25, 0.5, 0.75, 1]
    .map(
      (tick) =>
        `<line x1="${margin.left - 4}" y1="${y(tick)}" x2="${width - margin.right}" y2="${y(tick)}" stroke="#ddd"/><text x="${
          margin.left - 10
        }" y="${y(tick) + 4}" text-anchor="end" font-size="11">${tick.toFixed(2)}</text>`
    )
    .join("\n")}
  <path d="${p95Path}" fill="none" stroke="#1664c0" stroke-width="2"/>
  <path d="${recallPath}" fill="none" stroke="#c2410c" stroke-width="2"/>
  ${bucketSummaries
    .map(
      (row, index) =>
        `<circle cx="${x(index)}" cy="${y(row.p95_score ?? 0)}" r="4" fill="#1664c0"><title>${row.bucket} p95=${row.p95_score}</title></circle>`
    )
    .join("\n")}
  ${recall03
    .map(
      (value, index) =>
        `<circle cx="${x(index)}" cy="${y(value)}" r="4" fill="#c2410c"><title>${buckets[index]} recall@0.30=${value}</title></circle>`
    )
    .join("\n")}
  ${labels}
  <text x="${width - 260}" y="35" font-size="12" fill="#1664c0">blue: p95 final probability</text>
  <text x="${width - 260}" y="52" font-size="12" fill="#c2410c">orange: recall @ threshold 0.30</text>
</svg>
`;
}

async function main() {
  const { rows, skipped, scoreColumn } = await loadRows();
  const bucketSummaries = summarizeBuckets(rows);
  const precisionRows = precisionAtK(rows, bucketSummaries);
  const thresholdSummary = thresholdRows(rows, bucketSummaries);
  const topKComposition = summarizeTopKComposition(rows);
  const topScenarios = summarizeTopScenarios(rows);
  const artifact = {
    generated_at: new Date().toISOString(),
    slice_csv: options.sliceCsv,
    scenario_catalog: options.scenarioCatalog,
    horizon_days: options.horizonDays,
    score_column: scoreColumn,
    row_count: rows.length,
    skipped_row_count: skipped,
    bucket_summaries: bucketSummaries,
    precision_at_k: precisionRows,
    threshold_summary: thresholdSummary,
    top_k_composition: topKComposition,
    top_scenarios: topScenarios,
    decision: decisiveRead(bucketSummaries, thresholdSummary)
  };

  await mkdir(options.outputDir, { recursive: true });
  const stem = basename(options.sliceCsv, ".csv").replace("formal-probability-slice", "leadtime-curve");
  const jsonPath = resolve(options.outputDir, `${stem}.json`);
  const bucketCsvPath = resolve(options.outputDir, `${stem}-buckets.csv`);
  const precisionCsvPath = resolve(options.outputDir, `${stem}-precision-at-k.csv`);
  const thresholdCsvPath = resolve(options.outputDir, `${stem}-thresholds.csv`);
  const compositionCsvPath = resolve(options.outputDir, `${stem}-top-k-composition.csv`);
  const scenariosCsvPath = resolve(options.outputDir, `${stem}-top-scenarios.csv`);
  const svgPath = resolve(options.outputDir, `${stem}.svg`);

  await writeFile(jsonPath, JSON.stringify(artifact, null, 2));
  await writeFile(bucketCsvPath, renderCsv(bucketSummaries));
  await writeFile(precisionCsvPath, renderCsv(precisionRows));
  await writeFile(thresholdCsvPath, renderCsv(thresholdSummary));
  await writeFile(compositionCsvPath, renderCsv(topKComposition));
  await writeFile(scenariosCsvPath, renderCsv(topScenarios));
  await writeFile(svgPath, renderSvg(bucketSummaries, thresholdSummary));

  console.log("Formal lead-time curve exported.");
  console.log(`  rows       : ${rows.length}`);
  console.log(`  score      : ${scoreColumn}`);
  console.log(`  decision   : ${artifact.decision}`);
  console.log(`  json       : ${jsonPath}`);
  console.log(`  buckets    : ${bucketCsvPath}`);
  console.log(`  precision  : ${precisionCsvPath}`);
  console.log(`  thresholds : ${thresholdCsvPath}`);
  console.log(`  composition: ${compositionCsvPath}`);
  console.log(`  scenarios  : ${scenariosCsvPath}`);
  console.log(`  svg        : ${svgPath}`);
}

main().catch((error) => {
  console.error(`Formal lead-time curve failed: ${error?.message ?? error}`);
  process.exit(1);
});
