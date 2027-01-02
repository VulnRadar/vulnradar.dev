/**
 * The checks that fetch more from the site: robots.txt, security.txt, a second
 * read for the CSP nonce, exposed files and the packs.
 */

import {
  guardedCheck,
  PARSE_TIME_LIMIT_MS,
  wasCutOff,
} from "@/lib/scanner/check-guard";
import type { Vulnerability } from "@/lib/scanner/types";
import {
  ASYNC_CHECKS as A,
  asyncCheckVariant,
} from "@/lib/scanner/async-check-catalog";
import { isPrivateHostname, safeFetch } from "@/lib/scanner/safe-fetch";
import { makeVuln } from "@/lib/scanner/async-finding";
import {
  EXPOSED_FILE_BODY_BYTES,
  runExposedFileTable,
  type ProbeSite,
} from "@/lib/scanner/exposed-files";
import { readPage } from "@/lib/scanner/page-fetch";
import { getSetting } from "@/lib/config/runtime-config";
import { safeReadBody } from "@/lib/scanner/read-bounded-body";
import { readSoft404Baseline } from "@/lib/scanner/soft-404";
import {
  readProbeResponse,
  runPathProbes,
  runReferencedChecks,
  stopReasonOf,
} from "@/lib/scanner/probe-runner";
import { packReferenced } from "@/lib/scanner/packs";
import type { ProbeResponse } from "@/lib/scanner/packs/types";
import { buildPageContext } from "@/lib/scanner/page-context";
import {
  validateAndPinOrigin,
  fetchFollowingSameHostRedirect,
  FETCH_OPTS,
} from "@/lib/scanner/async/pinned";
import { activeProbeSignal } from "@/lib/scanner/async/active-web";
import { type AsyncBranchScope } from "@/lib/scanner/async/shared";
import { checkBucketListing } from "@/lib/scanner/async/buckets";

// ── Active Sensitive File Probing ─────────────────────────────────────────────

async function openProbeSite(
  origin: string,
  url: string,
  cancelSignal?: AbortSignal,
): Promise<ProbeSite | null> {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return null;
    if (isPrivateHostname(parsed.hostname)) return null;
  } catch {
    return null;
  }

  // isPrivateHostname above is a syntactic check on the hostname string only.
  // validateAndPinOrigin additionally resolves DNS (once, here) and rejects a
  // hostname that looked public when the scan started but has since been
  // rebound to an internal or cloud-metadata IP. The result is reused
  // (pinned) for every one of the ~23 probes below instead of re-resolving
  // DNS per probe.
  const pinned = await validateAndPinOrigin(origin);
  if (!pinned.safe) return null;

  // A probe only cares about the final response, so an apex-to-www (or
  // other same-registered-domain) redirect should be followed rather
  // than treated as "not exposed".
  const fetchAnswer = async (probeUrl: string): Promise<ProbeResponse> =>
    readProbeResponse(
      await fetchFollowingSameHostRedirect(
        probeUrl,
        {
          headers: FETCH_OPTS.headers,
          signal: activeProbeSignal(cancelSignal),
        },
        pinned,
      ),
      probeUrl,
      EXPOSED_FILE_BODY_BYTES,
    );
  return {
    fetch: fetchAnswer,
    baseline: await readSoft404Baseline(url, fetchAnswer),
  };
}

// Paths every CMS and storefront ships in its stock robots.txt. WordPress
// disallows /wp-admin/, Shopify /admin, /cart, /checkout and /orders. A
// robots.txt that lists one tells an attacker nothing they would not try
// anyway, so these alone are not a finding.
const STOCK_ROBOTS_PATHS = new Set([
  "/admin",
  "/administrator",
  "/wp-admin",
  "/wp-login.php",
  "/cgi-bin",
  "/web.config",
  "/cart",
  "/checkout",
  "/checkouts",
  "/account",
  "/orders",
  "/login",
  "/user",
  // Shopify, Squarespace and Joomla list these in every site's robots.txt.
  "/sf_private_access_tokens",
  "/config",
  "/tmp",
]);

