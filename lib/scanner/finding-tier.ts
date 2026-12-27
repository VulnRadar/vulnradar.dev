import { RETIRED_CHECK_REDIRECTS } from "@/lib/seo/retired-checks";
import { extractCheckId } from "./check-id";
import packTiers from "./packs/tiers.generated.json";

/**
 * Which bucket a finding counts in when the safety rating and the danger
 * score weigh it:
 *
 *   exploitable   evidence that the site can be attacked right now
 *   hardening     a missing or weak defence, advice rather than a hole
 *   informational expected behaviour or a trivial note, never rated
 *   other         a medium or lower finding nobody classified: counts for
 *                 almost nothing
 *
 * The table is keyed by check id, never by title. It used to be three lists of
 * title regexps, so an edit to a title (the copy rules and the severity
 * calibration both edit titles) silently moved a finding between buckets, and
 * 15 checks of medium severity or higher were skipped outright because their
 * titles happened to contain "Directory Listing" or "Outdated JavaScript":
 * three high "Outdated JavaScript library with a known vulnerability"
 * findings rated safe, and a critical document.write sink rated safe while a
 * critical with an unmatched title rated unsafe.
 *
 * A check that is not listed is not an oversight to fix: severity decides, as
 * it always did for an unmatched title (critical counts as exploitable, high
 * as hardening, anything lower counts for nothing). List an id only to
 * overrule that. tests/lib/scanner/finding-tier.test.ts fails on an id that is
 * listed twice or that no scan can emit, so the table cannot rot.
 *
 * A check pack (lib/scanner/packs) declares its check's tier beside the check
 * instead. The tables below still win, and the test fails on an id that is in
 * both. This module runs in the browser, so it reads those tiers from
 * packs/tiers.generated.json and not from the packs, which would bundle every
 * pack's write-ups and patterns into the client
 * (tests/lib/scanner/packs/pack-tiers.test.ts keeps the file in step).
 */
export type FindingTier =
  "exploitable" | "hardening" | "informational" | "other";

// Exploitable: proves the site can be actively attacked right now. Four of
// these were skipped by the old informational title patterns and are placed on
// purpose: code-xss-documentwrite-jsonparse (user input into document.write),
// page-outdated-vulnerable-library (a library with a published CVE),
// open-redirect-meta-refresh-confirmed (a confirmed redirect) and
// html-comment-leaks (credentials left in markup).
const EXPLOITABLE_IDS = [
  "code-proto-pollution-deep-merge",
  "code-proto-pollution-lodash-merge",
  "code-proto-pollution-recursive-merge",
  "code-xss-documentwrite-jsonparse",
  "command-injection",
  "command-injection-indicators",
  "confirmed-open-redirect",
  "form-action-http",
  "hardcoded-secrets",
  "hardcoded-secrets-high-risk",
  "html-comment-leaks",
  "insecure-deserialization",
  "open-redirect-client-js",
  "open-redirect-location-confirmed",
  "open-redirect-meta-refresh-confirmed",
  "os-command-injection",
  "page-mixed-content-active",
  "page-mixed-content-passive",
  "page-outdated-vulnerable-library",
  "path-traversal",
  "path-traversal-file-read",
  "path-traversal-indicators",
  "prototype-pollution",
  "prototype-pollution-client",
  "sql-injection-boolean",
  "sql-injection-time",
  "sql-injection-error-based",
  "sql-injection-patterns",
  "token-exposure",
  "unencrypted-connection",
  "vibe-open-redirect",
  "vibe-path-traversal",
  "vibe-prototype-pollution",
];

