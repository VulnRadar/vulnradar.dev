/**
 * Finding deduplication.
 *
 * One missing `integrity` attribute used to produce three findings, because
 * three checks detected it independently. One POST form without a token
 * produced two. On an ordinary page that was five of thirty findings
 * restating two problems, which reads as noise and buries the rest.
 *
 * Findings that describe the same underlying issue are collapsed to the single
 * most authoritative one. Nothing is discarded silently: the survivor lists the
 * checks that agreed with it in `alsoReportedBy`, so the UI can show "also
 * detected by 2 other checks" and the count of distinct problems is honest.
 */

import { maskFinding } from "./mask-secrets.mjs";
import type { Vulnerability } from "./types";
import { SEVERITY_PRIORITY } from "@/lib/config/client-constants";

/**
 * Groups of pre-existing check IDs that detect the same underlying issue.
 *
 * Derived from the duplicate families measured in the engine audit. Checks
 * written against the `PageCheck` interface declare their own `dedupeGroup`
 * instead of appearing here.
 */
export const LEGACY_DEDUPE_GROUPS: Record<string, string> = {
  // No rate limiting. rate-limiting reads the response of an API or auth path
  // and is rated info; vibe-no-rate-limit only reads a page's own script for
  // a login handler and is rated low. The observed one wins whatever the two
  // severities say (it is in CONFIRMING_CHECKS), so the weaker hint does not
  // outrank the fact it guesses at.
  "rate-limiting": "missing-rate-limit",
  "vibe-no-rate-limit": "missing-rate-limit",

  // The same comparison: the password is kept as typed, and == is slow to say so.
  "vibe-timing-attack-risk": "secret-compared-directly",

  // Sensitive values written to localStorage / sessionStorage.
  "localstorage-sensitive": "client-storage-sensitive",
  "sessionstorage-tokens": "client-storage-sensitive",
  "code-local-storage-pii": "client-storage-sensitive",
  "code-auth-sessionstorage-passwords": "client-storage-sensitive",
  "localstorage-sensitive-data": "client-storage-sensitive",

  // A secret under a telling name: js-runtime-nuxt-state-secret-key,
  // page-inline-script-high-entropy-secret and client-secret-server-setting.
  "secret-generic-high-entropy-value": "nuxt-state-secret",

  // A password hash in the page. page-data-holds-account-secret names the
  // field when the hash sits in the data of a framework.
  "password-hash-exposed": "account-secret-in-page",

  // document.write as an injection sink.
  "document-write-usage": "document-write-sink",
  "document-write-sink": "document-write-sink",
  "cs-document-write-usage": "document-write-sink",
  "code-xss-documentwrite-jsonparse": "document-write-sink",

  // eval() and equivalents.
  "eval-in-scripts": "eval-usage",
  "eval-in-client-script": "eval-usage",
  "vibe-eval-usage": "eval-usage",
  "code-deser-base64-eval": "eval-usage",

  // postMessage with a wildcard target origin.
  "postmessage-star-origin": "postmessage-wildcard",
  "postmessage-wildcard": "postmessage-wildcard",
  "cs-postmessage-wildcard-origin": "postmessage-wildcard",

  // A message listener with no origin test. postmessage-data-to-sink-unchecked
  // in the cross-origin pack reports the same handler when it also reaches a
  // sink, and its higher confidence makes it the survivor.
  "postmessage-no-origin-check": "postmessage-unchecked-listener",

  // A CBC suite that is also built on a broken primitive (3DES is CBC). The
  // tls-depth check names the broken algorithm and is rated higher.
  "tls-cipher-cbc-mode": "tls-cipher-suite",

  // A session JWT cookie valid for months: api-jwt-long-lived-token reads the
  // Set-Cookie header too, and the cookies-session pack names it as a session.
  "api-jwt-long-lived-token": "jwt-long-lifetime",

  // HSTS with max-age=0: hsts-no-preload reports it as under a year, and the
  // transport-headers pack reports that it switches HSTS off.
  "hsts-no-preload": "hsts-max-age",

  // Server-Timing values that leak internals: operation names here, private
  // addresses in the transport-headers pack. One header, one finding.
  "server-timing-exposure": "server-timing-disclosure",

  // Source map references shipped to production.
  "sourcemap-reference": "source-map-exposed",
  "source-map-exposed-production": "source-map-exposed",

  // document.domain writes.
  "cs-document-domain-relaxation": "document-domain",
  "document-domain-usage": "document-domain",

  // AWS access key material in the response.
  "aws-credentials-exposed": "secret-aws-key",
  "secret-aws-access-key-id": "secret-aws-key",
  "secret-aws-secret-key": "secret-aws-key",

  // PEM private key block in the response.
  "private-key-exposed": "secret-private-key",
  "secret-private-key-pem": "secret-private-key",

  // GitHub personal access token.
  "github-token-exposed": "secret-github-token",
  "secret-github-pat": "secret-github-token",

  // CSP script-src allows 'unsafe-inline'.
  "csp-unsafe-inline-script": "csp-unsafe-inline",
  "cs-csp-unsafe-inline-script": "csp-unsafe-inline",

  // CSP allows 'unsafe-eval'.
  "csp-unsafe-eval-detected": "csp-unsafe-eval",
  "csp-unsafe-eval-script": "csp-unsafe-eval",

  // Form submitting over plaintext HTTP from an HTTPS page.
  "form-action-http": "form-over-http",
  "insecure-form-submission": "form-over-http",

  // Server software version disclosed in a response header. server-info and
  // server-header-disclosure read the same Server / X-Powered-By /
  // X-AspNet-Version list with the same cloudflare and Vercel exemption, and
  // the other three each restate one header of it, so one response used to
  // read as three or four findings for the same leak.
  "server-header-disclosure": "server-version-disclosure",
  "server-version-detailed": "server-version-disclosure",
  "server-info": "server-version-disclosure",
  "version-disclosure": "server-version-disclosure",
  "x-powered-by-exposed": "server-version-disclosure",
  "x-aspnet-version-exposed": "server-version-disclosure",
  "nginx-version-404-disclosure": "server-version-disclosure",
  "apache-version-404-disclosure": "server-version-disclosure",
  "iis-version-404-disclosure": "server-version-disclosure",

  // The scanned address is http://. Both checks read nothing else.
  "deprecated-tls": "site-over-http",
  "unencrypted-connection": "site-over-http",

  // Timing-Allow-Origin set to a wildcard.
  "timing-allow-origin-wide": "timing-allow-origin-wildcard",
  "server-timing-allow-origin-public": "timing-allow-origin-wildcard",

  // Referrer-Policy weaker than strict-origin-when-cross-origin.
  "referrer-policy-unsafe": "referrer-policy-weak",
  "referrer-policy-no-referrer-strict-origin-when-cross-origin":
    "referrer-policy-weak",

  // Mixed content on an HTTPS page. The page-mixed-content-* checks declare
  // the same group.
  "mixed-protocol-content": "mixed-content",
  "supply-chain-http-script-on-https": "mixed-content",

  // A session cookie whose default name gives the framework away. The generic
  // check and the PHP one both read the Set-Cookie name PHPSESSID, so it was
  // reported twice for one fact. rails-version-exposure is not in the group:
  // cookie-name-disclosure does not know a Rails cookie, so the two never
  // describe the same cookie.
  "cookie-name-disclosure": "framework-cookie-name",
  "php-version-exposed-in-cookie": "framework-cookie-name",

  // Prototype pollution: both detectors match the same `__proto__` and
  // `constructor.prototype` patterns, and both fired on one minified library.
  "vibe-prototype-pollution": "prototype-pollution",
  "prototype-pollution": "prototype-pollution",

  // SQL error text rendered into the page.
  "sql-error-in-page": "sql-error-disclosure",
  "sql-error-exposure": "sql-error-disclosure",

  // The legacy half of families whose PageCheck half already declares a
  // dedupeGroup. A merge needs BOTH sides mapped to the same group, and only
  // the PageCheck side was, so the two never met: one session cookie with no
  // attributes on an HTTPS page produced nine findings, and a CSP with one
  // wildcard and one http: source produced four. The group names are the ones
  // the PageChecks already use in lib/scanner/checks/page-checks/.
  "cookie-secure-missing": "cookie-missing-secure",
  // The only "code-" cookie check that still reads a Set-Cookie header. The
  // other two (code-cookie-without-httponly, code-cookie-write-no-samesite)
  // look at cookies a script writes with document.cookie, which is a different
  // cookie from the Set-Cookie one the groups here describe, so they stay
  // separate findings.
  "code-cookie-missing-secure-http": "cookie-missing-secure",
  "cookie-httponly-missing": "cookie-missing-httponly",
  "cookie-jwt-value-not-httponly": "cookie-missing-httponly",
  "cookie-samesite-missing": "cookie-missing-samesite",
  // One script-written session cookie: code.ts reports the write, content.ts
  // reports the same document.cookie access by the same cookie name, and both
  // give the advice to issue it from the server with HttpOnly.
  "code-cookie-without-httponly": "script-readable-session-cookie",
  "document-cookie-access": "script-readable-session-cookie",
  "set-cookie-samesite-none-no-secure": "cookie-samesite-none-no-secure",
  "code-cookie-samesite-none-http": "cookie-samesite-none-no-secure",
  "cookie-host-prefix-not-secure": "cookie-prefix-violation",
  "cookie-host-prefix-wrong-path": "cookie-prefix-violation",
  "cookie-secure-prefix-not-secure": "cookie-prefix-violation",
  "cookie-host-prefix-attribute-mismatch": "cookie-prefix-violation",
  "csp-allows-http-sources": "csp-http-sources",
  "csp-object-src-unsafe": "csp-object-src-unrestricted",
  "csp-object-src-missing": "csp-object-src-unrestricted",
  // A missing base-uri or form-action. The csp-depth pack reports the same
  // gap only where it is exploitable (a nonced relative script, a password
  // form) and rates it higher, so it survives the generic one.
  "csp-base-uri-missing": "csp-base-uri",
  "csp-form-action-missing": "csp-form-action",
  // A Report-Only policy and no enforcing one is a single fact, and it read as
  // a high and a medium side by side.
  "csp-missing": "csp-not-enforced",
  "csp-report-only": "csp-not-enforced",
  // Page frameable by any site. csp-frame-ancestors-missing restates
  // clickjack-missing's condition for a page that happens to have a CSP, and
  // the meta-tag PageCheck reports the same exposure with the reason the
  // author thought it was fixed.
  "clickjack-missing": "clickjacking",
  "csp-frame-ancestors-missing": "clickjacking",

  // A third-party iframe with no sandbox attribute: the body-regex check and
  // the parsed-DOM PageCheck fired together on every page that had one.
  "iframe-third-party-without-sandbox": "third-party-iframe-no-sandbox",
  "page-third-party-iframe-no-sandbox": "third-party-iframe-no-sandbox",

  // TRACE reachable. The Allow header lists it (passive), or the OPTIONS probe
  // saw it advertised, or the TRACE request itself was echoed back. The
  // echoed one is a CONFIRMING_CHECK, so it wins over the two that infer.
  "trace-method-enabled": "trace-method",
  "async-http-trace-advertised-in-allow-header": "trace-method",
  "async-http-trace-method-enabled": "trace-method",

  // Inline markup that runs script from page output. An <img onerror="..."> with
  // a sink call in it satisfies both detectors, so one tag read as two
  // findings.
  "html-injection-patterns": "html-injection-handler",
  "dangerous-html-attrs": "html-injection-handler",
  // GraphQL introspection. Two passive keyword checks and the live query that
  // confirms it; the survivor is the confirmed one whenever it ran.
  "graphql-introspection": "graphql-introspection",
  "api-graphql-introspection-enabled": "graphql-introspection",
  "async-graphql-introspection-enabled": "graphql-introspection",

  // Symfony's profiler: the debug-token header that points at it, and the
  // probe that confirms the profiler UI answers.
  "symfony-debug-token": "symfony-profiler",
  "async-symfony-profiler-exposed": "symfony-profiler",

  // A library version with a published advisory: the live OSV.dev lookup and
  // the offline snapshot (page-outdated-vulnerable-library, which declares
  // this group itself). Scoped per component, so each library stays its own
  // finding.
  "osv-vulnerable-library": "vulnerable-library",

  // Swagger UI or ReDoc, on the scanned page or at a default path the
  // api-exposure pack probes.
  "swagger-docs-exposed": "api-docs-ui",

  // A GraphQL IDE (GraphiQL, Playground and the like), on the scanned page or
  // at a default path the api-exposure pack probes.
  "api-graphql-ide-exposed": "graphql-ide",

  // A GraphQL schema file, on the scanned page or at a well-known path the
  // api-exposure pack probes.
  "api-graphql-schema-sdl-exposed": "graphql-schema-sdl",

  // OData $metadata, on the scanned page or at a well-known path the
  // api-exposure pack probes.
  "api-odata-metadata-document-exposed": "odata-metadata",

  // A WADL document, on the scanned page or at the application path the
  // api-exposure pack probes.
  "api-wadl-document-exposed": "wadl-document",

  // A WSDL document, on the scanned page or at a service path the api-exposure
  // pack probes.
  "api-soap-wsdl-publicly-accessible": "wsdl-document",

  // OIDC discovery and OAuth sign-in links. The legacy checks read the URL the
  // scan was pointed at; the auth-surface pack reads the same condition in the
  // document at its registered path and in every sign-in link on the page.
  "api-oidc-discovery-alg-none-supported": "oidc-discovery-alg-none",
  "api-oidc-discovery-implicit-flow-supported": "oidc-discovery-implicit-grant",
  "api-oauth-implicit-flow-response-type-token": "oauth-implicit-flow-request",
  "api-oauth-authorize-redirect-uri-insecure": "oauth-redirect-uri-cleartext",

  // An OpenAPI document's weak security. The legacy check matches the
  // document with a pattern; the api-security pack parses it and names the
  // operations that send a credential in the URL, and declares this group.
  "api-openapi-security-scheme-weak": "openapi-weak-security-scheme",

  // JSONP on an API. The legacy checks read the scanned answer; the
  // api-security pack sends its own callback name and declares this group.
  "api-jsonp-callback": "api-jsonp-callback",
  "jsonp-endpoint": "api-jsonp-callback",
  "jsonp-callback-endpoint": "api-jsonp-callback",

  // A Vite dev server on a live site: the page references /@vite/client, or
  // the admin-devtools probe fetched /@vite/client and got the client itself.
  "vite-client-exposed": "vite-dev-server",

  // A Git repository served from the web root, proven by /.git/HEAD answering
  // with a ref or by /.git/index answering with the DIRC index.
  "async-git-head-file-exposed": "git-metadata-exposed",

  // Subdomain takeover of the scanned host. The body fingerprint reads the
  // service's unclaimed text alone and the two dangling-CNAME checks read DNS
  // alone; the takeover-proof pack needs both, and its checks declare this
  // group. The three weaker signals fold into the proven finding.
  "subdomain-takeover-fingerprint": "subdomain-takeover",
  "async-potential-subdomain-takeover-via-dangling-cname": "subdomain-takeover",
  "async-dangling-cname-record": "subdomain-takeover",

  // A Supabase service_role key. The legacy check reads the label beside the
  // value; the client-secrets pack decodes the JWT and reads the role inside it.
  // A key labelled service_role satisfied both and read as two findings.
  "secret-supabase-service-role": "supabase-service-role-key",

  // A stack trace printed into the response. Three checks read the same Node
  // frame (page-stack-trace-disclosed declares this group itself), so one
  // trace read as three medium findings.
  "exposed-stack-trace": "stack-trace-in-response",
  "vibe-expose-stacktrace": "stack-trace-in-response",
};