// A first segment that starts like a stock path but names something more
// specific (/admin-portal-2024) is a path nobody would guess, which is what
// makes listing it a disclosure.
const STOCK_ROBOTS_STEMS = ["admin", "administrator", "wp-admin", "cgi-bin"];

const REVEALING_ROBOTS_DOTFILE = /^\.(?:git|env|svn|hg|ds_store)(?![a-z0-9])/;
const REVEALING_ROBOTS_WORDS = new Set([
  "backup",
  "backups",
  "bak",
  "dump",
  "dumps",
  "database",
  "db",
  "private",
  "secret",
  "secrets",
  "internal",
  "staging",
  "debug",
  "old",
  "archive",
  "archives",
  "tmp",
  "test",
  "config",
]);
const REVEALING_ROBOTS_EXTENSION =
  /\.(?:sql|bak|old|orig|zip|tar|tgz|gz|7z|rar|log|ini|conf|env|pem|key|sqlite|db)$/;

// The subset of the above that names data rather than a place: a dotfile, a
// backup, a dump, a database, a secret. Only these lift the finding from
// info to low, because a Disallow line for /staging or /admin-portal tells an
// attacker where a door is, while one for /backup or /.env says what is
// behind it.
const SENSITIVE_ROBOTS_WORDS = new Set([
  "backup",
  "backups",
  "bak",
  "dump",
  "dumps",
  "database",
  "db",
  "private",
  "secret",
  "secrets",
]);
const SENSITIVE_ROBOTS_EXTENSION =
  /\.(?:sql|bak|old|orig|zip|tar|tgz|gz|7z|rar|env|pem|key|sqlite|db)$/;

/**
 * Disallow lines in a robots.txt that name something an attacker would not
 * already try: a dotfile, a backup or database path, a file with an archive
 * or secret extension, or a more specific variant of a stock admin path.
 * One entry per distinct path, in file order, as the line was written, with
 * whether the path names data (see SENSITIVE_ROBOTS_WORDS).
 */
