/**
 * Async security checks that require network I/O (DNS, TLS, live-fetch).
 * These run in parallel during a scan alongside the synchronous body/header checks.
 *
 * v1.5.0 Optimizations:
 * - SPF, DMARC, DKIM, DNSSEC all run in parallel (was sequential)
 * - DKIM selectors checked via Promise.race with early-exit on first hit
 * - TLS timeout reduced from 8s to 5s
 * - Fetch timeouts reduced from 8s to 5s
 * - security.txt: both URLs checked in parallel
 * - DNSSEC DoH timeout reduced from 6s to 4s
 */

import type { Vulnerability, Category, ScanProgressHook } from "./types";
import {
  isPlatformSubdomain,
  mailDomainFor,
} from "@/lib/scanner/platform-hosts";
import { withDnsMemo } from "@/lib/scanner/dns-memo";
import { checkReputation } from "@/lib/scanner/reputation-lookup";
import { checkOsvVulnerableLibraries } from "@/lib/scanner/osv-check";
import { readPage } from "@/lib/scanner/page-fetch";
import {
  checkActiveProbes,
  checkSqlInjectionProbe,
  checkSstiProbe,
  checkCommandInjectionProbe,
  checkOpenRedirectProbe,
  checkPathTraversalProbe,
  checkSqlBooleanProbe,
  checkSqlTimeProbe,
  checkXssParameterProbe,
  checkJsonBodyProbe,
  checkCrlfInjectionProbe,
  createProbeContext,
  type ContextProbe,
} from "@/lib/scanner/active-probes";
import { branchProbeIds } from "@/lib/scanner/active-probe-catalog";
import type { ProvenTarget } from "@/lib/domains/target-proof";
import { getSetting } from "@/lib/config/runtime-config";
import {
  checkDnssecAlgorithmStrength,
  checkDsDigestAlgorithm,
  checkNsecParameters,
  checkCnameChain,
  checkCaaIodef,
  checkVerificationTokenSprawl,
} from "@/lib/scanner/checks/dns";
import {
  checkSpfRecordQuality,
  checkDmarcReporting,
  checkDkimSelectorFlags,
  checkBimiVmc,
  checkMxIpLiteral,
  checkMtaStsPolicyContent,
} from "@/lib/scanner/checks/email";
import {
  checkHttpUpgradeToHttps,
  checkTlsCertChainCompleteness,
  checkOcspStapling,
  checkTlsHandshakeDetails,
  checkLegacyTlsProtocolAccepted,
} from "@/lib/scanner/checks/tls";
import { logError } from "@/lib/logging/log";
import {
  resolveWithin,
  type AsyncBranchScope,
} from "@/lib/scanner/async/shared";
import { checkDNSSecurity } from "@/lib/scanner/async/dns";
import { checkTLSCert } from "@/lib/scanner/async/tls";
import {
  checkLiveFetch,
  liveFetchCeilingMs,
} from "@/lib/scanner/async/live-fetch";
import {
  checkGraphQLIntrospection,
  checkActiveCORS,
  checkActiveHttpMethods,
  checkXForwardedHostInjection,
} from "@/lib/scanner/async/active-web";

export { type AsyncBranchScope } from "@/lib/scanner/async/shared";
export {
  type SpfRead,
  readSpf,
  checkSPF,
  checkSPFChain,
  checkDMARC,
  checkDMARCSubdomainPolicy,
  checkDKIM,
  checkDKIMWeakKey,
  checkBIMI,
  type MxState,
  readMxState,
  type MailPosture,
  mailPostureOf,
  checkMX,
  checkBackupMX,
  checkDanglingMX,
  checkMXHostnameCname,
} from "@/lib/scanner/async/mail";
export {
  checkDNSSEC,
  checkCAA,
  checkCAAPermissive,
  checkNSCount,
  checkSOARefresh,
  checkSOASerialStale,
  checkDNSResolution,
  checkDNSKEYRecord,
  checkDSRecord,
  checkTLSARecord,
  checkDanglingCNAME,
  checkZoneTransfer,
  dnsPackBudgetMs,
  checkDNSSecurity,
} from "@/lib/scanner/async/dns";
export { checkTLSCert } from "@/lib/scanner/async/tls";
export {
  checkRobotsTxt,
  checkSecurityTxt,
  checkCspNonceReuse,
  checkLiveFetch,
} from "@/lib/scanner/async/live-fetch";
export {
  checkActiveCORS,
  checkActiveHttpMethods,
  checkXForwardedHostInjection,
} from "@/lib/scanner/async/active-web";
export { checkBucketListing } from "@/lib/scanner/async/buckets";

