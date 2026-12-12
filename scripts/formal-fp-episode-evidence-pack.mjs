#!/usr/bin/env node
// Enriches FP episode adjudication targets with review evidence.
//
// This is a read-only research aid. It does not infer adjudicated_class values,
// does not write labels, and does not feed anything back into model training.

import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import readline from "node:readline";

const DEFAULT_OUTPUT_DIR = "artifacts/research/leadtime-audit/episode-evidence";

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    adjudicationCsv: "",
    sliceCsv: "",
    eventCsv: "",
    outputDir: DEFAULT_OUTPUT_DIR,
    lookbackDays: 30,
    lookforwardDays: 30,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--adjudication-csv") {
      parsed.adjudicationCsv = requireValue(args, ++index, arg);
    } else if (arg === "--slice-csv") {
      parsed.sliceCsv = requireValue(args, ++index, arg);
    } else if (arg === "--event-csv") {
      parsed.eventCsv = requireValue(args, ++index, arg);
    } else if (arg === "--output-dir") {
      parsed.outputDir = requireValue(args, ++index, arg);
    } else if (arg === "--lookback-days") {
      parsed.lookbackDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--lookforward-days") {
      parsed.lookforwardDays = Number(requireValue(args, ++index, arg));
    } else if (arg === "--root") {
      parsed.root = requireValue(args, ++index, arg);
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown FP episode evidence option: ${arg}`);
    }
  }

  if (!parsed.adjudicationCsv) {
    throw new Error("--adjudication-csv is required");
  }
  if (!parsed.sliceCsv) {
    throw new Error("--slice-csv is required");
  }
  if (!Number.isFinite(parsed.lookbackDays) || parsed.lookbackDays < 0) {
    throw new Error("--lookback-days must be a non-negative number");
  }
  if (!Number.isFinite(parsed.lookforwardDays) || parsed.lookforwardDays < 0) {
    throw new Error("--lookforward-days must be a non-negative number");
  }

  parsed.root = resolve(parsed.root);
  parsed.adjudicationCsv = resolve(parsed.root, parsed.adjudicationCsv);
  parsed.sliceCsv = resolve(parsed.root, parsed.sliceCsv);
  parsed.outputDir = resolve(parsed.root, parsed.outputDir);
  if (parsed.eventCsv) {
    parsed.eventCsv = resolve(parsed.root, parsed.eventCsv);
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
  console.log(`Usage: node scripts/formal-fp-episode-evidence-pack.mjs --adjudication-csv PATH --slice-csv PATH [options]

Builds an evidence pack for pending rule-policy FP episode adjudication.

Options:
  --event-csv PATH       Optional generic event CSV with date/as_of_date, indicator_id, value
  --output-dir DIR       Output directory, default ${DEFAULT_OUTPUT_DIR}
  --lookback-days N      Evidence window before episode start, default 30
  --lookforward-days N   Evidence window after episode end, default 30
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

async function loadSliceRowsForWindows(path, windows) {
  const rows = [];
  let header = null;
  let asOfDateIndex = -1;
  let selectedIndexes = [];
  const selectedColumns = new Set([
    "as_of_date",
    "split_name",
    "primary_scenario_id",
    "regime_60d",
    "final_p_20d",
    "final_p_60d"
  ]);
  const selectedDays = new Set();
  for (const window of windows) {
    for (let day = window.startDay; day <= window.endDay; day += 1) {
      selectedDays.add(day);
    }
  }
  const lines = readline.createInterface({
    input: createReadStream(path, { encoding: "utf8" }),
    crlfDelay: Infinity
  });

  for await (const line of lines) {
    if (!header) {
      header = parseCsvLine(line);
      asOfDateIndex = header.indexOf("as_of_date");
      selectedIndexes = header
        .map((name, index) => ({ name, index }))
        .filter((entry) => selectedColumns.has(entry.name));
      if (asOfDateIndex < 0) {
        throw new Error(`slice CSV ${path} is missing as_of_date`);
      }
      continue;
    }
    if (!line.trim()) {
      continue;
    }
    const fields = parseCsvLine(line);
    const day = dayNumber(fields[asOfDateIndex] ?? "");
    if (selectedDays.has(day)) {
      rows.push(Object.fromEntries(selectedIndexes.map((entry) => [entry.name, fields[entry.index] ?? ""])));
    }
  }
  return rows;
}

function dayNumber(dateText) {
  const [year, month, day] = String(dateText).split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function dateFromDay(day) {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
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

function truncateText(value, limit = 180) {
  const text = String(value ?? "").replaceAll(/\s+/g, " ").trim();
  if (text.length <= limit) {
    return text;
  }
  return `${text.slice(0, limit - 3)}...`;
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

function parseContributionJson(jsonText) {
  if (!jsonText) {
    return [];
  }
  try {
    const parsed = JSON.parse(jsonText);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .map((row) => ({
        name: String(row.name ?? ""),
        contribution: numberOrNull(row.contribution),
        raw_value: numberOrNull(row.raw_value)
      }))
      .filter((row) => row.name && row.contribution != null);
  } catch {
    return [];
  }
}

function parseManualContributionList(text) {
  if (!text) {
    return [];
  }
  return text
    .split("|")
    .map((part) => {
      const [nameAndContribution, rawText = ""] = part.split("@raw=");
      const separator = nameAndContribution.lastIndexOf(":");
      if (separator < 0) {
        return null;
      }
      return {
        name: nameAndContribution.slice(0, separator),
        contribution: numberOrNull(nameAndContribution.slice(separator + 1)),
        raw_value: numberOrNull(rawText)
      };
    })
    .filter((row) => row && row.name && row.contribution != null);
}

function featureFamily(name) {
  const lower = name.toLowerCase();
  if (lower.includes("bank") || lower.includes("deposit") || lower.includes("cre") || lower.includes("filing")) {
    return "banking";
  }
  if (lower.includes("baa") || lower.includes("credit") || lower.includes("spread") || lower.includes("loan")) {
    return "credit";
  }
  if (lower.includes("sofr") || lower.includes("effr") || lower.includes("funding") || lower.includes("liquidity")) {
    return "funding_liquidity";
  }
  if (lower.includes("nfci") || lower.includes("stlfsi") || lower.includes("vix") || lower.includes("vol")) {
    return "financial_conditions_vol";
  }
  if (lower.includes("curve") || lower.includes("fed_funds") || lower.includes("rate")) {
    return "rates_curve";
  }
  if (
    lower.includes("debt") ||
    lower.includes("deficit") ||
    lower.includes("gdp") ||
    lower.includes("unemployment") ||
    lower.includes("recession") ||
    lower.includes("household") ||
    lower.includes("fiscal")
  ) {
    return "macro_fragility";
  }
  if (lower.includes("housing")) {
    return "housing";
  }
  if (lower.includes("trigger")) {
    return "trigger";
  }
  if (lower.includes("external") || lower.includes("usd") || lower.includes("jpy") || lower.includes("carry")) {
    return "external_market";
  }
  if (lower.includes("structural") || lower.includes("family_proxy")) {
    return "structural_proxy";
  }
  return "other";
}

function summarizeContributions(rows) {
  const byFeature = new Map();
  const byFamily = new Map();
  for (const row of rows) {
    const abs = Math.abs(row.contribution);
    const feature = byFeature.get(row.name) ?? {
      name: row.name,
      family: featureFamily(row.name),
      max_abs_contribution: 0,
      signed_at_max_abs: 0,
      raw_at_max_abs: "",
      observations: 0
    };
    feature.observations += 1;
    if (abs > feature.max_abs_contribution) {
      feature.max_abs_contribution = abs;
      feature.signed_at_max_abs = row.contribution;
      feature.raw_at_max_abs = row.raw_value ?? "";
    }
    byFeature.set(row.name, feature);

    const family = byFamily.get(feature.family) ?? {
      family: feature.family,
      max_abs_contribution: 0,
      signed_abs_sum: 0,
      observations: 0
    };
    family.max_abs_contribution = Math.max(family.max_abs_contribution, abs);
    family.signed_abs_sum += row.contribution;
    family.observations += 1;
    byFamily.set(feature.family, family);
  }

  return {
    features: [...byFeature.values()].sort((left, right) => right.max_abs_contribution - left.max_abs_contribution),
    families: [...byFamily.values()].sort((left, right) => right.max_abs_contribution - left.max_abs_contribution)
  };
}

function topFeatureText(features, limit = 10) {
  return features
    .slice(0, limit)
    .map(
      (row) =>
        `${row.name}:${round(row.signed_at_max_abs)}@raw=${round(numberOrNull(row.raw_at_max_abs))}#${row.family}`
    )
    .join("|");
}

function topFamilyText(families, limit = 6) {
  return families
    .slice(0, limit)
    .map((row) => `${row.family}:${round(row.max_abs_contribution)}`)
    .join("|");
}

function evidenceFocus(row, familySummary, eventSummary) {
  const families = new Set(familySummary.families.slice(0, 4).map((family) => family.family));
  const focus = [];
  if (row.provisional_class?.includes("historical_near_miss")) {
    focus.push("check_historical_near_miss_or_catalog_gap");
  }
  if (row.provisional_class?.includes("current") || row.provisional_class?.includes("cooldown")) {
    focus.push("check_current_stress_or_cooldown_mapping");
  }
  if (families.has("credit") || families.has("rates_curve")) {
    focus.push("separate_structural_credit_rate_pressure_from_actionable_event");
  }
  if (families.has("banking") || families.has("funding_liquidity")) {
    focus.push("inspect_banking_or_funding_event_timing");
  }
  if (eventSummary.event_row_count === 0) {
    focus.push("direct_sec_gdelt_event_evidence_missing");
  }
  return [...new Set(focus)].join("|");
}

function reviewPriority(row, eventSummary, episodeStats) {
  const peakScore = numberOrNull(row.peak_score) ?? episodeStats.max_p60 ?? 0;
  if (eventSummary.event_row_count > 0) {
    return "P0_event_backed_pending";
  }
  if (row.provisional_class?.includes("current") || row.provisional_class?.includes("cooldown")) {
    return "P1_catalog_or_cooldown_mapping";
  }
  if (row.provisional_class?.includes("historical_near_miss") && peakScore >= 0.1) {
    return "P2_historical_near_miss_review";
  }
  if (peakScore >= 0.15) {
    return "P2_high_score_no_event_review";
  }
  return "P3_low_score_or_context_review";
}

function adjudicationQuestions(row, familySummary, eventSummary, episodeStats) {
  const families = new Set(familySummary.families.slice(0, 4).map((family) => family.family));
  const questions = [];
  if (eventSummary.event_row_count > 0) {
    questions.push("Do event peak dates precede or overlap the episode rather than only follow it?");
    questions.push("Do SEC/GDELT event reasons describe broad financial stress or only routine filing activity?");
    questions.push("Should this be current_stress_watch/protected_context instead of a prepare false positive?");
  } else {
    questions.push("Is there independent historical near-miss evidence outside the configured catalog?");
    questions.push("Is this only a slow macro/curve prior without actionable event confirmation?");
  }
  if (row.provisional_class?.includes("current") || row.provisional_class?.includes("cooldown")) {
    questions.push("Is the episode inside a known current-stress/cooldown mapping gap?");
  }
  if (row.provisional_class?.includes("historical_near_miss")) {
    questions.push("Would a human operator at that date have reasonably moved to prepare/watch?");
  }
  if (families.has("credit") || families.has("rates_curve")) {
    questions.push("Are credit/rate signals deteriorating at entry, or just structurally elevated?");
  }
  if (families.has("macro_fragility")) {
    questions.push("Is macro fragility acting only as context, not as an independent action trigger?");
  }
  const peakScore = numberOrNull(row.peak_score) ?? episodeStats.max_p60 ?? 0;
  if (peakScore < 0.05) {
    questions.push("Does the very low model score argue for watch-only even if event evidence exists?");
  }
  return [...new Set(questions)].join("|");
}

function scoreStats(rows) {
  const scores60 = rows.map((row) => numberOrNull(row.final_p_60d)).filter((value) => value != null);
  const scores20 = rows.map((row) => numberOrNull(row.final_p_20d)).filter((value) => value != null);
  return {
    slice_row_count: rows.length,
    max_p60: scores60.length ? Math.max(...scores60) : null,
    max_p20: scores20.length ? Math.max(...scores20) : null,
    days_p60_ge_0p05: scores60.filter((value) => value >= 0.05).length,
    days_p60_ge_0p10: scores60.filter((value) => value >= 0.1).length,
    days_p60_ge_0p20: scores60.filter((value) => value >= 0.2).length,
    regime_values: [...new Set(rows.map((row) => row.regime_60d).filter(Boolean))].sort().join("|"),
    split_names: [...new Set(rows.map((row) => row.split_name).filter(Boolean))].sort().join("|")
  };
}

async function loadEventRows(path) {
  if (!path) {
    return [];
  }
  return loadCsv(path);
}

function eventDay(row) {
  const date = row.as_of_date || row.date || row.filing_date || row.event_date;
  return date ? dayNumber(date) : null;
}

function eventIndicator(row) {
  return row.indicator_id || row.metric || row.name || row.event_type || "event";
}

function eventValue(row) {
  const preferred = row.value ?? row.observed_value ?? row.score ?? row.severity ?? row.count;
  return numberOrNull(preferred) ?? 1;
}

function eventKind(row) {
  return row.event_kind || (row.scope ? "alert" : "observation");
}

function summarizeEvents(events, startDay, endDay) {
  const rows = events.filter((row) => {
    const day = eventDay(row);
    return day != null && day >= startDay && day <= endDay;
  });
  const byIndicator = new Map();
  const byDay = new Map();
  const alerts = [];
  for (const row of rows) {
    const indicator = eventIndicator(row);
    const value = eventValue(row);
    const day = eventDay(row);
    const existing = byIndicator.get(indicator) ?? { indicator, row_count: 0, sum_value: 0, max_value: 0 };
    existing.row_count += 1;
    existing.sum_value += value;
    existing.max_value = Math.max(existing.max_value, value);
    byIndicator.set(indicator, existing);
    if (day != null) {
      const date = dateFromDay(day);
      const daySummary = byDay.get(date) ?? { date, row_count: 0, sum_value: 0, max_value: 0, indicators: new Set() };
      daySummary.row_count += 1;
      daySummary.sum_value += value;
      daySummary.max_value = Math.max(daySummary.max_value, value);
      daySummary.indicators.add(indicator);
      byDay.set(date, daySummary);
    }
    if (eventKind(row) === "alert") {
      alerts.push({
        date: day != null ? dateFromDay(day) : "",
        indicator,
        score: value,
        level: row.level || "",
        reason: truncateText(row.trigger_reason || "")
      });
    }
  }
  const indicatorRows = [...byIndicator.values()].sort((left, right) => right.max_value - left.max_value);
  const dayRows = [...byDay.values()].sort(
    (left, right) => right.max_value - left.max_value || right.sum_value - left.sum_value || left.date.localeCompare(right.date)
  );
  const peakDates = dayRows
    .slice(0, 5)
    .map(
      (row) =>
        `${row.date}:max=${round(row.max_value)}:sum=${round(row.sum_value)}:ind=${[...row.indicators]
          .sort()
          .slice(0, 4)
          .join("+")}`
    )
    .join("|");
  const alertReasons = alerts
    .sort((left, right) => right.score - left.score || left.date.localeCompare(right.date))
    .slice(0, 5)
    .map((row) => `${row.date}:${row.indicator}:score=${round(row.score)}:${row.level}:${row.reason}`)
    .join("|");
  const topDays = dayRows
    .slice(0, 10)
    .map((row) => `${row.date}:rows=${row.row_count}:max=${round(row.max_value)}:sum=${round(row.sum_value)}`)
    .join("|");
  return {
    event_row_count: rows.length,
    event_indicators: indicatorRows
      .slice(0, 8)
      .map((row) => `${row.indicator}:count=${row.row_count}:max=${round(row.max_value)}:sum=${round(row.sum_value)}`)
      .join("|"),
    event_peak_dates: peakDates,
    event_alert_reasons: alertReasons,
    event_top_days: topDays
  };
}

function buildRows(adjudicationRows, sliceRows, eventRows) {
  const sliceByDay = new Map();
  for (const row of sliceRows) {
    const day = dayNumber(row.as_of_date);
    const existing = sliceByDay.get(day) ?? [];
    existing.push(row);
    sliceByDay.set(day, existing);
  }

  return adjudicationRows.map((row) => {
    const episodeStartDay = dayNumber(row.start_date);
    const episodeEndDay = dayNumber(row.end_date);
    const evidenceStartDay = episodeStartDay - options.lookbackDays;
    const evidenceEndDay = episodeEndDay + options.lookforwardDays;
    const inEpisode = [];
    const inEvidenceWindow = [];
    for (let day = evidenceStartDay; day <= evidenceEndDay; day += 1) {
      const dayRows = sliceByDay.get(day) ?? [];
      inEvidenceWindow.push(...dayRows);
      if (day >= episodeStartDay && day <= episodeEndDay) {
        inEpisode.push(...dayRows);
      }
    }

    const contributionRows = [];
    for (const sliceRow of inEpisode) {
      contributionRows.push(...parseContributionJson(sliceRow.base_contributions_60d_json));
      contributionRows.push(...parseContributionJson(sliceRow.contributions_60d_json));
    }
    if (contributionRows.length === 0) {
      contributionRows.push(...parseManualContributionList(row.peak_top_base_contributions));
      contributionRows.push(...parseManualContributionList(row.peak_top_overlay_contributions));
    }
    const contributionSummary = summarizeContributions(contributionRows);
    const episodeStats = scoreStats(inEpisode);
    const evidenceStats = scoreStats(inEvidenceWindow);
    const eventSummary = summarizeEvents(eventRows, evidenceStartDay, evidenceEndDay);
    const priority = reviewPriority(row, eventSummary, episodeStats);
    const questions = adjudicationQuestions(row, contributionSummary, eventSummary, episodeStats);

    return {
      cluster_id: row.cluster_id,
      adjudicated_class: row.adjudicated_class,
      allowed_classes: row.allowed_classes,
      start_date: row.start_date,
      end_date: row.end_date,
      day_count: row.day_count,
      evidence_window_start: dateFromDay(evidenceStartDay),
      evidence_window_end: dateFromDay(evidenceEndDay),
      provisional_class: row.provisional_class,
      nearest_scenario_id: row.nearest_scenario_id,
      nearest_days_to_crisis_start: row.nearest_days_to_crisis_start,
      nearest_scenario_training_role: row.nearest_scenario_training_role,
      peak_date: row.peak_date,
      peak_score: row.peak_score,
      split_names: row.split_names,
      episode_slice_rows: episodeStats.slice_row_count,
      episode_max_p60: round(episodeStats.max_p60),
      episode_max_p20: round(episodeStats.max_p20),
      episode_days_p60_ge_0p05: episodeStats.days_p60_ge_0p05,
      episode_days_p60_ge_0p10: episodeStats.days_p60_ge_0p10,
      episode_days_p60_ge_0p20: episodeStats.days_p60_ge_0p20,
      evidence_window_rows: evidenceStats.slice_row_count,
      evidence_window_max_p60: round(evidenceStats.max_p60),
      evidence_window_max_p20: round(evidenceStats.max_p20),
      regime_60d_values: episodeStats.regime_values || row.regime_60d_values,
      peak_top_base_contributions: row.peak_top_base_contributions,
      peak_top_overlay_contributions: row.peak_top_overlay_contributions,
      dominant_feature_families: topFamilyText(contributionSummary.families),
      dominant_features: topFeatureText(contributionSummary.features),
      event_row_count: eventSummary.event_row_count,
      event_indicators: eventSummary.event_indicators,
      event_peak_dates: eventSummary.event_peak_dates,
      event_alert_reasons: eventSummary.event_alert_reasons,
      event_top_days: eventSummary.event_top_days,
      review_focus: evidenceFocus(row, contributionSummary, eventSummary),
      review_priority: priority,
      adjudication_questions: questions,
      adjudication_notes: row.adjudication_notes
    };
  });
}

function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    const dominantFamily = row.dominant_feature_families.split("|")[0]?.split(":")[0] || "none";
    const key = `${row.provisional_class}:${dominantFamily}:${row.event_row_count > 0 ? "has_events" : "no_events"}`;
    const existing = groups.get(key) ?? {
      provisional_class: row.provisional_class,
      dominant_family: dominantFamily,
      event_evidence: row.event_row_count > 0 ? "has_events" : "no_events",
      episode_count: 0,
      max_peak_score: 0,
      nearest_scenarios: new Set()
    };
    existing.episode_count += 1;
    existing.max_peak_score = Math.max(existing.max_peak_score, Number(row.peak_score) || 0);
    if (row.nearest_scenario_id) {
      existing.nearest_scenarios.add(row.nearest_scenario_id);
    }
    groups.set(key, existing);
  }
  return [...groups.values()]
    .map((row) => ({
      provisional_class: row.provisional_class,
      dominant_family: row.dominant_family,
      event_evidence: row.event_evidence,
      episode_count: row.episode_count,
      max_peak_score: round(row.max_peak_score),
      nearest_scenarios: [...row.nearest_scenarios].sort().join("|")
    }))
    .sort((left, right) => right.episode_count - left.episode_count);
}

function priorityRank(value) {
  if (String(value).startsWith("P0")) {
    return 0;
  }
  if (String(value).startsWith("P1")) {
    return 1;
  }
  if (String(value).startsWith("P2")) {
    return 2;
  }
  if (String(value).startsWith("P3")) {
    return 3;
  }
  return 9;
}

function reviewQueueRows(rows) {
  return rows
    .map((row) => ({
      cluster_id: row.cluster_id,
      adjudicated_class: row.adjudicated_class,
      review_priority: row.review_priority,
      start_date: row.start_date,
      end_date: row.end_date,
      peak_date: row.peak_date,
      peak_score: row.peak_score,
      provisional_class: row.provisional_class,
      nearest_scenario_id: row.nearest_scenario_id,
      nearest_days_to_crisis_start: row.nearest_days_to_crisis_start,
      event_row_count: row.event_row_count,
      event_peak_dates: row.event_peak_dates,
      event_alert_reasons: row.event_alert_reasons,
      dominant_feature_families: row.dominant_feature_families,
      review_focus: row.review_focus,
      adjudication_questions: row.adjudication_questions,
      allowed_classes: row.allowed_classes,
      adjudication_notes: row.adjudication_notes
    }))
    .sort((left, right) => {
      const pendingLeft = left.adjudicated_class ? 1 : 0;
      const pendingRight = right.adjudicated_class ? 1 : 0;
      return (
        pendingLeft - pendingRight ||
        priorityRank(left.review_priority) - priorityRank(right.review_priority) ||
        (Number(right.event_row_count) || 0) - (Number(left.event_row_count) || 0) ||
        (Number(right.peak_score) || 0) - (Number(left.peak_score) || 0) ||
        String(left.peak_date).localeCompare(String(right.peak_date))
      );
    });
}

function summarizeQueue(queueRows) {
  const groups = new Map();
  for (const row of queueRows) {
    const key = `${row.review_priority}:${row.adjudicated_class ? "completed" : "pending"}`;
    const existing = groups.get(key) ?? {
      review_priority: row.review_priority,
      status: row.adjudicated_class ? "completed" : "pending",
      episode_count: 0,
      max_peak_score: 0,
      max_event_row_count: 0
    };
    existing.episode_count += 1;
    existing.max_peak_score = Math.max(existing.max_peak_score, Number(row.peak_score) || 0);
    existing.max_event_row_count = Math.max(existing.max_event_row_count, Number(row.event_row_count) || 0);
    groups.set(key, existing);
  }
  return [...groups.values()].sort(
    (left, right) =>
      priorityRank(left.review_priority) - priorityRank(right.review_priority) ||
      left.status.localeCompare(right.status)
  );
}

function renderReviewQueueMarkdown(queueRows) {
  const summary = summarizeQueue(queueRows);
  const lines = [
    "# FP Episode Review Queue",
    "",
    "Sorted queue for human adjudication. This file does not infer or populate adjudicated_class.",
    "",
    "## Priority Summary",
    "",
    "| priority | status | episodes | max_peak_score | max_event_rows |",
    "| --- | --- | ---: | ---: | ---: |",
    ...summary.map(
      (row) =>
        `| ${row.review_priority} | ${row.status} | ${row.episode_count} | ${round(row.max_peak_score)} | ${row.max_event_row_count} |`
    ),
    "",
    "## Queue",
    "",
    "| rank | priority | cluster | window | peak | score | events | provisional | nearest |",
    "| ---: | --- | --- | --- | --- | ---: | ---: | --- | --- |",
    ...queueRows.map(
      (row, index) =>
        `| ${index + 1} | ${row.review_priority} | ${row.cluster_id} | ${row.start_date}..${row.end_date} | ${row.peak_date} | ${row.peak_score} | ${row.event_row_count} | ${row.provisional_class} | ${row.nearest_scenario_id} |`
    )
  ];
  return `${lines.join("\n")}\n`;
}

function renderMarkdown(rows, summaryRows) {
  const lines = [
    "# FP Episode Evidence Pack",
    "",
    "Read-only review aid. It does not infer adjudicated_class and does not alter labels or training data.",
    "",
    "## Summary",
    "",
    "| provisional_class | dominant_family | event_evidence | episodes | max_peak_score | nearest_scenarios |",
    "| --- | --- | --- | ---: | ---: | --- |",
    ...summaryRows.map(
      (row) =>
        `| ${row.provisional_class} | ${row.dominant_family} | ${row.event_evidence} | ${row.episode_count} | ${row.max_peak_score} | ${row.nearest_scenarios} |`
    ),
    "",
    "## Episodes",
    ""
  ];

  for (const row of rows) {
    lines.push(
      `### ${row.cluster_id}`,
      "",
      `- window: ${row.start_date}..${row.end_date}; evidence: ${row.evidence_window_start}..${row.evidence_window_end}`,
      `- provisional: ${row.provisional_class}; nearest scenario: ${row.nearest_scenario_id} (${row.nearest_days_to_crisis_start}d to crisis start)`,
      `- peak: ${row.peak_date} score=${row.peak_score}; episode max p60=${row.episode_max_p60}; max p20=${row.episode_max_p20}`,
      `- dominant families: ${row.dominant_feature_families || "none"}`,
      `- dominant features: ${row.dominant_features || "none"}`,
      `- event indicators: ${row.event_indicators || "none"}`,
      `- event peak dates: ${row.event_peak_dates || "none"}`,
      `- event alerts: ${row.event_alert_reasons || "none"}`,
      `- review focus: ${row.review_focus || "none"}`,
      `- review priority: ${row.review_priority || "none"}`,
      `- adjudication questions: ${row.adjudication_questions || "none"}`,
      ""
    );
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  const adjudicationRows = await loadCsv(options.adjudicationCsv);
  const windows = adjudicationRows.map((row) => ({
    startDay: dayNumber(row.start_date) - options.lookbackDays,
    endDay: dayNumber(row.end_date) + options.lookforwardDays
  }));
  const [sliceRows, eventRows] = await Promise.all([
    loadSliceRowsForWindows(options.sliceCsv, windows),
    loadEventRows(options.eventCsv)
  ]);

  const rows = buildRows(adjudicationRows, sliceRows, eventRows);
  const summaryRows = summarize(rows);
  const queueRows = reviewQueueRows(rows);

  await mkdir(options.outputDir, { recursive: true });
  const stem = basename(options.adjudicationCsv, ".csv").replace(/-manual-review$/, "");
  const csvPath = resolve(options.outputDir, `${stem}-evidence-pack.csv`);
  const summaryPath = resolve(options.outputDir, `${stem}-evidence-summary.csv`);
  const markdownPath = resolve(options.outputDir, `${stem}-evidence-pack.md`);
  const enrichedManualPath = resolve(options.outputDir, `${stem}-enriched-manual-review.csv`);
  const queuePath = resolve(options.outputDir, `${stem}-review-queue.csv`);
  const queueMarkdownPath = resolve(options.outputDir, `${stem}-review-queue.md`);

  await Promise.all([
    writeFile(csvPath, `${renderCsv(rows)}\n`, "utf8"),
    writeFile(enrichedManualPath, `${renderCsv(rows)}\n`, "utf8"),
    writeFile(queuePath, `${renderCsv(queueRows)}\n`, "utf8"),
    writeFile(summaryPath, `${renderCsv(summaryRows)}\n`, "utf8"),
    writeFile(markdownPath, renderMarkdown(rows, summaryRows), "utf8"),
    writeFile(queueMarkdownPath, renderReviewQueueMarkdown(queueRows), "utf8")
  ]);

  console.log(
    JSON.stringify(
      {
        adjudication_csv: options.adjudicationCsv,
        slice_csv: options.sliceCsv,
        event_csv: options.eventCsv || null,
        episodes: rows.length,
        event_rows_loaded: eventRows.length,
        output_csv: csvPath,
        output_enriched_manual_review_csv: enrichedManualPath,
        output_review_queue_csv: queuePath,
        output_review_queue_markdown: queueMarkdownPath,
        output_summary_csv: summaryPath,
        output_markdown: markdownPath,
        note: "evidence formatting only; adjudicated_class is preserved as input and not inferred"
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
