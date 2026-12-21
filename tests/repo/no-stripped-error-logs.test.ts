import { describe, it, expect } from "vitest";
import { forEachSource, ratchet, stripComments } from "./_source-files";

/**
 * console.error(err.message) keeps the sentence and drops the stack, so the
 * admin error log reads "timeout" with no frame to say which query or which
 * call. The DB pool handler and the scheduled-scan worker both did this. The
 * log carries the error itself: console.error("what failed", err), or
 * logError() where a scope is wanted.
 *
 * What counts: a console.error whose arguments mention `.message` or
 * `instanceof Error`, which is how a caught value gets reduced to its text.
 *
 * A ratchet keyed by file and function: BASELINE is how many such calls each
 * function still made when this was written, and the owner of the file lowers
 * its entry when they move it over. A function may not exceed its count, an
 * unlisted one may not add one, and a count that dropped has to be lowered so
 * it cannot come back. ALLOWED holds the calls that are right as they are,
 * each with the reason; they are not counted at all.
 */
const SCANNED = ["lib", "app"];

const STRIPPED = /\.message|instanceof Error/;
const CONSOLE_ERROR = /console\.error\s*\(/g;
const NOT_A_FUNCTION = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "else",
]);
const ENCLOSING =
  /function\s+(\w+)|(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>|(?:const|let)\s+(\w+)\s*=\s*(?:async\s+)?function|^[ \t]*(?:public\s+|private\s+|static\s+|async\s+)*(\w+)\s*\([^)]*\)\s*(?::\s*[^{;]+)?\{/gm;

/** The text between the parentheses of a call opened at `open`, quotes and nesting respected. */
function argumentsOf(code: string, open: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}

/** Stripped console.error calls per enclosing function name, as "function: n". */
function strippedByFunction(src: string): Record<string, number> {
  const code = stripComments(src);
  const functions = [...code.matchAll(ENCLOSING)]
    .map((m) => ({
      at: m.index,
      name: m[1] ?? m[2] ?? m[3] ?? m[4],
    }))
    .filter((f) => !NOT_A_FUNCTION.has(f.name));
  const found: Record<string, number> = {};
  for (const m of code.matchAll(CONSOLE_ERROR)) {
    if (!STRIPPED.test(argumentsOf(code, m.index + m[0].length - 1))) continue;
    const owner = functions.filter((f) => f.at < m.index).at(-1)?.name;
    const key = owner ?? "(module)";
    found[key] = (found[key] ?? 0) + 1;
  }
  return found;
}

/** file::function -> count, over every scanned file, minus the allowed ones. */
function actualCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  forEachSource(SCANNED, (src, file) => {
    for (const [fn, n] of Object.entries(strippedByFunction(src))) {
      const key = `${file}::${fn}`;
      if (!(key in ALLOWED)) out[key] = n;
    }
  });
  return out;
}

const ALLOWED: Record<string, string> = {
  "lib/i18n/request.ts::onError":
    "next-intl hands over a formatted error whose message is the whole signal; there is no stack of ours to keep",
};

const BASELINE: Record<string, number> = {
  "lib/admin/failure-escalation.ts::recordFailure": 1,
  "lib/ai/auto-tag-suggest.ts::generateAutoTagSuggestions": 1,
  "lib/ai/review-source.ts::callReviewModel": 1,
  "lib/ai/scan-summary.ts::generateScanSummary": 1,
  "lib/ai/verify-findings.ts::reportUnreadableUserKey": 1,
  "lib/ai/verify-findings.ts::resolveUserEndpoint": 1,
  "lib/ai/verify-findings.ts::settleVerifyTokens": 1,
  "lib/ai/verify-findings.ts::insert": 2,
  "lib/ai/verify-findings.ts::readScannerSaw": 1,
  "lib/ai/verify-findings.ts::runAiVerification": 1,
  "lib/api/api-utils.ts::safeQuery": 1,
  "lib/backup/run-backup.ts::runBackupJob": 1,
  "lib/browserbase/concurrency-queue.ts::reconcileFromDb": 1,
  "lib/database/boot/apply-boot-schema.ts::applyBootSchema": 1,
  "lib/database/boot/backfills.ts::backfillAvatars": 1,
  "lib/database/boot/backfills.ts::bootstrapSuperAdmin": 1,
  "lib/database/boot/backfills.ts::reconcileStaffPlans": 1,
  "lib/database/boot/backfills.ts::backfillWebhookSecrets": 1,
  "lib/database/boot/safety-nets.ts::sweepStaleScansOnce": 1,
  "lib/database/boot/safety-nets.ts::verifyRequiredTables": 1,
  "lib/database/boot/schema-lock.ts::acquireBootSchemaLock": 1,
  "lib/notifications/posture-digest.ts::sendWeeklyDigests": 1,
  "lib/scanner/access-rules.ts::checkAccessRules": 1,
  "lib/scanner/adaptive-confidence.ts::getCachedCheckAccuracy": 1,
  "lib/scanner/adaptive-confidence.ts::applyAdaptiveConfidence": 1,
  "lib/scanner/cve-enrichment.ts::readKevCacheFromDb": 1,
  "lib/scanner/cve-enrichment.ts::writeKevCacheToDb": 1,
  "lib/scanner/cve-enrichment.ts::fetchKevCatalog": 1,
  "lib/scanner/cve-enrichment.ts::fetchEpssScores": 1,
  "lib/scanner/cve-enrichment.ts::enrichFindingsWithExploitIntel": 3,
  "lib/scanner/github-repo-scan.ts::fetchSelectedFiles": 1,
  "lib/scanner/github-repo-scan.ts::runPatternSecretsScan": 1,
  "lib/scanner/host-reputation.ts::upsertHostReputation": 1,
  "lib/scanner/host-reputation.ts::getExactUrlReputation": 1,
  "lib/scanner/inventory/correlate.ts::correlateViaNvd": 1,
  "lib/scanner/inventory/correlate.ts::correlateDetections": 1,
  "lib/scanner/osv-lookup.ts::queryOsv": 1,
  "lib/scanner/page-screenshot.ts::capturePageScreenshot": 1,
  "lib/scanner/page-screenshot.ts::storeScanScreenshot": 1,
  "lib/scanner/page-screenshot.ts::readScanScreenshot": 1,
  "lib/scanner/recompute-scan-score.ts::recomputeScanScore": 1,
  "lib/scanner/remediation-store.ts::getFalsePositiveIds": 1,
  "lib/scanner/reputation-lookup.ts::queryWebRisk": 1,
  "lib/scanner/scan-privacy.ts::resolveScanIsPublic": 1,
  "lib/scanner/share-privacy.ts::resolveSharePubliclyListed": 1,
  "lib/scanner/software-inventory.ts::analyzeSoftwareInventory": 1,
  "lib/scanner/subdomain-cache.ts::getCachedSubdomainSnapshot": 1,
  "lib/support/contact-submissions.ts::recordContactEmailOutcome": 1,
  "lib/tags/auto-tags.ts::loadPromotedRules": 1,
  "lib/tags/auto-tags.ts::saveAutoTags": 1,
  "lib/tags/auto-tags.ts::maybeSuggestAiTag": 1,
  "lib/teams/scan-teams.ts::attachNewScanTeams": 1,
  "lib/uploads/avatar-migration.ts::migrateAvatarFilesToDatabase": 2,
  "lib/uploads/avatar-migration.ts::migrateBase64AvatarsToDatabase": 2,
  "lib/webhooks/delivery.ts::logDelivery": 1,
  "lib/webhooks/delivery.ts::recordDeliveryFailure": 1,
  "lib/webhooks/delivery.ts::recordDeliverySuccess": 1,
  "lib/webhooks/delivery.ts::notifyDeliveryFailed": 1,
  "lib/webhooks/scan-notifications.ts::runRegressionCheck": 1,
  "lib/webhooks/scan-notifications.ts::sendScanEmails": 3,
  "lib/webhooks/scan-notifications.ts::newEnvelope": 2,
  "lib/webhooks/scan-notifications.ts::notifyScanComplete": 1,
  "lib/webhooks/secret.ts::migratePlaintextWebhookSecrets": 2,
  "app/api/internal/admin/features/route.ts::deliverBroadcast": 1,
  "app/api/internal/ai/chat/route.ts::drain": 1,
  "app/api/internal/browser/sessions/route.ts::pickTimeout": 1,
  "app/api/internal/host/[hostname]/route.ts::GET": 2,
  "app/api/internal/host/[hostname]/trend/route.ts::GET": 1,
  "app/api/internal/scan/github/route.ts::POST": 3,
  "app/api/internal/scan/github-issue/route.ts::POST": 1,
  "app/api/v4/scan/authenticated/route.ts::proveTarget": 1,
  "app/api/v4/scan/reputation/route.ts::handler": 1,
};

describe("no console.error that strips the stack", () => {
  it("flags a call that logs .message or tests instanceof Error, not one that logs the error", () => {
    const src = [
      `// console.error(err.message)`,
      `export async function load() {`,
      `  try { await go(); } catch (err) {`,
      `    console.error("load failed", err);`,
      `    console.error("load failed:", err.message);`,
      `    console.error("load", err instanceof Error ? err.message : err);`,
      `    console.error(\`read (\${a}) ok\`, err);`,
      `  }`,
      `}`,
      `const save = async (x) => {`,
      `  console.error(err.message);`,
      `};`,
    ].join("\n");
    expect(strippedByFunction(src)).toEqual({ load: 2, save: 1 });
  });

  it("adds no stripped error log", () => {
    const { over } = ratchet(actualCounts(), BASELINE);
    expect(
      over,
      "log the error itself, console.error('what failed', err), so the stack is kept",
    ).toEqual([]);
  }, 120_000);

  it("keeps the baseline honest: a function that improved lowers its count", () => {
    const { stale } = ratchet(actualCounts(), BASELINE);
    expect(stale).toEqual([]);
  }, 120_000);

  it("keeps the allow-list honest: every entry still matches a stripped call", () => {
    const live = new Set<string>();
    forEachSource(SCANNED, (src, file) => {
      for (const fn of Object.keys(strippedByFunction(src))) {
        live.add(`${file}::${fn}`);
      }
    });
    expect(Object.keys(ALLOWED).filter((key) => !live.has(key))).toEqual([]);
  }, 120_000);
});