/**
 * Checks that establish an issue against a live source rather than infer it
 * from the page. In a group, one of these is kept over a check that inferred
 * the same issue whatever the two severities say, because its severity is
 * the measured one: OSV.dev scores each advisory, where the offline library
 * snapshot can only know the advisories it was given, and the live GraphQL
 * query proves what the keyword matches guess at, and a TRACE request that is
 * echoed back proves what the Allow header only advertises, and the rate-limit
 * header check reads a real API response where the login-handler hint reads a
 * page's script.
 */
const CONFIRMING_CHECKS: ReadonlySet<string> = new Set([
  "osv-vulnerable-library",
  "rate-limiting",
  "async-http-trace-method-enabled",
  "async-graphql-introspection-enabled",
  "async-symfony-profiler-exposed",
]);

/**
 * Checks that read two places. They join their group only when the evidence
 * is about the place the group is about: a cookie a script writes, a JSONP
 * address a page links to, or a version printed on an error page can belong to
 * another cookie, service or server, and then it stays a finding of its own.
 */
const GROUPED_ONLY_WHEN: Readonly<Record<string, string>> = {
  "code-cookie-samesite-none-http": "Set-Cookie",
  "jsonp-endpoint": "JSONP callback parameter present in URL",
  "nginx-version-404-disclosure": "Server header",
  "apache-version-404-disclosure": "Server header",
  "iis-version-404-disclosure": "Server header",
};