// Hardening: missing security headers, weak cookie flags, best practices. The
// ten pattern hits from the old informational list that are placed here on
// purpose: base-tag, base-tag-insecure, cs-document-write-usage,
// dangerous-inline-js, directory-listing, document-write-sink,
// outdated-js-libs ("Potentially"), sensitive-comments, sensitive-files and
// ssl-meta-refresh-http-target. A bad habit in markup, not proof of a hole.
const HARDENING_IDS = [
  "autocomplete-sensitive",
  "autocomplete-username",
  "base-tag",
  "base-tag-insecure",
  "cache-control-missing",
  "cache-control-no-store-missing-tokens",
  "cache-control-public-sensitive",
  "clickjack-missing",
  "code-cookie-missing-secure-http",
  "code-cookie-samesite-none-http",
  "code-cookie-without-httponly",
  "code-cookie-write-no-samesite",
  "code-cookie-write-via-jquery",
  "coep-missing",
  "cookie-domain-broad",
  "cookie-duplicate-name-different-path",
  "cookie-expires-in-past",
  "cookie-expires-too-far",
  "cookie-host-prefix-attribute-mismatch",
  "cookie-host-prefix-not-secure",
  "cookie-host-prefix-wrong-path",
  "cookie-httponly-missing",
  "cookie-jwt-value-not-httponly",
  "cookie-maxage-expires-conflict",
  "cookie-name-disclosure",
  "cookie-no-secure-prefix",
  "cookie-partitioned-without-secure",
  "cookie-samesite-invalid-value",
  "cookie-samesite-missing",
  "cookie-secure-missing",
  "cookie-secure-prefix-not-secure",
  "cookie-too-large",
  "coop-missing",
  "coop-report-only-without-enforcing",
  "cross-origin-resource-policy-report-only-missing",
  "cs-document-write-usage",
  "csp-incompatible-directives",
  "csp-missing",
  "csp-report-only",
  "dangerous-inline-js",
  "debug-via-cookie",
  "directory-listing",
  "django-csrftoken-cookie-exposed",
  "dns-prefetch-on",
  "document-cookie-access",
  "document-write-sink",
  "express-cookie-exposes",
  "f5-bigip-cookie-exposes-internal-ip",
  "form-autocomplete-off",
  "insecure-crypto",
  "laravel-session-cookie-exposes",
  "netscaler-cookie-exposes-internal-server",
  "outdated-js-libs",
  "page-cache-public-session-cookie",
  "page-cookie-host-prefix-violation",
  "page-cookie-missing-httponly",
  "page-cookie-missing-samesite",
  "page-cookie-missing-secure",
  "page-cookie-samesite-none-without-secure",
  "page-cookie-session-missing-host-prefix",
  "page-cookie-session-samesite-none-review",
  "page-jwt-cookie-not-httponly",
  "page-password-field-autocomplete-wrong",
  "php-version-exposed-in-cookie",
  "pragma-no-cache-legacy",
  "rails-cookie-httponly",
  "rails-version-exposure",
  "sensitive-comments",
  "sensitive-files",
  "set-cookie-samesite-none-no-secure",
  "ssl-https-only-cookie-on-http",
  "ssl-meta-refresh-http-target",
  "vary-cookie-on-static-resource",
  "vary-header-cookie",
  "vibe-insecure-cookie-domain",
  "x-xss-protection-block",
  "xcto-missing",
];

// Informational: expected behavior, framework-specific, or trivial.
const INFORMATIONAL_IDS = [
  "async-missing-security-txt",
  "async-security-txt-has-expired",
  "async-security-txt-has-no-expires-field",
  "async-sensitive-paths-exposed-in-robots-txt",
  "csp-framework-required",
  "document-write-usage",
  "meta-redirect-no-url",
  "meta-refresh",
  "open-graph-image-not-https",
  "robots-txt-exposure",
  "server-header-disclosure",
  "server-header-truncated",
  "server-version-detailed",
  "viewport-user-scalable-no",
  "x-backend-server-exposed",
];

/** The listed ids per bucket, for the test that keeps the table honest. */
export const LISTED_CHECK_IDS: Readonly<
  Record<Exclude<FindingTier, "other">, readonly string[]>
> = {
  exploitable: EXPLOITABLE_IDS,
  hardening: HARDENING_IDS,
  informational: INFORMATIONAL_IDS,
};

// A pack's declared tiers go in first, so the listed ones overwrite them.
const TIER_BY_CHECK_ID = new Map<string, FindingTier>([
  ...(Object.entries(packTiers) as [string, FindingTier][]),
  ...(
    Object.entries(LISTED_CHECK_IDS) as [
      Exclude<FindingTier, "other">,
      readonly string[],
    ][]
  ).flatMap(([tier, ids]) => ids.map((id) => [id, tier] as const)),
]);

/**
 * A stored scan can carry an id this release retired. It keeps the tier of the
 * check that now covers it, so an old scan and a new scan of one site rate
 * alike: a high `mixed-content` finding is the same as a high
 * `page-mixed-content-active` one.
 */
function listedTier(checkId: string): FindingTier | undefined {
  const direct = TIER_BY_CHECK_ID.get(checkId);
  if (direct) return direct;
  const target = RETIRED_CHECK_REDIRECTS[checkId]?.match(/^\/checks\/([^/]+)$/);
  return target ? TIER_BY_CHECK_ID.get(target[1]) : undefined;
}

/**
 * The bucket a finding counts in. A listed check id wins; otherwise severity
 * decides and the title is never read: critical counts as exploitable, high as
 * hardening, anything lower as "other" (nothing the verdict counts).
 *
 * `id` is a finding id (`<checkId>--<hash>`) or a bare check id. Every list
 * that rates findings from a cut-down projection has to keep the id in it
 * (lib/scanner/rating-findings-sql.ts), or the finding is judged by severity
 * alone.
 */
export function tierOf(finding: { id: string; severity: string }): FindingTier {
  // A stored row is untyped JSON: one without an id is judged by severity, it
  // does not take a badge or a list down with a TypeError.
  const listed =
    typeof finding.id === "string"
      ? listedTier(extractCheckId(finding.id))
      : undefined;
  if (listed) return listed;
  if (finding.severity === "critical") return "exploitable";
  if (finding.severity === "high") return "hardening";
  return "other";
}
