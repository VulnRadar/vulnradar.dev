import { checkIdOf } from "@/lib/scanner/crawl-merge";
import {
  getSafetyRating,
  type SafetyRating,
} from "@/lib/scanner/safety-rating";
import type { Category, Vulnerability } from "@/lib/scanner/types";

/**
 * What a stranger may see of a scan of a site whose owner never proved it is
 * theirs: the grade, and the header, TLS and DNS results.
 *
 * Anyone can scan any site publicly, so everything else (an exposed file, a
 * leaked key, a vulnerable library, a probe that worked) would hand the next
 * visitor a way in before the owner has heard of it. Applied when a scan is
 * read, so it covers the ones stored before the rule existed. Whether the
 * site is verified is ownerVerifiedSql in ./publishable-scan-sql.ts.
 *
 * An allowlist: a category or a result_meta key added later stays hidden
 * until someone adds it here.
 */
const SHOWN_CATEGORIES: ReadonlySet<Category> = new Set<Category>([
  "headers",
  "ssl",
  "tls",
  "dns",
  "email",
]);

/** Checks in those categories that still name software, internals or a way in. */
const HELD_BACK =
  /^(takeover-|dns-dangling-|dns-zone-transfer-|(dns-ns-name|dns-mx-host)-does-not-exist$|email-spf-include-unresolvable$|server-|x-powered-by-|x-aspnet|x-backend-server-|x-debug-|x-runtime-|via-header-|etag-inode$|tls-cert-san-internal-names$|ssl-http-fetch-endpoint-in-script$|cache-control-no-store-missing-tokens$)/;

/** Response headers that are themselves a security setting. */
const SHOWN_HEADERS: ReadonlySet<string> = new Set([
  "content-security-policy",
  "content-security-policy-report-only",
  "strict-transport-security",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
  "cross-origin-opener-policy",
  "cross-origin-embedder-policy",
  "cross-origin-resource-policy",
]);

/** The result_meta keys that go with the results above. */
export const STRANGER_META_KEYS = [
  "checksRun",
  "dangerScore",
  "engineConfidence",
  "incomplete",
  "siteGrade",
  "sslGrade",
  "dnsRecords",
] as const;

/** Set on a report that was cut down. The verdict still covers every finding. */
export interface LimitedView {
  verdict: SafetyRating;
}

/** The findings a stranger may see, for a list that only counts them. */
export function strangerVisible<
  T extends Pick<Vulnerability, "id" | "category" | "cveIds">,
>(findings: readonly T[]): T[] {
  return findings.filter(
    (f) =>
      SHOWN_CATEGORIES.has(f.category) &&
      !HELD_BACK.test(checkIdOf(f.id)) &&
      !f.cveIds?.length,
  );
}

/**
 * The findings a stranger gets, rebuilt by name. The evidence stays out: it is
 * text copied from the site, and so are the AI's notes about it.
 */
export function strangerFindings(
  findings: readonly Vulnerability[],
): Vulnerability[] {
  return strangerVisible(findings).map((f) => ({
    id: f.id,
    title: f.title,
    severity: f.severity,
    category: f.category,
    description: f.description,
    evidence: "",
    riskImpact: f.riskImpact,
    explanation: f.explanation,
    fixSteps: f.fixSteps,
    codeExamples: f.codeExamples,
    references: f.references,
    cwe: f.cwe,
    owasp: f.owasp,
    confidence: f.confidence,
    detectionMethod: f.detectionMethod,
    cvssVector: f.cvssVector,
    cvssScore: f.cvssScore,
  }));
}

export function strangerHeaders(
  headers: Record<string, string> | null | undefined,
): Record<string, string> | null {
  if (!headers) return null;
  return Object.fromEntries(
    Object.entries(headers).filter(([name]) =>
      SHOWN_HEADERS.has(name.toLowerCase()),
    ),
  );
}

export function limitedView(
  findings: Parameters<typeof getSafetyRating>[0],
): LimitedView {
  return { verdict: getSafetyRating(findings) };
}