// ── Main runner ──────────────────────────────────────────────────────────────

const NO_FINDINGS: Vulnerability[] = [];

/**
 * What a branch returns when it stopped short of its ceiling on purpose: the
 * findings it has, reported as not complete like a branch that timed out.
 */
interface PartialBranch {
  findings: Vulnerability[];
  incomplete: true;
}

/**
 * Race a labeled branch against the admin-configurable async-branch timeout
 * so one slow branch can never block the others past the scan route's own
 * budget for the whole async layer. Every individual DNS/TLS/HTTP call
 * inside these branches already has its own shorter timeout; this is the
 * outer guarantee that holds even if a future check forgets to add one.
 */
async function boundedBranch(
  label: string,
  promise: Promise<Vulnerability[] | PartialBranch>,
  ceilingMs: AsyncBranch["ceilingMs"] = (branchMs) => branchMs,
): Promise<{ label: string; findings: Vulnerability[]; timedOut: boolean }> {
  // `promise` is already running -- the caller invoked the branch's `run`
  // thunk in the argument position, before boundedBranch was entered. Attach
  // a handler to it synchronously, right here, before the `await` below: if
  // that await takes even one microtask tick and `promise` rejects during
  // it, an unsubscribed promise is an unhandled rejection, even though
  // Promise.race would have subscribed to it a moment later once this
  // function resumes. A rejecting branch contributes no findings, same as
  // a timed-out one.
  // `timedOut` is really "did not complete", and it is what populates
  // ScanResult.incomplete downstream. A branch that THREW did not complete
  // either, so it has to be reported the same way: marking a crashed DNS or
  // TLS branch as complete made the scan claim that area was checked and
  // clean, which is the opposite of what happened. The error is also logged
  // rather than swallowed, so a permanently broken branch is visible instead
  // of silently degrading every scan.
  const settled = promise.then(
    (out) =>
      Array.isArray(out)
        ? { label, findings: out, timedOut: false }
        : { label, findings: out.findings, timedOut: true },
    (err) => {
      console.error(
        `[scanner] async check branch "${label}" failed, reporting it as not checked:`,
        err,
      );
      return { label, findings: NO_FINDINGS, timedOut: true };
    },
  );
  const branchTimeoutMs = await getSetting("SCANNER_ASYNC_BRANCH_TIMEOUT_MS");
  return resolveWithin(settled, ceilingMs(branchTimeoutMs), {
    label,
    findings: NO_FINDINGS,
    timedOut: true,
  });
}

/**
 * One planned branch. `run` is a thunk, NOT an already-started promise, and
 * that is load-bearing: `getPlannedAsyncBranches` below builds the same list
 * purely to count it, and while these were eager promises that counting call
 * fired every branch's real network work and then threw the results away.
 * Every scan therefore resolved DNS, shook hands with TLS, fetched robots.txt
 * / security.txt / the ~23 exposed-file paths, hit the reputation sources and
 * queried OSV twice against the target, and a crawl did it once more per page
 * (execute-crawl-scan.ts sizes each page's denominator the same way). Nothing
 * consumed the discarded copy, so it was pure duplicate load on somebody
 * else's site and on this process. ref: AUDIT-011#drift-06
 */
type AsyncBranch = {
  label: string;
  run: () => Promise<Vulnerability[] | PartialBranch>;
  /** This branch's own ceiling, from the admin's branch timeout. */
  ceilingMs?: (branchMs: number) => number;
};

/**
 * Ceiling for the DNSSEC-parameter / zone-hygiene / email-policy group that
 * runs alongside checkDNSSecurity in the "dns" branch. Deliberately well
 * below CONFIG_SCANNER_ASYNC_BRANCH_TIMEOUT_MS (12s): those probes are
 * additive, and a slow one must never take the branch's established checks
 * down with it. See the call site in buildBranches.
 */
const EXTENDED_DNS_BUDGET_MS = 8000;

/** How long before the branch's ceiling the active probes stop. */
const PROBE_HEADROOM_MS = 2000;

