#!/usr/bin/env node
// Merges auditable AI adjudication proposals into a separate review artifact.
// The source review CSV is never modified. Promotion is explicit and only
// copies proposals that satisfy the AI v1 evidence gate.

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, resolve } from "node:path";
import assert from "node:assert/strict";

const VALID_CLASSES = new Set([
  "near_miss_prepare_positive",
  "protected_context_positive",
  "true_false_positive",
  "post_crisis_cooldown",
  "current_stress_watch",
  "ignore_for_prepare_eval"
]);

const VALID_STATUSES = new Set(["proposed", "insufficient_evidence", "rejected"]);
const VALID_CONFIDENCE = new Set(["high", "medium", "low"]);
const AI_COLUMNS = [
  "ai_proposal_id",
  "ai_proposal_status",
  "ai_proposed_class",
  "ai_confidence",
  "ai_decision_basis",
  "ai_evidence_urls",
  "ai_evidence_publishers",
  "ai_evidence_dates",
  "ai_evidence_retrieved_dates",
  "ai_evidence_tiers",
  "ai_evidence_quotes",
  "ai_counterevidence_urls",
  "ai_rejected_alternative",
  "ai_counterargument",
  "ai_counterargument_response",
  "ai_search_scope",
  "ai_rationale",
  "ai_model",
  "ai_prompt_version",
  "ai_retrieved_at",
  "ai_input_sha256",
  "ai_promotion_eligible",
  "ai_promotion_issues",
  "adjudication_actor",
  "adjudication_basis"
];

const options = parseArgs(process.argv.slice(2));

function parseArgs(args) {
  const parsed = {
    adjudicationCsv: "",
    proposalsJson: "",
    outputCsv: "",
    outputReport: "",
    promoteHighConfidence: false,
    selfTest: false,
    root: process.cwd()
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--adjudication-csv") {
      parsed.adjudicationCsv = requireValue(args, ++index, arg);
    } else if (arg === "--proposals-json") {
      parsed.proposalsJson = requireValue(args, ++index, arg);
    } else if (arg === "--output-csv") {
      parsed.outputCsv = requireValue(args, ++index, arg);
    } else if (arg === "--output-report") {
      parsed.outputReport = requireValue(args, ++index, arg);
    } else if (arg === "--promote-high-confidence") {
      parsed.promoteHighConfidence = true;
    } else if (arg === "--self-test") {
      parsed.selfTest = true;
    } else if (arg === "--root") {
      parsed.root = resolve(requireValue(args, ++index, arg));
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`unknown AI adjudication proposal option: ${arg}`);
    }
  }

  if (parsed.selfTest) {
    return parsed;
  }
  if (!parsed.adjudicationCsv || !parsed.proposalsJson) {
    throw new Error("--adjudication-csv and --proposals-json are required");
  }

  parsed.adjudicationCsv = resolve(parsed.root, parsed.adjudicationCsv);
  parsed.proposalsJson = resolve(parsed.root, parsed.proposalsJson);
  const stem = basename(parsed.adjudicationCsv, extname(parsed.adjudicationCsv));
  const outputKind = parsed.promoteHighConfidence ? "ai-promoted" : "ai-proposals";
  parsed.outputCsv = resolve(
    parsed.root,
    parsed.outputCsv || `${dirname(parsed.adjudicationCsv)}/${stem}-${outputKind}.csv`
  );
  parsed.outputReport = resolve(
    parsed.root,
    parsed.outputReport || `${dirname(parsed.adjudicationCsv)}/${stem}-${outputKind}.md`
  );
  if (parsed.outputCsv === parsed.adjudicationCsv) {
    throw new Error("--output-csv must not overwrite --adjudication-csv");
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
  console.log(`Usage: node scripts/formal-ai-adjudication-proposal.mjs --adjudication-csv PATH --proposals-json PATH [options]

Validates AI first-pass proposals and writes a separate proposal artifact.
The input CSV is never modified.

Options:
  --output-csv PATH             Proposal CSV output path
  --output-report PATH          Markdown audit report path
  --promote-high-confidence     Copy gate-passing proposals into adjudicated_class
  --self-test                   Run built-in evidence-gate tests
  --root DIR                    Repository root, default current directory
`);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.endsWith("\r") ? field.slice(0, -1) : field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) {
    throw new Error("CSV ends inside a quoted field");
  }
  if (field || row.length > 0) {
    row.push(field.endsWith("\r") ? field.slice(0, -1) : field);
    rows.push(row);
  }
  return rows.filter((values) => values.some((value) => value !== ""));
}

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function renderCsv(header, rows) {
  return [
    header.map(csvEscape).join(","),
    ...rows.map((row) => header.map((column) => csvEscape(row[column])).join(","))
  ].join("\n");
}

