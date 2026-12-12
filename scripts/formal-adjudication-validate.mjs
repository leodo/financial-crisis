#!/usr/bin/env node
// Validates a human-filled formal high-score adjudication CSV.
//
// This script is intentionally narrow: it checks that humans filled
// adjudicated_class / adjudication_notes in a policy-compatible way. It never
// infers classes from model scores, contributions, or regimes.

import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import readline from "node:readline";

const VALID_CLASSES = new Set([
  "near_miss_prepare_positive",
  "protected_context_positive",
  "true_false_positive",
  "post_crisis_cooldown",
  "current_stress_watch",
  "ignore_for_prepare_eval"
]);

const NOTE_REQUIRED_CLASSES = new Set([
  "near_miss_prepare_positive",
  "true_false_positive",
  "post_crisis_cooldown",
  "ignore_for_prepare_eval"
]);

const NOTE_RECOMMENDED_CLASSES = new Set([
  "protected_context_positive",
  "current_stress_watch"
]);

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

const options = parseArgs(process.argv.slice(2));

function todayLocalDate() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseArgs(args) {
  const parsed = {
    adjudicationCsv: "",
    horizonDays: 60,
    asOfDate: todayLocalDate(),
    requireComplete: false,
    strictWarnings: false,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--adjudication-csv") {
      parsed.adjudicationCsv = requireValue(args, ++index, arg);
    } else if (arg === "--horizon-days") {
      parsed.horizonDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--as-of-date") {
      parsed.asOfDate = requireValue(args, ++index, arg);
    } else if (arg === "--require-complete") {
      parsed.requireComplete = true;
    } else if (arg === "--strict-warnings") {
      parsed.strictWarnings = true;
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown adjudication validation option: ${arg}`);
    }
  }

  if (!parsed.adjudicationCsv) {
    throw new Error("--adjudication-csv is required");
  }
  if (!Number.isFinite(parsed.horizonDays) || parsed.horizonDays <= 0) {
    throw new Error("--horizon-days must be a positive number");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(parsed.asOfDate)) {
    throw new Error("--as-of-date must be YYYY-MM-DD");
  }

  parsed.root = resolve(parsed.root);
  parsed.adjudicationCsv = resolve(parsed.root, parsed.adjudicationCsv);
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
  console.log(`Usage: node scripts/formal-adjudication-validate.mjs --adjudication-csv PATH [options]

Validates a human-filled high-score no_scenario adjudication CSV.

Options:
  --require-complete   Fail if any adjudicated_class is blank
  --strict-warnings    Treat warnings as failures
  --horizon-days N     Forward window for current_stress_watch checks, default 60
  --as-of-date YYYY-MM-DD
                       Review date used for pending-window checks, default today
  --root DIR           Repository root, default current directory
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
  return rows;
}

function allowedClasses(row) {
  return new Set(
    row.allowed_classes
      .split("|")
      .map((value) => value.trim())
      .filter(Boolean)
  );
}

function addIssue(issues, row, severity, message) {
  issues.push({
    severity,
    cluster_id: row.cluster_id || "(missing)",
    peak_date: row.peak_date || "(missing)",
    adjudicated_class: row.adjudicated_class || "(blank)",
    message
  });
}

function validateRow(row, issues, summary) {
  const klass = row.adjudicated_class;
  const allowed = allowedClasses(row);
  if (!klass) {
    summary.pending += 1;
    if (options.requireComplete) {
      addIssue(issues, row, "error", "adjudicated_class is blank while --require-complete is set");
    }
    return;
  }

  summary.completed += 1;
  summary.by_class.set(klass, (summary.by_class.get(klass) ?? 0) + 1);

  if (!VALID_CLASSES.has(klass)) {
    addIssue(issues, row, "error", `unknown adjudicated_class ${klass}`);
    return;
  }
  if (!allowed.has(klass)) {
    addIssue(issues, row, "error", `adjudicated_class ${klass} is not listed in row allowed_classes`);
  }
  if (NOTE_REQUIRED_CLASSES.has(klass) && !row.adjudication_notes) {
    addIssue(issues, row, "error", `${klass} requires non-empty adjudication_notes`);
  }
  if (NOTE_RECOMMENDED_CLASSES.has(klass) && !row.adjudication_notes) {
    addIssue(issues, row, "warning", `${klass} should include adjudication_notes`);
  }
  if (klass === "current_stress_watch") {
    const forwardEnd = dayNumber(row.peak_date) + options.horizonDays;
    if (forwardEnd <= dayNumber(options.asOfDate) && !row.adjudication_notes) {
      addIssue(
        issues,
        row,
        "warning",
        "current_stress_watch forward window has elapsed; notes should state what remains unresolved"
      );
    }
  }
}

function renderIssue(issue) {
  return `${issue.severity.toUpperCase()} ${issue.cluster_id} ${issue.peak_date} ${issue.adjudicated_class}: ${issue.message}`;
}

async function main() {
  const rows = await loadRows(options.adjudicationCsv);
  const issues = [];
  const summary = {
    total: rows.length,
    completed: 0,
    pending: 0,
    by_class: new Map()
  };

  const seen = new Set();
  for (const row of rows) {
    if (!row.cluster_id) {
      addIssue(issues, row, "error", "cluster_id is blank");
    } else if (seen.has(row.cluster_id)) {
      addIssue(issues, row, "error", "duplicate cluster_id");
    }
    seen.add(row.cluster_id);
    validateRow(row, issues, summary);
  }

  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");

  console.log("Formal adjudication validation complete.");
  console.log(`  csv             : ${options.adjudicationCsv}`);
  console.log(`  rows            : ${summary.total}`);
  console.log(`  completed       : ${summary.completed}`);
  console.log(`  pending         : ${summary.pending}`);
  console.log(`  errors          : ${errors.length}`);
  console.log(`  warnings        : ${warnings.length}`);
  if (summary.by_class.size > 0) {
    console.log(
      `  by class        : ${[...summary.by_class.entries()]
        .map(([klass, count]) => `${klass}=${count}`)
        .join(", ")}`
    );
  }
  for (const issue of issues) {
    console.log(`  ${renderIssue(issue)}`);
  }

  if (errors.length > 0 || (options.strictWarnings && warnings.length > 0)) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(`Formal adjudication validation failed: ${error?.message ?? error}`);
  process.exit(1);
});