function revealingRobotsLines(
  body: string,
): { line: string; sensitive: boolean }[] {
  const seen = new Set<string>();
  const lines: { line: string; sensitive: boolean }[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const m = /^\s*disallow\s*:\s*([^#]*)/i.exec(raw);
    if (!m) continue;
    const value = m[1].trim();
    const path = value
      .toLowerCase()
      .replace(/[*$]/g, "")
      .replace(/(?<!\/)\/+$/, "");
    if (!path.startsWith("/") || STOCK_ROBOTS_PATHS.has(path)) continue;
    const segments = path.split("/").filter(Boolean);
    if (segments.length === 0) continue;
    const revealing =
      segments.some(
        (s) =>
          REVEALING_ROBOTS_DOTFILE.test(s) ||
          s.split(/[^a-z0-9]+/).some((w) => REVEALING_ROBOTS_WORDS.has(w)),
      ) ||
      REVEALING_ROBOTS_EXTENSION.test(segments[segments.length - 1]) ||
      STOCK_ROBOTS_STEMS.some((stem) => segments[0].startsWith(stem));
    if (!revealing || seen.has(path)) continue;
    seen.add(path);
    lines.push({
      line: `Disallow: ${value}`,
      sensitive:
        segments.some(
          (s) =>
            REVEALING_ROBOTS_DOTFILE.test(s) ||
            s.split(/[^a-z0-9]+/).some((w) => SENSITIVE_ROBOTS_WORDS.has(w)),
        ) || SENSITIVE_ROBOTS_EXTENSION.test(segments[segments.length - 1]),
    });
  }
  return lines;
}

export async function checkRobotsTxt(origin: string): Promise<Vulnerability[]> {
  const findings: Vulnerability[] = [];
  try {
    // Validate origin to prevent SSRF
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return findings;
    if (isPrivateHostname(parsed.hostname)) return findings;

    // isPrivateHostname above is a syntactic check on the hostname string
    // only. validateAndPinOrigin additionally resolves DNS and rejects a
    // hostname that has since been rebound to an internal or
    // cloud-metadata IP.
    const pinned = await validateAndPinOrigin(origin);
    if (!pinned.safe) return findings;

    // Construct the full URL using URL constructor (not template literals)
    const robotsUrl = new URL("robots.txt", origin);

    // Follows same-registered-domain redirects (apex <-> www) instead of
    // throwing on any 3xx the way raw fetch + FETCH_OPTS's redirect: "error"
    // would, so an apex domain that redirects to www no longer gets
    // misreported as missing robots.txt.
    const res = await fetchFollowingSameHostRedirect(
      robotsUrl.href,
      {
        headers: FETCH_OPTS.headers,
        signal: AbortSignal.timeout(5000),
      },
      pinned,
    );
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return findings;
    }

    const body = await safeReadBody(res, 65536, 5000);
    // RFC 9309: field names are case-insensitive, so an all-lowercase file
    // is as much a robots.txt as the capitalised one.
    if (!/^[ \t\uFEFF]*(?:user-agent|disallow|allow)[ \t]*:/im.test(body))
      return findings;

    // Dedupe: a robots.txt with more than one User-agent block (e.g. one
    // for "*" and another scoped to specific AI crawlers) legitimately
    // repeats the same Disallow line under each block -- that's valid
    // robots.txt syntax, not len(matches) actually-distinct paths. Without
    // this, a site disallowing the same one sensitive path under two
    // User-agent blocks got reported as "2 sensitive path(s)" listing the
    // identical line twice.
    const found = revealingRobotsLines(body);

    if (found.length > 0) {
      findings.push(
        makeVuln(
          origin,
          found.some((f) => f.sensitive)
            ? asyncCheckVariant(A.sensitivePathsExposedInRobotsTxt, {
                severity: "low",
              })
            : A.sensitivePathsExposedInRobotsTxt,
          "The robots.txt file reveals sensitive directory paths that attackers can use for reconnaissance.",
          `Fetched ${origin}/robots.txt, found ${found.length} sensitive path(s):\n${found
            .slice(0, 8)
            .map((f) => f.line)
            .join(
              "\n",
            )}${found.length > 8 ? `\n...and ${found.length - 8} more` : ""}`,
          "Attackers use robots.txt as a roadmap to find admin panels, configuration files, and other sensitive resources.",
          "robots.txt is publicly readable by design. Security should not depend on hiding URLs.",
          [
            "Remove references to sensitive paths from robots.txt.",
            "Protect sensitive endpoints with authentication instead of relying on obscurity.",
          ],
        ),
      );
    }
  } catch {
    /* skip */
  }
  return findings;
}

/** A file to copy, whose date is always six to twelve months away. */
function securityTxtExample(): string {
  const now = new Date();
  const expires =
    now.getUTCMonth() < 6
      ? `${now.getUTCFullYear()}-12-31`
      : `${now.getUTCFullYear() + 1}-06-30`;
  return `Contact: mailto:security@yourdomain.com\nExpires: ${expires}T23:59:59Z\nPreferred-Languages: en`;
}

export async function checkSecurityTxt(
  origin: string,
): Promise<Vulnerability[]> {
  // Validate origin to prevent SSRF
  let parsed: URL;
  try {
    parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
  } catch {
    return [];
  }

  // isPrivateHostname above is a syntactic check on the hostname string
  // only. validateAndPinOrigin additionally resolves DNS (once, reused for
  // both probes below) and rejects a hostname that has since been rebound
  // to an internal or cloud-metadata IP.
  const pinned = await validateAndPinOrigin(origin);
  if (!pinned.safe) return [];

  // Construct and validate full URLs
  let wellKnownUrl: string;
  let rootUrl: string;
  try {
    wellKnownUrl = new URL(".well-known/security.txt", origin).toString();
    rootUrl = new URL("security.txt", origin).toString();
  } catch {
    return [];
  }

  // Check both URLs in parallel, following a same-registered-domain redirect
  // (most commonly apex -> www, e.g. walmart.com -> www.walmart.com)
  // instead of making the fetch throw and getting misreported as "missing"
  // — raw fetch with FETCH_OPTS's redirect: "error" throws on ANY redirect,
  // even a completely benign one back to the same site.
  const [wellKnown, root] = await Promise.allSettled([
    fetchFollowingSameHostRedirect(
      wellKnownUrl,
      {
        headers: FETCH_OPTS.headers,
        signal: AbortSignal.timeout(5000),
      },
      pinned,
    ),
    fetchFollowingSameHostRedirect(
      rootUrl,
      {
        headers: FETCH_OPTS.headers,
        signal: AbortSignal.timeout(5000),
      },
      pinned,
    ),
  ]);

  // A 200 is not a security.txt: an SPA answers every path with its HTML
  // shell, and other servers with "Not found" as plain text. Only a Contact
  // line counts, or an Expires line in text/plain, and never a body that opens
  // as an HTML document.
  const readCandidate = async (
    settled: PromiseSettledResult<Response>,
  ): Promise<{ url: string; body: string } | null> => {
    if (settled.status !== "fulfilled") return null;
    if (!settled.value.ok) {
      void settled.value.body?.cancel().catch(() => {});
      return null;
    }
    const body = await safeReadBody(settled.value, 16384, 5000);
    const ct = settled.value.headers?.get?.("content-type") ?? "";
    if (/^\s*<(?:!doctype|html)\b/i.test(body)) return null;
    const isFile =
      /^[ \t]*Contact[ \t]*:/im.test(body) ||
      (/^\s*text\/plain/i.test(ct) && /^[ \t]*Expires[ \t]*:/im.test(body));
    return isFile ? { url: settled.value.url, body } : null;
  };
  const [wellKnownFile, rootFile] = await Promise.all([
    readCandidate(wellKnown),
    readCandidate(root),
  ]);
  const hit = wellKnownFile ?? rootFile;

  if (!hit) {
    return [
      makeVuln(
        origin,
        A.missingSecurityTxt,
        "No security.txt file was found at /.well-known/security.txt or /security.txt.",
        `Neither ${wellKnownUrl} nor ${rootUrl} returned a security.txt: each was a non-200 status or a response that is not a plain-text file with a Contact line.`,
        "Security researchers who find vulnerabilities may not know how to responsibly report them.",
        "security.txt (RFC 9116) is a standard for responsible disclosure contact information.",
        [
          "Create a security.txt file at /.well-known/security.txt.",
          "Include at minimum: Contact, Expires.",
        ],
        [
          {
            label: "security.txt",
            language: "text",
            code: securityTxtExample(),
          },
        ],
      ),
    ];
  }

  // The file is there. RFC 9116 makes Expires a REQUIRED field precisely so a
  // file cannot rot unnoticed, and it tells researchers not to rely on an
  // expired one, so a stale Expires turns the disclosure channel off without
  // anything reporting that it did.
  const { body } = hit;

  // Anchored at the start of a line: every RFC 9116 comment begins with #, so
  // "# Expires: see our policy page" is prose about the field, not the field.
  const expires = /^[ \t]*Expires[ \t]*:[ \t]*(\S[^\r\n]{0,80}?)[ \t]*$/im.exec(
    body,
  );
  const expiresAt = Date.parse(expires?.[1] ?? "");
  if (!expires || !Number.isFinite(expiresAt)) {
    return [
      makeVuln(
        origin,
        A.securityTxtMissingExpires,
        expires
          ? "The Expires field of the security.txt file is not a date that can be read, and RFC 9116 requires one."
          : "The security.txt file has no Expires field, which RFC 9116 requires.",
        expires
          ? `${hit.url} declares Expires: ${expires[1]}.`
          : `${hit.url} was served without an Expires line.`,
        "Expires is what tells a researcher whether the contact details in front of them are still maintained. Without it there is nothing to distinguish a file reviewed last month from one written four years ago by somebody who has since left, and the addresses in an unmaintained file are usually the ones that no longer reach anyone.",
        "RFC 9116 lists exactly two required fields, Contact and Expires, and says the file should not be used past its expiry. The field exists to force a review rather than to describe one.",
        [
          "Add an Expires line no more than a year out, with the date written as in the example.",
          "Put the renewal in the same calendar as the certificate renewals it will sit next to.",
          `Verify: curl -s ${new URL(".well-known/security.txt", origin).toString()}`,
        ],
        [
          {
            label: "security.txt",
            language: "text",
            code: securityTxtExample(),
          },
        ],
      ),
    ];
  }

  if (expiresAt < Date.now()) {
    const daysAgo = Math.floor((Date.now() - expiresAt) / 86400000);
    return [
      makeVuln(
        origin,
        A.securityTxtExpired,
        `The security.txt file expired ${daysAgo} day${daysAgo === 1 ? "" : "s"} ago.`,
        `${hit.url} declares Expires: ${expires[1]}.`,
        "RFC 9116 tells researchers that an expired file should not be used, so the disclosure channel is closed from their side while the file is still being served. Somebody who found something in this site is now looking for a different way to report it, or giving up. An expired file is also a reliable signal that nobody has reviewed the addresses in it, which usually means at least one of them no longer reaches a person.",
        "The Expires field is a promise that the contact details above it are current as of that date. Passing it does not remove the file; it removes the reason to trust it.",
        [
          "Confirm the Contact addresses still reach somebody who reads them.",
          "Update Expires to a date no more than a year out and redeploy.",
          "Set a calendar reminder for the renewal, next to the certificate ones.",
        ],
        [
          {
            label: "security.txt",
            language: "text",
            code: securityTxtExample(),
          },
        ],
      ),
    ];
  }

  return [];
}

// checkGraphQLIntrospection, checkActiveCORS, checkActiveHttpMethods and
// checkXForwardedHostInjection deliberately do NOT live in this bundle: each
// submits its own live request (a spoofed Origin, OPTIONS/TRACE, a spoofed
// X-Forwarded-Host, or an introspection query) to the target instead of only
// reading a response already fetched for this URL — the same "sends a real
// request the target wasn't otherwise going to receive" character as the
// active-probes checks in lib/scanner/active-probes/. They run from
// buildBranches' active-probes branch instead, gated behind the same
// explicit opt-in and domain-ownership check. checkBucketListing stays here:
// its probes target third-party bucket hosts the page already publicly
// references, not the scanned origin itself, and it sends no spoofed headers.
/**
 * A Content-Security-Policy nonce that is the same on two responses.
 *
 * A nonce only protects anything if an attacker cannot know it in advance: it
 * has to be new on every response. A nonce generated once at build time, or
 * an HTML page cached with its CSP header by a CDN, hands every visitor the
 * same value, so an HTML injection can simply include it and its script runs
 * as if the site had written it. Nothing on a single response shows this,
 * which is why it takes a second request, and that second request is only
 * made when the first response actually uses a nonce.
 */
export async function checkCspNonceReuse(
  url: string,
): Promise<Vulnerability[]> {
  let parsed: URL;
  try {
    parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
  } catch {
    return [];
  }

  const NONCE = /'nonce-([A-Za-z0-9+/_=-]{8,})'/g;
  const noncesIn = (headers: Headers): Set<string> =>
    new Set(
      [...(headers.get("content-security-policy") ?? "").matchAll(NONCE)].map(
        (m) => m[1],
      ),
    );

  try {
    // The first response is the page the other checks already share; only
    // the second, which has to be a separate response, is a new request.
    const page = await readPage(url);
    if (!page || !page.ok) return [];
    const first = noncesIn(page.headers);
    if (first.size === 0) return [];
    const res = await safeFetch(url, {
      method: "GET",
      headers: FETCH_OPTS.headers,
      signal: AbortSignal.timeout(5000),
    });
    // Only the header matters. Cancelling releases the connection without
    // reading a body the site controls; draining it read all of it.
    void res.body?.cancel().catch(() => {});
    const second = res.ok ? noncesIn(res.headers) : null;
    if (!second) return [];
    const repeated = [...first].filter((n) => second.has(n));
    if (repeated.length === 0) return [];
    return [
      makeVuln(
        url,
        A.cspNonceReusedAcrossResponses,
        "The page's Content-Security-Policy uses a nonce, but two separate requests received the same nonce value, so it is not generated fresh for each response.",
        `Two GET requests to ${url} returned a Content-Security-Policy header with the same nonce (${repeated.length === 1 ? "one value" : `${repeated.length} values`}, not shown).`,
        "A nonce is only secret while it changes on every response. Once it repeats, anyone can read it from the page, and an injected script tag that carries it is allowed to run as if the site had written it. The policy still looks strong while protecting against nothing that an attacker who reads the page first cannot bypass.",
        "The usual causes are a nonce generated once when the server starts or when the page is built, or an HTML page cached with its security header by a CDN or reverse proxy, which then serves one visitor's nonce to everybody.",
        [
          "Generate a new random nonce (at least 128 bits) in middleware for every request, and put the same value in the header and on that response's script tags.",
          "Do not cache HTML responses that carry a nonce at a CDN or proxy, or generate the nonce at the edge instead.",
          "If pages must be fully static, use hashes of the inline scripts in the policy rather than a nonce.",
        ],
        [],
        85,
      ),
    ];
  } catch {
    return [];
  }
}

/** Kept back from the branch ceiling for what runs after the pack probes stop. */
const LIVE_FETCH_DEADLINE_MARGIN_MS = 1000;

/**
 * How many branch ceilings a crawl's host half of live-fetch may take. It
 * sends about 35 requests for the fixed table and up to 150 deep probes, and
 * politeness keeps those at three in flight, so a site that answers in 1.5 s
 * needs about 85 s and never finished inside one 12 s ceiling. The crawl's
 * pages take minutes beside it, so it gets the time instead of more requests.
 */
const CRAWL_LIVE_FETCH_CEILINGS = 8;

/**
 * The live-fetch branch's ceiling. Without `crawlDeadlineAt` (every scan but a
 * crawl's host half) it is the admin's branch timeout. With it, a multiple of
 * that timeout, cut at the crawl's soft deadline so the extra time can never
 * run the crawl into its watchdog, and never less than the branch timeout.
 */
export function liveFetchCeilingMs(
  branchMs: number,
  startedAt: number,
  crawlDeadlineAt?: number,
): number {
  if (crawlDeadlineAt === undefined) return branchMs;
  return Math.max(
    branchMs,
    Math.min(branchMs * CRAWL_LIVE_FETCH_CEILINGS, crawlDeadlineAt - startedAt),
  );
}

/**
 * `onDeadline` is called when the pack probes stopped at the branch's
 * deadline or a check was stopped, so the caller can report the area as not
 * fully checked.
 */
export async function checkLiveFetch(
  url: string,
  scope: AsyncBranchScope = "all",
  signal?: AbortSignal,
  onDeadline?: () => void,
  crawlDeadlineAt?: number,
): Promise<Vulnerability[]> {
  const startedAt = Date.now();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return [];
  }

  // Only perform live HTTP(S) fetches for public targets
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return [];
  }

  const hostname = parsed.hostname;
  if (isPrivateHostname(hostname)) {
    // Avoid SSRF to private/internal addresses
    return [];
  }

  const origin = parsed.origin;

  // robots.txt, security.txt and the ~23 exposed-file probes all answer a
  // question about the ORIGIN; only the bucket-listing check reads this
  // specific page's body. A crawl runs the host half once and the page half
  // per page, which is why the split exists at all. `scope` defaults to
  // "all", so a single-URL scan behaves exactly as before.
  // ref: AUDIT-012#perf-03
  const tasks: Promise<Vulnerability[]>[] = [];
  if (scope !== "page") {
    // One pinned origin and one soft-404 baseline for the exposed-file table
    // and the packs' probes. The host half runs once per crawl, so a crawl
    // reads the baseline once per host and runs the deep probe tier.
    const site = openProbeSite(origin, url, signal);
    tasks.push(
      checkRobotsTxt(origin),
      checkSecurityTxt(origin),
      site.then(async (s) => {
        if (!s) return [];
        // The table and the packs share one origin: run them one after the
        // other so it sees six requests in flight at most, and not at all
        // once the table has been answered with a limit or a challenge.
        let stopped = false;
        const watched: ProbeSite = {
          ...s,
          fetch: async (probeUrl) => {
            const answer = await s.fetch(probeUrl);
            if (stopReasonOf(answer)) stopped = true;
            return answer;
          },
        };
        const table = await runExposedFileTable(origin, watched, onDeadline);
        if (stopped) return table;
        // boundedBranch drops the whole branch at its ceiling, this table and
        // robots.txt with it, so the packs stop short of it on their own.
        const deadlineAt =
          startedAt +
          liveFetchCeilingMs(
            await getSetting("SCANNER_ASYNC_BRANCH_TIMEOUT_MS"),
            startedAt,
            crawlDeadlineAt,
          ) -
          LIVE_FETCH_DEADLINE_MARGIN_MS;
        const packs = await runPackProbes(
          url,
          s,
          scope === "host" ? "deep" : "quick",
          signal,
          deadlineAt,
          onDeadline,
        ).catch(() => []);
        return [...table, ...packs];
      }),
    );
  }
  if (scope !== "host") {
    tasks.push(checkBucketListing(url), checkCspNonceReuse(url));
  }

  const settled = await Promise.allSettled(tasks);
  const findings: Vulnerability[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled") findings.push(...result.value);
  }
  return findings;
}