function buildBranches(
  url: string,
  categories?: string[] | null,
  signal?: AbortSignal,
  scope: AsyncBranchScope = "all",
  provenTarget?: ProvenTarget,
  crawlDeadlineAt?: number,
): AsyncBranch[] {
  const wantsHost = scope !== "page";
  const wantsPage = scope !== "host" && scope !== "network";
  const wantsHttp = scope !== "network";
  let hostname: string;
  let origin: string;
  let isHTTPS: boolean;
  try {
    const parsed = new URL(url);
    hostname = parsed.hostname;
    origin = parsed.origin;
    isHTTPS = parsed.protocol === "https:";
  } catch {
    return [];
  }

  const allowed = categories ? new Set(categories) : null;
  const runAll = !allowed;
  const branches: AsyncBranch[] = [];

  // DNS checks map to "dns" category (SPF, DMARC, DKIM, DNSSEC)
  if (wantsHost && (runAll || allowed!.has("dns"))) {
    // The registrable domain is the name that publishes SPF, DKIM, DMARC and
    // MX; www.fastmail.com has none of its own and was reported as missing
    // all of them. See mailDomainFor.
    const mailDomain = mailDomainFor(hostname);
    branches.push({
      label: "dns",
      // A subdomain of a hosting platform's zone (x.vercel.app) is not the
      // owner's to configure: every record the branch would judge belongs to
      // the platform. The branch keeps its label so progress denominators do
      // not change; it just has nothing to say.
      run: async () => {
        if (isPlatformSubdomain(hostname)) return [];
        // A group that ran out of its budget used to come back as no findings,
        // which reads as "checked and clean". The branch says it did not finish.
        let dropped = false;
        const onDropped = () => {
          dropped = true;
        };
        const [core, extended] = await Promise.allSettled([
          checkDNSSecurity(
            hostname,
            url,
            mailDomain,
            wantsHttp ? () => readPage(url) : undefined,
            onDropped,
          ),
          // The DNSSEC-parameter, zone-hygiene and email-policy-content
          // probes in checks/dns.ts and checks/email.ts. They run in their
          // own withDnsMemo scope rather than checkDNSSecurity's, because
          // that one is opened inside checkDNSSecurity and a nested scope
          // would not be shared either way; the memo still collapses the
          // repeats WITHIN this group, which is where they are (four of
          // these read the same apex TXT set).
          //
          // Bounded by a budget well under the branch ceiling. Several of
          // these are two- or three-round probes (SPF include chains, the
          // DMARC report authorization lookup, MTA-STS policy fetch then MX),
          // so their worst case is a multiple of one DNS timeout. Without
          // this race that worst case would take the WHOLE dns branch past
          // SCANNER_ASYNC_BRANCH_TIMEOUT_MS and discard checkDNSSecurity's 28
          // sub-checks along with it: a slow resolver would cost the scan the
          // findings it already had. Timing out here costs only this group.
          resolveWithin<Vulnerability[] | null>(
            withDnsMemo(() =>
              Promise.allSettled([
                // Published once for the whole zone. Asked for at www they
                // are simply not there, so a scan of www found none of them.
                checkDnssecAlgorithmStrength(mailDomain, url),
                checkDsDigestAlgorithm(mailDomain, url),
                checkNsecParameters(mailDomain, url),
                checkCaaIodef(mailDomain, url),
                checkVerificationTokenSprawl(mailDomain, url),
                checkCnameChain(hostname, url),
                checkSpfRecordQuality(mailDomain, url),
                checkDmarcReporting(mailDomain, url),
                checkDkimSelectorFlags(mailDomain, url),
                checkBimiVmc(mailDomain, url),
                checkMxIpLiteral(mailDomain, url),
                checkMtaStsPolicyContent(mailDomain, url),
              ]).then((results) =>
                results.flatMap((r) =>
                  r.status === "fulfilled" ? r.value : [],
                ),
              ),
            ),
            EXTENDED_DNS_BUDGET_MS,
            null,
          ),
        ]);
        const findings = [core, extended].flatMap((r) =>
          r.status === "fulfilled" && r.value ? r.value : [],
        );
        if (core.status === "rejected") onDropped();
        if (extended.status === "rejected" || extended.value === null)
          onDropped();
        return dropped ? { findings, incomplete: true } : findings;
      },
    });
  }

  // TLS checks map to "ssl" or "tls" category. The `ssl` category
  // groups the most common cert-validity findings (expiry, self-signed,
  // hostname mismatch). The `tls` category covers deeper protocol
  // analysis (cipher suites, protocol version, HSTS preload status).
  if (
    wantsHost &&
    (runAll || allowed!.has("ssl") || allowed!.has("tls")) &&
    isHTTPS
  ) {
    const emitCategory: Category =
      allowed?.has("tls") && !allowed?.has("ssl") ? "tls" : "ssl";
    // The deeper TLS probes (checkHttpUpgradeToHttps and friends, from
    // ./checks/tls.ts) only run when the "tls" category itself is in play
    // -- they're deliberately not folded into every plain "ssl" scan the
    // way checkTLSCert is, since they answer a narrower "tls" question
    // (does :80 redirect, is the chain complete, is OCSP stapled) rather
    // than the cert-validity basics "ssl" covers.
    const includeDeepTlsProbes = runAll || allowed!.has("tls");
    const httpVariantUrl = `http://${hostname}/`;
    branches.push({
      label: "tls",
      run: () =>
        includeDeepTlsProbes
          ? Promise.allSettled([
              checkTLSCert(hostname, url, 443, emitCategory),
              wantsHttp
                ? checkHttpUpgradeToHttps(httpVariantUrl)
                : Promise.resolve([]),
              checkTlsCertChainCompleteness(hostname, url),
              checkOcspStapling(hostname, url),
              // One handshake, ten certificate/negotiation checks, plus a
              // second handshake that offers only TLS 1.0/1.1.
              checkTlsHandshakeDetails(hostname, url),
              checkLegacyTlsProtocolAccepted(hostname, url),
            ]).then((results) =>
              results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
            )
          : checkTLSCert(hostname, url, 443, emitCategory),
    });
  }

  // Live fetch checks (robots.txt → configuration/information-disclosure, security.txt → configuration)
  if (
    wantsHttp &&
    (runAll ||
      allowed!.has("configuration") ||
      allowed!.has("information-disclosure"))
  ) {
    // Planned in BOTH crawl scopes: its host half (robots.txt, security.txt,
    // exposed files) runs once for the crawl, its page half (bucket listing)
    // runs per page. checkLiveFetch does the splitting.
    branches.push({
      label: "live-fetch",
      run: async () => {
        let cut = false;
        const findings = await checkLiveFetch(
          url,
          scope,
          signal,
          () => {
            cut = true;
          },
          crawlDeadlineAt,
        );
        return cut ? { findings, incomplete: true } : findings;
      },
      ceilingMs: (branchMs) =>
        liveFetchCeilingMs(branchMs, Date.now(), crawlDeadlineAt),
    });
  }

  // Reputation (multi-source threat intel) — planned whenever the reputation
  // category is in scope, with NO API-key gate. Google Web Risk is still
  // key-gated internally (invisible until configured), but the other sources
  // (URLhaus, Spamhaus DBL) run with no key, so the branch does real work on
  // every deployment. Each source is best-effort, bounded, and cached per
  // host (see lib/scanner/reputation-lookup.ts), so always planning this
  // branch never hammers an external service or slows the scan.
  if (wantsHost && (runAll || allowed!.has("reputation"))) {
    branches.push({ label: "reputation", run: () => checkReputation(url) });
  }

  // OSV.dev live dependency lookup — supplements
  // lib/scanner/checks/page-checks/libraries.ts's small, hand-maintained
  // vulnerable-library table with a live query against OSV.dev for every
  // detected client-side library + version. Passive (reads the page once,
  // queries a third party, never the target), so it runs by default under
  // "supply-chain" like every other non-active-probes branch above, unlike
  // active-probes' opt-in-only gate.
  if (wantsPage && (runAll || allowed!.has("supply-chain"))) {
    branches.push({
      label: "osv-libraries",
      run: async () => {
        let partial = false;
        const findings = await checkOsvVulnerableLibraries(url, signal, () => {
          partial = true;
        });
        return partial ? { findings, incomplete: true } : findings;
      },
    });
  }

  // Active probing (canary-reflection XSS/SQLi/SSTI/command-injection, open
  // redirect, GraphQL introspection, CORS origin reflection, dangerous HTTP
  // methods, X-Forwarded-Host injection) — deliberately NOT gated by
  // `runAll`, unlike every other branch above. These are the only checks
  // that submit real requests to the target instead of only reading
  // responses already fetched for other checks, so none of them must ever
  // run just because a scan omitted a `scanners` filter; they only run when
  // a caller names one explicitly. Each of the nine is independently
  // selectable via an `active-probes:<id>` selector in `scanners`; the legacy
  // bare `active-probes` selector expands to all nine (see
  // resolveSelectedActiveProbes for the back-compat mapping). Only the probes
  // actually named run, so selecting one no longer fires the other eight.
  // The whole batch still runs as a single labeled branch so the progress
  // denominator counts active probing as one unit regardless of how many are
  // picked. `signal` is this scan's cancellation signal (see getCancelSignal
  // in scan-jobs.ts) — the form-submission probes check it between requests,
  // and every probe here threads it into its request so a cancelled scan
  // stops sending payloads to the target immediately.
  //
  // The probes only ever reach the server the caller proved is theirs
  // (lib/domains/target-proof.ts), and only at the address that served the
  // proof: onProvenTarget fixes every request inside it to that address.
  // Without a proof for this host nothing is sent and the branch reports as
  // not checked, so no entry point can run probes by forgetting the gate.
  // The API quality probes answer the API quality pass (under the same proof,
  // lib/scanner/api-quality), not this branch, so naming only those must not
  // plan a branch that runs nothing.
  const selectedProbes = new Set(branchProbeIds(categories));
  if (wantsPage && selectedProbes.size > 0) {
    const contextProbes: ContextProbe[] = [];
    if (selectedProbes.has("path-traversal"))
      contextProbes.push(checkPathTraversalProbe);
    // One after the other: the second leaves out what the first proved.
    const sqlProbes: ContextProbe[] = [];
    if (selectedProbes.has("sqli-boolean"))
      sqlProbes.push(checkSqlBooleanProbe);
    if (selectedProbes.has("sqli-time")) sqlProbes.push(checkSqlTimeProbe);
    if (sqlProbes.length > 0)
      contextProbes.push(async (ctx) => {
        const found: Vulnerability[] = [];
        for (const run of sqlProbes) found.push(...(await run(ctx)));
        return found;
      });
    if (selectedProbes.has("crlf-injection"))
      contextProbes.push(checkCrlfInjectionProbe);
    if (selectedProbes.has("xss-parameter"))
      contextProbes.push(checkXssParameterProbe);

    // Every probe stops in time to keep what it found: past the branch's ceiling
    // its findings are dropped.
    const runProbes = async (proof: ProvenTarget) => {
      const branchMs = await getSetting("SCANNER_ASYNC_BRANCH_TIMEOUT_MS");
      const budgetMs = branchMs - PROBE_HEADROOM_MS;
      const late = AbortSignal.timeout(budgetMs);
      const stop = signal ? AbortSignal.any([signal, late]) : late;
      const findings: Vulnerability[] = [];
      let incomplete = false;
      const notDone = () => {
        incomplete = true;
      };

      const tasks: Promise<Vulnerability[]>[] = [];
      if (contextProbes.length > 0)
        tasks.push(
          (async () => {
            const deadlineAt = Date.now() + budgetMs;
            const ctx = await createProbeContext(url, proof, deadlineAt, stop);
            if (!ctx) {
              notDone();
              return [];
            }
            const found = await Promise.all(
              contextProbes.map((run) => run(ctx)),
            );
            if (ctx.incomplete) notDone();
            return found.flat();
          })(),
        );
      if (selectedProbes.has("xss"))
        tasks.push(checkActiveProbes(url, stop, notDone, proof.testedForms));
      if (selectedProbes.has("sqli"))
        tasks.push(
          checkSqlInjectionProbe(url, stop, notDone, proof.testedForms),
        );
      if (selectedProbes.has("ssti"))
        tasks.push(checkSstiProbe(url, stop, notDone, proof.testedForms));
      if (selectedProbes.has("command-injection"))
        tasks.push(
          checkCommandInjectionProbe(url, stop, notDone, proof.testedForms),
        );
      if (selectedProbes.has("json-body"))
        tasks.push(checkJsonBodyProbe(url, stop, notDone, proof.testedForms));
      if (selectedProbes.has("open-redirect"))
        tasks.push(checkOpenRedirectProbe(url, stop, notDone));
      if (selectedProbes.has("graphql"))
        tasks.push(checkGraphQLIntrospection(origin, url, stop, notDone));
      if (selectedProbes.has("cors"))
        tasks.push(checkActiveCORS(url, stop, notDone));
      if (selectedProbes.has("http-methods"))
        tasks.push(checkActiveHttpMethods(origin, stop, notDone));
      if (selectedProbes.has("x-forwarded-host"))
        tasks.push(checkXForwardedHostInjection(url, stop, notDone));

      // Kept as each one settles, so one that hangs past its signal cannot take
      // the others' findings with it.
      const all = Promise.all(
        tasks.map((task) =>
          task.then(
            (found) => void findings.push(...found),
            (err) => {
              logError("scanner", "an active probe failed", err, { url });
              notDone();
            },
          ),
        ),
      ).then(() => true);
      const finished = await resolveWithin(
        all,
        budgetMs + PROBE_HEADROOM_MS / 2,
        false,
      );
      return incomplete || !finished || late.aborted
        ? { findings: [...findings], incomplete: true as const }
        : findings;
    };
    branches.push({
      label: "active-probes",
      // Imported lazily, as port-scan.ts does: target-proof reaches the
      // database, and this module is loaded by callers that never probe.
      run: async () => {
        const { onProvenTarget } = await import("@/lib/domains/target-proof");
        return (
          (await onProvenTarget(provenTarget, url, runProbes)) ?? {
            findings: [],
            incomplete: true,
          }
        );
      },
    });
  }

  return branches;
}

