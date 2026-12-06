# Scanner Learning System

## Overview

VulnRadar's scanner learning system allows the engine to improve over time based on user feedback. When users mark findings as false positives, confirmed vulnerabilities, or not applicable, those signals are stored and used to adaptively adjust confidence scoring.

## How It Works

### 1. Feedback Collection

Users can submit feedback on individual findings via:

```
POST /api/v3/scan/feedback
{
  "findingId": "hsts-missing",
  "findingUrl": "https://example.com",
  "scanHistoryId": 1234,
  "verdict": "false_positive" | "confirmed" | "not_applicable",
  "notes": "Optional explanation"
}
```

Feedback is stored in `scan_finding_feedback` and upserted (one verdict per user+finding+URL combination).

### 2. Confidence Levels in Check Definitions

Each check definition in JSON can include an optional `confidence` field:

```json
{
  "id": "vibe-math-random-token",
  "confidence": "low",
  "...": "..."
}
```

**Values:**

- `"high"`: Near-zero false positive rate. Deterministic header/cookie checks. (e.g., `hsts-missing`)
- `"medium"`: Pattern-based, ~10-20% FP rate. Body regex patterns with context. (e.g., `vibe-todo-security-comment`)
- `"low"`: Heuristic, 30%+ FP rate. Structural/behavioral inference. (e.g., `idor-sequential-id-in-url`)

When not specified, confidence defaults based on the check `type`:

- `header-missing` / `header-present` → 97 (high)
- `header-value` → 90
- `combined` → 85
- `url-check` → 82
- `body-pattern` → 70
- default → 55

### 3. Adaptive Confidence

`lib/scanner/check-accuracy.ts` turns `scan_finding_feedback` into one evidence record per check, and `lib/scanner/adaptive-confidence.ts` uses it to discount confidence on a check that people keep calling wrong. The admin Engine Feedback panel reads the same record live, so a check is discounted exactly when the panel shows it flagged.

**What is counted.** Hosts, not rows. A host is one site (lower-case, `www.` stripped) that someone gave a verdict on. Fifty rows from rescans, many pages or many accounts on one site are one host. A host's verdict is the one more accounts gave: false positive only when it has strictly more accounts than confirmed, so a tie is confirmed. Verdicts older than the feedback retention window are ignored.

**Two sources.** A row's `source` is `human` (a click) or `ai` (the verifier pre-filled it). Both are read, and:

- A host with any human verdict takes that verdict alone. The AI's rows for it are ignored.
- A host only the AI has a verdict on counts at 0.25 (`AI_HOST_WEIGHT`).
- The AI can never flag a check by itself. Flagging needs at least one false-positive host a person reported, and at least three distinct accounts that gave a verdict themselves (`MIN_DISTINCT_USERS`), whatever the sample-size setting says.

**not_applicable** is its own count and is not part of the denominator: `total` is confirmed plus false-positive hosts.

**Retired checks.** An id in `lib/seo/retired-checks.ts` is aggregated with `retired: true` and is never flagged.

**The rule.** A check is flagged when its weighed host count is at least `ENGINE_FEEDBACK_MIN_SAMPLE_SIZE` and its weighed false-positive rate is at least `ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT`, subject to the human requirements above. Ranking in the panel uses the Wilson lower bound over the same weighed counts.

**The discount.** A flagged check's findings get `confidence * (1 - rate / 100)`, never below `CONFIDENCE_FLOOR` (30). A finding that was already under the floor is left where it was. Confidence is display and tie-break only: severity, the score and the summary never change from feedback, so the same URL keeps producing the same result.

Not built: per-domain auto-suppression and global severity demotion. A mostly-wrong check is fixed in code with a fixture, not hidden by a rate.

### 4. Adding New Checks (Modular Architecture)

The scanner is designed so adding a new category requires only three steps:

1. **Create** `lib/scanner/checks-data/<category>.json`: array of CheckDef objects
2. **Create** `lib/scanner/checks/<category>.ts`: `export const detectors: Record<string, EvidenceFn>`
3. **Register** in `lib/scanner/registry.ts`: add import + one entry in BUNDLES

No other files need to change. The type system, scan orchestrator, and docs page all read from the registry dynamically.

**CheckDef schema:**

```json
{
  "id": "unique-kebab-case-id",
  "type": "body-pattern | header-missing | header-present | header-value | combined | url-check",
  "title": "Human-readable title",
  "category": "one-of-the-Category-union-values",
  "severity": "critical | high | medium | low | info",
  "confidence": "high | medium | low",
  "description": "What this check detects and why it matters.",
  "evidence": "Template for the evidence string shown in findings.",
  "riskImpact": "What an attacker can do if this finding is real.",
  "explanation": "Technical explanation of the vulnerability.",
  "fixSteps": ["Step 1", "Step 2", "Step 3"],
  "codeExamples": [
    { "label": "Example label", "language": "typescript", "code": "..." }
  ],
  "references": ["https://..."]
}
```

**Before adding checks, always run:**

```bash
node scripts/find-duplicate-ids.mjs
```

### 5. Current Check Counts

| Category               | Count | Coverage        |
| ---------------------- | ----- | --------------- |
| headers                | ~123  | Excellent       |
| content                | ~137  | Excellent       |
| code                   | ~112  | Excellent       |
| secrets-extended       | ~51   | Good            |
| api                    | ~32   | Good            |
| cookies                | ~24   | Good            |
| tls                    | ~20   | Good            |
| information-disclosure | ~34   | OK              |
| email                  | ~18   | OK              |
| dns                    | ~13   | OK              |
| configuration          | ~18   | OK              |
| ssl                    | ~8    | Needs expansion |
| vibe-code              | ~30   | New             |
| client-side            | ~16   | New             |
| supply-chain           | ~8    | New             |
| host-validation        | ~7    | New             |

**Total target: 800+ checks**

### 6. False Positive Prevention

High-confidence checks (header-missing, header-present) should have near-zero FP rates: the finding is deterministic.

Body-pattern checks need special care:

- Strip `<code>`, `<pre>`, `<script>` blocks from documentation/example content before pattern matching
- Use context-aware patterns: require surrounding terms that confirm security relevance
- Set appropriate confidence levels in the JSON definition
- Test patterns against Alexa top-1000 sites mentally: would this fire on common legitimate sites?

### 7. Feedback API

```
POST /api/v3/scan/feedback   -- Submit a verdict on a finding
GET  /api/v3/scan/feedback   -- Retrieve your feedback (optional ?url=&findingId=)
```

Both endpoints require authentication. The GET endpoint is useful for the UI to pre-populate feedback UI state when a user revisits a scan.