function rowsAsObjects(parsed) {
  if (parsed.length === 0) {
    throw new Error("adjudication CSV is empty");
  }
  const header = parsed[0].map((value, index) =>
    index === 0 ? value.replace(/^\uFEFF/, "") : value
  );
  for (const required of [
    "cluster_id",
    "adjudicated_class",
    "allowed_classes",
    "start_date",
    "end_date"
  ]) {
    if (!header.includes(required)) {
      throw new Error(`adjudication CSV is missing required column ${required}`);
    }
  }
  const rows = parsed.slice(1).map((values) =>
    Object.fromEntries(header.map((column, index) => [column, values[index] ?? ""]))
  );
  return { header, rows };
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function asText(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isIsoDateTime(value) {
  return isIsoDate(value) || (/^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value)));
}

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function normalizedSources(proposal) {
  return Array.isArray(proposal.sources)
    ? proposal.sources.map((source) => ({
        url: asText(source?.url),
        publisher: asText(source?.publisher),
        published_at: asText(source?.published_at),
        retrieved_at: asText(source?.retrieved_at),
        tier: Number(source?.tier),
        quote: asText(source?.quote),
        contemporaneous: source?.contemporaneous === true
      }))
    : [];
}

function addBusinessDays(dateText, count) {
  const date = new Date(`${dateText}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  let remaining = count;
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const day = date.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining -= 1;
    }
  }
  return date.toISOString().slice(0, 10);
}

function allowedClasses(row) {
  return new Set(String(row.allowed_classes || "").split("|").filter(Boolean));
}

function proposalGate(row, proposal, payload = {}) {
  const issues = [];
  const status = asText(proposal.status);
  const proposedClass = asText(proposal.proposed_class);
  const confidence = asText(proposal.confidence);
  const sources = normalizedSources(proposal);

  if (!VALID_STATUSES.has(status)) {
    issues.push(`invalid status ${status || "(blank)"}`);
  }
  if (status !== "proposed") {
    return issues;
  }
  if (!asText(proposal.proposal_id)) {
    issues.push("proposal_id is required");
  }
  if (asText(row.adjudicated_class)) {
    issues.push("adjudicated_class is already set and cannot be overwritten by AI");
  }
  if (!VALID_CLASSES.has(proposedClass)) {
    issues.push(`invalid proposed_class ${proposedClass || "(blank)"}`);
  }
  if (!allowedClasses(row).has(proposedClass)) {
    issues.push(`proposed_class ${proposedClass} is not allowed for this row`);
  }
  if (!VALID_CONFIDENCE.has(confidence)) {
    issues.push(`invalid confidence ${confidence || "(blank)"}`);
  } else if (confidence !== "high") {
    issues.push("promotion requires high confidence");
  }
  if (asText(proposal.decision_basis) !== "external_evidence_only") {
    issues.push("decision_basis must be external_evidence_only");
  }
  if (!asText(proposal.rationale)) {
    issues.push("rationale is required");
  }
  if (!asText(proposal.rejected_alternative)) {
    issues.push("rejected_alternative is required");
  }
  if (!asText(proposal.counterargument)) {
    issues.push("counterargument is required");
  }
  if (!asText(proposal.counterargument_response)) {
    issues.push("counterargument_response is required");
  }

  sources.forEach((source, index) => {
    if (!isHttpsUrl(source.url)) {
      issues.push(`source ${index + 1} requires a valid HTTPS URL`);
    }
    if (!source.publisher) {
      issues.push(`source ${index + 1} requires publisher`);
    }
    if (!isIsoDate(source.published_at)) {
      issues.push(`source ${index + 1} published_at must be YYYY-MM-DD`);
    }
    if (!isIsoDate(source.retrieved_at)) {
      issues.push(`source ${index + 1} retrieved_at must be YYYY-MM-DD`);
    }
    if (![1, 2, 3].includes(source.tier)) {
      issues.push(`source ${index + 1} tier must be 1, 2, or 3`);
    }
    if (!source.quote) {
      issues.push(`source ${index + 1} requires quote`);
    }
  });
  const validSources = sources.filter(
    (source) =>
      isHttpsUrl(source.url) &&
      source.publisher &&
      isIsoDate(source.published_at) &&
      isIsoDate(source.retrieved_at) &&
      [1, 2, 3].includes(source.tier) &&
      source.quote
  );
  const uniqueUrls = new Set(validSources.map((source) => source.url));
  const uniquePublishers = new Set(
    validSources.map((source) => source.publisher.toLocaleLowerCase("en-US"))
  );
  if (uniqueUrls.size < 2 || uniquePublishers.size < 2) {
    issues.push("promotion requires two independent, fully documented sources");
  }
  if (!validSources.some((source) => source.tier === 1)) {
    issues.push("promotion requires at least one Tier 1 source");
  }

  if (proposedClass === "near_miss_prepare_positive") {
    const contemporaneousLimit = addBusinessDays(row.end_date, 5);
    const contemporaneous = validSources.some(
      (source) =>
        source.contemporaneous &&
        contemporaneousLimit &&
        isIsoDate(row.start_date) &&
        source.published_at >= row.start_date &&
        source.published_at <= contemporaneousLimit
    );
    if (!contemporaneous) {
      issues.push("near_miss_prepare_positive requires contemporaneous evidence");
    }
  }
  if (proposedClass === "true_false_positive" && proposal.search_complete !== true) {
    issues.push("true_false_positive requires search_complete=true");
  }
  if (proposedClass === "true_false_positive" && !asText(proposal.search_scope)) {
    issues.push("true_false_positive requires a documented search_scope");
  }
  if (proposedClass === "post_crisis_cooldown" && !asText(proposal.catalog_rule_id)) {
    issues.push("post_crisis_cooldown requires catalog_rule_id");
  }
  if (proposedClass === "current_stress_watch" && proposal.forecast_window_open !== true) {
    issues.push("current_stress_watch requires forecast_window_open=true");
  }
  if (
    proposedClass === "current_stress_watch" &&
    (!isIsoDate(proposal.forecast_window_end) ||
      !isIsoDateTime(asText(payload.generated_at)) ||
      proposal.forecast_window_end <= asText(payload.generated_at).slice(0, 10))
  ) {
    issues.push("current_stress_watch requires forecast_window_end after generated_at");
  }
  if (proposedClass === "ignore_for_prepare_eval" && !asText(proposal.data_issue_id)) {
    issues.push("ignore_for_prepare_eval requires data_issue_id");
  }
  const invalidCounterevidence = Array.isArray(proposal.counterevidence_urls)
    ? proposal.counterevidence_urls.map(asText).filter((url) => url && !isHttpsUrl(url))
    : [];
  if (invalidCounterevidence.length > 0) {
    issues.push("counterevidence_urls must contain only valid HTTPS URLs");
  }
  return issues;
}

function pipe(values) {
  return values.filter(Boolean).join(" | ");
}

function proposalColumns(proposal, payload, inputHash, eligible, issues) {
  const sources = normalizedSources(proposal);
  return {
    ai_proposal_id: asText(proposal.proposal_id),
    ai_proposal_status: asText(proposal.status) || "not_proposed",
    ai_proposed_class: asText(proposal.proposed_class),
    ai_confidence: asText(proposal.confidence),
    ai_decision_basis: asText(proposal.decision_basis),
    ai_evidence_urls: pipe(sources.map((source) => source.url)),
    ai_evidence_publishers: pipe(sources.map((source) => source.publisher)),
    ai_evidence_dates: pipe(sources.map((source) => source.published_at)),
    ai_evidence_retrieved_dates: pipe(sources.map((source) => source.retrieved_at)),
    ai_evidence_tiers: pipe(sources.map((source) => String(source.tier))),
    ai_evidence_quotes: pipe(sources.map((source) => source.quote)),
    ai_counterevidence_urls: pipe(
      Array.isArray(proposal.counterevidence_urls) ? proposal.counterevidence_urls.map(asText) : []
    ),
    ai_rejected_alternative: asText(proposal.rejected_alternative),
    ai_counterargument: asText(proposal.counterargument),
    ai_counterargument_response: asText(proposal.counterargument_response),
    ai_search_scope: asText(proposal.search_scope),
    ai_rationale: asText(proposal.rationale),
    ai_model: asText(payload.model),
    ai_prompt_version: asText(payload.prompt_version),
    ai_retrieved_at: asText(payload.generated_at),
    ai_input_sha256: inputHash,
    ai_promotion_eligible: eligible ? "true" : "false",
    ai_promotion_issues: issues.join(" | "),
    adjudication_actor: "",
    adjudication_basis: ""
  };
}

function renderReport(summary) {
  const lines = [
    "# AI Adjudication Proposal Report",
    "",
    "> AI proposals are separate from source labels and are based on external evidence only.",
    "",
    `- Input SHA-256: \`${summary.input_sha256}\``,
    `- Model: \`${summary.model}\``,
    `- Prompt version: \`${summary.prompt_version}\``,
    `- Generated at: \`${summary.generated_at}\``,
    `- Mode: \`${summary.mode}\``,
    `- Rows: ${summary.rows}`,
    `- Proposals: ${summary.proposals}`,
    `- Promotion eligible: ${summary.promotion_eligible}`,
    `- Promoted: ${summary.promoted}`,
    `- Pending / not proposed: ${summary.pending}`,
    "",
    "## Targets",
    ""
  ];
  for (const target of summary.targets) {
    lines.push(
      `### ${target.cluster_id}`,
      "",
      `- Status: \`${target.status}\``,
      `- Proposed class: \`${target.proposed_class || "(blank)"}\``,
      `- Confidence: \`${target.confidence || "(blank)"}\``,
      `- Promotion eligible: \`${target.promotion_eligible}\``,
      `- Promoted: \`${target.promoted}\``,
      `- Issues: ${target.issues || "none"}`,
      `- Rejected alternative: ${target.rejected_alternative || "(none)"}`,
      `- Counterargument: ${target.counterargument || "(none)"}`,
      `- Response: ${target.counterargument_response || "(none)"}`,
      `- Rationale: ${target.rationale || "(none)"}`,
      "",
      "Evidence:"
    );
    if (target.sources.length === 0) {
      lines.push("- (none)");
    } else {
      for (const source of target.sources) {
        lines.push(
          `- Tier ${source.tier}, ${source.publisher}, ${source.published_at} (retrieved ${source.retrieved_at}): <${source.url}>`,
          `  Quote: ${source.quote}`
        );
      }
    }
    if (target.counterevidence_urls.length > 0) {
      lines.push("", "Counterevidence:");
      for (const url of target.counterevidence_urls) {
        lines.push(`- <${url}>`);
      }
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function buildArtifacts(inputText, payload, promoteHighConfidence) {
  const inputHash = sha256(inputText);
  const { header, rows } = rowsAsObjects(parseCsv(inputText));
  if (!Array.isArray(payload.proposals)) {
    throw new Error("proposals JSON must contain a proposals array");
  }
  if (asText(payload.input_sha256).toLowerCase() !== inputHash) {
    throw new Error(
      `proposal input_sha256 does not match adjudication CSV: expected ${inputHash}`
    );
  }
  if (!asText(payload.model) || !asText(payload.prompt_version) || !asText(payload.generated_at)) {
    throw new Error("proposals JSON must include model, prompt_version, and generated_at");
  }
  if (!isIsoDateTime(asText(payload.generated_at))) {
    throw new Error("proposals JSON generated_at must be an ISO 8601 date or timestamp");
  }

  const rowIds = new Set();
  for (const row of rows) {
    const clusterId = asText(row.cluster_id);
    if (!clusterId) {
      throw new Error("adjudication CSV contains a blank cluster_id");
    }
    if (rowIds.has(clusterId)) {
      throw new Error(`adjudication CSV contains duplicate cluster_id ${clusterId}`);
    }
    rowIds.add(clusterId);
  }

  const proposals = new Map();
  const proposalIds = new Set();
  for (const proposal of payload.proposals) {
    const clusterId = asText(proposal.cluster_id);
    if (!clusterId || !rowIds.has(clusterId)) {
      throw new Error(`proposal references unknown cluster_id ${clusterId || "(blank)"}`);
    }
    if (proposals.has(clusterId)) {
      throw new Error(`duplicate AI proposal for cluster_id ${clusterId}`);
    }
    const proposalId = asText(proposal.proposal_id);
    if (proposalId && proposalIds.has(proposalId)) {
      throw new Error(`duplicate AI proposal_id ${proposalId}`);
    }
    if (proposalId) {
      proposalIds.add(proposalId);
    }
    proposals.set(clusterId, proposal);
  }

  let eligibleCount = 0;
  let promotedCount = 0;
  const targets = [];
  const outputRows = rows.map((row) => {
    const proposal = proposals.get(row.cluster_id) ?? { status: "insufficient_evidence" };
    const issues = proposalGate(row, proposal, payload);
    const eligible = asText(proposal.status) === "proposed" && issues.length === 0;
    if (eligible) {
      eligibleCount += 1;
    }
    const merged = {
      ...row,
      ...proposalColumns(proposal, payload, inputHash, eligible, issues)
    };
    let promoted = false;
    if (promoteHighConfidence && eligible) {
      promoted = true;
      promotedCount += 1;
      merged.adjudicated_class = asText(proposal.proposed_class);
      merged.adjudication_notes = `[AI_V1_PROMOTED] ${asText(proposal.rationale)} Sources: ${pipe(
        normalizedSources(proposal).map((source) => source.url)
      )}`;
      merged.adjudication_actor = "ai_v1";
      merged.adjudication_basis = "external_evidence_only";
    }
    targets.push({
      cluster_id: row.cluster_id,
      status: asText(proposal.status) || "not_proposed",
      proposed_class: asText(proposal.proposed_class),
      confidence: asText(proposal.confidence),
      promotion_eligible: eligible,
      promoted,
      issues: issues.join(" | "),
      rationale: asText(proposal.rationale),
      rejected_alternative: asText(proposal.rejected_alternative),
      counterargument: asText(proposal.counterargument),
      counterargument_response: asText(proposal.counterargument_response),
      sources: normalizedSources(proposal),
      counterevidence_urls: Array.isArray(proposal.counterevidence_urls)
        ? proposal.counterevidence_urls.map(asText).filter(Boolean)
        : []
    });
    return merged;
  });

  const outputHeader = [...header];
  for (const column of AI_COLUMNS) {
    if (!outputHeader.includes(column)) {
      outputHeader.push(column);
    }
  }
  const summary = {
    input_sha256: inputHash,
    model: asText(payload.model),
    prompt_version: asText(payload.prompt_version),
    generated_at: asText(payload.generated_at),
    mode: promoteHighConfidence ? "ai_v1_promoted" : "ai_proposed",
    rows: rows.length,
    proposals: proposals.size,
    promotion_eligible: eligibleCount,
    promoted: promotedCount,
    pending: rows.length - promotedCount,
    targets
  };
  return {
    csv: `${renderCsv(outputHeader, outputRows)}\n`,
    report: renderReport(summary),
    summary
  };
}

function runSelfTest() {
  const row = {
    cluster_id: "cl-test",
    allowed_classes: [...VALID_CLASSES].join("|"),
    adjudicated_class: "",
    start_date: "2024-08-01",
    end_date: "2024-08-08"
  };
  const valid = {
    proposal_id: "ai-v1-cl-test",
    status: "proposed",
    proposed_class: "near_miss_prepare_positive",
    confidence: "high",
    decision_basis: "external_evidence_only",
    rejected_alternative: "true_false_positive",
    counterargument: "The stress could have been temporary market noise.",
    counterargument_response: "Two independent sources document a funding dislocation.",
    rationale: "Independent official and institutional evidence confirms funding stress.",
    sources: [
      {
        url: "https://example.test/official",
        publisher: "Official Authority",
        published_at: "2024-08-09",
        retrieved_at: "2026-07-22",
        tier: 1,
        quote: "Material funding stress was observed.",
        contemporaneous: true
      },
      {
        url: "https://example.test/institution",
        publisher: "Independent Institution",
        published_at: "2024-08-12",
        retrieved_at: "2026-07-22",
        tier: 2,
        quote: "The episode involved a rapid liquidity dislocation."
      }
    ]
  };
  assert.deepEqual(proposalGate(row, valid), []);
  assert(proposalGate(row, { ...valid, sources: valid.sources.slice(0, 1) }).length > 0);
  assert(
    proposalGate(row, {
      ...valid,
      proposed_class: "true_false_positive",
      search_complete: false
    }).some((issue) => issue.includes("search_complete"))
  );
  const csv = 'cluster_id,notes\ncl-test,"line 1\nline 2, quoted"\n';
  const parsed = parseCsv(csv);
  assert.equal(parsed[1][1], "line 1\nline 2, quoted");
  assert(
    proposalGate(row, {
      ...valid,
      sources: [{ ...valid.sources[0], url: "http://example.test/not-secure" }, valid.sources[1]]
    }).some((issue) => issue.includes("HTTPS URL"))
  );
  const proposalArgs = parseArgs([
    "--adjudication-csv",
    "review.csv",
    "--proposals-json",
    "proposals.json",
    "--root",
    process.cwd()
  ]);
  const promotionArgs = parseArgs([
    "--adjudication-csv",
    "review.csv",
    "--proposals-json",
    "proposals.json",
    "--promote-high-confidence",
    "--root",
    process.cwd()
  ]);
  assert.notEqual(proposalArgs.outputCsv, promotionArgs.outputCsv);

  const reviewCsv = [
    "cluster_id,adjudicated_class,allowed_classes,start_date,end_date,peak_date,provisional_class,adjudication_notes",
    `cl-test,,${[...VALID_CLASSES].join("|")},2024-08-01,2024-08-08,2024-08-05,requires_review,`
  ].join("\r\n");
  const payload = {
    input_sha256: sha256(reviewCsv).toUpperCase(),
    model: "self-test-model",
    prompt_version: "ai-adjudication-v1",
    generated_at: "2026-07-23T00:00:00Z",
    proposals: [{ cluster_id: "cl-test", ...valid }]
  };
  const proposalArtifact = buildArtifacts(reviewCsv, payload, false);
  const proposalRows = rowsAsObjects(parseCsv(proposalArtifact.csv)).rows;
  assert.equal(proposalRows[0].adjudicated_class, "");
  assert.equal(proposalRows[0].ai_promotion_eligible, "true");

  const promotedArtifact = buildArtifacts(reviewCsv, payload, true);
  const promotedRows = rowsAsObjects(parseCsv(promotedArtifact.csv)).rows;
  assert.equal(promotedRows[0].adjudicated_class, "near_miss_prepare_positive");
  assert.equal(promotedRows[0].adjudication_actor, "ai_v1");
  assert(promotedArtifact.report.includes("https://example.test/official"));
  assert(promotedArtifact.report.includes("temporary market noise"));
  console.log("AI adjudication proposal self-test passed.");
}

async function main() {
  if (options.selfTest) {
    runSelfTest();
    return;
  }

  const inputText = await readFile(options.adjudicationCsv, "utf8");
  const payload = JSON.parse(await readFile(options.proposalsJson, "utf8"));
  const artifact = buildArtifacts(inputText, payload, options.promoteHighConfidence);

  await Promise.all([
    mkdir(dirname(options.outputCsv), { recursive: true }),
    mkdir(dirname(options.outputReport), { recursive: true })
  ]);
  await Promise.all([
    writeFile(options.outputCsv, artifact.csv, "utf8"),
    writeFile(options.outputReport, artifact.report, "utf8")
  ]);
  console.log(
    JSON.stringify(
      {
        ...artifact.summary,
        targets: undefined,
        output_csv: options.outputCsv,
        output_report: options.outputReport,
        mode: artifact.summary.mode
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(`AI adjudication proposal failed: ${error?.message ?? error}`);
  process.exit(1);
});