/** The check ID a finding came from, recovered from its stable finding ID. */
export function checkIdOf(finding: Vulnerability): string {
  const sep = finding.id.lastIndexOf("--");
  return sep === -1 ? finding.id : finding.id.slice(0, sep);
}

/**
 * The key findings merge on: the check's group, narrowed to one component
 * when the finding names one. Without the narrowing, a group whose checks
 * report per library would fold two different outdated libraries into one.
 */
function groupOf(
  finding: Vulnerability,
  extra: Record<string, string>,
): string | null {
  const id = checkIdOf(finding);
  const group = extra[id] ?? LEGACY_DEDUPE_GROUPS[id] ?? null;
  if (!group) return null;
  const about = GROUPED_ONLY_WHEN[id];
  if (about && !finding.evidence.startsWith(about)) return null;
  return finding.component ? `${group}|${finding.component}` : group;
}

/**
 * Pick the survivor of a duplicate group: a confirming check over one that
 * inferred, then highest severity, then highest confidence, then lowest check
 * ID so the choice is stable across runs and two scans of the same target
 * stay diffable.
 */
function better(a: Vulnerability, b: Vulnerability): Vulnerability {
  const confirmsA = CONFIRMING_CHECKS.has(checkIdOf(a));
  const confirmsB = CONFIRMING_CHECKS.has(checkIdOf(b));
  if (confirmsA !== confirmsB) return confirmsA ? a : b;
  const sevA = SEVERITY_PRIORITY[a.severity] ?? 0;
  const sevB = SEVERITY_PRIORITY[b.severity] ?? 0;
  if (sevA !== sevB) return sevA > sevB ? a : b;
  const confA = a.confidence ?? 0;
  const confB = b.confidence ?? 0;
  if (confA !== confB) return confA > confB ? a : b;
  return checkIdOf(a) <= checkIdOf(b) ? a : b;
}