/**
 * The packs' path probes against the scanned origin, and beside them their
 * referenced storage resources off the scanned page: those are on other
 * hosts, so running them at once adds nothing to the origin's load and gives
 * them the same time. Referenced resources run here, in the host half, so a
 * crawl fetches its five storage URLs once and not once per page.
 */
async function runPackProbes(
  url: string,
  site: ProbeSite,
  tier: "quick" | "deep",
  signal: AbortSignal | undefined,
  deadlineAt: number,
  onDeadline?: () => void,
): Promise<Vulnerability[]> {
  const [probes, referenced] = await Promise.all([
    runPathProbes({
      scannedUrl: url,
      tier,
      baseline: site.baseline,
      signal,
      deadlineAt,
    }),
    packReferenced.length === 0
      ? null
      : readPage(url)
          .then((page) =>
            page?.ok
              ? runReferencedChecks({
                  page: guardedCheck(
                    () => buildPageContext(url, page.headers, page.body),
                    page.body.length,
                    PARSE_TIME_LIMIT_MS,
                  ),
                  signal,
                  deadlineAt,
                })
              : null,
          )
          .catch((err: unknown) => {
            if (!wasCutOff(err)) throw err;
            onDeadline?.();
            return null;
          }),
  ]);
  if (
    [probes, referenced].some((r) => r?.stoppedBy === "deadline" || r?.cutOff)
  )
    onDeadline?.();
  return [...probes.findings, ...(referenced?.findings ?? [])];
}
