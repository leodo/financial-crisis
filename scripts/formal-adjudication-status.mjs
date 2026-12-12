#!/usr/bin/env node
// Summarizes adjudication progress for formal manual-review CSVs.
//
// This is a read-only progress tracker. It never infers adjudicated_class,
// never fills labels, and never feeds pending/manual-review rows into training.

import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import readline from "node:readline";

const REQUIRED_COLUMNS = [
  "cluster_id",
  "adjudicated_class",
  "allowed_classes",
  "start_date",
  "end_date",
  "peak_date",
  "provisional_class",
  "adjudication_notes"
];

const OPTIONAL_COLUMNS = [
  "review_priority",
  "review_focus",
  "event_row_count",
  "event_indicators",
  "peak_score",
  "nearest_scenario_id",
  "nearest_days_to_crisis_start"
];

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    adjudicationCsv: "",
    outputJson: "",
    outputMarkdown: "",
    maxTargets: 15,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--adjudication-csv") {
      parsed.adjudicationCsv = requireValue(args, ++index, arg);
    } else if (arg === "--output-json") {
      parsed.outputJson = requireValue(args, ++index, arg);
    } else if (arg === "--output-md") {
      parsed.outputMarkdown = requireValue(args, ++index, arg);
    } else if (arg === "--max-targets") {
      parsed.maxTargets = Number(requireValue(args, ++index, arg));
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown adjudication status option: ${arg}`);
    }
  }

  if (!parsed.adjudicationCsv) {
    throw new Error("--adjudication-csv is required");
  }
  if (!Number.isInteger(parsed.maxTargets) || parsed.maxTargets < 0) {
    throw new Error("--max-targets must be a non-negative integer");
  }

  parsed.root = resolve(parsed.root);
  parsed.adjudicationCsv = resolve(parsed.root, parsed.adjudicationCsv);
  if (parsed.outputJson) {
    parsed.outputJson = resolve(parsed.root, parsed.outputJson);
  }
  if (parsed.outputMarkdown) {
    parsed.outputMarkdown = resolve(parsed.root, parsed.outputMarkdown);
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
  console.log(`Usage: node scripts/formal-adjudication-status.mjs --adjudication-csv PATH [options]

Summarizes adjudication completion and review queue status without inferring labels.

Options:
  --output-json PATH    Optional JSON status report path
  --output-md PATH      Optional Markdown status report path
  --max-targets N       Pending targets to show, default 15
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

async function loadRows(path) {
  const rows = [];
  let header = null;
  let indexes = null;
  const lines = readline.createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity
  });

  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      const missing = REQUIRED_COLUMNS.filter((name) => !header.includes(name));
      if (missing.length > 0) {
        throw new Error(`adjudication CSV is missing required columns: ${missing.join(", ")}`);
      }
      indexes = Object.fromEntries(header.map((name, index) => [name, index]));
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    const fields = parseCsvLine(line);
    rows.push(
      Object.fromEntries(
        header.map((name) => [name, (fields[indexes[name]] ?? "").trim()])
      )
    );
  }

  return {
    header,
    rows
  };
}