export interface DedupeResult {
  findings: Vulnerability[];
  /** How many findings were folded into another. */
  merged: number;
}

/**
 * The quote as it was before masking, for the one reader that still needs it:
 * the crawl merge builds ids from it. A symbol because it travels through the
 * copies a scan makes and never into JSON, so it cannot be saved or sent.
 */
export const UNMASKED_EVIDENCE = Symbol("evidence before masking");
export type WithUnmaskedEvidence = Vulnerability & {
  [UNMASKED_EVIDENCE]?: string;
};

function masked(finding: WithUnmaskedEvidence): Vulnerability {
  const out: WithUnmaskedEvidence = maskFinding(finding);
  if (out.evidence !== finding.evidence) {
    out[UNMASKED_EVIDENCE] = finding[UNMASKED_EVIDENCE] ?? finding.evidence;
  }
  return out;
}

/**
 * Collapse findings that describe the same underlying issue, and blank any
 * password or token they quote. The masking is here because every page's
 * findings pass through (a crawl's host findings are masked in crawl-merge.ts),
 * and because their ids are made by now: some ids are
 * built from the quote, and masking first would move them.
 *
 * Document order is preserved for the survivors. `extraGroups` lets checks
 * declared through the `PageCheck` interface contribute their own groupings
 * without editing the legacy table.
 *
 * Safe to run again over its own output mixed with new findings, which is
 * how a scan uses it: once over the page checks, then over everything once
 * the live checks have answered. A survivor's `alsoReportedBy` carries into
 * the second pass, so a check merged in the first is still listed after it.
 */