export interface AsyncCheckResult {
  findings: Vulnerability[];
  /** Branch labels ("dns" | "tls" | "live-fetch") that hit the timeout ceiling. */
  incomplete: string[];
}

/**
 * The branch labels ("dns" | "tls" | "live-fetch") that
 * `runAsyncChecksDetailed` will actually execute for this URL and category
 * filter, without running any of the network work itself. A caller that
 * needs to size a progress denominator ahead of time (the scan route) uses
 * this instead of re-deriving `buildBranches`'s gating logic itself, so the
 * planned count can never drift from what actually runs.
 *
 * "Without running any of the network work" only became true when the branch
 * list stopped holding already-started promises -- see AsyncBranch above for
 * what this call used to fire at the target every time it was asked to count.
 */
export function getPlannedAsyncBranches(
  url: string,
  categories?: string[] | null,
  scope: AsyncBranchScope = "all",
): string[] {
  return buildBranches(url, categories, undefined, scope).map((b) => b.label);
}

/**
 * Run the DNS, TLS and live-fetch branches and report which, if any, did
 * not finish within their bound. Use this from a route that surfaces scan
 * completeness to the user; `runAsyncChecks` below is the same work without
 * that bookkeeping, kept for callers that only need the findings array.
 *
 * `onProgress`, when given, is called once per branch as it starts (right
 * before its promise is kicked off) and again when it settles — including
 * when it times out, since that genuinely is when the branch stopped
 * contributing. Branches run concurrently, not sequentially, so several
 * "start" events can fire back to back; that is an accurate report of what
 * this function actually does, not an approximation of it.
 *
 * `scope` selects half the branch set for a crawl (see AsyncBranchScope).
 * It defaults to "all", which is every branch: a single-URL scan is
 * unaffected by the split.
 *
 * `crawlDeadlineAt` (epoch ms) is the crawl's soft deadline, given for its
 * host half only. It lets live-fetch run past the branch timeout, so never
 * pass it through startAsyncPhase: that outer race would discard the branch.
 */