function numberOrZero(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasEvents(row) {
  return numberOrZero(row.event_row_count) > 0;
}

function priorityRank(priority) {
  const match = String(priority || "P9").match(/^P(\d+)/);
  return match ? Number(match[1]) : 9;
}

function increment(map, key) {
  const normalized = key || "(blank)";
  map.set(normalized, (map.get(normalized) ?? 0) + 1);
}

function incrementSplit(map, value) {
  const parts = String(value || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    increment(map, "(blank)");
    return;
  }
  for (const part of parts) {
    increment(map, part);
  }
}

function orderedObject(map) {
  return Object.fromEntries(
    [...map.entries()].sort((left, right) => {
      if (right[1] !== left[1]) {
        return right[1] - left[1];
      }
      return left[0].localeCompare(right[0]);
    })
  );
}

function completionPct(completed, total) {
  if (total === 0) {
    return 0;
  }
  return Math.round((completed / total) * 1000) / 10;
}

function buildSummary(rows, header) {
  const byClass = new Map();
  const byPriority = new Map();
  const byProvisionalClass = new Map();
  const byReviewFocus = new Map();
  const pendingByPriority = new Map();
  const eventBackedByPriority = new Map();
  const completedByPriority = new Map();
  const optionalColumnsPresent = OPTIONAL_COLUMNS.filter((name) => header.includes(name));
  const optionalColumnsMissing = OPTIONAL_COLUMNS.filter((name) => !header.includes(name));

  let completed = 0;
  let pending = 0;
  let eventBacked = 0;
  let eventBackedPending = 0;
  let eventBackedCompleted = 0;
  let notesFilled = 0;

  for (const row of rows) {
    const adjudicatedClass = row.adjudicated_class || "";
    const priority = row.review_priority || "(blank)";
    const rowHasEvents = hasEvents(row);

    increment(byPriority, priority);
    increment(byProvisionalClass, row.provisional_class);
    incrementSplit(byReviewFocus, row.review_focus);

    if (row.adjudication_notes) {
      notesFilled += 1;
    }
    if (rowHasEvents) {
      eventBacked += 1;
      increment(eventBackedByPriority, priority);
    }

    if (adjudicatedClass) {
      completed += 1;
      increment(byClass, adjudicatedClass);
      increment(completedByPriority, priority);
      if (rowHasEvents) {
        eventBackedCompleted += 1;
      }
    } else {
      pending += 1;
      increment(pendingByPriority, priority);
      if (rowHasEvents) {
        eventBackedPending += 1;
      }
    }
  }

  const pendingTargets = rows
    .filter((row) => !row.adjudicated_class)
    .sort((left, right) => {
      const priorityDiff = priorityRank(left.review_priority) - priorityRank(right.review_priority);
      if (priorityDiff !== 0) {
        return priorityDiff;
      }
      const eventDiff = numberOrZero(right.event_row_count) - numberOrZero(left.event_row_count);
      if (eventDiff !== 0) {
        return eventDiff;
      }
      const scoreDiff = numberOrZero(right.peak_score) - numberOrZero(left.peak_score);
      if (scoreDiff !== 0) {
        return scoreDiff;
      }
      return String(left.peak_date).localeCompare(String(right.peak_date));
    })
    .slice(0, options.maxTargets)
    .map((row) => ({
      cluster_id: row.cluster_id,
      review_priority: row.review_priority || "(blank)",
      start_date: row.start_date,
      end_date: row.end_date,
      peak_date: row.peak_date,
      peak_score: row.peak_score || "",
      event_row_count: row.event_row_count || "0",
      provisional_class: row.provisional_class,
      review_focus: row.review_focus || "",
      nearest_scenario_id: row.nearest_scenario_id || "",
      nearest_days_to_crisis_start: row.nearest_days_to_crisis_start || ""
    }));

  return {
    generated_at: new Date().toISOString(),
    note: "read-only adjudication status; does not infer or fill adjudicated_class",
    csv: options.adjudicationCsv,
    rows: rows.length,
    completed,
    pending,
    completion_pct: completionPct(completed, rows.length),
    notes_filled: notesFilled,
    event_backed: eventBacked,
    event_backed_completed: eventBackedCompleted,
    event_backed_pending: eventBackedPending,
    optional_columns_present: optionalColumnsPresent,
    optional_columns_missing: optionalColumnsMissing,
    by_class: orderedObject(byClass),
    by_priority: orderedObject(byPriority),
    pending_by_priority: orderedObject(pendingByPriority),
    completed_by_priority: orderedObject(completedByPriority),
    event_backed_by_priority: orderedObject(eventBackedByPriority),
    by_provisional_class: orderedObject(byProvisionalClass),
    by_review_focus: orderedObject(byReviewFocus),
    next_pending_targets: pendingTargets
  };
}

function renderMap(object) {
  const entries = Object.entries(object);
  if (entries.length === 0) {
    return "(none)";
  }
  return entries.map(([key, value]) => `${key}=${value}`).join(", ");
}

function renderConsole(summary) {
  console.log("Formal adjudication status complete.");
  console.log(`  csv                    : ${summary.csv}`);
  console.log(`  rows                   : ${summary.rows}`);
  console.log(`  completed              : ${summary.completed}`);
  console.log(`  pending                : ${summary.pending}`);
  console.log(`  completion             : ${summary.completion_pct}%`);
  console.log(`  notes filled           : ${summary.notes_filled}`);
  console.log(`  event-backed rows      : ${summary.event_backed}`);
  console.log(`  event-backed pending   : ${summary.event_backed_pending}`);
  console.log(`  event-backed completed : ${summary.event_backed_completed}`);
  console.log(`  pending by priority    : ${renderMap(summary.pending_by_priority)}`);
  console.log(`  completed by class     : ${renderMap(summary.by_class)}`);
  console.log(`  provisional classes    : ${renderMap(summary.by_provisional_class)}`);
  if (summary.optional_columns_missing.length > 0) {
    console.log(`  optional missing       : ${summary.optional_columns_missing.join(", ")}`);
  }
  if (summary.next_pending_targets.length > 0) {
    console.log("  next pending targets:");
    for (const target of summary.next_pending_targets) {
      console.log(
        `    ${target.review_priority} ${target.cluster_id} ${target.start_date}..${target.end_date}` +
          ` peak=${target.peak_date} score=${target.peak_score || "(blank)"}` +
          ` events=${target.event_row_count} provisional=${target.provisional_class}`
      );
    }
  }
}

function renderMarkdown(summary) {
  const lines = [
    "# Formal Adjudication Status",
    "",
    `Generated at: ${summary.generated_at}`,
    "",
    "> Read-only status report. This does not infer or fill `adjudicated_class`.",
    "",
    "## Summary",
    "",
    `- CSV: \`${summary.csv}\``,
    `- Rows: ${summary.rows}`,
    `- Completed: ${summary.completed}`,
    `- Pending: ${summary.pending}`,
    `- Completion: ${summary.completion_pct}%`,
    `- Event-backed rows: ${summary.event_backed}`,
    `- Event-backed pending: ${summary.event_backed_pending}`,
    `- Event-backed completed: ${summary.event_backed_completed}`,
    "",
    "## Pending By Priority",
    "",
    renderBulletMap(summary.pending_by_priority),
    "",
    "## Completed By Class",
    "",
    renderBulletMap(summary.by_class),
    "",
    "## Provisional Classes",
    "",
    renderBulletMap(summary.by_provisional_class),
    "",
    "## Next Pending Targets",
    ""
  ];

  if (summary.next_pending_targets.length === 0) {
    lines.push("- (none)");
  } else {
    for (const target of summary.next_pending_targets) {
      lines.push(
        `- ${target.review_priority} \`${target.cluster_id}\` ` +
          `${target.start_date}..${target.end_date}, peak ${target.peak_date}, ` +
          `score ${target.peak_score || "(blank)"}, events ${target.event_row_count}, ` +
          `provisional ${target.provisional_class}`
      );
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function renderBulletMap(object) {
  const entries = Object.entries(object);
  if (entries.length === 0) {
    return "- (none)";
  }
  return entries.map(([key, value]) => `- ${key}: ${value}`).join("\n");
}

async function writeTextFile(path, content) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, "utf8");
}

async function main() {
  const { header, rows } = await loadRows(options.adjudicationCsv);
  const summary = buildSummary(rows, header);
  renderConsole(summary);

  if (options.outputJson) {
    await writeTextFile(options.outputJson, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`  json output            : ${options.outputJson}`);
  }
  if (options.outputMarkdown) {
    await writeTextFile(options.outputMarkdown, renderMarkdown(summary));
    console.log(`  markdown output        : ${options.outputMarkdown}`);
  }
}

main().catch((error) => {
  console.error(`Formal adjudication status failed: ${error?.message ?? error}`);
  process.exit(1);
});