export function dedupeFindings(
  findings: Vulnerability[],
  extraGroups: Record<string, string> = {},
): DedupeResult {
  const winners = new Map<string, Vulnerability>();
  const contributors = new Map<string, Set<string>>();

  for (const f of findings) {
    const group = groupOf(f, extraGroups);
    if (!group) continue;
    const existing = winners.get(group);
    winners.set(group, existing ? better(existing, f) : f);
    if (!contributors.has(group)) contributors.set(group, new Set());
    const ids = contributors.get(group)!;
    ids.add(checkIdOf(f));
    for (const id of f.alsoReportedBy ?? []) ids.add(id);
  }

  const out: Vulnerability[] = [];
  const emitted = new Set<string>();
  let merged = 0;

  for (const f of findings) {
    const group = groupOf(f, extraGroups);
    if (!group) {
      out.push(f);
      continue;
    }
    const winner = winners.get(group)!;
    if (winner !== f) {
      merged++;
      continue;
    }
    if (emitted.has(group)) {
      // Same check fired twice in one group; the first instance already won.
      merged++;
      continue;
    }
    emitted.add(group);
    const others = [...contributors.get(group)!]
      .filter((id) => id !== checkIdOf(f))
      .sort();
    out.push(others.length > 0 ? { ...f, alsoReportedBy: others } : f);
  }

  return { findings: out.map(masked), merged };
}
