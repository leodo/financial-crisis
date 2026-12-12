#!/usr/bin/env node
// Builds a human review packet for formal high-score adjudication CSVs.
//
// This is evidence formatting only. It deliberately does not infer or recommend
// adjudicated_class values from model scores, contributions, or regimes.

import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import readline from "node:readline";

const REQUIRED_COLUMNS = [
  "cluster_id",
  "adjudicated_class",
  "allowed_classes",
  "start_date",
  "end_date",
  "day_count",
  "peak_date",
  "peak_score",
  "split_names",
  "regime_60d_values",
  "provisional_class",
  "nearest_scenario_id",
  "nearest_days_to_crisis_start",
  "nearest_scenario_training_role",
  "peak_top_base_contributions",
  "peak_top_overlay_contributions",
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
    outputPath: "",
    horizonDays: 60,
    asOfDate: todayLocalDate(),
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--adjudication-csv") {
      parsed.adjudicationCsv = requireValue(args, ++index, arg);
    } else if (arg === "--output") {
      parsed.outputPath = requireValue(args, ++index, arg);
    } else if (arg === "--horizon-days") {
      parsed.horizonDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--as-of-date") {
      parsed.asOfDate = requireValue(args, ++index, arg);
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown adjudication review-pack option: ${arg}`);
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
  if (parsed.outputPath) {
    parsed.outputPath = resolve(parsed.root, parsed.outputPath);
  } else {
    parsed.outputPath = resolve(
      dirname(parsed.adjudicationCsv),
      `${basename(parsed.adjudicationCsv, ".csv")}-review-pack.md`
    );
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
  console.log(`Usage: node scripts/formal-adjudication-review-pack.mjs --adjudication-csv PATH [options]

Generates a Markdown review packet for a human-filled high-score adjudication CSV.

Options:
  --output PATH        Markdown output path; defaults beside the CSV
  --horizon-days N     Forward window shown in the checklist, default 60
  --as-of-date YYYY-MM-DD
                       Review date for calendar-only pending-window context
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

function addDays(dateText, offset) {
  return new Date((dayNumber(dateText) + offset) * 86_400_000).toISOString().slice(0, 10);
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

function mdEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function code(value) {
  return `\`${mdEscape(value || "(blank)")}\``;
}

function listPiped(value) {
  return value
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean);
}

function renderContributionList(value) {
  const items = listPiped(value);
  if (items.length === 0) {
    return "- `(none)`";
  }
  return items.map((item) => `- ${code(item)}`).join("\n");
}

function renderOptionalList(title, value) {
  const items = listPiped(value || "");
  if (items.length === 0) {
    return "";
  }
  return `\n### ${title}\n\n${items.map((item) => `- ${code(item)}`).join("\n")}\n`;
}

function renderEnrichedEvidence(row) {
  const optionalRows = [
    ["Evidence window", row.evidence_window_start && row.evidence_window_end ? `${row.evidence_window_start} .. ${row.evidence_window_end}` : ""],
    ["Review priority", row.review_priority],
    ["Review focus", row.review_focus],
    ["Episode max p60", row.episode_max_p60],
    ["Episode max p20", row.episode_max_p20],
    ["Evidence window max p60", row.evidence_window_max_p60],
    ["Event row count", row.event_row_count],
    ["Dominant feature families", row.dominant_feature_families]
  ].filter(([, value]) => value != null && String(value).trim() !== "");

  const optionalLists = [
    renderOptionalList("Adjudication Questions", row.adjudication_questions),
    renderOptionalList("Event Indicators", row.event_indicators),
    renderOptionalList("Event Peak Dates", row.event_peak_dates),
    renderOptionalList("Event Alerts", row.event_alert_reasons),
    renderOptionalList("Dominant Features", row.dominant_features)
  ].filter(Boolean);

  if (optionalRows.length === 0 && optionalLists.length === 0) {
    return "";
  }

  const table = optionalRows.length
    ? `\n### Enriched Evidence\n\n| Field | Value |\n| --- | --- |\n${optionalRows.map(([name, value]) => `| ${mdEscape(name)} | ${code(value)} |`).join("\n")}\n`
    : "";
  return `${table}${optionalLists.join("\n")}`;
}

function renderRow(row, index) {
  const forwardEnd = addDays(row.peak_date, options.horizonDays);
  const elapsed = dayNumber(forwardEnd) <= dayNumber(options.asOfDate);
  const allowed = listPiped(row.allowed_classes);
  return `## ${index + 1}. ${mdEscape(row.cluster_id)}

### Reviewer Fields

- Adjudicated class: ${code(row.adjudicated_class)}
- Adjudication notes: ${row.adjudication_notes ? mdEscape(row.adjudication_notes) : "`(blank)`"}
- Allowed classes: ${allowed.map(code).join(", ")}

### Cluster Evidence

| Field | Value |
| --- | --- |
| Window | ${code(`${row.start_date} .. ${row.end_date}`)} |
| Day count | ${code(row.day_count)} |
| Peak date | ${code(row.peak_date)} |
| Peak score | ${code(row.peak_score)} |
| Forward window end | ${code(forwardEnd)} |
| Forward window elapsed by ${mdEscape(options.asOfDate)} | ${code(elapsed ? "yes" : "no")} |
| Splits | ${code(row.split_names)} |
| Regime 60d | ${code(row.regime_60d_values)} |
| Provisional class | ${code(row.provisional_class)} |
| Nearest scenario | ${code(row.nearest_scenario_id)} |
| Nearest days to crisis start | ${code(row.nearest_days_to_crisis_start)} |
| Nearest scenario role | ${code(row.nearest_scenario_training_role)} |

### Peak Base Contributions

${renderContributionList(row.peak_top_base_contributions)}

### Peak Overlay Contributions

${renderContributionList(row.peak_top_overlay_contributions)}

${renderEnrichedEvidence(row)}

### Policy Checklist

- [ ] Does the peak fall inside a catalog protected window?
- [ ] Has the ${options.horizonDays}d forward window elapsed, and is the event still unresolved?
- [ ] Is this residual stress from an already cataloged crisis/cooldown?
- [ ] Is there a defensible new stress event inside ${code(`${row.peak_date} .. ${forwardEnd}`)}?
- [ ] If no defensible stress occurred, is this an explicit true false positive?
- [ ] If excluding as operational, is the data/regime/duplicate reason concrete?
- [ ] Are notes sufficient for a second reviewer to reproduce the decision?

`;
}

function renderMarkdown(rows) {
  const pending = rows.filter((row) => !row.adjudicated_class).length;
  const completed = rows.length - pending;
  const body = rows.map(renderRow).join("\n");
  return `# Formal High-Score Adjudication Review Pack

Generated from: \`${mdEscape(options.adjudicationCsv)}\`

This packet formats the manual-review CSV for human adjudication. It does not
infer, recommend, or populate \`adjudicated_class\`. The reviewer must apply
\`ADJUDICATION-POLICY.md\` and then update the CSV.

## Summary

- Rows: ${rows.length}
- Completed: ${completed}
- Pending: ${pending}
- Horizon days: ${options.horizonDays}
- As-of date: ${options.asOfDate}

## Class Notes

- \`near_miss_prepare_positive\`: notes must name the stress event and window.
- \`true_false_positive\`: notes must state why no stress is attributable.
- \`post_crisis_cooldown\`: notes must name the originating cataloged crisis.
- \`ignore_for_prepare_eval\`: notes must state the operational/data reason.
- \`current_stress_watch\`: notes should state what remains pending and when to revisit.
- \`protected_context_positive\`: notes should state the scenario/window when not obvious.

${body}`;
}

async function main() {
  const rows = await loadRows(options.adjudicationCsv);
  await mkdir(dirname(options.outputPath), { recursive: true });
  await writeFile(options.outputPath, renderMarkdown(rows));
  console.log("Formal adjudication review pack exported.");
  console.log(`  csv       : ${options.adjudicationCsv}`);
  console.log(`  rows      : ${rows.length}`);
  console.log(`  pending   : ${rows.filter((row) => !row.adjudicated_class).length}`);
  console.log(`  markdown  : ${options.outputPath}`);
}

main().catch((error) => {
  console.error(`Formal adjudication review pack failed: ${error?.message ?? error}`);
  process.exit(1);
});
