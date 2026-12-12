# AI First-Pass Adjudication Protocol

## Status and boundary

This protocol lets AI produce a first-pass adjudication when no human reviewer
is available. An AI result is an auditable research record, not evidence that
the probability model was correct. It must never be inferred from the model's
score, contribution ranking, regime, or an eventual release-review verdict.

The protocol writes `ai_proposed_class` separately from `adjudicated_class`.
Only the explicit promotion gate below may copy a proposal into the evaluation
label. AI proposals never enter training data, model fitting, or runtime action
logic.

## Required inputs

For each review target, freeze and record:

- the source manual-review or enriched-manual-review CSV and its SHA-256;
- the candidate release id, slice path, catalog revision, horizon, and run date;
- the episode start, end, peak, and evidence window;
- independent external evidence, each with URL, publisher, publication date,
  retrieval date, quoted fact, and source tier.

The model score and contribution columns may remain in the review pack for
diagnostics, but the AI must make its class decision before reading them. They
are not valid evidence for a positive label.

## Source hierarchy

Use at least one Tier 1 source whenever a proposal changes an FP into a
positive or exclusion:

1. Tier 1: dated regulator, central bank, FDIC/SEC filing, market operator,
   government statistics, or official crisis chronology.
2. Tier 2: BIS, IMF, or peer-reviewed / institutional retrospective analysis.
3. Tier 3: dated, reputable contemporaneous reporting. It can corroborate a
   Tier 1/2 source but cannot independently justify a positive label.

For `near_miss_prepare_positive`, at least one source must be contemporaneous:
published no later than five business days after the episode end. A later
retrospective source can supply context but cannot be the sole reason to claim
that a prepare action was justified at the time.

## Class rubric

| Proposed class | AI evidence rule | Default when evidence is weak |
| --- | --- | --- |
| `near_miss_prepare_positive` | Two independent sources, including Tier 1, establish material banking, funding, liquidity, or systemic market stress in the episode window and at least one is contemporaneous. | Leave pending. |
| `protected_context_positive` | A versioned catalog policy explicitly protects the episode or a Tier 1 source establishes the same protected condition. | Leave pending. |
| `post_crisis_cooldown` | The episode is within the binding cooldown rule after a cataloged crisis and the dated evidence is consistent with residual stress. | Keep as FP/pending. |
| `current_stress_watch` | The forecast horizon is still open at the evaluation as-of date, so a pre-warning result cannot yet be judged. | Do not use for historical closed windows. |
| `true_false_positive` | Evidence search is complete for the episode, no qualifying systemic-stress evidence is found, and no catalog / cooldown rule applies. | Leave pending rather than asserting a negative fact. |
| `ignore_for_prepare_eval` | A documented data defect, duplicate episode, or evaluation-scope error makes the row non-evaluable. | Do not use as a convenience exclusion. |

`true_false_positive` is the conservative outcome only after a documented
source search. Missing event coverage is not evidence of a true false positive.

## AI workflow

1. Read the target's dates, catalog relation, and evidence window without
   reading model score or feature contributions.
2. Retrieve and preserve two or more date-stamped external sources. Record a
   source even when it is counterevidence.
3. Classify with the rubric, then record the competing class that was rejected
   and why.
4. Assign confidence: `high` only when the rubric is fully met; `medium` when
   one corroborating source or a timing limitation remains; `low` when evidence
   is incomplete. Low-confidence targets remain pending.
5. Produce a proposal CSV plus Markdown report. The report must show all
   source URLs and must state that the decision was made without model-output
   evidence.
6. Run the existing validator only after a separately promoted CSV is made.
   Run post-hoc metrics twice: raw labels and promoted AI labels. Neither may
   be called a model improvement until both reports are retained.

## Proposal schema

The AI proposal artifact must retain every input column and add:

```text
ai_proposal_id
ai_proposal_status              # proposed | insufficient_evidence | rejected
ai_proposed_class
ai_confidence                   # high | medium | low
ai_decision_basis               # external_evidence_only
ai_evidence_urls
ai_evidence_publishers
ai_evidence_dates
ai_evidence_retrieved_dates
ai_evidence_tiers
ai_evidence_quotes
ai_counterevidence_urls
ai_rejected_alternative
ai_counterargument
ai_counterargument_response
ai_search_scope
ai_rationale
ai_model
ai_prompt_version
ai_retrieved_at
```

The original `adjudicated_class` remains blank in this artifact. This makes a
proposal reversible and prevents a later training or evaluation command from
mistaking AI output for an independently verified label.

The proposal input is JSON and is described by
[`ai-adjudication-proposals.schema.json`](./ai-adjudication-proposals.schema.json).
Every source uses a publication date and a separate retrieval date. The
structured `counterargument` and `counterargument_response` fields are required
because a free-form rationale alone cannot prove that an alternative was
considered. For `true_false_positive`, `search_scope` must state which official,
institutional, and contemporaneous archives were searched; `search_complete`
cannot be inferred from empty local event data.

The input checksum is over the source CSV's exact bytes. Hexadecimal case is
ignored, but changing LF to CRLF changes the checksum. On PowerShell, compute it
with:

```powershell
(Get-FileHash -Algorithm SHA256 -LiteralPath 'path\to\manual-review.csv').Hash.ToLowerInvariant()
```

## Promotion gate for an AI-only project

When no human reviewer exists, the project may create a distinct
`ai_v1_promoted` evaluation artifact, but only under all of these conditions:

- proposal status is `proposed` and confidence is `high`;
- every positive or excluded label has at least two independent sources and a
  Tier 1 source;
- a `near_miss_prepare_positive` has contemporaneous evidence;
- the rationale names at least one counterargument and explains why it loses;
- the input checksum, source URLs, and retrieval dates are present;
- raw and AI-promoted metrics are both published, and Go/No-Go uses the worse
  relevant result rather than the improved one;
- promoted labels are excluded from model training and runtime policy changes
  until a separate data-governance decision is recorded.

Anything below this bar stays pending. This deliberately biases the first AI
pass against turning unexplained high-score periods into positives.

Proposal and promotion commands intentionally write different default files:

```powershell
just formal-ai-adjudication-propose path\to\enriched-manual-review.csv path\to\ai-proposals.json
just formal-ai-adjudication-promote path\to\enriched-manual-review.csv path\to\ai-proposals.json
```

The first command writes `*-ai-proposals.csv`; the second writes
`*-ai-promoted.csv`. Neither command may overwrite the source CSV or a
non-empty existing `adjudicated_class`.

## Current prerequisite

The current workspace does not contain the target `manual-review.csv`, the
matching full-history probability slice, or the event-evidence CSV. The target
release `us_formal_family_hybrid_20260705T205931` is present in the local SQLite
database, so these derived artifacts can be rebuilt and then frozen with their
checksums. Historical SEC/GDELT coverage is absent from the local database for
the older target episodes, so an AI run must retrieve and retain external
historical sources instead of treating empty local event rows as negative
evidence.