export async function runAsyncChecksDetailed(
  url: string,
  categories?: string[] | null,
  onProgress?: ScanProgressHook,
  signal?: AbortSignal,
  scope: AsyncBranchScope = "all",
  provenTarget?: ProvenTarget,
  crawlDeadlineAt?: number,
): Promise<AsyncCheckResult> {
  const branches = buildBranches(
    url,
    categories,
    signal,
    scope,
    provenTarget,
    crawlDeadlineAt,
  );
  if (branches.length === 0) return { findings: [], incomplete: [] };

  const results = await Promise.allSettled(
    branches.map((b) => {
      onProgress?.(b.label, "start");
      // Started HERE, not in buildBranches: every branch still begins in this
      // same synchronous pass, so they run concurrently exactly as before,
      // but a caller that only wants the labels never starts any of them.
      return boundedBranch(b.label, b.run(), b.ceilingMs).then((r) => {
        onProgress?.(b.label, "done");
        return r;
      });
    }),
  );

  const findings: Vulnerability[] = [];
  const incomplete: string[] = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    findings.push(...r.value.findings);
    if (r.value.timedOut) incomplete.push(r.value.label);
  }
  return { findings, incomplete };
}

export async function runAsyncChecks(
  url: string,
  categories?: string[] | null,
  onProgress?: ScanProgressHook,
  signal?: AbortSignal,
): Promise<Vulnerability[]> {
  const { findings } = await runAsyncChecksDetailed(
    url,
    categories,
    onProgress,
    signal,
  );
  return findings;
}
