#!/usr/bin/env node
// Runs the read-only FP episode adjudication review workflow end to end.
//
// This orchestrates existing evidence-formatting tools. It never infers or
// populates adjudicated_class and never writes training labels.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const DEFAULT_OUTPUT_ROOT = "artifacts/research/leadtime-audit";
const DEFAULT_SQLITE_PATH = "data/fc-local.sqlite";

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    episodeCsv: "",
    sliceCsv: "",
    sqlitePath: DEFAULT_SQLITE_PATH,
    outputRoot: DEFAULT_OUTPUT_ROOT,
    horizonDays: 60,
    maxEpisodes: 50,
    fromDate: "",
    toDate: "",
    skipEventExport: false,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--episode-csv") {
      parsed.episodeCsv = requireValue(args, ++index, arg);
    } else if (arg === "--slice-csv") {
      parsed.sliceCsv = requireValue(args, ++index, arg);
    } else if (arg === "--sqlite-path") {
      parsed.sqlitePath = requireValue(args, ++index, arg);
    } else if (arg === "--output-root") {
      parsed.outputRoot = requireValue(args, ++index, arg);
    } else if (arg === "--horizon-days") {
      parsed.horizonDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--max-episodes") {
      parsed.maxEpisodes = Number(requireValue(args, ++index, arg));
    } else if (arg === "--from-date") {
      parsed.fromDate = requireValue(args, ++index, arg);
    } else if (arg === "--to-date") {
      parsed.toDate = requireValue(args, ++index, arg);
    } else if (arg === "--skip-event-export") {
      parsed.skipEventExport = true;
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown FP episode review workflow option: ${arg}`);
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
  parsed.sqlitePath = resolve(parsed.root, parsed.sqlitePath);
  parsed.outputRoot = resolve(parsed.root, parsed.outputRoot);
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
  console.log(`Usage: node scripts/formal-fp-episode-review-workflow.mjs --episode-csv PATH --slice-csv PATH [options]

Runs FP episode adjudication, event evidence export, evidence pack generation,
validator, and enriched review-pack rendering.

Options:
  --from-date YYYY-MM-DD      Include episodes overlapping this date or later
  --to-date YYYY-MM-DD        Include episodes overlapping this date or earlier
  --sqlite-path PATH          SQLite path, default ${DEFAULT_SQLITE_PATH}
  --output-root DIR           Output root, default ${DEFAULT_OUTPUT_ROOT}
  --horizon-days N            Review horizon, default 60
  --max-episodes N            Max episodes, default 50
  --skip-event-export         Do not query SQLite event evidence
  --root DIR                  Repository root, default current directory
`);
}

function runStep(label, command, args) {
  const result = spawnSync(command, args, {
    cwd: options.root,
    encoding: "utf8",
    shell: false
  });
  if (result.stdout) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
  return {
    label,
    command,
    args,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim()
  };
}

function adjudicationStem() {
  return basename(options.episodeCsv, ".csv").replace(
    "rule-action-policy-eval-top-lifecycle-v2-fp-episodes",
    `fp-episode-adjudication-${options.horizonDays}d`
  );
}

function readJsonIfExists(path) {
  if (!existsSync(path)) {
    return null;
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

function workflowSubdir() {
  return options.fromDate || options.toDate ? "windowed" : "";
}

async function main() {
  const subdir = workflowSubdir();
  const adjudicationDir = resolve(options.outputRoot, "episode-adjudication", subdir);
  const eventDir = resolve(options.outputRoot, "episode-events", subdir);
  const evidenceDir = resolve(options.outputRoot, "episode-evidence", subdir);
  await Promise.all([mkdir(adjudicationDir, { recursive: true }), mkdir(eventDir, { recursive: true }), mkdir(evidenceDir, { recursive: true })]);

  const stem = adjudicationStem();
  const manualReviewCsv = join(adjudicationDir, `${stem}-manual-review.csv`);
  const eventStem = basename(manualReviewCsv, ".csv").replace(/-manual-review$/, "");
  const eventCsv = join(eventDir, `${eventStem}-event-evidence.csv`);
  const eventJson = join(eventDir, `${eventStem}-event-evidence.json`);
  const enrichedManualReviewCsv = join(evidenceDir, `${eventStem}-enriched-manual-review.csv`);
  const enrichedReviewPackMd = join(evidenceDir, `${eventStem}-enriched-review-pack.md`);
  const reviewQueueCsv = join(evidenceDir, `${eventStem}-review-queue.csv`);
  const reviewQueueMd = join(evidenceDir, `${eventStem}-review-queue.md`);
  const manifestPath = join(evidenceDir, `${eventStem}-review-workflow.json`);

  const steps = [];
  const adjudicationArgs = [
    "scripts/formal-fp-episode-adjudication.mjs",
    "--episode-csv",
    options.episodeCsv,
    "--slice-csv",
    options.sliceCsv,
    "--horizon-days",
    String(options.horizonDays),
    "--max-episodes",
    String(options.maxEpisodes),
    "--output-dir",
    adjudicationDir
  ];
  if (options.fromDate) {
    adjudicationArgs.push("--from-date", options.fromDate);
  }
  if (options.toDate) {
    adjudicationArgs.push("--to-date", options.toDate);
  }
  steps.push(runStep("fp episode adjudication", "node", adjudicationArgs));

  let eventRows = 0;
  let windowsWithEvents = 0;
  if (!options.skipEventExport) {
    if (!existsSync(options.sqlitePath)) {
      throw new Error(`SQLite database not found: ${options.sqlitePath}; pass --skip-event-export to continue without event evidence`);
    }
    steps.push(
      runStep("event evidence export", "python", [
        "scripts/formal-episode-event-evidence-export.py",
        "--adjudication-csv",
        manualReviewCsv,
        "--sqlite-path",
        options.sqlitePath,
        "--output-dir",
        eventDir
      ])
    );
    const eventPayload = readJsonIfExists(eventJson);
    eventRows = eventPayload?.event_rows ?? 0;
    windowsWithEvents = eventPayload?.windows_with_events ?? 0;
  }

  const evidenceArgs = [
    "scripts/formal-fp-episode-evidence-pack.mjs",
    "--adjudication-csv",
    manualReviewCsv,
    "--slice-csv",
    options.sliceCsv,
    "--output-dir",
    evidenceDir
  ];
  if (!options.skipEventExport) {
    evidenceArgs.push("--event-csv", eventCsv);
  }
  steps.push(runStep("evidence pack", "node", evidenceArgs));

  steps.push(
    runStep("validate enriched manual review", "node", [
      "scripts/formal-adjudication-validate.mjs",
      "--adjudication-csv",
      enrichedManualReviewCsv
    ])
  );

  steps.push(
    runStep("render enriched review pack", "node", [
      "scripts/formal-adjudication-review-pack.mjs",
      "--adjudication-csv",
      enrichedManualReviewCsv,
      "--output",
      enrichedReviewPackMd
    ])
  );

  const manifest = {
    generated_at: new Date().toISOString(),
    note: "read-only review workflow; does not infer adjudicated_class or update labels",
    inputs: {
      episode_csv: options.episodeCsv,
      slice_csv: options.sliceCsv,
      sqlite_path: options.skipEventExport ? null : options.sqlitePath,
      from_date: options.fromDate || null,
      to_date: options.toDate || null,
      horizon_days: options.horizonDays,
      max_episodes: options.maxEpisodes
    },
    outputs: {
      manual_review_csv: manualReviewCsv,
      event_csv: options.skipEventExport ? null : eventCsv,
      enriched_manual_review_csv: enrichedManualReviewCsv,
      enriched_review_pack_markdown: enrichedReviewPackMd,
      review_queue_csv: reviewQueueCsv,
      review_queue_markdown: reviewQueueMd
    },
    event_rows: eventRows,
    windows_with_events: windowsWithEvents,
    steps: steps.map((step) => ({
      label: step.label,
      command: step.command,
      args: step.args
    }))
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(
    JSON.stringify(
      {
        status: "ok",
        manifest: manifestPath,
        manual_review_csv: manualReviewCsv,
        enriched_manual_review_csv: enrichedManualReviewCsv,
        review_queue_csv: reviewQueueCsv,
        event_rows: eventRows,
        windows_with_events: windowsWithEvents
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(`Formal FP episode review workflow failed: ${error?.message ?? error}`);
  process.exit(1);
});
