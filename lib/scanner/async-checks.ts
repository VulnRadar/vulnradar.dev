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

import * as dns from "dns/promises";
import * as crypto from "crypto";
import { createConnection } from "net";
import type {
  Vulnerability,
  Category,
  Severity,
  ScanProgressHook,
} from "./types";
import {
  ASYNC_CHECKS as A,
  asyncCheckVariant,
  type AsyncCheckDef,
} from "@/lib/scanner/async-check-catalog";
import {
  isPrivateHostname,
  isPrivateIP,
  pinToResolvedIp,
  validateScanTarget,
  safeFetch,
} from "@/lib/scanner/safe-fetch";
import { extractRootDomain } from "@/lib/scanner/root-domain";
import {
  isPlatformSubdomain,
  mailDomainFor,
} from "@/lib/scanner/platform-hosts";
import {
  certNotAfterIso,
  computeSslGrade,
  recordSslGrade,
} from "@/lib/scanner/ssl-grade";
import {
  resolveDnsRecords,
  recordDnsRecords,
  hasAnyDnsRecords,
} from "@/lib/scanner/dns-records";
import {
  withDnsMemo,
  resolveTxtOnce,
  resolveMxOnce,
  resolveNsOnce,
  resolveSoaOnce,
  resolveCnameOnce,
  resolveCaaOnce,
} from "@/lib/scanner/dns-memo";
import { generateId, withDeadline } from "@/lib/scanner/_helpers";
import { SCANNER_UA } from "@/lib/scanner/user-agent";
import { checkReputation } from "@/lib/scanner/reputation-lookup";
import { checkOsvVulnerableLibraries } from "@/lib/scanner/osv-check";
import { readTlsHandshake } from "@/lib/scanner/tls-handshake";
import { readPage } from "@/lib/scanner/page-fetch";
import {
  checkActiveProbes,
  checkSqlInjectionProbe,
  checkSstiProbe,
  checkCommandInjectionProbe,
  checkOpenRedirectProbe,
} from "@/lib/scanner/active-probes";
import { resolveSelectedActiveProbes } from "@/lib/scanner/active-probe-catalog";
import { getSetting } from "@/lib/config/runtime-config";
import {
  checkNsProviderConcentration,
  checkWildcardDns,
  checkNullMxRecommended,
  checkDnssecAlgorithmStrength,
  checkDsDigestAlgorithm,
  checkNsecParameters,
  checkCnameChain,
  checkCaaIodef,
  checkVerificationTokenSprawl,
  dnsErrorCode,
  spfAuthorizes,
} from "@/lib/scanner/checks/dns";
import {
  checkSpfRecordQuality,
  checkDmarcReporting,
  checkDkimSelectorFlags,
  checkBimiVmc,
  checkMxIpLiteral,
  checkMtaStsPolicyContent,
  isRefusedRedirect,
} from "@/lib/scanner/checks/email";
import { safeReadBody } from "@/lib/scanner/read-bounded-body";
import {
  checkHttpUpgradeToHttps,
  checkTlsCertChainCompleteness,
  checkOcspStapling,
  checkTlsHandshakeDetails,
  checkLegacyTlsProtocolAccepted,
} from "@/lib/scanner/checks/tls";

/**
 * How long a DNS sub-check waits for one lookup before giving up on it. Every
 * lookup in this file is raced against a deadline (withDeadline): without one,
 * a single slow domain could stall `checkDNSSecurity` well past the 15s the
 * scan route allots the whole async layer, discarding every async finding
 * rather than just the slow one.
 */
const DNS_LOOKUP_TIMEOUT_MS = 4000;

/** True for the rejection a probe's own deadline race produces. */
function isProbeTimeout(codeOrMessage: string): boolean {
  return /timeout/i.test(codeOrMessage);
}

/**
 * The finding a DNS probe emits when its own deadline fired before the
 * resolver answered.
 *
 * A timed-out probe used to `return []`, exactly like a probe that ran and
 * found nothing wrong, so "this domain's MTA-STS is fine" and "we never found
 * out" were the same result. That is a false negative presented with full
 * confidence: a self-hoster scanning a slow, distant, or rate-limiting target
 * silently loses email/DNS coverage and the report reads as clean.
 * `ScanResult.incomplete` cannot express it either, because that is per branch
 * (dns/tls/live-fetch) and these are individual sub-checks inside the dns
 * branch, so the honest place to say it is the result itself. Info severity:
 * nothing is known to be wrong, and it only appears when a probe genuinely
 * failed to answer. ref: AUDIT-014#magic-01
 */
function makeProbeIncompleteVuln(
  url: string,
  def: AsyncCheckDef,
  probeName: string,
  target: string,
): Vulnerability {
  return makeVuln(
    url,
    def,
    `The ${probeName} lookup for ${target} did not return an answer, so this scan cannot say whether the record is present or correct.`,
    `DNS lookup of ${target} timed out or failed with an error that is not a "no such record" answer.`,
    "An unanswered check is not a passed check. Treat this area as unverified rather than clean, and re-run the scan.",
    "A slow, distant, or rate-limiting DNS resolver can leave a probe without an answer inside the scan's time budget. Reporting that is the only way to keep the rest of the result trustworthy.",
    [
      `Re-run the scan; a transient resolver timeout usually clears on its own.`,
      `If it persists, check ${target} resolves from a public resolver.`,
    ],
    [],
    // Deliberately low: this states only that the probe did not answer.
    50,
  );
}

/**
 * `def` is deliberately the only way to give a finding its title, severity
 * and category: they come from lib/scanner/async-check-catalog.ts, which
 * is what lets the admin Engine Feedback panel resolve an `async-*` id
 * back to a real category and severity instead of showing "Unknown".
 */
function makeVuln(
  url: string,
  def: AsyncCheckDef,
  description: string,
  evidence: string,
  riskImpact: string,
  explanation: string,
  fixSteps: string[],
  codeExamples: { label: string; language: string; code: string }[] = [],
  confidence = 90,
): Vulnerability {
  return {
    // def.checkId is the slugified title, fixed per check, so the id is stable
    // across scans. It is the hash every sync check uses too; a private copy
    // here is how async and sync ids would silently stop sharing one format.
    id: generateId(def.checkId, url),
    title: def.title,
    severity: def.severity,
    category: def.category,
    description,
    evidence,
    riskImpact,
    explanation,
    fixSteps,
    codeExamples,
    references: [],
    confidence,
    detectionMethod: "Async network probe",
  };
}

// ── Individual DNS sub-checks (run in parallel) ─────────────────────────────

/**
 * What the TXT set says about SPF, in three states rather than two.
 *
 * "absent" is an answer: the resolver said the name has no TXT records (or no
 * such name) or has TXT records without a v=spf1 one. "unknown" is the
 * absence of an answer: a timeout, SERVFAIL, a refused query. The two were
 * one before. checkSPF swallowed ENODATA, emitted nothing, and the caller read
 * "no Missing SPF finding" as "SPF exists", so checkMX reported "SPF is
 * configured but there is no MX" for 17 of 17 hosts that had no TXT record at
 * all.
 *
 * `authorizes` is false for a bare `v=spf1 -all`: that record says "this
 * domain sends no mail", which is not a domain configured for mail.
 */
export interface SpfRead {
  state: "present" | "absent" | "unknown";
  record: string | null;
  authorizes: boolean;
}

export async function readSpf(domain: string): Promise<SpfRead> {
  try {
    const txtRecords = await withDeadline(
      resolveTxtOnce(domain),
      DNS_LOOKUP_TIMEOUT_MS,
    );
    const record =
      txtRecords
        .map((r) => r.join(""))
        .find((r) => /^v=spf1(?:\s|$)/i.test(r.trim())) ?? null;
    if (!record) return { state: "absent", record: null, authorizes: false };
    return { state: "present", record, authorizes: spfAuthorizes(record) };
  } catch (err: unknown) {
    const code = dnsErrorCode(err);
    if (code === "ENODATA" || code === "ENOTFOUND" || code === "ENOENT") {
      return { state: "absent", record: null, authorizes: false };
    }
    return { state: "unknown", record: null, authorizes: false };
  }
}

export async function checkSPF(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const findings: Vulnerability[] = [];
  const read = await readSpf(domain);
  // No answer is neither "present" nor "missing"; saying nothing is the
  // honest result.
  if (read.state === "unknown") return findings;
  const spf = read.record;
  if (!spf) {
    findings.push(
      makeVuln(
        url,
        A.missingSpfRecord,
        "No SPF (Sender Policy Framework) DNS record was found for this domain.",
        `No TXT record starting with 'v=spf1' found for ${domain}.`,
        "Without SPF, attackers can send emails that appear to come from your domain (email spoofing/phishing).",
        "SPF is a DNS TXT record that specifies which mail servers are authorized to send email on behalf of your domain.",
        [
          "Add a TXT record to your DNS with your SPF policy.",
          "Start with: v=spf1 include:_spf.google.com ~all (adjust for your mail provider).",
          "Use -all (hard fail) for strict enforcement or ~all (soft fail) to start.",
        ],
        [
          {
            label: "DNS TXT Record",
            language: "dns",
            code: "v=spf1 include:_spf.google.com include:sendgrid.net -all",
          },
        ],
      ),
    );
  } else if (spf.includes("+all")) {
    findings.push(
      makeVuln(
        url,
        A.weakSpfRecordAll,
        "SPF record uses +all which allows any server to send email as your domain.",
        `SPF record: ${spf}`,
        "The +all mechanism effectively disables SPF protection, allowing anyone to spoof emails from your domain.",
        "SPF with +all means 'allow all senders' which defeats the purpose of having SPF at all.",
        [
          "Change +all to -all (hard fail) or ~all (soft fail).",
          "Audit which mail servers need to be in your SPF record.",
        ],
      ),
    );
  } else if (spf.includes("~all") && !spf.includes("-all")) {
    findings.push(
      makeVuln(
        url,
        A.spfRecordUsesSoftFailAll,
        "SPF record uses ~all (soft fail). Unauthorized senders are flagged but mail is still delivered.",
        `SPF record: ${spf}`,
        "Soft fail allows unauthorized email to reach recipients — receivers may still deliver spoofed messages.",
        "~all is a reasonable starting point, but upgrading to -all (hard fail) fully blocks unauthorized senders.",
        [
          "Once you have verified all legitimate mail sources are in your SPF record, change ~all to -all.",
          "Review DMARC aggregate reports (rua=) to identify any unauthorized senders before switching.",
        ],
        [
          {
            label: "DNS TXT Record",
            language: "dns",
            code: "v=spf1 include:_spf.google.com include:sendgrid.net -all",
          },
        ],
        75,
      ),
    );
  }
  if (spf && /\bptr\b/.test(spf)) {
    findings.push(
      makeVuln(
        url,
        A.spfUsesDeprecatedPtrMechanism,
        "The SPF record uses the deprecated ptr: mechanism. RFC 7208 §5.5 says this SHOULD NOT be published.",
        `SPF record: ${spf}`,
        "ptr: triggers expensive reverse DNS lookups that can timeout or fail, causing SPF temperror and mail delivery issues.",
        "RFC 7208 explicitly deprecates ptr: because it is slow, unreliable, and counts against the 10-lookup limit.",
        [
          "Replace ptr: with explicit ip4:, ip6:, a:, or include: mechanisms.",
          "Audit all senders and add their IPs or SPF include references directly.",
        ],
      ),
    );
  }
  return findings;
}

// RFC 7208 §4.6.4: these mechanisms each cost one DNS lookup against the
// 10-lookup limit. ip4:/ip6:/all do not.
// Anchored to a term boundary (start of record or whitespace). Without the
// anchor the `a:` alternative matched anywhere, including inside an IPv6
// literal: `ip6:2a00:1450:4000::a:0/112` contains the substring `a:0/112`,
// which counted as an `a:` mechanism and inflated the lookup total on a
// record that is nowhere near the RFC 7208 limit. SPF terms are always
// whitespace separated, so nothing legitimate is lost.
//
// The domain-spec is optional for a, mx and ptr. RFC 7208 4.6.4 counts them
// "whether or not they have a domain-spec", and bare `a` and `mx` (or `a/24`)
// are the most common way to write them: `v=spf1 a mx include:... -all` is the
// textbook record. Requiring a colon skipped both, so a record nine includes
// deep plus bare a and mx (eleven lookups, a permerror for every receiver) was
// reported as within the limit. The lookahead keeps bare `a` from matching the
// start of `all`.
const SPF_LOOKUP_MECHANISM_RE =
  /(?:^|\s)[+\-~?]?(include|a|mx|ptr|exists)(?::(\S+)|\/\d+(?=\s|$)|(?=\s|$))/gi;
const SPF_MAX_WALK_STEPS = 12; // RFC limit is 10; a little headroom so an
// over-limit domain still reports how far over it is instead of stopping
// right at the threshold.

interface SpfWalkResult {
  lookupCount: number;
  loop: boolean;
  loopAt?: string;
}

/**
 * Recursively follows include:/redirect= across SPF records, counting
 * lookup-triggering mechanisms (RFC 7208 §4.6.4) and detecting cycles.
 *
 * `ancestors` tracks the domains on the CURRENT recursion path (added on
 * entry, removed before returning), not every domain visited anywhere in
 * the walk. Two independent include: branches that both reference the same
 * third-party domain (a common pattern -- several vendor SPF snippets often
 * both include the same ESP) is normal and must not be flagged as a loop;
 * only a domain reappearing within its own active ancestor chain is a real
 * cycle.
 */
async function walkSpfChain(
  domain: string,
  ancestors: Set<string>,
  budget: { remaining: number },
): Promise<SpfWalkResult> {
  const key = domain.toLowerCase();
  if (ancestors.has(key)) return { lookupCount: 0, loop: true, loopAt: key };
  if (budget.remaining <= 0) return { lookupCount: 0, loop: false };
  budget.remaining--;
  ancestors.add(key);
  try {
    let spf: string | undefined;
    try {
      const records = await withDeadline(resolveTxtOnce(domain), 2500);
      spf = records.map((r) => r.join("")).find((r) => r.startsWith("v=spf1"));
    } catch {
      return { lookupCount: 0, loop: false };
    }
    if (!spf) return { lookupCount: 0, loop: false };

    let count = 0;
    let loop = false;
    let loopAt: string | undefined;

    // Collect every lookup mechanism up front with a FRESH regex (a new
    // RegExp from the shared pattern's source), not the stateful module-level
    // object: the recursive walkSpfChain call below runs its own exec loop on
    // the same /gi regex and leaves its lastIndex at 0, which made this outer
    // loop re-scan from the start and multiply the lookup count -- a false
    // "SPF Exceeds 10 DNS Lookup Limit" on healthy chains (e.g. Microsoft 365).
    // The include-target guard allows a leading "_" so records like
    // _spf.google.com (Google Workspace) are actually walked, not skipped.
    const mechanisms = [
      ...spf.matchAll(new RegExp(SPF_LOOKUP_MECHANISM_RE.source, "gi")),
    ];
    for (const m of mechanisms) {
      count++;
      if (
        m[1].toLowerCase() === "include" &&
        m[2] !== undefined &&
        /^_?[a-z0-9.-]+$/i.test(m[2])
      ) {
        const sub = await walkSpfChain(m[2], ancestors, budget);
        count += sub.lookupCount;
        if (sub.loop) {
          loop = true;
          loopAt = sub.loopAt;
        }
      }
    }

    // RFC 7208 §6.1: "the redirect modifier is ignored if there is an 'all'
    // mechanism anywhere in the record". Most records end in -all or ~all,
    // so a record carrying both never evaluates its redirect= at all --
    // counting the modifier plus its entire sub-chain attributed lookups to
    // the domain that no receiver will ever perform, which is exactly how a
    // healthy chain gets pushed over ten.
    const hasAll = /(?:^|\s)[+\-~?]?all(?:\s|$)/i.test(spf);
    const redirectMatch = hasAll
      ? null
      : spf.match(/\bredirect=([a-z0-9.-]+)/i);
    if (redirectMatch) {
      count++; // the redirect= fetch itself is a lookup
      const sub = await walkSpfChain(redirectMatch[1], ancestors, budget);
      count += sub.lookupCount;
      if (sub.loop) {
        loop = true;
        loopAt = sub.loopAt;
      }
    }

    return { lookupCount: count, loop, loopAt };
  } finally {
    ancestors.delete(key);
  }
}

export async function checkSPFChain(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  let result: SpfWalkResult;
  try {
    result = await withDeadline(
      walkSpfChain(domain, new Set(), { remaining: SPF_MAX_WALK_STEPS }),
      6000,
    );
  } catch {
    return []; // Chain didn't finish in time -- don't guess.
  }

  if (result.loop) {
    return [
      makeVuln(
        url,
        A.spfRedirectLoop,
        `The SPF chain for ${domain} revisits ${result.loopAt} while following include:/redirect= references, forming a cycle.`,
        `Recursively resolving ${domain}'s SPF record reached ${result.loopAt} again while it was still an active ancestor in the same include:/redirect= chain.`,
        "A cyclical SPF chain returns a permanent error (permerror) on every real-world SPF evaluation. Receivers typically treat this the same as a failed check, so all outbound mail from this domain can be rejected or spam-filtered.",
        "SPF evaluation (RFC 7208 §4.6.4) must terminate; a redirect= or include: chain that loops back on itself can never produce a result.",
        [
          "Audit the include:/redirect= chain starting from this domain's SPF record and remove the reference that loops back.",
          "Each domain referenced by include: or redirect= should have its own independent SPF record, not one that points back up the chain.",
        ],
        [],
        80,
      ),
    ];
  }

  if (result.lookupCount > 10) {
    return [
      makeVuln(
        url,
        A.spfExceeds10DnsLookupLimit,
        `Evaluating ${domain}'s SPF record requires approximately ${result.lookupCount} DNS lookups across its include:/redirect=/a:/mx:/ptr:/exists: chain, above the RFC 7208 limit of 10.`,
        `Recursively counted ~${result.lookupCount} lookup-triggering mechanisms while resolving ${domain}'s SPF chain.`,
        "Once the 10-lookup limit is exceeded, SPF evaluation returns permerror. Most receivers treat a permerror the same as a hard fail, so legitimate mail from this domain can be rejected regardless of whether the actual sender was authorized.",
        "RFC 7208 §4.6.4 caps SPF evaluation at 10 DNS lookups (include:, a:, mx:, ptr:, exists:, and redirect= each count as one). ip4:, ip6:, and all do not.",
        [
          "Flatten nested include: chains where possible, replacing an ESP's include: with its published ip4:/ip6: ranges if the ESP documents them.",
          "Remove unused include: entries for mail providers no longer in use.",
          "Avoid ptr: entirely; it is deprecated and still counts against the limit.",
        ],
        [],
        75,
      ),
    ];
  }

  return [];
}

/**
 * Looks up _dmarc.<hostname> and returns the v=DMARC1 record, or null if
 * genuinely absent (ENODATA/ENOTFOUND/ENOENT). Rethrows on a transient DNS
 * error (timeout, SERVFAIL) so the caller can skip rather than
 * false-positive "missing".
 */
async function lookupDmarcTxt(hostname: string): Promise<string | null> {
  const records = await withDeadline(
    resolveTxtOnce(`_dmarc.${hostname}`),
    DNS_LOOKUP_TIMEOUT_MS,
  );
  const flat = records.map((r) => r.join(""));
  return flat.find((r) => r.startsWith("v=DMARC1")) ?? null;
}

export async function checkDMARC(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const findings: Vulnerability[] = [];
  let dmarc: string | null;
  try {
    dmarc = await lookupDmarcTxt(domain);
  } catch (err: unknown) {
    const code =
      err && typeof err === "object" && "code" in err
        ? (err as { code: string }).code
        : "";
    if (code !== "ENODATA" && code !== "ENOTFOUND" && code !== "ENOENT") {
      return findings; // transient DNS error — don't false-positive
    }
    dmarc = null;
  }

  if (!dmarc) {
    // RFC 7489: a subdomain with no DMARC record of its own is still
    // covered by its organizational domain's policy -- that's the whole
    // reason DMARC defines an "organizational domain" at all. Real mail
    // receivers apply this, so flagging a covered subdomain as "missing"
    // is a false positive. The organizational domain's own scan is where
    // its policy strength (none/quarantine/reject) actually gets
    // evaluated, not here.
    const orgDomain = extractRootDomain(domain);
    if (orgDomain !== domain) {
      try {
        const orgRecord = await lookupDmarcTxt(orgDomain);
        if (orgRecord) return findings; // inherited and covered
      } catch {
        // Org-domain lookup failed too — fall through and report missing
        // for the exact domain, same as before this fallback existed.
      }
    }
    findings.push(
      makeVuln(
        url,
        A.missingDmarcRecord,
        "No DMARC (Domain-based Message Authentication) record was found.",
        `No TXT record at _dmarc.${domain} starting with 'v=DMARC1', and no organizational-domain policy to inherit from either.`,
        "Without DMARC, there is no policy telling email receivers how to handle messages that fail SPF/DKIM checks.",
        "DMARC builds on SPF and DKIM to provide email authentication.",
        [
          "Add a TXT record at _dmarc.yourdomain.com.",
          "Start with p=none to monitor, then move to p=quarantine or p=reject.",
          "Include a rua= tag to receive aggregate reports.",
        ],
        [
          {
            label: "DNS TXT Record",
            language: "dns",
            code: "v=DMARC1; p=reject; rua=mailto:dmarc-reports@yourdomain.com; adkim=s; aspf=s",
          },
        ],
      ),
    );
    return findings;
  }

  // \bp=none\b, not includes("p=none"): the subdomain-policy tag sp=none (or
  // sp=quarantine) contains "p=none" as a substring, so a hardened record like
  // `v=DMARC1; p=reject; sp=none` was misread as p=none and falsely flagged as
  // accepting spoofed mail. The word boundary before p excludes the sp= form.
  if (/\bp=none\b/i.test(dmarc)) {
    findings.push(
      makeVuln(
        url,
        A.dmarcPolicySetToNone,
        "DMARC record exists but policy is set to 'none', meaning failed emails are still delivered.",
        `DMARC record: ${dmarc}`,
        "With p=none, DMARC only monitors but does not prevent spoofed emails from being delivered.",
        "A DMARC policy of 'none' is useful for initial monitoring but should be upgraded to 'quarantine' or 'reject'.",
        [
          "Upgrade to p=quarantine (send to spam) or p=reject (block entirely).",
          "Review DMARC reports first.",
        ],
      ),
    );
  } else if (/\bp=quarantine\b/i.test(dmarc)) {
    findings.push(
      makeVuln(
        url,
        A.dmarcPolicySetToQuarantine,
        "DMARC is set to quarantine: spoofed emails go to spam but are not fully blocked.",
        `DMARC record: ${dmarc}`,
        "Quarantined emails still reach recipients in their spam folder. p=reject fully blocks spoofed mail.",
        "p=quarantine is a good intermediate step, but p=reject provides the strongest protection.",
        [
          "Upgrade to p=reject once you have confirmed all legitimate email passes DMARC checks.",
          "Review DMARC aggregate reports (rua=) for any false positives before switching to reject.",
        ],
      ),
    );
  }

  // Check for missing aggregate (rua) and forensic (ruf) report endpoints
  if (!dmarc.includes("rua=")) {
    findings.push(
      makeVuln(
        url,
        A.dmarcMissingAggregateReportAddressRua,
        "DMARC record has no rua= tag. You will not receive aggregate reports about email authentication failures.",
        `DMARC record: ${dmarc}`,
        "Without rua=, you cannot detect SPF/DKIM failures or unauthorized senders using your domain.",
        "DMARC aggregate reports (rua) provide daily summaries of authentication results across all mail flows.",
        [
          "Add a rua= tag pointing to an email address or reporting service.",
          "Example: rua=mailto:dmarc-reports@yourdomain.com",
        ],
        [
          {
            label: "DNS TXT Record",
            language: "dns",
            code: "v=DMARC1; p=reject; rua=mailto:dmarc-reports@yourdomain.com; adkim=s; aspf=s",
          },
        ],
        80,
      ),
    );
  }
  const pctMatch = dmarc.match(/\bpct=(\d+)/);
  if (pctMatch) {
    const pctValue = parseInt(pctMatch[1], 10);
    if (pctValue < 100) {
      findings.push(
        makeVuln(
          url,
          A.dmarcPctBelow100,
          `DMARC pct=${pctValue} — only ${pctValue}% of non-compliant mail is subject to the DMARC policy.`,
          `pct=${pctValue} — only ${pctValue}% of non-compliant mail is subject to DMARC policy`,
          "Spoofed messages that fail DMARC have a chance of being delivered, bypassing DMARC protection.",
          "pct= is a gradual rollout mechanism. Set it to 100 once all legitimate mail passes authentication.",
          [
            "Review DMARC aggregate reports (rua=) to ensure all legitimate mail passes authentication.",
            "Increment pct= toward 100 as you fix any failing legitimate mail sources.",
            "Set pct=100 once confident no legitimate mail is failing.",
          ],
        ),
      );
    }
  }

  return findings;
}

/**
 * RFC 7489 S6.3: sp= sets the policy applied to subdomains that don't
 * publish their own DMARC record. It is only meaningful on the
 * organizational domain's own record -- a subdomain publishing sp= itself
 * isn't something receivers act on -- so this only runs when `domain` is
 * already the organizational domain.
 */
export async function checkDMARCSubdomainPolicy(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  if (extractRootDomain(domain) !== domain) return [];

  let dmarc: string | null;
  try {
    dmarc = await lookupDmarcTxt(domain);
  } catch {
    return []; // transient DNS error, or genuinely missing -- checkDMARC's job
  }
  if (!dmarc) return [];

  const pMatch = dmarc.match(/\bp=(\w+)/i);
  const spMatch = dmarc.match(/\bsp=(\w+)/i);
  if (!pMatch || !spMatch) return []; // sp absent -- subdomains inherit p=, no gap

  const rank: Record<string, number> = { none: 0, quarantine: 1, reject: 2 };
  const pRank = rank[pMatch[1].toLowerCase()];
  const spRank = rank[spMatch[1].toLowerCase()];
  if (pRank === undefined || spRank === undefined) return []; // nonstandard value -- don't guess
  if (spRank >= pRank) return [];

  return [
    makeVuln(
      url,
      A.dmarcSubdomainPolicyWeakerThanDomainPolicy,
      `DMARC sp=${spMatch[1]} is weaker than p=${pMatch[1]}. Mail claiming to be from any subdomain of ${domain} (including subdomains that don't exist) is evaluated against the weaker sp= policy.`,
      `DMARC record for ${domain}: ${dmarc}`,
      "An attacker can spoof mail from an arbitrary subdomain and have it evaluated under the weaker sp= policy, bypassing the stronger protection p= otherwise provides for the domain itself.",
      "RFC 7489 S6.3 defines sp= as the policy applied to subdomains that don't publish their own DMARC record. When sp= is weaker than p=, subdomains get less protection than the organizational domain.",
      [
        "Remove the sp= tag so subdomains inherit the same policy as p=, or",
        "Set sp= to the same value as p= (or stronger) if subdomains genuinely need independent handling.",
      ],
      [
        {
          label: "DNS TXT record",
          language: "dns",
          code: `_dmarc.${domain}. IN TXT "v=DMARC1; p=${pMatch[1]}; sp=${pMatch[1]}; rua=mailto:dmarc@${domain}"`,
        },
      ],
      80,
    ),
  ];
}

export async function checkDKIM(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  // Probe every selector in parallel -- one DKIM_QUERY_TIMEOUT_MS window
  // bounds the whole batch regardless of list length, so a longer list
  // costs latency-nothing (still one round-trip), only a few more sockets.
  // Generic/self-hosted selectors first, then one block per email
  // provider's own documented, fixed selector name(s). Providers that
  // instead mint a random or account-specific selector per tenant
  // (Amazon SES, Postmark, Mailgun's default, HubSpot) can't be enumerated
  // by a fixed list like this one -- a domain on one of those is expected
  // to still report "no DKIM found" here even with real DKIM configured,
  // same documented caveat this finding's own copy already carries.
  const selectors = [
    // Generic / self-hosted (cPanel, Postfix+OpenDKIM, most default guides).
    "default",
    "dkim",
    "mail",
    "smtp",
    "mx",
    "dk",
    "email",
    // Google Workspace.
    "google",
    // Microsoft 365: always publishes BOTH selector1 and selector2 as
    // CNAMEs (one active, one held for key rotation) -- checking only the
    // first missed a real, working DKIM setup on a tenant whose active key
    // happened to be under selector2.
    "selector1",
    "selector2",
    // ProtonMail's own selector names for its custom-domain DKIM
    // delegation (CNAME to <selector>.domainkey.<hash>.domains.proton.ch).
    // None of the generic selectors above ever match a ProtonMail-hosted
    // domain, so this check reported "No DKIM Records Found" on a domain
    // that had working DKIM the whole time, confirmed via a real
    // production scan of a domain whose MX records point at ProtonMail.
    "protonmail",
    "protonmail2",
    "protonmail3",
    // Fastmail.
    "fm1",
    "fm2",
    "fm3",
    // Zoho Mail.
    "zoho",
    "zmail",
    // Mailchimp (marketing sends) and Mandrill/Mailchimp Transactional,
    // which rotate through k1-k3 for key rotation the same way Microsoft
    // 365 rotates selector1/selector2.
    "k1",
    "k2",
    "k3",
    "mandrill",
    // SendGrid (both direct and whitelabel domains use s1/s2).
    "s1",
    "s2",
    // Klaviyo.
    "dkim1",
    "dkim2",
  ];

  const DKIM_QUERY_TIMEOUT_MS = 3000;

  async function probeDKIMSelector(
    sel: string,
  ): Promise<{ found: boolean; selector: string; timedOut?: boolean }> {
    const dkimHost = `${sel}._domainkey.${domain}`;
    try {
      const records = await withDeadline(
        resolveTxtOnce(dkimHost),
        DKIM_QUERY_TIMEOUT_MS,
      );
      const flat = records.map((r) => r.join(""));
      if (flat.some((r) => r.includes("v=DKIM1") || r.includes("p="))) {
        return { found: true, selector: sel };
      }
    } catch {
      /* no TXT record or timeout */
    }
    try {
      const cnames = await withDeadline(
        resolveCnameOnce(dkimHost),
        DKIM_QUERY_TIMEOUT_MS,
      );
      if (cnames.length > 0) return { found: true, selector: sel };
    } catch (err) {
      // A timeout is not an answer. Both probes above swallowed every failure
      // and returned "no record", so a slow resolver produced a confident
      // "No DKIM Records Found" on a domain that publishes DKIM. That is the
      // difference between "we looked and it is not there" and "we could not
      // look", which the MTA-STS and TLS-RPT checks in this same file already
      // report separately.
      const msg = err instanceof Error ? (err.message ?? "") : String(err);
      if (isProbeTimeout(msg))
        return { found: false, selector: sel, timedOut: true };
    }
    return { found: false, selector: sel, timedOut: false };
  }

  // Bounded concurrency, not Promise.allSettled over every selector.
  //
  // 25 selectors times two lookups each is 50 DNS queries fired at once, which
  // a home or small-office resolver answers by dropping most of them. That is
  // how this check reported "none returned a record" against a domain whose
  // CNAME delegation resolves in a few milliseconds when asked on its own, and
  // it starved the other DNS branches in the same scan: the MTA-STS and
  // TLS-RPT probes for records that plainly exist both came back unanswered on
  // the same run.
  const DKIM_PROBE_CONCURRENCY = 5;
  const results: PromiseSettledResult<{
    found: boolean;
    selector: string;
    timedOut?: boolean;
  }>[] = [];
  for (let i = 0; i < selectors.length; i += DKIM_PROBE_CONCURRENCY) {
    const batch = selectors.slice(i, i + DKIM_PROBE_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map(probeDKIMSelector));
    results.push(...settled);
    // Stop as soon as one selector answers: the remaining probes cannot change
    // the verdict, and not sending them is the cheapest way to be kind to the
    // resolver and to the rest of the scan.
    if (settled.some((r) => r.status === "fulfilled" && r.value.found)) break;
  }
  const hit = results.find((r) => r.status === "fulfilled" && r.value.found) as
    PromiseFulfilledResult<{ found: boolean; selector: string }> | undefined;

  // Every selector that answered said "no such record", or some timed out?
  const anyTimedOut = results.some(
    (r) => r.status === "fulfilled" && r.value.timedOut === true,
  );

  if (!hit && anyTimedOut) {
    // Some selector probes never answered, so this scan cannot say DKIM is
    // absent. Reporting "no records found" here is the same mistake as calling
    // an unfinished scan clean.
    return [
      makeProbeIncompleteVuln(
        url,
        A.dkimCheckDidNotComplete,
        "DKIM",
        `_domainkey.${domain}`,
      ),
    ];
  }

  if (!hit) {
    return [
      makeVuln(
        url,
        A.noDkimRecordsFound,
        "No DKIM (DomainKeys Identified Mail) records were found for common selectors.",
        `Checked selectors: ${selectors.join(", ")} at _domainkey.${domain}. None returned a v=DKIM1 TXT record or CNAME delegation.`,
        "Without DKIM, email receivers cannot verify that messages were actually sent by your mail servers.",
        "DKIM adds a digital signature to outgoing emails. DNS offers no way to list a domain's DKIM selectors, so this can only try the names common providers use; a domain signing with a custom selector is reported here even though its mail is signed.",
        [
          "Configure DKIM signing in your email provider (Google Workspace, Microsoft 365, etc.).",
          "Publish the DKIM public key as a TXT record at selector._domainkey.yourdomain.com.",
          "If your mail is already signed, check the selector in a sent message's DKIM-Signature header (s=): a custom selector explains this finding.",
        ],
        [],
        // Absence of a guessed name is weak evidence of absence.
        60,
      ),
    ];
  }
  return [];
}

// Best-effort subset of checkDKIM's full selector list -- this check parses
// the actual RSA key material to measure its bit length, so probing all 30
// selectors checkDKIM tries would double this check's DNS load for a signal
// that only matters once a real key is actually found. A domain using a
// selector outside this list is simply not evaluated here, a false
// negative, not a false positive.
const DKIM_WEAK_KEY_SELECTORS = [
  "default",
  "dkim",
  "mail",
  "selector1",
  "selector2",
  "google",
  "k1",
  "s1",
  "fm1",
  "zoho",
];

/**
 * Parses the actual RSA public key published in a DKIM TXT record's p= tag
 * and measures its modulus size. Only evaluates k=rsa (or absent, the RFC
 * 6376 default) selectors -- ed25519 keys are a fixed 256 bits by design
 * and are not a "weak key size" finding.
 */
export async function checkDKIMWeakKey(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const DKIM_QUERY_TIMEOUT_MS = 3000;

  async function probe(
    sel: string,
  ): Promise<{ sel: string; record: string } | null> {
    const dkimHost = `${sel}._domainkey.${domain}`;
    try {
      const records = await withDeadline(
        resolveTxtOnce(dkimHost),
        DKIM_QUERY_TIMEOUT_MS,
      );
      const flat = records.map((r) => r.join(""));
      const rec = flat.find((r) => r.includes("p="));
      return rec ? { sel, record: rec } : null;
    } catch {
      return null;
    }
  }

  const results = await Promise.allSettled(DKIM_WEAK_KEY_SELECTORS.map(probe));

  for (const r of results) {
    if (r.status !== "fulfilled" || !r.value) continue;
    const { sel, record } = r.value;

    const kMatch = record.match(/\bk=([a-z0-9]+)/i);
    const keyType = (kMatch?.[1] ?? "rsa").toLowerCase();
    if (keyType !== "rsa") continue; // ed25519 etc. -- fixed size, not evaluated here

    const pMatch = record.match(/\bp=([A-Za-z0-9+/=]+)/);
    if (!pMatch || pMatch[1].length === 0) continue; // empty p= is a revoked key, not a size issue

    let modulusLength: number | undefined;
    try {
      const der = Buffer.from(pMatch[1], "base64");
      if (der.length === 0) continue;
      const keyObj = crypto.createPublicKey({
        key: der,
        format: "der",
        type: "spki",
      });
      if (keyObj.asymmetricKeyType !== "rsa") continue;
      modulusLength = keyObj.asymmetricKeyDetails?.modulusLength;
    } catch {
      continue; // unparsable key material -- don't guess
    }
    if (typeof modulusLength !== "number" || modulusLength >= 2048) continue;

    const critical = modulusLength < 1024;
    return [
      makeVuln(
        url,
        asyncCheckVariant(A.dkimPublicKeyUsesAWeakRsaKeySize, {
          severity: critical ? "high" : "medium",
        }),
        `The DKIM selector "${sel}" on ${domain} publishes a ${modulusLength}-bit RSA key, below the 2048-bit minimum.`,
        `${sel}._domainkey.${domain} TXT record has a ${modulusLength}-bit RSA public key (k=rsa).`,
        critical
          ? "Keys below 1024 bits have been publicly factored by researchers using commodity cloud compute, which would let an attacker forge a valid DKIM signature for this domain."
          : "Keys below 2048 bits are deprecated by current NIST guidance. They are not yet practically breakable at typical attacker budgets, but should be rotated before that changes.",
        "DKIM (RFC 6376) signatures are only as strong as the RSA key behind them. This check parses the k=rsa public key published in the p= tag and measures its actual modulus size.",
        [
          "Generate a new DKIM key pair at 2048 bits (or 3072 for extra margin).",
          `Publish the new public key at ${sel}._domainkey.${domain}, or rotate to a new selector.`,
          "Remove the old key from DNS once mail flow has switched to the new key.",
        ],
        [
          {
            label: "Generate a 2048-bit DKIM key",
            language: "bash",
            code: `opendkim-genkey -b 2048 -d ${domain} -s ${sel} -t\n# Publishes the new public key at ${sel}._domainkey.${domain}`,
          },
        ],
        critical ? 85 : 75,
      ),
    ];
  }
  return [];
}

export async function checkDNSSEC(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  // Query Google and Cloudflare DoH in parallel, both validating resolvers:
  // the AD (Authenticated Data) flag says the answer validated, and Status 2
  // (SERVFAIL) is what a validating resolver returns instead of an answer it
  // could not validate.
  const answer = (d: { AD?: unknown; Status?: unknown }) => ({
    ad: d.AD === true,
    servfail: d.Status === 2,
  });
  const [googleResult, cloudflareResult] = await Promise.allSettled([
    fetch(
      `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=A&do=1`,
      { signal: AbortSignal.timeout(4000) },
    )
      .then((r) => r.json())
      .then(answer),
    fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=A&do=true`,
      {
        signal: AbortSignal.timeout(4000),
        headers: { Accept: "application/dns-json" },
      },
    )
      .then((r) => r.json())
      .then(answer),
  ]);

  const answered = [googleResult, cloudflareResult].flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );

  // If both DoH resolvers failed (network error, timeout), we cannot determine
  // DNSSEC status. Skip rather than false-positive every site.
  if (answered.length === 0) return [];

  if (answered.some((a) => a.ad)) return [];

  // The AD flag alone cannot tell "never signed" from "signed and broken",
  // and those two want opposite advice. The chain, read with validation off
  // so a broken zone still shows what it publishes, separates them: nothing
  // published is a domain that never turned DNSSEC on; one half published is
  // owned by the two records-missing checks; both halves published with a
  // resolver refusing to answer is a chain that does not validate.
  const chain = await readDnssecChain(domain);
  if (!chain) return [];

  if (chain.dnskey && chain.ds) {
    if (!answered.some((a) => a.servfail)) return [];
    // A SERVFAIL on its own is also what an unreachable nameserver produces.
    // Asking again with checking disabled tells the two apart: if the answer
    // comes back once validation is off, validation is what failed.
    if (!(await dohAnswersWithoutValidation(domain, "A"))) return [];
    return [
      makeVuln(
        url,
        A.dnssecValidationFailing,
        `${domain} publishes DNSKEY records and the parent zone publishes a DS record, but validating resolvers refuse to answer for it: its DNSSEC signatures do not validate.`,
        `A validating DoH resolver returned SERVFAIL for ${domain}, and the same query with checking disabled (cd) was answered normally.`,
        "Every client behind a validating resolver gets no address for this domain at all, so it is down for them while it resolves normally from any resolver that does not validate. Google Public DNS, Cloudflare 1.1.1.1, Quad9 and many ISP resolvers validate, so this is a partial outage that the operator's own machine usually cannot reproduce.",
        "Validation fails when the chain from the parent's DS record to the zone's own signatures breaks. The usual causes are a DS record at the registrar that no longer matches any DNSKEY after a key rollover or a move to a new DNS provider, and RRSIG signatures that expired because the zone stopped being re-signed.",
        [
          "Compare the DS record at your registrar with the zone's current KSK: the DS digest must match a published DNSKEY with flags 257.",
          "If the zone moved providers or rolled its key, publish the new DS at the registrar, or remove the DS entirely to fall back to unsigned while you fix signing.",
          "Check RRSIG expiry dates and confirm the DNS host is still re-signing the zone.",
          `Diagnose: https://dnsviz.net/d/${domain}/dnssec/ or dig +dnssec +cd A ${domain}`,
        ],
        [],
        85,
      ),
    ];
  }

  if (chain.dnskey || chain.ds) return [];

  return [
    makeVuln(
      url,
      A.dnssecNotEnabled,
      "DNSSEC does not appear to be enabled for this domain.",
      `DNSSEC validation (AD flag) not set for ${domain} via Google and Cloudflare DNS resolvers.`,
      "Without DNSSEC, DNS responses can be spoofed (DNS cache poisoning), redirecting users to malicious servers.",
      "DNSSEC adds cryptographic signatures to DNS records. It's typically configured through your domain registrar.",
      [
        "Enable DNSSEC through your domain registrar.",
        "Most registrars (Cloudflare, Google Domains, Namecheap) support one-click DNSSEC activation.",
        "Verify with: dig +dnssec yourdomain.com",
      ],
    ),
  ];
}

/**
 * Returns true if hostname has a non-empty CAA record set, false if it
 * genuinely has none (ENODATA/ENOTFOUND/ENOENT), or null on a transient
 * DNS error the caller should not treat as a real answer either way.
 */
async function hasCaaRecords(hostname: string): Promise<boolean | null> {
  try {
    const records = await withDeadline(resolveCaaOnce(hostname), 4000);
    return records.length > 0;
  } catch (err: unknown) {
    const code =
      err && typeof err === "object" && "code" in err
        ? (err as { code: string }).code
        : ((err as Error).message ?? "");
    if (code === "ENODATA" || code === "ENOTFOUND" || code === "ENOENT") {
      return false;
    }
    return null; // timeout or network error — caller should not false-positive
  }
}

export async function checkCAA(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const exact = await hasCaaRecords(domain);
  if (exact === null) return []; // transient error — don't false-positive
  if (exact) return [];

  // RFC 8659: CA issuance validation walks up from the exact hostname to
  // the organizational domain looking for a CAA record set, so a parent
  // domain's record already protects subdomains that don't have their own.
  // Checking only the exact hostname reports those subdomains as
  // vulnerable when they're actually covered by real CA-enforced behavior.
  const orgDomain = extractRootDomain(domain);
  if (orgDomain !== domain) {
    const orgHasCaa = await hasCaaRecords(orgDomain);
    if (orgHasCaa) return []; // inherited and covered
  }

  return [
    makeVuln(
      url,
      A.caaRecordMissing,
      "No CAA (Certification Authority Authorization) DNS record exists. Any CA can issue a certificate for this domain.",
      `No CAA record found for ${domain}${orgDomain !== domain ? ` or its organizational domain ${orgDomain}` : ""}. Without CAA, rogue or compromised CAs can issue certificates for your domain.`,
      "Without a CAA record, any publicly trusted CA can issue a certificate for your domain, enabling MITM attacks via certificate misissuance.",
      "CAA records (RFC 8659) restrict which CAs are allowed to issue certificates. All CAs are now required to honor CAA before issuance.",
      [
        "Add a CAA record listing your CA(s) in your DNS zone.",
        'Example: 0 issue "letsencrypt.org"',
        "Add an iodef address to receive violation reports.",
        "Verify with: dig +short CAA yourdomain.com",
      ],
      [
        {
          label: "DNS zone file",
          language: "dns",
          code: 'example.com. IN CAA 0 issue "letsencrypt.org"\nexample.com. IN CAA 0 issuewild "letsencrypt.org"\nexample.com. IN CAA 0 iodef "mailto:security@example.com"',
        },
      ],
      85,
    ),
  ];
}

/**
 * RFC 8659 S4.2: the "issue" property tag authorizes CAs for non-wildcard
 * certificates; "issuewild" authorizes wildcard certificates and, when
 * absent, wildcard requests fall back to "issue" too. The reverse is not
 * true -- "issuewild" never covers non-wildcard requests, and a CAA record
 * set with neither tag (e.g. only an iodef reporting address) restricts
 * nothing at all. checkCAA above only reports a fully missing CAA record;
 * this reports a CAA record that exists but doesn't actually restrict
 * issuance the way its presence implies.
 */
export async function checkCAAPermissive(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  async function fetchCaa(hostname: string) {
    try {
      const records = await withDeadline(resolveCaaOnce(hostname), 4000);
      // Defensive: a real dns.resolveCaa always resolves to an array or
      // rejects, never anything else -- this guard only matters for a test
      // double invoked without a matching mock, so it can't produce a
      // TypeError on `.length`/`.some()` below.
      return Array.isArray(records) ? records : [];
    } catch (err: unknown) {
      const code =
        err && typeof err === "object" && "code" in err
          ? (err as { code: string }).code
          : ((err as Error).message ?? "");
      if (code === "ENODATA" || code === "ENOTFOUND" || code === "ENOENT") {
        return [];
      }
      return null; // transient error -- caller should not false-positive
    }
  }

  let records = await fetchCaa(domain);
  if (records === null) return [];
  let evaluatedDomain = domain;

  if (records.length === 0) {
    const orgDomain = extractRootDomain(domain);
    if (orgDomain === domain) return []; // no CAA at all -- checkCAA's job
    const orgRecords = await fetchCaa(orgDomain);
    if (orgRecords === null || orgRecords.length === 0) return [];
    records = orgRecords;
    evaluatedDomain = orgDomain;
  }

  const hasIssue = records.some(
    (r) => typeof r.issue === "string" && r.issue.trim().length > 0,
  );
  if (hasIssue) return []; // "issue" alone protects non-wildcard issuance,
  // and (per the fallback rule above) wildcard issuance too when
  // "issuewild" is absent.

  const hasIssuewild = records.some(
    (r) => typeof r.issuewild === "string" && r.issuewild.trim().length > 0,
  );
  const summary = records
    .map((r) => {
      if (typeof r.issue === "string") return `issue="${r.issue}"`;
      if (typeof r.issuewild === "string") return `issuewild="${r.issuewild}"`;
      if (typeof r.iodef === "string") return `iodef="${r.iodef}"`;
      return "(unrecognized CAA property)";
    })
    .join(", ");

  if (hasIssuewild) {
    return [
      makeVuln(
        url,
        A.caaRecordRestrictsWildcardCertificatesOnly,
        `The CAA record for ${evaluatedDomain} has an issuewild tag but no issue tag, so wildcard certificates are restricted but ordinary (non-wildcard) certificates are not.`,
        `CAA records for ${evaluatedDomain}: ${summary}`,
        "Any publicly trusted CA can still issue a standard (non-wildcard) certificate for this domain. A single misissued non-wildcard certificate is enough for a MITM against a specific hostname.",
        "RFC 8659 S4.2 defines issue as the property tag that authorizes CAs for non-wildcard certificates. issuewild only governs wildcard requests and never substitutes for a missing issue tag.",
        [
          `Add an issue record naming the same CA(s) already listed under issuewild for ${evaluatedDomain}.`,
          `Verify with: dig +short CAA ${evaluatedDomain}`,
        ],
        [],
        75,
      ),
    ];
  }

  return [
    makeVuln(
      url,
      A.caaRecordPresentButRestrictsNoCertificateAuthority,
      `${evaluatedDomain} has a CAA record set, but none of its records use the issue tag, so certificate issuance is effectively unrestricted despite CAA being configured.`,
      `CAA records for ${evaluatedDomain}: ${summary}`,
      "Despite a CAA record existing, any publicly trusted CA can still issue a certificate for this domain, the same exposure as having no CAA record at all.",
      "RFC 8659 defines issue as the property tag that authorizes CAs for non-wildcard certificates, with issuewild handling wildcards (falling back to issue when absent). A record set with neither tag, for example only an iodef reporting address, applies no restriction at all.",
      [
        `Add a CAA record with the issue property tag naming your authorized CA(s) for ${evaluatedDomain}.`,
        `Verify with: dig +short CAA ${evaluatedDomain}`,
      ],
      [],
      80,
    ),
  ];
}

export async function checkNSCount(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const records = await withDeadline(resolveNsOnce(domain), 4000);
    if (records.length >= 2) return [];
    if (records.length === 0) return [];
    return [
      makeVuln(
        url,
        A.singleAuthoritativeNameserver,
        "Only one authoritative nameserver was found. RFC 1035 requires at least two for redundancy.",
        `Only 1 NS record found for ${domain}: ${records[0]}. A single NS is a single point of failure.`,
        "If the single nameserver goes offline, the entire domain becomes unreachable. A DDoS on one server takes your domain down.",
        "DNS relies on redundant nameservers across different networks. Having only one NS creates a single point of failure.",
        [
          "Add a second NS record on a different subnet or provider.",
          "Consider a managed DNS provider (Cloudflare, Route 53) which provides multiple distributed nameservers automatically.",
        ],
        [],
        88,
      ),
    ];
  } catch {
    return []; // DNS failure — don't false-positive
  }
}

async function checkMTASTS(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const missingVuln = () =>
    makeVuln(
      url,
      A.mtaStsRecordMissing,
      `No MTA-STS record found at _mta-sts.${domain}. Without MTA-STS, SMTP connections to this domain may be downgraded.`,
      `No TXT record with v=STSv1 found at _mta-sts.${domain}.`,
      "Without MTA-STS, inbound SMTP sessions can be downgraded from STARTTLS to plaintext by a network attacker.",
      "MTA-STS tells sending mail servers to require TLS and refuse to deliver if TLS cannot be established.",
      [
        `Publish a TXT record at _mta-sts.${domain} with v=STSv1; id=<timestamp>.`,
        `Serve the policy at https://mta-sts.${domain}/.well-known/mta-sts.txt with mode: enforce.`,
      ],
    );
  try {
    const records = await withDeadline(
      resolveTxtOnce(`_mta-sts.${domain}`),
      3000,
    );
    const flat = records.map((r) => r.join(""));
    const stsRecord = flat.find((r) => r.includes("v=STSv1"));
    if (!stsRecord) return [missingVuln()];
    // The _mta-sts TXT record only advertises v=STSv1; id=... (RFC 8461
    // §3.1) and never carries a mode. Enforcement mode lives solely in the
    // HTTPS policy file, so it is parsed and validated in
    // checkMTASTSPolicyFile, not here.
    return [];
  } catch (err: unknown) {
    const code =
      err && typeof err === "object" && "code" in err
        ? (err as { code: string }).code
        : ((err as Error).message ?? "");
    if (code === "ENODATA" || code === "ENOTFOUND" || code === "ENOENT") {
      return [missingVuln()];
    }
    // The 3s race above rejects with the literal message "timeout", which
    // used to fall straight through to `return []` and so was indistinguishable
    // from a domain whose record was checked and found fine.
    if (isProbeTimeout(code)) {
      return [
        makeProbeIncompleteVuln(
          url,
          A.mtaStsCheckDidNotComplete,
          "MTA-STS",
          `_mta-sts.${domain}`,
        ),
      ];
    }
    return [];
  }
}

/**
 * checkMTASTS above only validates the DNS side (the _mta-sts TXT record
 * and its mode= value). MTA-STS also requires the policy itself to be
 * reachable over HTTPS at a fixed well-known path (RFC 8461 §3) -- a
 * sending server that can't fetch it falls back to no downgrade
 * protection even though the DNS record looks fine. Only probed when the
 * DNS record actually exists; a domain with no MTA-STS record at all is
 * already covered by checkMTASTS's "Record Missing" finding.
 */
async function checkMTASTSPolicyFile(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const records = await withDeadline(
      resolveTxtOnce(`_mta-sts.${domain}`),
      3000,
    );
    const flat = records.map((r) => r.join(""));
    if (!flat.some((r) => r.includes("v=STSv1"))) return [];
  } catch {
    return [];
  }

  const policyUrl = `https://mta-sts.${domain}/.well-known/mta-sts.txt`;
  // RFC 8461 section 3.3: senders fetch the policy without following
  // redirects, so a policy URL that answers 3xx has no policy to them, even
  // when the redirect ends at a valid file. Reporting that as fine (or as a
  // connection failure) told the operator the opposite of what senders see.
  // The fetch passes `redirect: "error"`, so safeFetch throws code `redirect`
  // for a redirect to any host instead of following it, and the catch below
  // turns that into this finding. Any other 3xx comes back unfollowed and is
  // reported by its status.
  const redirectedVuln = (where: string) =>
    makeVuln(
      url,
      A.mtaStsPolicyFileMissing,
      `The MTA-STS DNS record for ${domain} exists, but ${policyUrl} answers with a redirect, which sending servers do not follow.`,
      `GET ${policyUrl} -> redirect${where ? ` to ${where}` : ""}`,
      "Sending servers that support MTA-STS cannot fetch the policy, so they fall back to opportunistic STARTTLS with no downgrade protection, even though the DNS record advertises MTA-STS support.",
      "MTA-STS requires the policy file to be served over HTTPS at a fixed well-known path in addition to the DNS TXT record. RFC 8461 clients do not follow redirects when fetching it.",
      [
        `Serve the policy file directly at ${policyUrl}, with a 200 response and no redirect.`,
      ],
      [],
      70,
    );
  try {
    const res = await safeFetch(policyUrl, {
      method: "GET",
      redirect: "error",
      headers: FETCH_OPTS.headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return [
        makeVuln(
          url,
          A.mtaStsPolicyFileMissing,
          `The MTA-STS DNS record for ${domain} exists, but ${policyUrl} returned HTTP ${res.status}.`,
          `GET ${policyUrl} -> HTTP ${res.status}`,
          "Sending servers that support MTA-STS cannot fetch the policy, so they fall back to opportunistic STARTTLS with no downgrade protection, even though the DNS record advertises MTA-STS support.",
          "MTA-STS requires the policy file to be served over HTTPS at a fixed well-known path in addition to the DNS TXT record. RFC 8461 clients do not follow redirects when fetching it.",
          [`Serve a valid policy file at ${policyUrl} with mode: enforce.`],
          [],
          70,
        ),
      ];
    }
    const text = await safeReadBody(res, 4096, 5000);
    if (
      !/version:\s*STSv1/i.test(text) ||
      !/mode:\s*(enforce|testing|none)/i.test(text)
    ) {
      return [
        makeVuln(
          url,
          A.mtaStsPolicyFileMalformed,
          `${policyUrl} responded but its content does not look like a valid MTA-STS policy file.`,
          `GET ${policyUrl} returned content without a recognizable version/mode line.`,
          "Sending servers that can't parse the policy file treat MTA-STS as unavailable, providing no downgrade protection.",
          "A valid MTA-STS policy file must include a version: STSv1 line and a mode: line (RFC 8461 §3.2).",
          [
            "Serve a policy file matching the STSv1 format at the well-known path.",
          ],
          [],
          65,
        ),
      ];
    }
    // The policy file is the only place mode lives (RFC 8461 §3.2). A policy
    // published with mode: testing or mode: none advertises MTA-STS but does
    // not actually enforce TLS, so it provides no real downgrade protection.
    const mode = text.match(/^\s*mode\s*:\s*(\w+)/im)?.[1]?.toLowerCase();
    if (mode === "testing" || mode === "none") {
      return [
        makeVuln(
          url,
          A.mtaStsModeNotEnforcing,
          `The MTA-STS policy for ${domain} is published with mode: ${mode}, which does not enforce TLS. Set mode: enforce to prevent SMTP downgrade attacks.`,
          `GET ${policyUrl} -> mode: ${mode}`,
          "In testing or none mode, sending servers report or ignore TLS failures but still deliver over plaintext, so inbound SMTP sessions can be downgraded from STARTTLS to cleartext by a network attacker.",
          "Only mode: enforce causes MTA-STS-aware senders to abort delivery when TLS cannot be established. mode: testing and mode: none provide no downgrade protection.",
          [
            "Change the mode: line in the policy file to mode: enforce.",
            "Update the id= value in the _mta-sts DNS TXT record to force senders to refetch the policy.",
          ],
          [],
          70,
        ),
      ];
    }
    return [];
  } catch (err) {
    if (isRefusedRedirect(err)) {
      return [
        redirectedVuln((err as { redirectHost?: string }).redirectHost ?? ""),
      ];
    }
    return [
      makeVuln(
        url,
        A.mtaStsPolicyFileUnreachable,
        `The MTA-STS DNS record for ${domain} exists, but ${policyUrl} could not be fetched.`,
        `GET ${policyUrl} failed (connection error, TLS error, or timeout).`,
        "Sending servers that support MTA-STS cannot fetch the policy, so they fall back to opportunistic STARTTLS with no downgrade protection, even though the DNS record advertises MTA-STS support.",
        "MTA-STS requires the policy file to be served over HTTPS at a fixed well-known path in addition to the DNS TXT record.",
        [`Publish a reachable policy file at ${policyUrl}.`],
        [],
        60,
      ),
    ];
  }
}

async function checkTLSRPT(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const missingVuln = () =>
    makeVuln(
      url,
      A.tlsRptRecordMissing,
      `No TLS-RPT record at _smtp._tls.${domain}. TLS-RPT (RFC 8460) enables SMTP TLS failure reporting.`,
      `No TXT record with v=TLSRPTv1 found at _smtp._tls.${domain}.`,
      "Without TLS-RPT, STARTTLS downgrade attacks and certificate validation errors go undetected.",
      "TLS-RPT sends daily aggregate reports about SMTP TLS negotiation failures to a specified reporting address.",
      [
        `Publish a TXT record at _smtp._tls.${domain} with v=TLSRPTv1; rua=mailto:tls-reports@${domain}.`,
      ],
    );
  try {
    const records = await withDeadline(
      resolveTxtOnce(`_smtp._tls.${domain}`),
      3000,
    );
    const flat = records.map((r) => r.join(""));
    const tlsRptRecord = flat.find((r) => r.includes("v=TLSRPTv1"));
    if (!tlsRptRecord) return [missingVuln()];
    if (!tlsRptRecord.includes("rua=")) {
      return [
        makeVuln(
          url,
          A.tlsRptRecordMissingRuaReportingUri,
          `TLS-RPT record exists at _smtp._tls.${domain} but has no rua= reporting URI.`,
          `_smtp._tls.${domain} record: ${tlsRptRecord}`,
          "Without rua=, TLS-RPT reports cannot be delivered. You have no visibility into SMTP TLS failures.",
          "The rua= tag specifies where TLS-RPT reports are sent. Without it the record has no effect.",
          [
            `Add rua=mailto:tls-reports@${domain} to the _smtp._tls.${domain} TXT record.`,
          ],
        ),
      ];
    }
    return [];
  } catch (err: unknown) {
    const code =
      err && typeof err === "object" && "code" in err
        ? (err as { code: string }).code
        : ((err as Error).message ?? "");
    if (code === "ENODATA" || code === "ENOTFOUND" || code === "ENOENT") {
      return [missingVuln()];
    }
    // Same reasoning as checkMTASTS: a timeout is not a clean negative.
    if (isProbeTimeout(code)) {
      return [
        makeProbeIncompleteVuln(
          url,
          A.tlsRptCheckDidNotComplete,
          "TLS-RPT",
          `_smtp._tls.${domain}`,
        ),
      ];
    }
    return [];
  }
}

/**
 * BIMI (Brand Indicators for Message Identification) is opt-in branding,
 * not a security control, so a missing record is never flagged here --
 * only a record that exists but is broken in a way that makes the
 * receiving mail provider silently fail to render the logo. Checks the
 * default selector only (default._bimi.<domain>); custom BIMI selectors
 * aren't discoverable from passive DNS the way the DKIM selector list is.
 */
export async function checkBIMI(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const bimiHost = `default._bimi.${domain}`;
  let record: string | undefined;
  try {
    const records = await withDeadline(resolveTxtOnce(bimiHost), 3000);
    const flat = records.map((r) => r.join(""));
    record = flat.find((r) => r.includes("v=BIMI1"));
  } catch {
    return []; // no BIMI record, or transient error -- BIMI is opt-in
  }
  if (!record) return [];

  const lMatch = record.match(/\bl=([^;]*)/);
  if (!lMatch) return []; // no l= tag at all -- rare, not confidently a bug
  const logoUrl = lMatch[1].trim();
  if (!logoUrl) return []; // explicitly empty l= is valid BIMI (opts out of a logo)

  // All three failure modes below share one check id on purpose: they are
  // the same "the l= logo will not validate" finding, told three ways.
  let parsed: URL;
  try {
    parsed = new URL(logoUrl);
  } catch {
    return [
      makeVuln(
        url,
        A.bimiLogoUrlDoesNotMeetBimiRequirements,
        `The BIMI record at ${bimiHost} has an l= value that is not a valid absolute URL: "${logoUrl}".`,
        `${bimiHost} record: ${record}`,
        "Mail providers that validate BIMI can't fetch an unparsable logo URL, so the brand indicator never displays even though a BIMI record exists.",
        "The BIMI l= tag must be an absolute, well-formed URL pointing at the logo image.",
        [
          `Set l= to a valid absolute HTTPS URL, e.g. l=https://${domain}/brand/logo.svg`,
        ],
        [],
        70,
      ),
    ];
  }

  if (parsed.protocol !== "https:") {
    return [
      makeVuln(
        url,
        A.bimiLogoUrlDoesNotMeetBimiRequirements,
        `The BIMI record at ${bimiHost} points its logo (l=) at ${parsed.protocol.replace(":", "")} instead of HTTPS.`,
        `${bimiHost} record: ${record}`,
        "Mail providers that validate BIMI require the logo to be served over HTTPS. A non-HTTPS URL fails validation, so the logo never displays.",
        "The BIMI l= tag must point at an HTTPS URL.",
        ["Serve the logo over HTTPS and update l= to the https:// URL."],
        [],
        80,
      ),
    ];
  }

  if (/\.(png|jpe?g|gif|webp|bmp|ico)$/i.test(parsed.pathname)) {
    return [
      makeVuln(
        url,
        A.bimiLogoUrlDoesNotMeetBimiRequirements,
        `The BIMI record at ${bimiHost} points its logo (l=) at ${parsed.pathname}, a raster image format. BIMI requires an SVG Tiny P/S profile image.`,
        `${bimiHost} record: ${record}`,
        "Mail providers that validate BIMI require the logo to be an SVG in the Tiny Portable/Secure profile. A PNG/JPEG/GIF/WEBP logo fails validation, so it never displays even though the DNS record resolves.",
        "The BIMI l= tag must point at an SVG Tiny P/S profile image, not a raster format.",
        [
          "Convert the logo to SVG Tiny P/S and update l= to point at the .svg file.",
        ],
        [],
        70,
      ),
    ];
  }

  return [];
}

/**
 * What the MX lookup says. "null" is RFC 7505: a single MX record whose
 * exchange is the root name ("."), which formally declares "this domain
 * accepts no mail at all." "none" is an answer of no records; "unknown" is
 * no answer. Feeds mailPostureOf, which decides whether the DKIM/MTA-STS/
 * TLS-RPT findings in checkDNSSecurity apply at all.
 */
export type MxState = "present" | "null" | "none" | "unknown";

export async function readMxState(domain: string): Promise<MxState> {
  try {
    const records = await withDeadline(resolveMxOnce(domain), 4000);
    if (records.length === 0) return "none";
    if (records.length === 1 && /^\.?$/.test(records[0].exchange.trim())) {
      return "null";
    }
    return "present";
  } catch (err: unknown) {
    const code = dnsErrorCode(err);
    return code === "ENODATA" || code === "ENOTFOUND" || code === "ENOENT"
      ? "none"
      : "unknown";
  }
}

/**
 * What a domain does with mail, judged from its MX and SPF together.
 *
 *  - "null-mx": RFC 7505 null MX, an explicit "no mail at all".
 *  - "active": a real MX, or an SPF that authorizes some sender.
 *  - "none": no real MX, and SPF is absent or a bare -all. Nothing here
 *    sends or receives mail, so DKIM, MTA-STS, TLS-RPT and the other
 *    controls that protect a mail flow have nothing to protect.
 *  - "unknown": a lookup gave no answer. Treated as active by the caller, so a
 *    transient resolver failure can only add findings, never hide them.
 */
export type MailPosture = "null-mx" | "active" | "none" | "unknown";

export function mailPostureOf(mx: MxState, spf: SpfRead): MailPosture {
  if (mx === "null") return "null-mx";
  if (mx === "present") return "active";
  if (mx === "unknown" || spf.state === "unknown") return "unknown";
  return spf.state === "present" && spf.authorizes ? "active" : "none";
}

export async function checkMX(
  domain: string,
  url: string,
  spf: SpfRead,
): Promise<Vulnerability[]> {
  // Only report missing MX when SPF names a sender: that is a domain
  // configured to send mail with nowhere to receive replies. A missing SPF
  // says nothing about mail at all, and a bare `v=spf1 -all` is the record a
  // domain publishes precisely because it does not use mail, so neither
  // premise "SPF is configured" holds.
  if (spf.state !== "present" || !spf.authorizes) return [];
  try {
    const records = await withDeadline(resolveMxOnce(domain), 4000);
    if (records.length > 0) return [];
  } catch (err: unknown) {
    const code =
      err && typeof err === "object" && "code" in err
        ? (err as { code: string }).code
        : "";
    if (code !== "ENODATA" && code !== "ENOTFOUND" && code !== "ENOENT") {
      return []; // timeout or network error — don't false-positive
    }
  }
  return [
    makeVuln(
      url,
      A.mxRecordMissing,
      "No MX record exists for this domain, but SPF is configured — suggesting email sending without mail reception.",
      `No MX record found for ${domain}. Domain has SPF configured but cannot receive email.`,
      "Without MX records, inbound mail bounces. Receiving servers may also treat outbound mail with higher spam scores.",
      "MX records direct incoming email to your mail servers. Their absence means the domain cannot receive email responses.",
      [
        "Add an MX record pointing to your mail server with the appropriate priority.",
        "If this domain intentionally does not receive email, add: v=spf1 -all (null MX is also recommended).",
        "Verify with: dig +short MX yourdomain.com",
      ],
      [
        {
          label: "DNS zone file",
          language: "dns",
          code: "example.com. IN MX 10 mail.example.com.",
        },
      ],
      80,
    ),
  ];
}

export async function checkBackupMX(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const records = await withDeadline(resolveMxOnce(domain), 4000);
    // No MX at all is dns-mx-record-missing's job, not this check's.
    if (records.length !== 1) return [];
    return [
      makeVuln(
        url,
        A.noBackupMxServer,
        `Only a single MX server exists for ${domain} (${records[0].exchange}), with no higher-priority fallback.`,
        `Single MX record found: priority ${records[0].priority} ${records[0].exchange}.`,
        "During a primary MX outage, inbound mail queues at the sending server and can be permanently lost if the outage outlasts the sender's retry window.",
        "Multiple MX records with different priorities let senders fall back to a secondary server when the primary is unreachable.",
        [
          "Add a backup MX record with a higher priority number (e.g. 20 or 30).",
          "The backup can be a cloud mail relay or a secondary mail server.",
        ],
        [
          {
            label: "DNS zone file",
            language: "dns",
            code: "example.com. IN MX 10 mail.example.com.       ; primary\nexample.com. IN MX 20 backup-mail.example.com. ; backup",
          },
        ],
        75,
      ),
    ];
  } catch {
    return [];
  }
}

/**
 * Mail exchangers that do not exist.
 *
 * An MX record names the hosts that receive this domain's mail. When one of
 * those names does not exist at all (NXDOMAIN for both A and AAAA), senders
 * skip it, and if it is the only one, mail to the domain bounces. When the
 * name sits under a DIFFERENT domain, usually a mail provider the domain has
 * since left or a typo, whoever registers that domain can publish the host
 * and start receiving this domain's email, including password resets. Whether
 * that domain is registrable is not checked here, so that case is raised to
 * high and says so rather than claiming it.
 *
 * Only NXDOMAIN counts. A timeout or SERVFAIL says the resolver did not get an
 * answer, not that the host is missing.
 */
export async function checkDanglingMX(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  let records: { exchange: string; priority: number }[];
  try {
    records = await withDeadline(resolveMxOnce(domain), DNS_LOOKUP_TIMEOUT_MS);
  } catch {
    return [];
  }
  const self = domain.toLowerCase().replace(/\.$/, "");
  const exchanges = [
    ...new Set(
      records
        .map((r) => r.exchange.trim().toLowerCase().replace(/\.$/, ""))
        .filter((e) => e.length > 0),
    ),
  ].slice(0, 5);

  const codeOf = (r: PromiseSettledResult<unknown>): string =>
    r.status === "rejected"
      ? String((r.reason as NodeJS.ErrnoException)?.code ?? "")
      : "OK";

  const missing: string[] = [];
  for (const host of exchanges) {
    const [v4, v6] = await Promise.allSettled([
      withDeadline(dns.resolve4(host), DNS_LOOKUP_TIMEOUT_MS),
      withDeadline(dns.resolve6(host), DNS_LOOKUP_TIMEOUT_MS),
    ]);
    if (codeOf(v4) === "ENOTFOUND" && codeOf(v6) === "ENOTFOUND") {
      missing.push(host);
    }
  }
  if (missing.length === 0) return [];

  const external = missing.filter((h) => h !== self && !h.endsWith(`.${self}`));
  const allMissing = missing.length === exchanges.length;
  const list = missing.join(", ");

  return [
    makeVuln(
      url,
      external.length > 0
        ? asyncCheckVariant(A.mailServerHostDoesNotExist, { severity: "high" })
        : A.mailServerHostDoesNotExist,
      `${domain}'s MX records name ${missing.length === 1 ? "a mail server that does" : "mail servers that do"} not exist: ${list}.${allMissing ? " None of its mail servers exist, so mail sent to this domain cannot be delivered." : ""}${external.length > 0 ? ` ${external.join(", ")} ${external.length === 1 ? "is" : "are"} under another domain; if that domain can be registered, whoever registers it receives this domain's email.` : ""}`,
      `MX lookup for ${domain} returned ${exchanges.join(", ")}; A and AAAA lookups for ${list} both returned NXDOMAIN.`,
      external.length > 0
        ? "Email addressed to this domain, including password resets and account verification links, can be received by whoever controls the missing host's domain. Mail senders use the next MX when one does not resolve, so the risk is greatest when the missing host has the highest priority or is the only one."
        : "Mail delivery to this domain depends on hosts that do not exist, so messages are delayed or bounce, and a sender may give up on the domain entirely.",
      "MX records usually outlive a change of mail provider or a decommissioned server. The record keeps pointing at a name that is gone, and nothing tells the domain owner until mail starts bouncing or someone else claims the name.",
      [
        `Remove the MX records for ${list}, or point them at the mail servers the domain actually uses.`,
        "Check with your current email provider which MX hosts and priorities it expects.",
        `Verify: dig +short MX ${domain}`,
      ],
      [],
      85,
    ),
  ];
}

export async function checkMXHostnameCname(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const records = await withDeadline(resolveMxOnce(domain), 4000);
    for (const record of records.slice(0, 5)) {
      try {
        const cnames = await withDeadline(
          resolveCnameOnce(record.exchange),
          3000,
        );
        if (cnames.length > 0) {
          return [
            makeVuln(
              url,
              A.mxHostnameIsACnameRfcViolation,
              `${domain}'s MX record points to ${record.exchange}, which is itself a CNAME to ${cnames[0]}. RFC 5321 §5 requires MX targets to be a hostname with an A/AAAA record, not a CNAME.`,
              `MX ${record.exchange} -> CNAME ${cnames[0]}.`,
              "Some resolvers and mail servers refuse to follow a CNAME for an MX target, which can cause intermittent mail delivery failures.",
              "MX records must point directly to a hostname with its own address record. A CNAME at that name is a protocol violation even though some resolvers tolerate it.",
              [
                `Replace the MX target with the hostname ${cnames[0]} resolves to directly, or add a dedicated A/AAAA record at ${record.exchange} instead of a CNAME.`,
              ],
              [],
              75,
            ),
          ];
        }
      } catch {
        /* not a CNAME, or resolution failed — fine */
      }
    }
    return [];
  } catch {
    return [];
  }
}

export async function checkSOARefresh(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const soa = await withDeadline(resolveSoaOnce(domain), 4000);
    if (soa.refresh <= 86400) return [];
    return [
      makeVuln(
        url,
        A.soaRefreshIntervalTooHigh,
        `The SOA refresh interval for ${domain} is ${soa.refresh} seconds (~${Math.round(soa.refresh / 3600)}h), above the recommended 24h ceiling.`,
        `SOA record for ${domain}: refresh=${soa.refresh}.`,
        "During incident response or a planned nameserver rollover, stale secondary nameservers keep serving old zone data for up to the refresh interval, delaying the change and potentially causing resolution failures.",
        "The SOA refresh value tells secondary nameservers how often to check the primary for zone updates. A value above 86400 seconds means secondaries may serve outdated data for a full day after a change.",
        [
          "Lower the refresh interval to 3600-7200 seconds for zones that change frequently.",
          `Verify your SOA: dig SOA ${domain}`,
        ],
        [],
        70,
      ),
    ];
  } catch {
    return [];
  }
}

/**
 * Soft, informational-only signal: many self-hosted DNS setups (BIND,
 * cPanel, and similar) follow the YYYYMMDDnn serial convention, bumping
 * the trailing two digits on every edit within a day. When the serial
 * decodes to a real calendar date years in the past, that can hint the
 * zone hasn't been touched through that convention in a long time.
 * Managed DNS providers (Cloudflare, Route 53, NS1, etc.) generally use
 * their own serial scheme unrelated to calendar dates -- this only fires
 * when the serial actually parses as a plausible, real date, which keeps
 * it from firing on those providers' arbitrary 9-10 digit serials.
 */
export async function checkSOASerialStale(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const soa = await withDeadline(resolveSoaOnce(domain), 4000);
    const serial = String(soa.serial);
    const m = serial.match(/^(\d{4})(\d{2})(\d{2})(\d{2})$/);
    if (!m) return []; // not a 10-digit YYYYMMDDnn shape -- can't infer a date

    const [, yStr, moStr, dStr] = m;
    const year = parseInt(yStr, 10);
    const month = parseInt(moStr, 10);
    const day = parseInt(dStr, 10);
    if (year < 1990 || year > new Date().getFullYear()) return [];

    const asDate = new Date(Date.UTC(year, month - 1, day));
    // Date rolls an invalid month/day over into a different date instead
    // of throwing (e.g. month 13 becomes next January), so confirm the
    // round-trip matches exactly before trusting this as a real date.
    if (
      asDate.getUTCFullYear() !== year ||
      asDate.getUTCMonth() !== month - 1 ||
      asDate.getUTCDate() !== day
    ) {
      return [];
    }

    const ageDays = (Date.now() - asDate.getTime()) / 86_400_000;
    if (ageDays < 3 * 365) return [];

    const ageYears = Math.floor(ageDays / 365);
    return [
      makeVuln(
        url,
        A.soaSerialLooksStaleDateBasedConvention,
        `The SOA serial for ${domain} (${serial}) decodes to ${yStr}-${moStr}-${dStr} under the common YYYYMMDDnn convention, roughly ${ageYears} year(s) ago.`,
        `SOA serial: ${serial} (decodes to ${yStr}-${moStr}-${dStr} as YYYYMMDDnn).`,
        "This is a soft, informational signal, not a vulnerability by itself. Not every DNS provider uses a date-based serial, and a stable serial doesn't necessarily mean the zone is unmaintained.",
        "Many self-hosted DNS setups follow the YYYYMMDDnn serial convention, incrementing it on every edit. A serial decoding to a date several years in the past can indicate the zone hasn't been touched through that convention in a long time.",
        [
          "No action is required solely because of this finding.",
          "If the zone is genuinely unmaintained, review SPF, DMARC, CAA, and CNAME records for accuracy rather than just bumping the serial.",
        ],
        [],
        40,
      ),
    ];
  } catch {
    return [];
  }
}

export async function checkDNSResolution(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const [v4, v6] = await Promise.allSettled([
    withDeadline(dns.resolve4(domain), 4000),
    withDeadline(dns.resolve6(domain), 4000),
  ]);
  const addrs: string[] = [];
  if (v4.status === "fulfilled") addrs.push(...v4.value);
  if (v6.status === "fulfilled") addrs.push(...v6.value);
  const privateAddrs = addrs.filter((ip) => isPrivateIP(ip));
  if (privateAddrs.length === 0) return [];
  return [
    makeVuln(
      url,
      A.dnsResolvesToPrivateInternalAddress,
      `${domain} resolves to a private, loopback, or link-local IP address (${privateAddrs.join(", ")}), which should not appear in public DNS.`,
      `A/AAAA records for ${domain} include: ${privateAddrs.join(", ")}.`,
      "Private IPs published in public DNS reveal internal network topology, and can be a leftover dangling record from a decommissioned internal host.",
      "Public DNS records should resolve to publicly routable addresses. RFC1918, loopback, and link-local ranges are reserved for internal use and should not appear in a public zone.",
      [
        "Remove or correct A/AAAA records pointing to internal or private IP ranges from public DNS.",
      ],
      [],
      65,
    ),
  ];
}

/**
 * One DoH round trip per (name, type) per scan.
 *
 * The DNSSEC family asks about the same two records from four directions:
 * checkDNSSEC needs DNSKEY and DS to tell an unsigned zone from a broken
 * chain, checkDSRecord and checkDNSKEYRecord each need both, and
 * checkTLSARecord needs DNSKEY. They run concurrently inside one
 * Promise.allSettled, so without this each of those is its own pair of
 * requests to Google and Cloudflare: nine round trips to answer two
 * questions, on every scan of every domain.
 *
 * Keyed on the in-flight promise and dropped as soon as it settles, so this
 * collapses concurrent callers within a single scan and never caches an
 * answer across scans, which is what a DNS check must not do.
 */
const dohInFlight = new Map<string, Promise<boolean | null>>();

async function dohHasAnswer(
  name: string,
  type: string,
): Promise<boolean | null> {
  const key = `${name}|${type}`;
  const pending = dohInFlight.get(key);
  if (pending) return pending;
  const run = dohQuery(name, type).finally(() => dohInFlight.delete(key));
  dohInFlight.set(key, run);
  return run;
}

/**
 * Whether a record is published, asked with DNSSEC checking disabled (cd).
 *
 * Both resolvers validate by default, and a validating resolver answers
 * SERVFAIL, with no records, for a zone whose signatures do not validate.
 * Without cd, a signed zone with a broken chain read as publishing no DNSKEY
 * at all, so checkDNSKEYRecord told its operator to sign a zone that was
 * already signed. This helper answers what the zone publishes; checkDNSSEC is
 * the one that asks whether it validates.
 */
async function dohQuery(name: string, type: string): Promise<boolean | null> {
  const [g, c] = await Promise.allSettled([
    fetch(
      `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}&cd=1`,
      { signal: AbortSignal.timeout(4000) },
    ).then((r) => r.json()),
    fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}&cd=true`,
      {
        signal: AbortSignal.timeout(4000),
        headers: { Accept: "application/dns-json" },
      },
    ).then((r) => r.json()),
  ]);
  // A resolver that returned SERVFAIL or REFUSED did not get an answer from
  // the zone's nameservers, which says nothing about whether the record
  // exists. Counting it as "no records" made an unreachable nameserver read
  // as a domain that has never enabled DNSSEC. Only NOERROR and NXDOMAIN are
  // answers, and a body with no Status at all (a captive portal or proxy
  // answering {} as JSON) is not a DoH answer either.
  const answered = (r: PromiseSettledResult<unknown>): boolean => {
    if (r.status !== "fulfilled") return false;
    const status = (r.value as { Status?: unknown })?.Status;
    return status === 0 || status === 3;
  };
  const gOK = answered(g);
  const cOK = answered(c);
  if (!gOK && !cOK) return null;
  const hasAnswer = (r: PromiseSettledResult<unknown>): boolean => {
    if (r.status !== "fulfilled") return false;
    const v = r.value as { Answer?: unknown[] } | undefined;
    return Array.isArray(v?.Answer) && v.Answer.length > 0;
  };
  return (gOK && hasAnswer(g)) || (cOK && hasAnswer(c));
}

/**
 * Whether either resolver answers a query normally (NOERROR or NXDOMAIN)
 * once DNSSEC checking is disabled. Used only to confirm that a SERVFAIL was
 * a validation failure rather than an unreachable nameserver.
 */
async function dohAnswersWithoutValidation(
  name: string,
  type: string,
): Promise<boolean> {
  const results = await Promise.allSettled([
    fetch(
      `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}&cd=1`,
      { signal: AbortSignal.timeout(4000) },
    ).then((r) => r.json()),
    fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}&cd=true`,
      {
        signal: AbortSignal.timeout(4000),
        headers: { Accept: "application/dns-json" },
      },
    ).then((r) => r.json()),
  ]);
  return results.some(
    (r) =>
      r.status === "fulfilled" &&
      (r.value?.Status === 0 || r.value?.Status === 3),
  );
}

/**
 * Where the zone sits in the DNSSEC chain, as one answer.
 *
 * DNSKEY says whether the zone signs itself; DS says whether the parent
 * delegates trust to it. The three checks in this family each own exactly one
 * of the four combinations, which is what stopped an ordinary unsigned domain
 * from being reported three times over.
 */
async function readDnssecChain(
  domain: string,
): Promise<{ dnskey: boolean; ds: boolean } | null> {
  const [dnskey, ds] = await Promise.all([
    dohHasAnswer(domain, "DNSKEY"),
    dohHasAnswer(domain, "DS"),
  ]);
  // A resolver that did not answer is not evidence that a record is absent,
  // and every finding in this family turns on a record being absent.
  if (dnskey === null || ds === null) return null;
  return { dnskey, ds };
}

/**
 * The parent zone delegates DNSSEC to a zone that publishes no keys.
 *
 * This used to fire on any domain with no DNSKEY, which is every domain that
 * has simply never turned DNSSEC on: the same fact checkDNSSEC already
 * reports as an informational note, repeated at medium severity. Scoped to
 * the case the record's absence actually describes, it is one of the worst
 * states a zone can be in and nothing else reports it. The parent publishes a
 * DS record, so every validating resolver expects signatures and refuses to
 * answer at all without them. The domain is not weakly protected, it is
 * unreachable for every client behind a validating resolver, while resolving
 * perfectly from the operator's own machine.
 */
export async function checkDNSKEYRecord(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const chain = await readDnssecChain(domain);
  if (!chain || chain.dnskey || !chain.ds) return [];
  return [
    makeVuln(
      url,
      A.dnskeyRecordMissing,
      `The parent zone publishes a DS record for ${domain}, but the zone itself publishes no DNSKEY records, so the DNSSEC chain of trust is broken at the zone.`,
      `Google and Cloudflare DoH both returned a DS answer and an empty DNSKEY answer for ${domain}.`,
      "A DS record in the parent is a promise that this zone is signed. Every validating resolver that sees it will demand signatures, get none, and return SERVFAIL rather than the address, so the domain stops resolving entirely for clients behind a validating resolver while continuing to work from anywhere that does not validate. This is the failure mode that looks like an intermittent outage nobody can reproduce.",
      "DNSKEY records hold the public keys corresponding to the private keys used to sign DNS records (RRSIG). The usual cause is DNSSEC being switched off at the DNS host, or a zone being moved to a new provider, without the DS record first being withdrawn at the registrar.",
      [
        "If you meant to run DNSSEC: re-sign the zone at your DNS provider so it publishes DNSKEY and RRSIG records again.",
        "If you meant to switch DNSSEC off: remove the DS record at your registrar first, then wait out the parent TTL before unsigning the zone.",
        `Verify: dig +short DNSKEY ${domain} and dig +short DS ${domain}`,
      ],
      [],
      80,
    ),
  ];
}

/**
 * A signed zone the parent never delegated to.
 *
 * Gated on the zone actually being signed. Without that gate this fired on
 * every domain that has never enabled DNSSEC, which checkDNSSEC already
 * covers, and the advice it gave (sign the zone, then submit the DS) was that
 * same advice with an extra step attached. What is left is the state where
 * the work has been done and the last step was missed: the zone is signed and
 * nothing anywhere validates it.
 */
export async function checkDSRecord(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const chain = await readDnssecChain(domain);
  if (!chain || !chain.dnskey || chain.ds) return [];
  return [
    makeVuln(
      url,
      A.dnssecDsRecordMissing,
      `${domain} is signed with DNSSEC, but no DS (Delegation Signer) record was found in the parent zone, so nothing validates those signatures.`,
      `Google and Cloudflare DoH both returned a DNSKEY answer and an empty DS answer for ${domain}.`,
      "A signed zone with no DS record in the parent is treated as unsigned by every resolver on the internet. All of the cost of running DNSSEC is being paid and none of the protection is being received: responses can still be spoofed exactly as if the zone had never been signed.",
      "The DS record in the parent zone contains a hash of the child zone's DNSKEY, linking the two zones together to complete the chain of trust from the DNS root down. It is published by the registrar rather than by the DNS host, which is why this is the step that gets missed.",
      [
        "Copy the DS record (or the DNSKEY, if your registrar takes that form) from your DNS provider.",
        "Submit it to your domain registrar so it is published in the parent TLD zone.",
        `Verify: dig +short DS ${domain} @1.1.1.1`,
      ],
      [],
      80,
    ),
  ];
}

/**
 * DANE, scoped to the only place it is actually used.
 *
 * This check used to query _443._tcp.<domain> and report every web host with
 * no TLSA record. No browser implements DANE, not one, so that advice could
 * not be acted on by anything that would ever visit the site, and on a host
 * using an ACME certificate that rotates on its own schedule a pinned TLSA
 * record breaks TLS at the next renewal unless republishing is automated.
 * Absent TLSA on a web host is the correct configuration.
 *
 * DANE is real and widely deployed for SMTP, where the sending MTA does check
 * it, so the check now looks where it matters: _25._tcp under each MX host.
 * Two further gates keep it to domains that can act on the answer. A domain
 * with no MX receives no mail and has nothing to protect. A domain without
 * DNSSEC cannot publish a TLSA record anyone can trust, and telling it to
 * publish one is advice with a prerequisite it does not have; checkDNSSEC
 * already reports that prerequisite on its own.
 *
 * Only mail exchangers inside the domain's own zone are judged. A TLSA record
 * lives under the MX host's name, so for mail hosted by Google or Microsoft it
 * belongs in google.com's or outlook.com's zone, and "publish a TLSA record
 * under aspmx.l.google.com" is not something the domain's owner can do.
 * Whether a hosted provider offers DANE is the provider's decision. A domain
 * whose mail is entirely hosted elsewhere gets nothing from this check.
 */
export async function checkTLSARecord(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  let exchanges: string[];
  try {
    const records = await withDeadline(resolveMxOnce(domain), 4000);
    exchanges = records
      // RFC 7505 null MX ("."): the domain has declared it accepts no mail.
      .map((r) => r.exchange.replace(/[.]$/, "").trim())
      .filter((e) => e.length > 0)
      .filter(
        (e) =>
          extractRootDomain(e.toLowerCase()) ===
          extractRootDomain(domain.toLowerCase()),
      )
      // Bound the work: a domain with a dozen MX hosts does not need a dozen
      // more DoH round trips to answer a question about all of them.
      .slice(0, 4);
  } catch {
    return [];
  }
  if (exchanges.length === 0) return [];

  // DANE without DNSSEC is unverifiable, so "publish a TLSA record" is not
  // yet the right next step for an unsigned zone.
  const signed = await dohHasAnswer(domain, "DNSKEY");
  if (signed === null || !signed) return [];

  const results = await Promise.all(
    exchanges.map((mx) => dohHasAnswer(`_25._tcp.${mx}`, "TLSA")),
  );
  // Any inconclusive lookup and the check says nothing: a resolver that did
  // not answer is not evidence that a record is absent.
  if (results.some((r) => r === null)) return [];
  if (results.some((r) => r === true)) return [];

  const checked = exchanges.map((mx) => `_25._tcp.${mx}`).join(", ");
  return [
    makeVuln(
      url,
      A.tlsaDaneRecordMissing,
      `${domain} is DNSSEC-signed and accepts mail, but none of its mail exchangers publish a TLSA record, so sending servers cannot verify the certificate they are handed over SMTP.`,
      `Google and Cloudflare DoH both returned an empty Answer section for a TLSA query against ${checked}.`,
      "A sending mail server that cannot verify the receiving server's certificate has no way to tell a real MX from an attacker who has redirected the connection, and SMTP opportunistic TLS falls back to plaintext rather than failing, so a downgrade is silent on both ends.",
      "DANE binds a certificate or public key to a DNS name through a DNSSEC-signed TLSA record, letting a sending MTA verify the receiving MTA independently of the CA ecosystem. Unlike on the web, where no browser implements it, DANE for SMTP is checked by a large share of sending infrastructure and is what MTA-STS's stricter cousin looks like when the zone is signed.",
      [
        `Publish a TLSA record under each mail exchanger: ${checked}.`,
        "Use DANE-EE (3 1 1) against the server's own key so certificate renewal does not break delivery, or automate republishing alongside renewal.",
        `Verify: dig +short TLSA _25._tcp.${exchanges[0]}`,
      ],
      [],
      60,
    ),
  ];
}

// ── Dangling CNAME Detection ─────────────────────────────────────────────────

const TAKEOVER_PLATFORMS: Array<[RegExp, string]> = [
  [/\.github\.io$/i, "GitHub Pages"],
  [/\.herokuapp\.com$/i, "Heroku"],
  [/\.netlify\.app$/i, "Netlify"],
  [/\.vercel\.app$/i, "Vercel"],
  [/\.s3\.amazonaws\.com$/i, "AWS S3"],
  [/\.cloudfront\.net$/i, "AWS CloudFront"],
  [/\.azurewebsites\.net$/i, "Azure Web Apps"],
  [/\.azureedge\.net$/i, "Azure CDN/Front Door"],
  [/\.blob\.core\.windows\.net$/i, "Azure Blob Storage"],
  [/\.shopify\.com$/i, "Shopify"],
  [/\.fastly\.net$/i, "Fastly"],
  [/\.squarespace\.com$/i, "Squarespace"],
  [/\.wix\.com$/i, "Wix"],
  [/\.webflow\.io$/i, "Webflow"],
  [/\.surge\.sh$/i, "Surge.sh"],
  [/\.ghost\.io$/i, "Ghost"],
  [/\.readme\.io$/i, "ReadMe"],
  [/\.cargo\.site$/i, "Cargo"],
  [/\.strikingly\.com$/i, "Strikingly"],
  [/\.zendesk\.com$/i, "Zendesk"],
  [/\.helpscout\.net$/i, "HelpScout"],
  [/\.custhelp\.com$/i, "Intercom"],
  [/\.intercom\.io$/i, "Intercom"],
  [/\.drift\.com$/i, "Drift"],
  [/\.statuspage\.io$/i, "statuspage.io"],
  [/\.pingdom\.com$/i, "Pingdom"],
  [/\.pantheonsite\.io$/i, "Pantheon"],
  [/\.acquia-sites\.com$/i, "Acquia"],
  [/\.wpengine\.com$/i, "WP Engine"],
];

/**
 * A CNAME whose target has no address.
 *
 * Two outcomes, and they are not the same claim. NXDOMAIN means the target
 * name does not exist at all; on a platform that hands out names on those
 * suffixes, that is the shape of a claimable subdomain, but nothing here
 * tries to claim it, so the finding says "potential" and its confidence says
 * the same. A target that exists with no address records is stale DNS, not a
 * name someone else can register.
 *
 * This used to treat SERVFAIL as dangling, which is what an unreachable or
 * DNSSEC-broken nameserver returns for a perfectly live target, and checked
 * only A records, so a target reachable over IPv6 alone was reported as
 * resolving to nothing. Every outcome also said NXDOMAIN in its evidence.
 */
export async function checkDanglingCNAME(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    let cnames: string[];
    try {
      cnames = await withDeadline(
        resolveCnameOnce(domain),
        DNS_LOOKUP_TIMEOUT_MS,
      );
    } catch {
      return []; // No CNAME record — not applicable
    }
    if (!cnames.length) return [];
    const cnameTarget = cnames[0];

    try {
      await withDeadline(dns.resolve4(cnameTarget), DNS_LOOKUP_TIMEOUT_MS);
      return []; // CNAME target resolves — not dangling
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      if (code !== "ENOTFOUND" && code !== "ENODATA") return [];
      if (code === "ENODATA") {
        try {
          const v6 = await withDeadline(
            dns.resolve6(cnameTarget),
            DNS_LOOKUP_TIMEOUT_MS,
          );
          if (v6.length > 0) return [];
        } catch (err6: unknown) {
          const code6 = (err6 as NodeJS.ErrnoException).code ?? "";
          if (code6 !== "ENODATA" && code6 !== "ENOTFOUND") return [];
        }
      }
      const nxdomain = code === "ENOTFOUND";

      const platform = nxdomain
        ? TAKEOVER_PLATFORMS.find(([re]) => re.test(cnameTarget))
        : undefined;
      if (platform) {
        return [
          makeVuln(
            url,
            A.potentialSubdomainTakeoverViaDanglingCname,
            `${domain} has a CNAME record pointing to ${cnameTarget} (${platform[1]}), which does not resolve. An attacker may be able to claim this target and serve content on your subdomain.`,
            `${domain} CNAME → ${cnameTarget}, which does not exist (NXDOMAIN). Platform: ${platform[1]}. Whether the name can be claimed on that platform was not tested.`,
            "An attacker who claims the dangling target can serve arbitrary content under your domain, enabling phishing, session cookie theft, and CSP bypass.",
            "Dangling CNAME subdomain takeover occurs when a DNS CNAME points to an external service that is no longer claimed.",
            [
              `Remove the CNAME record for ${domain} if the service is no longer in use.`,
              `If the service should still be active, reclaim the ${platform[1]} resource and verify it resolves correctly.`,
              "Audit all DNS CNAME records periodically and remove stale entries.",
            ],
            [],
            80,
          ),
        ];
      }
      return [
        makeVuln(
          url,
          A.danglingCnameRecord,
          `${domain} has a CNAME record pointing to ${cnameTarget}, which does not resolve to any IP address.`,
          nxdomain
            ? `${domain} CNAME → ${cnameTarget}, which does not exist (NXDOMAIN).`
            : `${domain} CNAME → ${cnameTarget}, which exists but has no A or AAAA records.`,
          "A dangling CNAME may allow subdomain takeover if the target can be registered by a third party.",
          "CNAME records that point to non-existent hostnames indicate stale DNS configuration.",
          [
            `Remove or update the CNAME record for ${domain}.`,
            "Verify all DNS CNAME targets resolve correctly.",
            "Audit DNS records quarterly and remove any pointing to decommissioned services.",
          ],
          [],
          90,
        ),
      ];
    }
  } catch {
    return [];
  }
}

// ── AXFR (Zone Transfer) Probing ────────────────────────────────────────────

function buildAxfrQuery(domain: string): Buffer {
  const parts: Buffer[] = [];
  for (const label of domain.split(".").filter(Boolean)) {
    const buf = Buffer.from(label, "ascii");
    parts.push(Buffer.from([buf.length]), buf);
  }
  parts.push(Buffer.from([0]));
  const qname = Buffer.concat(parts);

  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x1234, 0); // ID
  header.writeUInt16BE(1, 4); // QDCOUNT
  const question = Buffer.concat([
    qname,
    Buffer.from([0x00, 0xfc]), // QTYPE 252 = AXFR
    Buffer.from([0x00, 0x01]), // QCLASS IN
  ]);
  const message = Buffer.concat([header, question]);
  const prefix = Buffer.alloc(2);
  prefix.writeUInt16BE(message.length, 0); // TCP DNS messages are length-prefixed
  return Buffer.concat([prefix, message]);
}

/**
 * Opens a raw TCP connection to a nameserver and sends an AXFR query.
 * A real zone transfer starts with the zone's SOA record and contains
 * every record in the zone, so a properly-restricted server refusing the
 * transfer answers with ANCOUNT 0 or 1 (just a bare SOA/refusal, no
 * transfer); an open one answers with ANCOUNT >= 2. Confirmed against
 * zonetransfer.me (a nameserver that intentionally allows AXFR, ANCOUNT
 * 52) and a properly-secured nameserver (ANCOUNT 0) during development.
 */
function probeAxfr(
  domain: string,
  nsIp: string,
): Promise<{ open: boolean; recordCount: number }> {
  return new Promise((resolve) => {
    let settled = false;
    const socket = createConnection({
      host: nsIp,
      port: 53,
      timeout: 5000,
    });
    let data = Buffer.alloc(0);
    const finish = (result: { open: boolean; recordCount: number }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.on("connect", () => socket.write(buildAxfrQuery(domain)));
    socket.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      data = Buffer.concat([data, buf]);
      if (data.length >= 14) {
        const ancount = data.readUInt16BE(8);
        finish({ open: ancount >= 2, recordCount: ancount });
      }
    });
    socket.on("timeout", () => finish({ open: false, recordCount: 0 }));
    socket.on("error", () => finish({ open: false, recordCount: 0 }));
    socket.on("close", () => finish({ open: false, recordCount: 0 }));
  });
}

// Exported for tests/lib/scanner/zone-transfer.test.ts: the NS addresses come
// from the scanned domain's own records, and CodeQL does not treat
// net.createConnection as a request-forgery sink, so the test is the only
// thing that notices if the private-address skip below goes missing.
export async function checkZoneTransfer(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  let nsHosts: string[];
  try {
    nsHosts = await withDeadline(resolveNsOnce(domain), DNS_LOOKUP_TIMEOUT_MS);
  } catch {
    return [];
  }

  for (const ns of nsHosts.slice(0, 4)) {
    let ip: string | undefined;
    try {
      const addrs = await withDeadline(dns.resolve4(ns), DNS_LOOKUP_TIMEOUT_MS);
      ip = addrs[0];
    } catch {
      continue;
    }
    // A malicious NS record could point at internal infrastructure
    // (DNS rebinding); refuse to open a raw socket to a private target.
    if (!ip || isPrivateIP(ip)) continue;

    const result = await probeAxfr(domain, ip);
    if (result.open) {
      return [
        makeVuln(
          url,
          A.dnsZoneTransferAxfrAllowedFromPublicIps,
          `The authoritative nameserver ${ns} (${ip}) completed a full AXFR zone transfer for ${domain} to an unauthenticated client, returning ${result.recordCount} records.`,
          `AXFR query to ${ns} (${ip}) for ${domain} returned ${result.recordCount} resource records instead of being refused.`,
          "Anyone who can reach this nameserver can download the entire DNS zone, exposing every hostname, IP address, and subdomain in the zone, including internal services or staging environments not meant to be public.",
          "AXFR (RFC 5936) transfers a full zone from primary to secondary nameservers. Without an allow-transfer ACL restricting it to known secondary IPs, any client can request and receive the complete zone.",
          [
            `Restrict AXFR on ${ns} to your known secondary nameserver IPs only.`,
            "Most DNS providers and software (BIND allow-transfer, PowerDNS, managed DNS providers) support this natively.",
            `Verify with: dig AXFR ${domain} @${ns} (should return REFUSED or a connection error)`,
          ],
          [],
          92,
        ),
      ];
    }
  }
  return [];
}

// ── DNS Security (orchestrator: runs all sub-checks in parallel) ───────────

/**
 * Enters the per-scan DNS memo (lib/scanner/dns-memo.ts) for the duration of
 * this one fan-out, so the 28 sub-checks below, checks/dns.ts's three, and
 * the full record-set fetch at the end all share one resolution per record
 * instead of each asking for it again. A fresh map per call: nothing is
 * cached between scans. ref: AUDIT-012#perf-09
 *
 * `domain` is the scanned host and drives the checks that are about the host
 * itself (resolution, dangling CNAME, DNSSEC, CAA, NS, SOA). `mailDomain` is
 * the registrable domain, which is the name that actually publishes SPF,
 * DKIM, DMARC, MX and the zone wildcard; it defaults to `domain` so a caller
 * that already has the apex does not have to say so twice.
 */
export function checkDNSSecurity(
  domain: string,
  url: string,
  mailDomain: string = domain,
): Promise<Vulnerability[]> {
  return withDnsMemo(() => runDNSSecurityChecks(domain, url, mailDomain));
}

async function runDNSSecurityChecks(
  domain: string,
  url: string,
  mailDomain: string,
): Promise<Vulnerability[]> {
  // Run SPF first (its result gates the MX check)
  const [
    spfResult,
    dmarcResult,
    dkimResult,
    dnssecResult,
    caaResult,
    nsResult,
    mtaStsResult,
    tlsRptResult,
    mtaStsPolicyResult,
    cnameResult,
    spfChainResult,
    soaResult,
    dnsResolutionResult,
    dsResult,
    dnskeyResult,
    tlsaResult,
    backupMxResult,
    mxCnameResult,
    danglingMxResult,
    zoneTransferResult,
    caaPermissiveResult,
    soaSerialStaleResult,
    dmarcSubdomainResult,
    bimiResult,
    dkimWeakKeyResult,
    nsProviderConcentrationResult,
    wildcardDnsResult,
    nullMxRecommendedResult,
  ] = await Promise.allSettled([
    checkSPF(mailDomain, url),
    checkDMARC(mailDomain, url),
    checkDKIM(mailDomain, url),
    checkDNSSEC(domain, url),
    checkCAA(domain, url),
    checkNSCount(domain, url),
    checkMTASTS(mailDomain, url),
    checkTLSRPT(mailDomain, url),
    checkMTASTSPolicyFile(mailDomain, url),
    checkDanglingCNAME(domain, url),
    checkSPFChain(mailDomain, url),
    checkSOARefresh(domain, url),
    checkDNSResolution(domain, url),
    checkDSRecord(domain, url),
    checkDNSKEYRecord(domain, url),
    checkTLSARecord(mailDomain, url),
    checkBackupMX(mailDomain, url),
    checkMXHostnameCname(mailDomain, url),
    checkDanglingMX(mailDomain, url),
    checkZoneTransfer(domain, url),
    checkCAAPermissive(domain, url),
    checkSOASerialStale(domain, url),
    checkDMARCSubdomainPolicy(mailDomain, url),
    checkBIMI(mailDomain, url),
    checkDKIMWeakKey(mailDomain, url),
    checkNsProviderConcentration(domain, url),
    checkWildcardDns(mailDomain, url),
    // Takes the host: it only speaks for an apex, and decides that itself.
    checkNullMxRecommended(domain, url),
  ]);

  // Both reads are already resolved by the sub-checks above and come back
  // from the per-scan memo, so judging the mail posture costs no lookups.
  const spf = await readSpf(mailDomain);
  const posture = mailPostureOf(await readMxState(mailDomain), spf);
  const isNullMx = posture === "null-mx";
  // "none" and "null-mx" domains neither send nor receive mail. "unknown" is
  // treated as live: a lookup that did not answer must not hide findings.
  const mailIsLive = posture === "active" || posture === "unknown";

  const findings: Vulnerability[] = [];

  // "Missing SPF Record" only applies to a domain that actually sends
  // mail -- a null-MX domain has explicitly declared (RFC 7505) that it
  // never will, the same reasoning the DKIM/MTA-STS/TLS-RPT/BIMI group
  // below is already gated on. Any OTHER SPF finding (weak +all,
  // soft-fail ~all, deprecated ptr:) only fires when a record already
  // exists, meaning SPF is genuinely in use regardless of the MX
  // declaration, so those still apply unconditionally.
  if (spfResult.status === "fulfilled") {
    const spfFindings = isNullMx
      ? spfResult.value.filter((v) => v.title !== "Missing SPF Record")
      : spfResult.value;
    findings.push(...spfFindings);
  }

  for (const r of [
    dmarcResult,
    dnssecResult,
    caaResult,
    nsResult,
    cnameResult,
    spfChainResult,
    soaResult,
    dnsResolutionResult,
    dsResult,
    dnskeyResult,
    zoneTransferResult,
    caaPermissiveResult,
    soaSerialStaleResult,
    dmarcSubdomainResult,
    nsProviderConcentrationResult,
    wildcardDnsResult,
    nullMxRecommendedResult,
  ]) {
    if (r.status === "fulfilled") findings.push(...r.value);
  }
  // Skip when the domain has no mail flow: these all protect one (DKIM
  // signs outbound, MTA-STS/TLS-RPT secure inbound SMTP TLS, BIMI is a
  // sender-branding feature, backup MX/CNAME hygiene protects inbound
  // delivery). A null-MX domain has opted out of mail on purpose; a "none"
  // domain (no real MX, SPF absent or a bare -all) never had any. Missing
  // SPF and Missing DMARC stay above: a domain that sends nothing should
  // still say so.
  if (mailIsLive) {
    for (const r of [
      dkimResult,
      mtaStsResult,
      tlsRptResult,
      mtaStsPolicyResult,
      backupMxResult,
      mxCnameResult,
      danglingMxResult,
      tlsaResult,
      bimiResult,
      dkimWeakKeyResult,
    ]) {
      if (r.status === "fulfilled") findings.push(...r.value);
    }
  }

  // MX check is gated on what the SPF record says (avoid flagging non-email
  // domains). A present-but-imperfect SPF (~all soft-fail, +all, ptr:) still
  // means the domain is configured for mail, so a missing MX on it is a real
  // finding. An absent SPF, one that could not be read, or a bare -all is not
  // that signal. The gate used to be "no Missing SPF finding", which was also
  // true when the TXT lookup failed or the name had no TXT records at all.
  const mxResult = await checkMX(mailDomain, url, spf);
  findings.push(...mxResult);

  // Capture the full structured DNS record set for the "fetch full DNS" panel.
  // This is additive structured data, not findings: it is recorded via a
  // per-host side channel (lib/scanner/dns-records.ts) that execute-scan.ts /
  // execute-crawl-scan.ts read back into result_meta, exactly like the SSL
  // grade. Run last, after the finding sub-checks above, so it can never
  // reorder or alter the DNS findings this function returns; its own resolver
  // failures are swallowed and an all-empty result (raw IP, unreachable)
  // records nothing, leaving result_meta.dnsRecords absent so the panel
  // renders nothing rather than an empty shell.
  try {
    const records = await resolveDnsRecords(domain);
    if (hasAnyDnsRecords(records)) recordDnsRecords(domain, records);
  } catch {
    /* structured DNS capture never affects findings */
  }

  return findings;
}

// ── TLS Certificate Checks ───────────────────────────────────────────────────

export async function checkTLSCert(
  hostname: string,
  url: string,
  port: number = 443,
  emitCategory: Category = "ssl",
): Promise<Vulnerability[]> {
  // The same handshake the tls-category checks read (see tls-handshake.ts,
  // which also carries the SSRF pinning).
  const hs = await readTlsHandshake(hostname, url, port);
  if (!hs) return [];
  const findings: Vulnerability[] = [];
  try {
    const cert = hs.cert;
    const authorized = hs.authorized;
    const protocol = hs.protocol;
    // Hoisted out of the `if (!authorized)` block below so the SSL
    // letter grade computed at the end of this callback can classify
    // the trust failure without re-deriving it.
    const authError = hs.authorizationError;
    const authCode = String(
      (authError as NodeJS.ErrnoException | null)?.code ??
        authError?.message ??
        "",
    );
    // Collected as the findings below run, then handed to the SSL
    // grade at the end. Kept separate from the findings themselves so
    // grading never alters what gets reported.
    let gradeChainHasExpiredCert = false;
    let gradeDaysUntilExpiry: number | undefined;

    if (!authorized) {
      if (authCode === "CERT_HAS_EXPIRED") {
        const expiredOn = cert?.valid_to ?? "unknown";
        const daysAgo = cert?.valid_to
          ? Math.floor(
              (Date.now() - new Date(cert.valid_to).getTime()) /
                (1000 * 60 * 60 * 24),
            )
          : null;
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.expiredTlsCertificate, {
              category: emitCategory,
            }),
            "The TLS certificate has expired.",
            `Certificate expired on ${expiredOn}${daysAgo !== null ? ` (${daysAgo} days ago)` : ""}.${cert?.subject?.CN ? ` Subject: ${cert.subject.CN}.` : ""}`,
            "Browsers will block access with a full-page security warning.",
            "An expired certificate means the server's identity can no longer be verified.",
            [
              "Renew the certificate immediately.",
              "Set up automatic renewal with Let's Encrypt / certbot.",
            ],
            [],
            94,
          ),
        );
      } else if (
        authCode === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
        authCode === "SELF_SIGNED_CERT_IN_CHAIN"
      ) {
        const issuerCN = cert?.issuer?.CN ?? "";
        const subjectCN = cert?.subject?.CN ?? "";
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.selfSignedTlsCertificate, {
              category: emitCategory,
            }),
            "The server uses a self-signed TLS certificate that is not trusted by browsers.",
            `Certificate not issued by a trusted CA. Subject: ${subjectCN || "(unknown)"}. Issuer: ${issuerCN || "(self)"}.`,
            "Browsers will show security warnings, making users vulnerable to real MITM attacks.",
            "Self-signed certificates are not issued by a trusted CA. While they encrypt traffic, they don't verify the server's identity.",
            [
              "Obtain a certificate from a trusted CA (Let's Encrypt is free).",
              "Use automated cert management (certbot, Caddy, or your hosting provider).",
            ],
            [],
            94,
          ),
        );
      } else if (authCode === "UNABLE_TO_VERIFY_LEAF_SIGNATURE") {
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.incompleteTlsCertificateChain, {
              category: emitCategory,
            }),
            "The TLS certificate chain is incomplete. Intermediate certificates may be missing.",
            `Certificate authorization error: ${authCode}. The leaf certificate could not be chained to a trusted root.`,
            "Some clients may not trust this certificate because the full chain to a root CA cannot be verified.",
            "TLS certificates form a chain of trust. If intermediates are missing, some clients can't verify the chain.",
            [
              "Ensure your server sends the full certificate chain (leaf + intermediates).",
              "Use SSL Labs (ssllabs.com/ssltest) to verify your chain.",
            ],
            [],
            94,
          ),
        );
      } else if (authCode === "ERR_TLS_CERT_ALTNAME_INVALID") {
        // The certificate is valid, just not for this name. The SSL
        // grade already capped itself to F for exactly this code
        // (see hostnameMismatch below), and nothing told the user
        // why: a wrong-domain certificate, the most common cause
        // being a shared IP or load balancer serving the default
        // site's certificate, produced a failing grade and an empty
        // finding list.
        const sans = String(
          (cert as { subjectaltname?: string } | undefined)?.subjectaltname ??
            "",
        )
          .split(",")
          .map((n) => n.trim().replace(/^DNS:/, ""))
          .filter(Boolean)
          .slice(0, 5);
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.tlsCertificateHostnameMismatch, {
              category: emitCategory,
            }),
            `The TLS certificate is not valid for ${hostname}.`,
            `Certificate names: ${sans.length > 0 ? sans.join(", ") : cert?.subject?.CN || "(none listed)"}. Requested host: ${hostname}.`,
            "Browsers refuse the connection with a full-page warning, and a user who clicks through gets no assurance they reached this site rather than an interceptor.",
            "A certificate proves identity only for the names it lists. Serving one issued for another name is, to a client, indistinguishable from a man-in-the-middle presenting its own certificate.",
            [
              "Issue a certificate that lists this hostname in its Subject Alternative Names.",
              "If several sites share an IP or load balancer, confirm SNI is configured so each name gets its own certificate.",
              "Check whether the hostname is still meant to be served here at all; a stale DNS record pointing at shared hosting produces exactly this.",
            ],
            [],
            94,
          ),
        );
      } else {
        // Everything else that failed verification: a private or
        // enterprise CA, a revoked or not-yet-valid certificate, an
        // unknown issuer. Reported rather than dropped, with the
        // verifier's own code, which is the most precise statement
        // of the problem available.
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.untrustedTlsCertificate, {
              category: emitCategory,
            }),
            "The TLS certificate could not be verified against a trusted certificate authority.",
            `Certificate verification failed: ${authCode || "unknown reason"}.${cert?.issuer?.CN ? ` Issuer: ${cert.issuer.CN}.` : ""}`,
            "Browsers and API clients that verify certificates will refuse the connection or warn the user.",
            "A certificate is only trusted when it chains to a root the client already trusts, is within its validity period and has not been revoked. This one failed at least one of those.",
            [
              "Use a certificate from a publicly trusted CA for anything served to the public internet.",
              "Check the certificate's validity dates and the full chain the server sends.",
              "Inspect the exact verification error with: openssl s_client -connect host:443 -servername host",
            ],
            [],
            90,
          ),
        );
      }
    }

    // Certificate expiry checks (only for validly-authorized certs;
    // already reported above for CERT_HAS_EXPIRED)
    if (authorized && cert && cert.valid_to) {
      const expiryDate = new Date(cert.valid_to);
      const daysUntilExpiry = Math.floor(
        (expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24),
      );
      gradeDaysUntilExpiry = daysUntilExpiry;

      if (daysUntilExpiry <= 14) {
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.tlsCertificateExpiringSoon, {
              category: emitCategory,
            }),
            "The TLS certificate will expire within 14 days.",
            `Certificate expires on ${cert.valid_to} (${daysUntilExpiry} days remaining).${cert.subject?.CN ? ` Subject: ${cert.subject.CN}.` : ""}`,
            "If the certificate expires, browsers will show security warnings and block access.",
            "TLS certificates have a finite validity period. Renewing before expiry prevents downtime.",
            [
              "Renew the certificate before it expires.",
              "Enable auto-renewal if available.",
            ],
            [],
            94,
          ),
        );
      } else if (daysUntilExpiry <= 30) {
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.tlsCertificateExpiringWithin30Days, {
              category: emitCategory,
            }),
            "The TLS certificate will expire within 30 days.",
            `Certificate expires on ${cert.valid_to} (${daysUntilExpiry} days remaining).`,
            "Plan to renew soon to avoid any disruption.",
            "Most CAs recommend renewing at least 30 days before expiry.",
            [
              "Schedule certificate renewal.",
              "Consider automating renewals with Let's Encrypt.",
            ],
            [],
            94,
          ),
        );
      }
    }

    // Subject Alternative Name presence — RFC 2818 deprecated CN-based
    // hostname verification in favor of SAN, so a legacy CN-only cert
    // fails modern verifiers regardless of chain trust.
    if (cert && cert.subject && !cert.subjectaltname) {
      findings.push(
        makeVuln(
          url,
          asyncCheckVariant(A.subjectAlternativeNameSanMissing, {
            category: emitCategory,
          }),
          "The TLS certificate does not include a Subject Alternative Name (SAN) extension.",
          `Certificate for ${cert.subject?.CN ?? "(unknown)"} has no subjectAltName extension. Modern clients ignore the legacy CN field for hostname verification.`,
          "Certificates without SAN are treated as untrusted by current browsers and TLS libraries, breaking HTTPS for end users.",
          "RFC 2818 deprecated Common Name (CN) for hostname verification in favor of the SAN extension.",
          [
            "Reissue the certificate with all required hostnames in the SAN extension.",
            "Use certbot or acme.sh with -d flags to ensure SAN is populated.",
          ],
          [],
          92,
        ),
      );
    }

    // Expired intermediate/root in the chain — a still-valid leaf
    // behind an expired intermediate fails strict chain validation
    // even though the leaf's own expiry check above passes. Depth is
    // capped and a self-reference (root's issuerCertificate points to
    // itself) ends the walk so a malformed chain can't loop forever.
    if (cert) {
      let current = cert.issuerCertificate;
      let depth = 0;
      while (current && current.valid_to && depth < 6) {
        if (new Date(current.valid_to).getTime() < Date.now()) {
          gradeChainHasExpiredCert = true;
          findings.push(
            makeVuln(
              url,
              asyncCheckVariant(A.expiredCertificateInCaChain, {
                category: emitCategory,
              }),
              "An intermediate or root certificate in the TLS chain has expired.",
              `Chain certificate "${current.subject?.CN ?? "(unknown)"}" expired on ${current.valid_to}.`,
              "Strict TLS clients reject the entire chain when any certificate in it, leaf, intermediate, or root, is expired, even if the leaf itself is still valid.",
              "Chain validation requires every certificate from leaf to trust anchor to be within its validity period.",
              [
                "Update the certificate bundle on your server to include the renewed intermediate CA certificate.",
                "Verify the full chain: openssl verify -CAfile ca-bundle.pem server.crt",
              ],
              [],
              92,
            ),
          );
          break;
        }
        if (current.issuerCertificate === current) break;
        current = current.issuerCertificate;
        depth++;
      }
    }

    // RSA key size check — cert.bits is the public key size in bits,
    // but that means something different for an EC key: a 256-bit
    // ECDSA P-256 key (Cloudflare's own default, among many others)
    // is not a weak RSA key, it is the modern, secure choice
    // (~equivalent to RSA 3072). Node only populates asn1Curve /
    // nistCurve on the peer certificate for EC keys, so use that to
    // tell the two apart rather than assuming every certificate is
    // RSA and flagging every EC cert as critically weak.
    if (cert && typeof (cert as { bits?: number }).bits === "number") {
      const certWithCurve = cert as {
        bits: number;
        asn1Curve?: string;
        nistCurve?: string;
      };
      const bits = certWithCurve.bits;
      const isEcKey = Boolean(
        certWithCurve.asn1Curve || certWithCurve.nistCurve,
      );
      if (!isEcKey && bits < 2048) {
        // Two different problems, the same split the DKIM key check
        // makes. Below 1024 bits the key is within reach of published
        // factoring work (RSA-829 was factored in 2020), so anyone
        // who records the traffic can impersonate the site. From 1024
        // to 2047 it is deprecated rather than broken: no public CA
        // has issued one since 2014, so it is also a sign the
        // certificate is self-managed or long out of date. Both used
        // to be "high" with text saying either was "practically
        // factorable", which is only true of the first.
        const brokenKey = bits < 1024;
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.weakTlsCertificateKeySize, {
              category: emitCategory,
              ...(brokenKey ? { severity: "critical" as const } : {}),
            }),
            `TLS certificate uses a ${bits}-bit RSA key, below the 2048-bit minimum recommended by NIST.`,
            `Certificate public key size: ${bits} bits.`,
            brokenKey
              ? "RSA keys this small are within reach of published factoring work. Whoever factors it can impersonate the site and decrypt any recorded session that did not use forward secrecy."
              : "RSA keys below 2048 bits are deprecated and no longer issued by public certificate authorities. They are not known to be factored at this size, but their margin is gone, and the rest of the certificate's setup deserves a look.",
            "NIST SP 800-131A requires RSA keys of at least 2048 bits. Keys below this are considered weak by browsers and CAs.",
            [
              "Reissue the certificate with RSA 2048 or 3072 bits.",
              "Consider switching to ECDSA P-256 (equivalent security to RSA 3072, smaller key).",
            ],
            [
              {
                label: "Generate RSA 3072 CSR",
                language: "bash",
                code: "openssl req -newkey rsa:3072 -keyout server.key -out server.csr -nodes",
              },
            ],
            94,
          ),
        );
      } else if (
        isEcKey &&
        certWithCurve.nistCurve &&
        !["P-256", "P-384", "P-521"].includes(certWithCurve.nistCurve)
      ) {
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.ecdsaKeySizeBelowP256, {
              category: emitCategory,
            }),
            `TLS certificate uses ECDSA curve ${certWithCurve.nistCurve}, below the P-256 minimum recommended by NIST.`,
            `Certificate curve: ${certWithCurve.nistCurve}.`,
            "Smaller ECDSA curves provide weaker cryptographic guarantees than modern recommendations require.",
            "NIST recommends P-256 (secp256r1) as the minimum ECDSA curve for new certificates.",
            ["Reissue the certificate using ECDSA P-256 or P-384."],
            [],
            88,
          ),
        );
      }
    }

    if (protocol) {
      const weakProtocols = ["TLSv1", "TLSv1.1", "SSLv3"];
      if (weakProtocols.includes(protocol)) {
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.weakTlsProtocolVersion, {
              category: emitCategory,
            }),
            `The server negotiated ${protocol}, which is considered insecure.`,
            `Negotiated protocol: ${protocol}. TLS 1.0 and 1.1 are deprecated by RFC 8996.`,
            "Older TLS versions have known vulnerabilities (POODLE, BEAST, etc.).",
            "TLS 1.0 and 1.1 are deprecated. Only TLS 1.2 and 1.3 should be supported.",
            [
              "Disable TLS 1.0 and TLS 1.1.",
              "Ensure TLS 1.2 and TLS 1.3 are enabled.",
            ],
            [
              {
                label: "Nginx",
                language: "nginx",
                code: "ssl_protocols TLSv1.2 TLSv1.3;\nssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256;",
              },
            ],
            94,
          ),
        );
      } else if (protocol === "TLSv1.2") {
        // Server negotiated TLS 1.2 even though our client supports 1.3,
        // indicating the server does not support TLS 1.3.
        findings.push(
          makeVuln(
            url,
            asyncCheckVariant(A.tls13NotSupported, {
              category: emitCategory,
            }),
            "The server negotiated TLS 1.2 instead of TLS 1.3, suggesting TLS 1.3 is not enabled.",
            `Negotiated protocol: ${protocol}. TLS 1.3 offers improved performance (0-RTT) and stronger security guarantees.`,
            "TLS 1.2 is secure but lacks TLS 1.3 features: stronger key exchange, fewer round trips, and removal of legacy cipher suites.",
            "TLS 1.3 eliminates weak cipher suites, reduces handshake latency, and provides forward secrecy for all connections.",
            [
              "Enable TLS 1.3 on your server.",
              "TLS 1.2 can remain enabled alongside TLS 1.3 for backward compatibility.",
            ],
            [
              {
                label: "Nginx",
                language: "nginx",
                code: "ssl_protocols TLSv1.2 TLSv1.3;",
              },
            ],
            82,
          ),
        );
      }
    }

    // ── SSL/TLS letter grade ──────────────────────────────────────
    // Score this endpoint from the same handshake signals gathered
    // above (plus the negotiated cipher, captured here) and stash the
    // letter in a per-host side channel that execute-scan.ts /
    // execute-crawl-scan.ts read back into result_meta. Wrapped in its
    // own guard so a grading hiccup can never change the findings.
    try {
      const cipher = hs.cipher;
      const certForGrade = cert as {
        bits?: number;
        asn1Curve?: string;
        nistCurve?: string;
        subject?: unknown;
        subjectaltname?: string;
      } | null;
      const graded = computeSslGrade({
        reachedTls: true,
        protocol,
        authorized,
        certExpired: authCode === "CERT_HAS_EXPIRED",
        certSelfSigned:
          authCode === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
          authCode === "SELF_SIGNED_CERT_IN_CHAIN",
        hostnameMismatch: authCode === "ERR_TLS_CERT_ALTNAME_INVALID",
        incompleteChain: authCode === "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        chainHasExpiredCert: gradeChainHasExpiredCert,
        missingSan: Boolean(
          certForGrade && certForGrade.subject && !certForGrade.subjectaltname,
        ),
        keyBits:
          typeof certForGrade?.bits === "number"
            ? certForGrade.bits
            : undefined,
        isEcKey: Boolean(certForGrade?.asn1Curve || certForGrade?.nistCurve),
        nistCurve: certForGrade?.nistCurve,
        cipherName: cipher?.name,
        daysUntilExpiry: gradeDaysUntilExpiry,
      });
      if (graded) {
        recordSslGrade(hostname, graded.grade, certNotAfterIso(cert?.valid_to));
      }
    } catch {
      /* grade is best-effort and never affects findings */
    }
  } catch {
    /* cert inspection failed */
  }
  return findings;
}

// ── Live Fetch Checks (robots.txt, security.txt) ─────────────────────────────

const FETCH_OPTS = {
  signal: undefined as AbortSignal | undefined,
  // "error" prevents redirect-based SSRF: if a probe target redirects to a
  // private IP (e.g., 169.254.169.254), fetch throws rather than following.
  // The caller's try/catch (or Promise.allSettled) handles this gracefully.
  //
  // This blanket "error" also means ANY redirect — including a completely
  // benign apex-to-www redirect on the exact same site — makes the fetch
  // throw, which several callers below were treating as "not found". Checks
  // that only care about the final response body/status (robots.txt,
  // security.txt, the exposed-file probes) use fetchFollowingSameHostRedirect
  // below instead, which follows same-registered-domain redirects (apex <->
  // www) while still refusing to follow a redirect to a different host or a
  // private IP. Checks that need to inspect a raw 3xx response itself
  // (CORS/method probes, X-Forwarded-Host injection, GraphQL introspection)
  // still use FETCH_OPTS directly and keep this stricter "error" behavior.
  redirect: "error" as RequestRedirect,
  headers: {
    "User-Agent": SCANNER_UA,
    Accept: "text/plain, text/*;q=0.9, */*;q=0.8",
  },
};

/**
 * Result of DNS-resolving and validating a scan target's origin once.
 * `safe` mirrors SafetyCheckResult.safe; `resolvedIp`, when present, is the
 * public IP validateScanTarget resolved for the origin's hostname at that
 * moment.
 */
interface PinnedTarget {
  safe: boolean;
  resolvedIp?: string;
}

/**
 * DNS-resolve and validate `originOrUrl`'s hostname exactly the way
 * checkActiveCORS / checkActiveHttpMethods / checkXForwardedHostInjection
 * above already do (validateScanTarget, not just the syntactic
 * isPrivateHostname check), returning the resolved IP so callers can pin it
 * into every subsequent request to that origin instead of re-resolving DNS
 * per request. Call this once per check invocation — not once per probe —
 * so a check that fires many probes at the same origin (checkExposedFiles'
 * ~23 requests, checkGraphQLIntrospection's up to 4) pays for exactly one
 * DNS lookup, the same "resolve once, pin, reuse" contract
 * lib/scanner/safe-fetch.ts's safeFetch applies to its own single request.
 */
async function validateAndPinOrigin(
  originOrUrl: string,
): Promise<PinnedTarget> {
  const safety = await validateScanTarget(originOrUrl);
  return { safe: safety.safe, resolvedIp: safety.resolvedIp };
}

/**
 * Pin a request for `url` to `pinned`'s resolved address, through the same
 * dispatcher safeFetch uses: the socket opens to that address for http and
 * https alike, with the hostname kept in Host and SNI, so a DNS change
 * between validateAndPinOrigin and this fetch cannot matter and nothing
 * resolves the name a second time. The URL itself is never rewritten.
 */
function applyPinnedTarget(
  url: string,
  pinned: PinnedTarget,
  init: RequestInit,
): { url: string; init: RequestInit } {
  return {
    url,
    init: pinToResolvedIp(url, pinned.resolvedIp, init).init ?? init,
  };
}

/**
 * Fetch a URL, following a redirect only when it stays on the same
 * registrable host or hops between the apex and its `www.` subdomain (e.g.
 * walmart.com <-> www.walmart.com) — the pattern behind the false "Missing
 * security.txt" finding on walmart.com: the apex redirects every path to
 * www, and the real file only lives at www.walmart.com/.well-known/
 * security.txt. Raw fetch with FETCH_OPTS's redirect: "error" throws on
 * that 301, which the caller's try/catch turned into "not found".
 *
 * The caller supplies `pinned`, the result of a single validateAndPinOrigin
 * call for the starting URL's origin (not re-resolved here, so multiple
 * probes to the same origin share one DNS lookup). Every redirect hop is
 * re-validated with validateAndPinOrigin — the same DNS-resolving guard the
 * starting origin was checked with, not the syntactic-only isPrivateHostname
 * this loop used before — and re-pinned before the next fetch, since a
 * redirect target (same host or the apex/www counterpart) can have been
 * rebound to a private/internal IP since the previous hop was validated. Any
 * other cross-host redirect, or a hop that fails re-validation, is left
 * unfollowed — the caller sees that 3xx response and treats it as "not
 * found", the same as it would have before this helper existed. Bounded to
 * a handful of hops so a redirect loop can't hang the check.
 *
 * Deliberately local to this file rather than reusing lib/scanner/
 * safe-fetch.ts's `safeFetch`: that function is also used (and mock-counted
 * in tests) for the single per-scan page fetch, and checkExposedFiles alone
 * makes ~23 probe requests per scan, so routing every probe through it would
 * multiply call counts other tests assert on without changing what's
 * actually being verified here.
 */
async function fetchFollowingSameHostRedirect(
  url: string,
  init: RequestInit,
  pinned: PinnedTarget,
  maxHops = 3,
): Promise<Response> {
  let currentUrl = url;
  let currentPinned = pinned;

  for (let hop = 0; hop <= maxHops; hop++) {
    const { url: fetchUrl, init: fetchInit } = applyPinnedTarget(
      currentUrl,
      currentPinned,
      init,
    );
    const res = await fetch(fetchUrl, { ...fetchInit, redirect: "manual" });
    if (res.status < 300 || res.status >= 400) return res;

    const location = res.headers.get("location");
    if (!location || hop === maxHops) return res;

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, currentUrl);
    } catch {
      return res;
    }
    if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:")
      return res;

    const currentHostname = new URL(currentUrl).hostname.toLowerCase();
    const nextHostname = nextUrl.hostname.toLowerCase();
    const sameRegisteredHost =
      nextHostname === currentHostname ||
      nextHostname === `www.${currentHostname}` ||
      currentHostname === `www.${nextHostname}`;
    if (!sameRegisteredHost) return res;

    const nextPinned = await validateAndPinOrigin(nextUrl.href);
    if (!nextPinned.safe) return res;

    // This hop's body is never read; release its connection now.
    void res.body?.cancel().catch(() => {});
    currentUrl = nextUrl.href;
    currentPinned = nextPinned;
  }
  /* istanbul ignore next -- unreachable: the loop above always returns by
   * the time hop === maxHops. */
  throw new Error("unreachable: redirect loop exited without returning");
}

// ── Active Sensitive File Probing ─────────────────────────────────────────────

async function checkExposedFiles(
  origin: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
  } catch {
    return [];
  }

  // isPrivateHostname above is a syntactic check on the hostname string only.
  // validateAndPinOrigin additionally resolves DNS (once, here) and rejects a
  // hostname that looked public when the scan started but has since been
  // rebound to an internal or cloud-metadata IP. The result is reused
  // (pinned) for every one of the ~23 probes below instead of re-resolving
  // DNS per probe.
  const pinned = await validateAndPinOrigin(origin);
  if (!pinned.safe) return [];

  const envPattern =
    /(?:DATABASE_URL|SECRET|API_KEY|PASSWORD|TOKEN|PRIVATE_KEY|ACCESS_KEY|AUTH_)\s*=/i;

  /**
   * An .env file is not HTML.
   *
   * Every other probe in this table verifies a content signature that only
   * the real file has, which is what keeps them quiet against a single-page
   * app that answers 200 with its shell for any unknown path. The two .env
   * probes verified a word list that ordinary markup satisfies: a login page
   * whose form has name="password" and an input with API_KEY in a data
   * attribute is enough. On a catch-all SPA, which is most of them, that was
   * a critical finding reported against every path that does not exist.
   */
  const looksLikeEnvFile = (body: string, contentType: string): boolean =>
    !/text\/html/i.test(contentType) &&
    !/^\s*<(?:!doctype|html|\?xml)/i.test(body) &&
    envPattern.test(body);

  /**
   * A web.config is an XML document whose root element is <configuration>.
   *
   * The probe used to accept any 200 whose body merely contained
   * "<configuration>", "<system.web>" or "<connectionStrings>" somewhere,
   * which an HTML page documenting IIS satisfies, as does a catch-all that
   * echoes the request. Requiring the root element, after an optional BOM, XML
   * declaration and comments, and refusing an HTML content type, is what a
   * real file passes and a page about one does not.
   */
  const looksLikeWebConfig = (body: string, contentType: string): boolean => {
    if (/text\/html/i.test(contentType)) return false;
    // Walked by index rather than with one regex: a repeated lazy comment
    // group backtracks exponentially on a body of many "<!--" and "-->" pairs,
    // and the body is whatever the target chose to send.
    const skipSpace = (from: number): number => {
      let i = from;
      while (i < body.length && /[\s\uFEFF]/.test(body[i])) i++;
      return i;
    };
    let at = skipSpace(0);
    if (body.startsWith("<?xml", at)) {
      const close = body.indexOf("?>", at);
      if (close === -1) return false;
      at = skipSpace(close + 2);
    }
    while (body.startsWith("<!--", at)) {
      const close = body.indexOf("-->", at + 4);
      if (close === -1) return false;
      at = skipSpace(close + 3);
    }
    return /^<configuration[\s>]/i.test(body.slice(at, at + 15));
  };

  // A credential, a key, or at least one setting inside <appSettings>. The
  // bare element name is not enough: most files carry an empty one.
  const webConfigHoldsSecrets = (body: string): boolean =>
    /connectionString|password|machineKey|<appSettings\b[^>]*>\s*<add\b/i.test(
      body,
    );

  interface FileProbe {
    path: string;
    verify: (status: number, body: string, ct: string) => string | null;
    /** Per-hit severity for a probe whose exposure depends on what the file holds. */
    severityFor?: (body: string) => Severity;
    def: AsyncCheckDef;
    description: string;
    riskImpact: string;
    fixSteps: string[];
  }

  const probes: FileProbe[] = [
    {
      // The magic bytes, not the status code. A catch-all server answers 200
      // with its SPA shell for every path, which is what makes most .DS_Store
      // scanners useless: they report the shell as a finding on every site.
      path: "/.DS_Store",
      verify: (status, body) =>
        // The .DS_Store magic number: three zero bytes, 0x01, then Bud1.
        status === 200 && body.startsWith("\x00\x00\x00\x01Bud1")
          ? "Bud1 magic header present"
          : null,
      def: A.dsStoreExposed,
      description:
        "A .DS_Store file is publicly accessible. macOS writes one into every directory it displays, and it records the name of every file that was in that directory, including the ones that are not linked from anywhere.",
      riskImpact:
        "It is a directory listing for a server that has directory listing switched off. Backups, old versions, admin pages, staging copies and anything else somebody left in the deployed folder are named in it, which turns guessing at paths into reading them off a list.",
      fixSteps: [
        "Delete the file, and add .DS_Store to .gitignore so the next one is not committed.",
        "Block it at the web server: `location ~ /\\.DS_Store { deny all; return 404; }`.",
        "Look at what it named. A file it lists is a file that was deployed, whether or not anything links to it.",
      ],
    },
    {
      path: "/server-status",
      verify: (status, body) =>
        status === 200 &&
        /<title>Apache Status<\/title>|Apache Server Status for/i.test(body)
          ? body.slice(0, 300)
          : null,
      def: A.apacheServerStatusExposed,
      description:
        "Apache's mod_status page is publicly reachable, which publishes the requests the server is handling right now.",
      riskImpact:
        "The page lists in-flight request lines with their query strings, so any session token, reset token or API key that travels in a URL appears on it as those requests happen. It also gives up client IP addresses, every virtual host name the server answers for, and the server's uptime and load, which together map the deployment for anyone who reloads the page a few times.",
      fixSteps: [
        "Restrict the handler to localhost: `<Location /server-status> Require local </Location>`.",
        "Or remove mod_status entirely if nothing is scraping it.",
        "Check /server-info as well, which discloses the loaded module and configuration layout.",
      ],
    },
    {
      // "mcpServers" is the key the config format is defined around, so it
      // separates a real config from a .well-known service manifest that
      // happens to share the filename.
      path: "/.mcp.json",
      verify: (status, body) =>
        status === 200 && /"mcpServers"\s*:\s*\{/.test(body)
          ? body
              .slice(0, 400)
              .replace(
                /("(?:[A-Z_]*(?:TOKEN|KEY|SECRET|PASSWORD)[A-Z_]*)"\s*:\s*")[^"]*/gi,
                "$1[MASKED]",
              )
          : null,
      def: A.mcpConfigExposed,
      description:
        "An MCP server configuration file is publicly accessible. These declare the tools an AI agent may call, and they routinely carry the provider tokens for those tools inline in an env block.",
      riskImpact:
        "The tokens in one of these are usually not scoped to anything: a GitHub personal access token, a database URL, a cloud key, whatever the agent needed. They are also the class of secret nobody rotates, because the file was created by an editor rather than by a deployment. Beyond the credentials, the file names every internal service the team wired up, which is a map of the estate.",
      fixSteps: [
        "Remove the file from the deployed output, and add .mcp.json and .cursor/ to .gitignore.",
        "Treat every token in it as compromised and rotate it.",
        "Move tool credentials out of the config and into the environment, so the file can be committed without carrying secrets.",
      ],
    },
    {
      path: "/.git/config",
      verify: (status, body) => {
        if (status !== 200 || !/\[core\]/i.test(body)) return null;
        return body.slice(0, 400);
      },
      def: A.gitRepositoryConfigExposed,
      description:
        "The .git/config file is publicly accessible, exposing Git repository metadata, remote URLs (which may contain credentials), and branch names.",
      riskImpact:
        "Source code extraction possible by enumerating /.git/objects/. Credentials in remote URLs may be leaked.",
      fixSteps: [
        "Block access to /.git/ in your web server configuration.",
        "Nginx: `location ~ /\\.git { deny all; return 404; }`",
        "Apache: `RedirectMatch 404 /\\.git`",
        "Never deploy .git directories to production web roots.",
      ],
    },
    {
      path: "/.git/HEAD",
      verify: (status, body) => {
        if (status !== 200 || !/^ref:\s*refs\/heads\//m.test(body)) return null;
        return body.slice(0, 100).trim();
      },
      def: A.gitHeadFileExposed,
      description:
        "The .git/HEAD file is publicly accessible, confirming a Git repository is exposed in the web root.",
      riskImpact:
        "Source code extraction possible by enumerating /.git/objects/. Credentials in remote URLs may be leaked.",
      fixSteps: [
        "Block access to /.git/ in your web server configuration.",
        "Nginx: `location ~ /\\.git { deny all; return 404; }`",
        "Remove .git directories from the web root during deployment.",
      ],
    },
    {
      path: "/.env",
      verify: (status, body, ct) => {
        if (status !== 200 || !looksLikeEnvFile(body, ct)) return null;
        return body
          .slice(0, 500)
          .replace(/=([^\n]+)/g, "=[MASKED]")
          .slice(0, 300);
      },
      def: A.environmentFileExposed,
      description:
        "The .env file is publicly accessible. This file typically contains database credentials, API keys, and other application secrets.",
      riskImpact:
        "Full credential compromise: database passwords, API keys, and application secrets are exposed to any attacker.",
      fixSteps: [
        "Never store .env files in the web root.",
        "Configure your web server to deny access to dotfiles: `location ~ /\\. { deny all; }`",
        "Rotate all credentials found in the file immediately.",
        "Use environment variables injected at runtime instead of .env files in production.",
      ],
    },
    {
      path: "/.env.local",
      verify: (status, body, ct) => {
        if (status !== 200 || !looksLikeEnvFile(body, ct)) return null;
        return body
          .slice(0, 500)
          .replace(/=([^\n]+)/g, "=[MASKED]")
          .slice(0, 300);
      },
      def: A.environmentFileExposedEnvLocal,
      description:
        "The .env.local file is publicly accessible and contains application secrets.",
      riskImpact:
        "Full credential compromise: database passwords, API keys, and application secrets exposed.",
      fixSteps: [
        "Never store .env files in the web root.",
        "Configure your web server to deny access to dotfiles.",
        "Rotate all credentials found in the file immediately.",
      ],
    },
    {
      path: "/.htpasswd",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/\$apr1\$|\{SHA\}|\$2y\$/.test(body)) return null;
        return "htpasswd entry detected. File contains password hashes. Values: [MASKED]";
      },
      def: A.htpasswdFileExposed,
      description:
        "The .htpasswd file is publicly accessible. This file contains hashed credentials used for HTTP Basic Authentication.",
      riskImpact:
        "Password hashes exposed. Offline cracking with hashcat or john is trivial for weak passwords.",
      fixSteps: [
        "Move .htpasswd outside the web root.",
        "Apache: `<Files .htpasswd> Require all denied </Files>`",
        "Rotate all credentials immediately.",
      ],
    },
    {
      path: "/phpinfo.php",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/<title>phpinfo\(\)/i.test(body) || !body.includes("PHP Version"))
          return null;
        const m = body.match(/PHP Version\s+([\d.]+)/);
        return m
          ? `PHP Version ${m[1]} disclosed via phpinfo()`
          : "phpinfo() output exposed";
      },
      def: A.phpinfoPageExposed,
      description:
        "A phpinfo() page is publicly accessible, revealing PHP configuration, enabled extensions, environment variables, and server paths.",
      riskImpact:
        "Server configuration, PHP settings, enabled extensions, and path disclosure visible to attackers. Environment variables including secrets may be shown.",
      fixSteps: [
        "Remove phpinfo.php, info.php, and test.php from production servers.",
        "Restrict access to these files with IP allowlisting if needed for debugging.",
        "Set `expose_php = Off` in php.ini.",
      ],
    },
    {
      path: "/info.php",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/<title>phpinfo\(\)/i.test(body) || !body.includes("PHP Version"))
          return null;
        const m = body.match(/PHP Version\s+([\d.]+)/);
        return m
          ? `PHP Version ${m[1]} disclosed via info.php`
          : "phpinfo() output exposed";
      },
      def: A.phpinfoPageExposedInfoPhp,
      description:
        "A phpinfo() page (info.php) is publicly accessible, revealing PHP and server configuration details.",
      riskImpact:
        "Server configuration, PHP settings, and path disclosure visible to attackers.",
      fixSteps: [
        "Remove info.php from production servers.",
        "Restrict access with IP allowlisting if needed for debugging.",
        "Set `expose_php = Off` in php.ini.",
      ],
    },
    {
      path: "/docker-compose.yml",
      verify: (status, body, ct) => {
        if (status !== 200 || ct.includes("text/html")) return null;
        if (!/^services:/m.test(body)) return null;
        const services = (body.match(/^\s{0,2}(\w[\w-]+):/gm) ?? [])
          .map((s) => s.trim().replace(/:$/, ""))
          .filter((s) => s !== "services" && s.length < 40)
          .slice(0, 8);
        const hasEnv = /environment:|env_file:|\.env/i.test(body);
        return `docker-compose.yml confirmed. Services: ${services.join(", ") || "(none detected)"}${hasEnv ? ". Contains environment/secrets references (values masked)." : "."}`;
      },
      def: A.dockerComposeFileExposed,
      description:
        "The docker-compose.yml file is publicly accessible, revealing infrastructure topology, service names, port mappings, and environment variable names.",
      riskImpact:
        "Infrastructure topology, service names, port mappings, and environment variable names disclosed. May reveal internal hostnames and credentials.",
      fixSteps: [
        "Remove docker-compose.yml from the web root.",
        "Store infrastructure config files outside the document root.",
        "Use .dockerignore to exclude these files from deployments.",
      ],
    },
    {
      path: "/phpmyadmin/",
      verify: (status, body) => {
        if (status !== 200) return null;
        // The old gate matched "phpMyAdmin" anywhere in the body, which
        // false-positives on any SPA that serves its normal app shell (200 +
        // HTML) for an unmatched route, if its bundled JS happens to contain
        // the substring anywhere. Real phpMyAdmin puts its name in the page
        // <title>; a bundler's minified output does not.
        const m = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!m || !/phpMyAdmin/i.test(m[1])) return null;
        return `phpMyAdmin interface accessible. Page title: "${m[1]}"`;
      },
      def: A.phpmyadminAdminPanelExposed,
      description:
        "phpMyAdmin is accessible without authentication or with default credentials. This grants direct database administration access.",
      riskImpact:
        "Full database read/write/delete access. Can be used to dump all data, drop tables, or execute OS commands via SELECT INTO OUTFILE.",
      fixSteps: [
        "Restrict phpMyAdmin to trusted IP ranges only.",
        "Enable authentication with a strong password.",
        "Move phpMyAdmin to a non-default path.",
        "Disable phpMyAdmin entirely on production servers.",
      ],
    },
    {
      path: "/adminer.php",
      verify: (status, body) => {
        if (status !== 200) return null;
        // Same SPA-collision risk as phpMyAdmin below: require the name in
        // the page <title> (real Adminer's login page is "Login - Adminer"),
        // not just anywhere in the body.
        const m = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!m || !/Adminer/i.test(m[1])) return null;
        return "Adminer database management interface is accessible.";
      },
      def: A.adminerDatabaseAdminPanelExposed,
      description:
        "Adminer (formerly phpMinAdmin) database management tool is publicly accessible.",
      riskImpact:
        "Direct database administration access. Adminer supports MySQL, PostgreSQL, SQLite, MS SQL, Oracle, and more.",
      fixSteps: [
        "Remove adminer.php from the production web root.",
        "Restrict access to trusted IP addresses.",
        "Use authentication if Adminer is needed.",
      ],
    },
    {
      path: "/backup.sql",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (
          !/CREATE TABLE|INSERT INTO|-- MySQL dump|-- PostgreSQL database dump/i.test(
            body,
          )
        )
          return null;
        const keywords = [
          "CREATE TABLE",
          "INSERT INTO",
          "-- MySQL dump",
          "-- PostgreSQL database dump",
        ].filter((k) => body.includes(k));
        return `SQL database dump confirmed at /backup.sql. Detected SQL keywords: ${keywords.join(", ")}. Raw content omitted to prevent credential exposure in scan results.`;
      },
      def: A.databaseDumpFileExposed,
      description:
        "A SQL database dump file is publicly accessible at /backup.sql. This exposes the full database schema and data.",
      riskImpact:
        "Complete data breach: all database records, user credentials (even hashed), business logic, and application secrets are exposed.",
      fixSteps: [
        "Move database backup files outside the web root.",
        "Store backups in a non-public directory or cloud storage with access controls.",
        "Delete /backup.sql from the web root immediately.",
        "Review your backup process to ensure dumps are never written to the web root.",
      ],
    },
    {
      path: "/terraform.tfstate",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/"terraform_version"|"format_version"/.test(body)) return null;
        try {
          const data = JSON.parse(body.slice(0, 16384)) as Record<
            string,
            unknown
          >;
          const version = data.terraform_version ?? "unknown";
          return `Terraform state file exposed. Terraform version: ${version}. Contains infrastructure configuration and may include secrets.`;
        } catch {
          return "Terraform state file exposed at /terraform.tfstate.";
        }
      },
      def: A.terraformStateFileExposed,
      description:
        "A Terraform state file is publicly accessible. Terraform state files contain the full infrastructure topology and often include plaintext secrets such as database passwords, API keys, and access credentials.",
      riskImpact:
        "Full infrastructure topology disclosure. Terraform state frequently contains plaintext secrets: database connection strings, cloud provider credentials, SSH keys, and API tokens.",
      fixSteps: [
        "Remove terraform.tfstate from the web root immediately.",
        "Store Terraform state remotely using Terraform Cloud, S3 with encryption, or another secure backend.",
        "Rotate all credentials found in the state file.",
        "Add *.tfstate and *.tfstate.backup to .gitignore and .dockerignore.",
      ],
    },
    {
      path: "/wp-json/wp/v2/users",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (!ct.includes("json") && !ct.includes("javascript")) return null;
        try {
          const data = JSON.parse(body) as unknown[];
          if (!Array.isArray(data) || data.length === 0) return null;
          const firstUser = data[0] as Record<string, unknown>;
          if (!firstUser.slug && !firstUser.name) return null;
          const usernames = data
            .slice(0, 5)
            .map(
              (u) =>
                (u as Record<string, unknown>).slug ??
                (u as Record<string, unknown>).name ??
                "unknown",
            )
            .filter(Boolean);
          return `WordPress REST API exposes ${data.length} user(s). Usernames/slugs: ${usernames.join(", ")}`;
        } catch {
          if (!/"slug"\s*:/.test(body)) return null;
          return "WordPress REST API users endpoint is accessible, exposing user account information.";
        }
      },
      def: A.wordpressUserEnumerationViaRestApi,
      description:
        "The WordPress REST API exposes a list of user accounts including usernames and display names. This information can be used for credential stuffing and targeted phishing attacks.",
      riskImpact:
        "Username enumeration enables targeted brute-force attacks, credential stuffing, and social engineering. Combined with weak passwords, full account takeover is likely.",
      fixSteps: [
        "Disable the REST API for unauthenticated users if not needed: add `add_filter('rest_authentication_errors', ...)` to restrict access.",
        "Install a WordPress security plugin (e.g., Wordfence) that can restrict REST API access.",
        "Hide login usernames by setting author archives to 404.",
        "Ensure all user accounts use strong, unique passwords.",
      ],
    },
    {
      path: "/metrics",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        if (!body.includes("# HELP") || !body.includes("# TYPE")) return null;
        const metricNames: string[] = [];
        const re = /^# HELP (\S+)/gm;
        let m: RegExpExecArray | null;
        while ((m = re.exec(body)) !== null && metricNames.length < 5) {
          metricNames.push(m[1]);
        }
        return `Prometheus metrics endpoint exposed. Sample metrics: ${metricNames.join(", ")}. ${body.split("\n").length} lines of telemetry data accessible.`;
      },
      def: A.prometheusMetricsEndpointExposed,
      description:
        "A Prometheus metrics endpoint (/metrics) is publicly accessible. This endpoint exposes internal application metrics, resource usage, error rates, and may reveal internal service names and infrastructure details.",
      riskImpact:
        "Internal application telemetry, service names, database connection counts, error rates, and system resource usage disclosed. Attackers can identify high-value targets from metric names.",
      fixSteps: [
        "Restrict the /metrics endpoint to internal networks or Prometheus server IPs only.",
        "Add authentication to the metrics endpoint.",
        "In Kubernetes: use Network Policies to restrict metrics access.",
        "Consider a reverse proxy with basic authentication in front of the metrics endpoint.",
      ],
    },
    {
      path: "/.npmrc",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        // Registry-scoped auth lines in .npmrc look like
        // `//<host>/:_authToken=...`. Require a domain boundary
        // (path separator, colon, quote, whitespace, or end of string)
        // right after the host so a lookalike host embedded elsewhere in
        // the file (e.g. "//npm.pkg.github.com.attacker.example/") can't
        // be mistaken for the real GitHub Packages registry.
        const isGitHub = /\/\/npm\.pkg\.github\.com(?:[/:\s"']|$)/.test(body);
        if (
          !body.includes("//registry.npmjs.org/:_authToken") &&
          !body.includes("_authToken") &&
          !isGitHub
        )
          return null;
        const registry = isGitHub ? "GitHub Packages" : "npmjs.org";
        return `npm configuration file exposed with ${registry} registry auth token. Token value omitted from evidence.`;
      },
      def: A.npmConfigurationFileExposedNpmrc,
      description:
        "The .npmrc file is publicly accessible and contains npm registry authentication tokens. These tokens can be used to publish malicious packages under the organization's npm account.",
      riskImpact:
        "An attacker with a valid npm auth token can publish packages to the registry under the organization's namespace, enabling supply chain attacks that affect all downstream users.",
      fixSteps: [
        "Remove .npmrc from the web root immediately.",
        "Revoke the exposed npm token at npmjs.com → Access Tokens.",
        "Use CI/CD environment variables (NPM_TOKEN) instead of .npmrc files.",
        "Add .npmrc to .gitignore and configure the web server to deny access to dotfiles.",
      ],
    },
    {
      path: "/.env.production",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        const sensitiveKeys =
          /DATABASE_URL|SECRET|API_KEY|PASSWORD|TOKEN|PRIVATE_KEY|ACCESS_KEY|STRIPE|AWS_/i;
        if (!sensitiveKeys.test(body)) return null;
        const keys = body.match(/^[A-Z0-9_]+=.+/gm) ?? [];
        const sensitiveFound = keys
          .filter((k) => sensitiveKeys.test(k))
          .slice(0, 5);
        return `Production environment file exposed. Sensitive variables: ${sensitiveFound.map((k) => k.split("=")[0]).join(", ")}`;
      },
      def: A.productionEnvironmentFileExposedEnvProduction,
      description:
        "The .env.production file containing production credentials, API keys, and secrets is publicly accessible. This is among the most severe exposures possible in a web application.",
      riskImpact:
        "Full production credential exposure: database passwords, third-party API keys, session secrets, and payment processor keys. Immediate unauthorized access to all connected systems is likely.",
      fixSteps: [
        "Remove .env.production from the web root immediately.",
        "Rotate all credentials and API keys referenced in the file.",
        "Configure the web server to deny access to all dotfiles (files beginning with a period).",
        "Use a secrets manager (AWS Secrets Manager, HashiCorp Vault) instead of environment files.",
      ],
    },
    {
      path: "/web.config",
      verify: (status, body, ct) => {
        if (status !== 200 || !looksLikeWebConfig(body, ct)) return null;
        return `IIS web.config exposed${webConfigHoldsSecrets(body) ? " containing connection strings or application settings" : ""}. Server configuration and potentially credentials are readable.`;
      },
      // Rewrite rules and MIME maps are readable but hand an attacker
      // nothing to log in with; connection strings and keys are.
      severityFor: (body) => (webConfigHoldsSecrets(body) ? "high" : "low"),
      def: A.iisWebConfigFileExposed,
      description:
        "The IIS web.config file is publicly accessible. This file may contain database connection strings, application settings, authentication configuration, and other sensitive server directives.",
      riskImpact:
        "Database credentials, API keys, encryption keys, and internal network topology may be exposed. Attackers can also learn about disabled security features to plan further attacks.",
      fixSteps: [
        "IIS should block direct requests to web.config by default — verify this handler is still registered.",
        "Check for misconfigured reverse proxy rules that may be bypassing IIS protections.",
        "Rotate any credentials found in the file.",
        "Move sensitive configuration to environment variables or Windows credential store.",
      ],
    },
    {
      path: "/debug.log",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        const logIndicators =
          /\[(ERROR|WARN|INFO|DEBUG|FATAL|EXCEPTION|Traceback|Stack trace)\]/i;
        const pathIndicators =
          /\/var\/www|\/home\/\w+|C:\\|\/app\/|node_modules|at Object\.|at Function\./;
        if (!logIndicators.test(body) && !pathIndicators.test(body))
          return null;
        const lines = body.split("\n").length;
        return `Debug log file exposed with ${lines} lines of application log data. May contain internal paths, stack traces, or sensitive request data.`;
      },
      def: A.debugLogFilePubliclyAccessible,
      description:
        "A debug.log file is publicly accessible. Debug logs frequently contain internal file paths, stack traces, database query details, user data from requests, and application secrets logged during errors.",
      riskImpact:
        "Internal architecture disclosure, user data leakage, session tokens or credentials logged during errors, and detailed error information that helps attackers craft targeted exploits.",
      fixSteps: [
        "Remove or restrict access to all log files from the web root.",
        "Store logs outside the web-accessible directory.",
        "Configure the web server to deny requests to .log files.",
        "Review log levels — debug logging should never be enabled in production.",
      ],
    },
    {
      path: "/package-lock.json",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (ct.includes("text/html")) return null;
        if (
          !body.includes('"lockfileVersion"') &&
          !body.includes('"node_modules"') &&
          !body.includes('"packages"')
        )
          return null;
        const pkgMatch = body.match(/"name"\s*:\s*"([^"]+)"/);
        const versionMatch = body.match(/"lockfileVersion"\s*:\s*(\d+)/);
        return `npm lockfile exposed. Package name: ${pkgMatch?.[1] ?? "unknown"}, lockfile version: ${versionMatch?.[1] ?? "unknown"}. Full dependency tree with versions is readable.`;
      },
      def: A.npmLockfileExposedPackageLockJson,
      description:
        "The package-lock.json file is publicly accessible. This file reveals the complete dependency tree with exact version numbers, enabling attackers to identify vulnerable package versions in use.",
      riskImpact:
        "Attackers can identify exact versions of all dependencies and cross-reference against CVE databases to find applicable exploits without any guessing.",
      fixSteps: [
        "Remove package-lock.json from the web root.",
        "Ensure Node.js project files are not served as static assets.",
        "Configure the web server to deny access to JSON files in the root directory.",
      ],
    },
    {
      path: "/jenkins/",
      verify: (status, body, ct) => {
        if (status !== 200 && status !== 403) return null;
        if (!ct.includes("text/html")) return null;
        // "Jenkins" is also a common surname; matching it anywhere in the
        // body false-positives on any unrelated page that mentions one (a
        // team bio, a byline) or on an SPA's app-shell bundle. Real Jenkins
        // suffixes every page title with " [Jenkins]" and ships a
        // jenkins-head-icon element -- both are Jenkins-specific, not
        // generic word matches.
        if (
          !/\[Jenkins\]<\/title>/i.test(body) &&
          !body.includes("jenkins-head-icon")
        )
          return null;
        const isOpen =
          status === 200 &&
          (body.includes("Dashboard") ||
            body.includes("New Item") ||
            body.includes("Build"));
        return isOpen
          ? "Jenkins CI panel is accessible without authentication. Full CI/CD pipeline access including job history, build logs, and environment variable injection."
          : "Jenkins login panel detected at /jenkins/. Exposed CI/CD panel is a high-value target.";
      },
      def: A.jenkinsCiPanelExposed,
      description:
        "A Jenkins continuous integration server panel is publicly accessible. Unauthenticated access allows attackers to enumerate jobs, read build logs (which may contain secrets), trigger builds, and execute arbitrary commands through the Groovy script console.",
      riskImpact:
        "Full CI/CD pipeline compromise: read environment secrets, inject malicious build steps, exfiltrate source code, and potentially pivot to production environments.",
      fixSteps: [
        "Restrict Jenkins access to internal networks or VPN only.",
        "Enable Jenkins security (Manage Jenkins → Configure Global Security).",
        "Disable the Groovy script console for non-admin users.",
        "Use a reverse proxy with authentication in front of Jenkins.",
      ],
    },
    {
      path: "/consul/",
      verify: (status, body, ct) => {
        if (status !== 200) return null;
        if (!ct.includes("text/html")) return null;
        // "consul" is also an ordinary English word (a diplomatic consul),
        // and matching it anywhere in the body false-positives on an SPA's
        // app-shell bundle for an unmatched route. Real Consul's UI titles
        // its pages "Consul" specifically.
        const m = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!m || !/Consul/i.test(m[1])) return null;
        return "HashiCorp Consul UI is publicly accessible. Service registry, health checks, and potentially KV store data are readable without authentication.";
      },
      def: A.hashicorpConsulUiExposed,
      description:
        "The HashiCorp Consul service mesh UI is publicly accessible. Consul stores service discovery data, health check results, and key-value configuration that may include secrets.",
      riskImpact:
        "Full service registry disclosure (all microservices, their IPs and ports), KV store contents (often contains credentials and configuration), and the ability to deregister services causing outages.",
      fixSteps: [
        "Restrict Consul UI access to internal networks using ACLs or firewall rules.",
        "Enable Consul ACLs and require tokens for all API and UI access.",
        "Bind Consul to localhost or internal interface, not 0.0.0.0.",
        "Use a reverse proxy with authentication in front of the Consul UI.",
      ],
    },
    {
      path: "/minio/",
      verify: (status, body, ct) => {
        if (status !== 200 && status !== 403) return null;
        if (!ct.includes("text/html")) return null;
        // "minio" is a short, generic-looking substring (also a common
        // fragment inside unrelated minified identifiers), so matching it
        // anywhere in the body false-positives on an SPA's app-shell bundle
        // for an unmatched route. Real MinIO's console titles its page
        // "MinIO Console" specifically.
        const m = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!m || !/MinIO/i.test(m[1])) return null;
        return `MinIO object storage console detected at /minio/. ${status === 200 ? "Console is accessible" : "Login panel exposed"}. S3-compatible storage system is reachable from the internet.`;
      },
      def: A.minioObjectStorageConsoleExposed,
      description:
        "A MinIO object storage console is publicly accessible. MinIO is an S3-compatible storage system that may contain application data, backups, user uploads, and internal files.",
      riskImpact:
        "Unauthorized access to all stored objects including backups, user data, and application assets. MinIO access keys, if obtainable through the console, grant full storage access.",
      fixSteps: [
        "Restrict MinIO console access to internal networks.",
        "Configure MinIO access policies to deny public access by default.",
        "Enable TLS and strong authentication for the MinIO console.",
        "Consider using MinIO's built-in bucket policies to restrict access to specific objects.",
      ],
    },
    {
      path: "/rabbitmq/",
      verify: (status, body, ct) => {
        if (status !== 200 && status !== 401) return null;
        if (!ct.includes("text/html")) return null;
        // Matching "rabbitmq" anywhere in the body false-positives on an
        // SPA's app-shell bundle for an unmatched route. Real RabbitMQ's
        // management UI titles its page "RabbitMQ Management" specifically.
        const titleMatch = body.match(/<title>([^<]{1,80})<\/title>/i);
        if (!titleMatch || !/RabbitMQ/i.test(titleMatch[1])) return null;
        const isOpen = status === 200 && body.includes("Overview");
        return isOpen
          ? "RabbitMQ management UI is accessible without authentication. Message queue contents, vhosts, and credentials may be exposed."
          : "RabbitMQ management interface login panel is publicly accessible. Default credentials (guest/guest) may grant full access.";
      },
      def: A.rabbitmqManagementInterfaceExposed,
      description:
        "A RabbitMQ message broker management interface is publicly accessible. This interface can expose message queue contents, connection details, vhosts, and user credentials.",
      riskImpact:
        "Message queue inspection allows reading application events and potentially sensitive data in transit. Default credentials (guest/guest) are commonly left unchanged, granting full administrative access.",
      fixSteps: [
        "Restrict RabbitMQ management plugin access to internal networks.",
        "Change the default guest/guest credentials immediately.",
        "Disable the management plugin if not needed: rabbitmq-plugins disable rabbitmq_management.",
        "Use TLS for RabbitMQ connections and management interface.",
      ],
    },
    {
      // Importing net/http/pprof registers these handlers on the default mux
      // as a side effect, so a Go service that serves its app from that mux
      // publishes them on the public port without anyone deciding to. The
      // index page's own heading and its goroutine link are what only the
      // real handler serves.
      path: "/debug/pprof/",
      verify: (status, body) => {
        if (status !== 200) return null;
        if (!/Types of profiles available/i.test(body)) return null;
        if (!/href=['"]?(?:\/debug\/pprof\/)?goroutine\?debug=1/i.test(body))
          return null;
        return "The Go pprof index is served without authentication, with links to heap, goroutine, CPU profile and cmdline endpoints.";
      },
      def: A.goPprofDebugEndpointsExposed,
      description:
        "The Go runtime profiler (net/http/pprof) is reachable on the public site. Its endpoints return heap dumps, full goroutine stack traces, the process command line, and on-demand CPU and execution traces.",
      riskImpact:
        "A heap profile holds whatever the process had in memory, which routinely includes API keys, session tokens and database credentials, and the command line often carries secrets passed as flags. The profile and trace endpoints make the process do expensive work for as long as the caller asks, which is a denial-of-service lever needing no credentials.",
      fixSteps: [
        "Stop importing net/http/pprof in production builds, or register it on a separate mux served only on a localhost or internal-network listener.",
        "If profiling is needed in production, put the handlers behind authentication at the application or proxy layer.",
        "Block /debug/pprof/ at the reverse proxy until the handlers are moved.",
      ],
    },
    {
      // Symfony's WebProfilerBundle, which belongs in require-dev. The
      // symfony-debug-token header check sees the header that points here;
      // this confirms the profiler UI itself answers.
      path: "/_profiler/",
      verify: (status, body, ct) => {
        if (status !== 200 || !/text\/html/i.test(ct)) return null;
        const title = body.match(/<title>([^<]{1,120})<\/title>/i)?.[1] ?? "";
        if (!/Symfony Profiler/i.test(title)) return null;
        return "The Symfony profiler search page is served without authentication.";
      },
      def: A.symfonyProfilerExposed,
      description:
        "Symfony's web profiler is reachable in production. It records every request the application handles and lets anyone browse them.",
      riskImpact:
        "Each stored profile shows the full request and response, including session cookies and authorization headers from other visitors, every database query with its parameters, logged exceptions, and the application's configuration and environment. The phpinfo panel adds server paths and settings. This has been used to take over sessions and recover application secrets directly.",
      fixSteps: [
        "Set APP_ENV=prod and APP_DEBUG=0 in production.",
        "Move symfony/web-profiler-bundle to require-dev and deploy with composer install --no-dev.",
        "Block /_profiler and /_wdt at the reverse proxy until the deploy is fixed, then rotate any secret the profiler could have shown.",
      ],
    },
    {
      // Grafana answers /api/search with 401 unless anonymous access is on.
      // The shape is checked strictly, because an empty array or some other
      // application's JSON on the same path is not Grafana.
      path: "/api/search?limit=5",
      verify: (status, body, ct) => {
        if (status !== 200 || !/json/i.test(ct)) return null;
        let items: unknown;
        try {
          items = JSON.parse(body);
        } catch {
          return null;
        }
        if (!Array.isArray(items)) return null;
        const dashboards = items.filter(
          (item): item is { uid: string; title?: string; type: string } =>
            typeof item === "object" &&
            item !== null &&
            typeof (item as { uid?: unknown }).uid === "string" &&
            ["dash-db", "dash-folder"].includes(
              String((item as { type?: unknown }).type),
            ),
        );
        if (dashboards.length === 0) return null;
        return `Grafana's search API listed ${dashboards.length} dashboard or folder entr${dashboards.length === 1 ? "y" : "ies"} to an unauthenticated request. Titles omitted.`;
      },
      def: A.grafanaDashboardsReadableWithoutLogin,
      description:
        "Grafana's anonymous access is enabled: its API lists dashboards to a visitor who has not signed in.",
      riskImpact:
        "Dashboards are usually internal telemetry: hostnames, service names, error rates, customer counts and query text against the data sources behind them. Anonymous viewers can also run a dashboard's panel queries, so the data sources are readable to the extent those panels allow. This is sometimes intended for a public status board, which is why it is reported at medium rather than higher.",
      fixSteps: [
        "If no dashboard is meant to be public, set [auth.anonymous] enabled = false in grafana.ini.",
        "For a deliberate public board, use Grafana's public dashboards feature for that one board instead of anonymous access to the whole instance.",
        "Check which organization and role [auth.anonymous] grants, and that no data source is shared with it.",
      ],
    },
  ];

  const runProbe = async (probe: FileProbe): Promise<Vulnerability | null> => {
    const probeUrl = new URL(probe.path, origin).href;
    // A probe only cares about the final response, so an apex-to-www (or
    // other same-registered-domain) redirect should be followed rather
    // than treated as "not exposed".
    const res = await fetchFollowingSameHostRedirect(
      probeUrl,
      {
        headers: FETCH_OPTS.headers,
        signal: AbortSignal.timeout(5000),
      },
      pinned,
    );
    const body = await safeReadBody(res, 8192, 5000);
    const ct = res.headers.get("content-type") ?? "";
    const evidence = probe.verify(res.status, body, ct);
    if (!evidence) return null;
    return makeVuln(
      origin,
      probe.severityFor
        ? asyncCheckVariant(probe.def, { severity: probe.severityFor(body) })
        : probe.def,
      probe.description,
      `Fetched ${probeUrl}: HTTP ${res.status}\n${evidence}`,
      probe.riskImpact,
      probe.description,
      probe.fixSteps,
    );
  };

  // Bounded fan-out. Every probe above used to be dispatched at once, so a
  // single scan opened 23 simultaneous connections to one origin, on top of
  // whatever robots.txt/security.txt/bucket-listing and the DNS, TLS,
  // reputation and OSV branches were doing at the same moment. That reads as
  // a burst to any rate limiter or WAF in front of the target, and the
  // responses it provokes (429s, blocks) are indistinguishable here from
  // "the file is not exposed", so the impolite version was also the less
  // accurate one. Six in flight keeps the whole sweep inside the same
  // wall-clock budget (each probe's own 5s timeout still bounds it) at a
  // request rate a normal site does not notice. ref: AUDIT-012#perf-21
  //
  // Same index-slot worker-queue shape as execute-crawl-scan.ts's page pool:
  // workers pull the next index off a shared counter, results are written
  // back by index, so probe order in the output is unchanged.
  const PROBE_CONCURRENCY = 6;
  const slots: Array<Vulnerability | null> = Array.from(
    { length: probes.length },
    () => null,
  );
  let nextProbeIndex = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextProbeIndex++;
      if (index >= probes.length) return;
      try {
        slots[index] = await runProbe(probes[index]);
      } catch {
        // A probe that throws (connection refused, timeout, a redirect off
        // the registered domain) is simply "not exposed" for this path, the
        // same outcome Promise.allSettled's rejected branch produced before.
        slots[index] = null;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PROBE_CONCURRENCY, probes.length) }, worker),
  );

  return slots.filter((v): v is Vulnerability => v !== null);
}

// ── Active CORS Origin Reflection Test ───────────────────────────────────────

/**
 * A 5s request timeout combined with this scan's cancellation signal (see
 * getCancelSignal in scan-jobs.ts), the same "stop sending payloads to the
 * target the moment a scan is cancelled" contract lib/scanner/active-probes/
 * shared.ts's probeSignal applies to the form-submission probes.
 */
function activeProbeSignal(cancelSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(5000);
  return cancelSignal
    ? AbortSignal.any([timeoutSignal, cancelSignal])
    : timeoutSignal;
}

export async function checkActiveCORS(
  url: string,
  cancelSignal?: AbortSignal,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
    // isPrivateHostname above is a syntactic check on the hostname string only.
    // validateScanTarget additionally resolves DNS, so a hostname that looked
    // public when the scan started but has since been rebound to an internal
    // or cloud-metadata IP is still rejected before this probe fires.
    const safety = await validateScanTarget(url);
    if (!safety.safe) return [];

    // .test TLD is IANA-reserved — never a real domain
    const testOrigin = "https://cors-probe.vulnradar.test";
    // Pin to the IP validateScanTarget just resolved so the OS can't
    // re-resolve the hostname to a rebound private/metadata IP at connect
    // time. Both schemes connect to that address, with the hostname in Host
    // and SNI.
    const { url: fetchUrl, init: fetchInit } = applyPinnedTarget(url, safety, {
      ...FETCH_OPTS,
      signal: activeProbeSignal(cancelSignal),
      headers: {
        ...FETCH_OPTS.headers,
        Origin: testOrigin,
      },
    });
    // Safe: fetchUrl/fetchInit come from applyPinnedTarget(url, safety, ...),
    // where `safety` = validateScanTarget(url) was DNS-resolved and rejects
    // private IPs above, the target is a verified-owned domain (route gate),
    // and the connection is pinned to the resolved public IP.
    // codeql[js/request-forgery]
    const res = await fetch(fetchUrl, fetchInit);

    const acao = res.headers.get("access-control-allow-origin") ?? "";
    // Only fire on exact reflection; wildcard is caught by passive cors-wildcard check
    if (acao !== testOrigin) return [];

    const acac = res.headers.get("access-control-allow-credentials") ?? "";
    const withCredentials = acac.toLowerCase() === "true";

    return [
      makeVuln(
        url,
        withCredentials
          ? A.arbitraryCorsOriginReflectionWithCredentials
          : A.arbitraryCorsOriginReflection,
        withCredentials
          ? "The server reflects any Origin header back in Access-Control-Allow-Origin and also sets Access-Control-Allow-Credentials: true. Any website can make authenticated cross-origin requests to this server."
          : "The server reflects any Origin header back in Access-Control-Allow-Origin, allowing any website to make cross-origin requests and read responses.",
        `Sent Origin: ${testOrigin}\nAccess-Control-Allow-Origin: ${acao}\nAccess-Control-Allow-Credentials: ${acac || "not set"}`,
        withCredentials
          ? "Any attacker-controlled website can send authenticated requests (with cookies/sessions) to this server and read the response, enabling account takeover and data exfiltration."
          : "Any attacker-controlled website can make cross-origin requests to this server and read the response, enabling data theft from authenticated endpoints.",
        "CORS origin reflection occurs when a server copies the request Origin header directly into Access-Control-Allow-Origin without validating it against an allowlist.",
        [
          "Maintain an explicit allowlist of trusted origins.",
          "Never reflect the request Origin header directly without validation.",
          "If credentials are needed, specify the exact origin(s) explicitly.",
          "Use a CORS library that validates origins against a configured allowlist.",
        ],
        [
          {
            label: "Secure CORS (Express.js)",
            language: "javascript",
            code: "const ALLOWED = new Set(['https://app.example.com']);\napp.use(cors({ origin: (o, cb) => cb(null, ALLOWED.has(o ?? '')) }));",
          },
        ],
        95,
      ),
    ];
  } catch {
    return [];
  }
}

// ── Active HTTP Method Probing ────────────────────────────────────────────────

export async function checkActiveHttpMethods(
  origin: string,
  cancelSignal?: AbortSignal,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
    // isPrivateHostname above is a syntactic check on the hostname string only.
    // validateScanTarget additionally resolves DNS, so a hostname that looked
    // public when the scan started but has since been rebound to an internal
    // or cloud-metadata IP is still rejected before either probe below fires.
    const safety = await validateScanTarget(origin);
    if (!safety.safe) return [];

    // Pin to the IP validateScanTarget just resolved so a DNS rebind can't
    // redirect the connect to a private/metadata IP, for http and https.
    const optionsTarget = applyPinnedTarget(origin, safety, {
      method: "OPTIONS",
      ...FETCH_OPTS,
      signal: activeProbeSignal(cancelSignal),
    });
    // Safe: pinned to the IP validateScanTarget(origin) resolved above; target
    // is a verified-owned domain (route gate). codeql[js/request-forgery]
    const res = await fetch(optionsTarget.url, optionsTarget.init);

    const allow = res.headers.get("allow") ?? "";
    if (!allow) return [];

    const findings: Vulnerability[] = [];

    if (/\bTRACE\b|\bTRACK\b/i.test(allow)) {
      let confirmed = false;
      try {
        // Same origin as the OPTIONS probe; pin the resolved IP the same way.
        const traceTarget = applyPinnedTarget(origin, safety, {
          method: "TRACE",
          ...FETCH_OPTS,
          signal: activeProbeSignal(cancelSignal),
        });
        // Safe: same origin as the OPTIONS probe, pinned to the validated IP;
        // verified-owned domain. codeql[js/request-forgery]
        const traceRes = await fetch(traceTarget.url, traceTarget.init);
        // An echo of this request is a few hundred bytes; the cap only
        // stops a server that answers TRACE with something endless.
        const traceBody = await safeReadBody(traceRes, 8192, 5000);
        confirmed =
          traceRes.status === 200 &&
          /^TRACE\s|^User-Agent:|Via:/im.test(traceBody);
      } catch {
        // TRACE request blocked or failed — still report from Allow header
      }

      findings.push(
        makeVuln(
          origin,
          confirmed
            ? A.httpTraceMethodEnabled
            : A.httpTraceAdvertisedInAllowHeader,
          confirmed
            ? "The HTTP TRACE method is enabled. TRACE echoes the request back, enabling Cross-Site Tracing (XST) attacks that can bypass HttpOnly cookie restrictions in combination with XSS."
            : "The server's OPTIONS response includes TRACE in the Allow header, indicating TRACE may be enabled.",
          `OPTIONS ${origin} → Allow: ${allow}${confirmed ? "\nTRACE request confirmed: server echoed request headers." : ""}`,
          "Cross-Site Tracing (XST) can be used with XSS to steal HttpOnly cookies or bypass CSRF protections.",
          "HTTP TRACE is a debugging method that echoes the full request back to the client. Combined with XSS, it can expose HttpOnly cookies.",
          [
            "Disable TRACE in your web server configuration.",
            "Nginx: `if ($request_method = TRACE) { return 405; }`",
            "Apache: `TraceEnable Off` in httpd.conf.",
            "IIS: Use URLScan or Request Filtering to block TRACE.",
          ],
          [],
          confirmed ? 92 : 70,
        ),
      );
    }

    if (/\bCONNECT\b/i.test(allow)) {
      findings.push(
        makeVuln(
          origin,
          A.httpConnectMethodExposed,
          "The HTTP CONNECT method is advertised in the Allow header. CONNECT is used for proxy tunneling and should not be exposed on application servers.",
          `OPTIONS ${origin} → Allow: ${allow}`,
          "An exposed CONNECT method may allow attackers to use the server as a proxy to reach internal services or bypass network controls.",
          "HTTP CONNECT is intended for proxy tunneling. Application servers should not expose this method.",
          [
            "Disable the CONNECT method in your web server or WAF configuration.",
            "Restrict HTTP methods to only those required by your application.",
          ],
          [],
          80,
        ),
      );
    }

    return findings;
  } catch {
    return [];
  }
}

// ── X-Forwarded-Host Header Injection Test ───────────────────────────────────

export async function checkXForwardedHostInjection(
  url: string,
  cancelSignal?: AbortSignal,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];
    // isPrivateHostname above is a syntactic check on the hostname string only.
    // validateScanTarget additionally resolves DNS, so a hostname that looked
    // public when the scan started but has since been rebound to an internal
    // or cloud-metadata IP is still rejected before this probe fires.
    const safety = await validateScanTarget(url);
    if (!safety.safe) return [];

    const testHost = "vulnradar-host-probe.invalid";

    // Pin to the IP validateScanTarget just resolved so a DNS rebind can't
    // point the connect at a private/metadata IP, for http and https.
    const hostProbeTarget = applyPinnedTarget(url, safety, {
      ...FETCH_OPTS,
      headers: {
        ...FETCH_OPTS.headers,
        "X-Forwarded-Host": testHost,
      },
      signal: activeProbeSignal(cancelSignal),
    });
    // Safe: pinned to the IP validateScanTarget(url) resolved above;
    // verified-owned domain (route gate). codeql[js/request-forgery]
    const res = await fetch(hostProbeTarget.url, hostProbeTarget.init);

    const body = await safeReadBody(res, 8192, 5000);
    const locationHeader = res.headers.get("location") ?? "";

    if (!body.includes(testHost) && !locationHeader.includes(testHost)) {
      return [];
    }

    const foundIn: string[] = [];
    if (body.includes(testHost)) foundIn.push("response body");
    if (locationHeader.includes(testHost))
      foundIn.push(`Location header: ${locationHeader}`);

    return [
      makeVuln(
        url,
        A.hostHeaderInjectionRisk,
        "The server reflects an attacker-controlled X-Forwarded-Host header value in its response. This enables password reset link poisoning and web cache poisoning attacks.",
        `Sent X-Forwarded-Host: ${testHost} → Found in: ${foundIn.join(", ")}`,
        "An attacker can send a request with X-Forwarded-Host pointing to their domain. If the application uses this header to construct password reset URLs, victims receive reset links pointing to the attacker's domain.",
        "Many web frameworks trust X-Forwarded-Host to determine the current host for URL generation. Without an allowlist, this becomes an attacker-controlled input that flows into emails, redirects, and cached responses.",
        [
          "Validate X-Forwarded-Host against an explicit allowlist of known domain names.",
          "Use a hardcoded APP_URL / BASE_URL environment variable for absolute URL construction instead of trusting forwarded headers.",
          "In Django: ensure ALLOWED_HOSTS is set and USE_X_FORWARDED_HOST is False unless needed.",
          "In Laravel: configure TrustedProxies with specific trusted proxy IPs.",
          "In Express: set `app.set('trust proxy', false)` or configure trusted proxy IPs explicitly.",
        ],
        [],
        85,
      ),
    ];
  } catch {
    return [];
  }
}

// ── GraphQL Introspection Test ────────────────────────────────────────────────

async function checkGraphQLIntrospection(
  origin: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    if (isPrivateHostname(parsed.hostname)) return [];

    // isPrivateHostname above is a syntactic check on the hostname string
    // only. validateAndPinOrigin additionally resolves DNS (once, reused
    // across all endpoint probes below) and rejects a hostname that has
    // since been rebound to an internal or cloud-metadata IP.
    const pinned = await validateAndPinOrigin(origin);
    if (!pinned.safe) return [];

    const endpoints = ["/graphql", "/api/graphql", "/graphql/v1", "/query"];
    const introspectionQuery = JSON.stringify({
      query: "{ __schema { types { name } } }",
    });

    for (const endpoint of endpoints) {
      let endpointUrl: string;
      try {
        endpointUrl = new URL(endpoint, origin).href;
      } catch {
        continue;
      }

      try {
        const { url: fetchUrl, init: fetchInit } = applyPinnedTarget(
          endpointUrl,
          pinned,
          {
            method: "POST",
            headers: {
              ...FETCH_OPTS.headers,
              "Content-Type": "application/json",
            },
            body: introspectionQuery,
            signal: AbortSignal.timeout(6000),
            redirect: "error",
          },
        );
        const res = await fetch(fetchUrl, fetchInit);

        if (!res.ok) continue;
        const ct = res.headers.get("content-type") ?? "";
        if (
          !ct.includes("application/json") &&
          !ct.includes("application/graphql")
        )
          continue;

        const body = await safeReadBody(res, 16384, 6000);
        if (!body.includes("__schema") || !body.includes("types")) continue;

        let typeCount = 0;
        try {
          const parsed = JSON.parse(body);
          typeCount = parsed?.data?.__schema?.types?.length ?? 0;
        } catch {
          // body contains the strings but isn't valid JSON — still worth flagging
        }

        const typeInfo =
          typeCount > 0
            ? `Introspection returned ${typeCount} types.`
            : "Introspection response contains __schema data.";

        return [
          makeVuln(
            url,
            A.graphqlIntrospectionEnabled,
            "The GraphQL API has introspection enabled in production. Introspection allows any client to query the full schema, including all types, fields, mutations, and relationships, providing a complete map of the API surface.",
            `POST ${endpointUrl} with introspection query returned schema data. ${typeInfo}`,
            "Attackers can enumerate the entire API schema to discover undocumented mutations, sensitive fields (user data, admin operations), and design targeted injection or business logic attacks.",
            "GraphQL introspection is a development tool that exposes the full schema structure. In production it gives attackers a complete blueprint of every query, mutation, and data type the API supports.",
            [
              "Disable introspection in production: most GraphQL servers support `introspection: false` in their configuration.",
              "In Apollo Server: `new ApolloServer({ introspection: process.env.NODE_ENV !== 'production' })`",
              "In Strawberry (Python): set `introspection=False` on the schema.",
              "If introspection is required for legitimate clients, restrict it to authenticated users only.",
              "Use query depth and complexity limits to mitigate abuse regardless of introspection setting.",
            ],
            [],
            70,
          ),
        ];
      } catch {
        continue;
      }
    }
  } catch {
    /* skip */
  }
  return [];
}

// ── Active Cloud Storage Bucket Listing Probe ───────────────────────────────
//
// The passive detectors (s3-bucket-exposed in checks/secrets-extended.ts,
// aws-s3-nosuchbucket-error in checks/information-disclosure.ts) only report
// that a bucket reference or an S3 XML error was seen in the page — they
// never find out whether the bucket itself is actually publicly listable.
// This check extends that capability: it discovers candidate bucket/
// container hostnames from the page, then makes a real follow-up request to
// each one's list-objects endpoint to see whether anonymous listing is
// enabled. That follow-up request is the reason this lives in the async
// layer rather than as a synchronous body-pattern check.

/** Per-request timeout for the page fetch and each bucket probe. Short
 * enough that one slow/hung endpoint can't stall the branch past
 * BRANCH_TIMEOUT_MS. */
const BUCKET_PROBE_TIMEOUT_MS = 5000;

type BucketProvider = "s3" | "gcs" | "azure";

const BUCKET_PROVIDER_LABEL: Record<BucketProvider, string> = {
  s3: "AWS S3",
  gcs: "Google Cloud Storage",
  azure: "Azure Blob Storage",
};

// One check per provider rather than one interpolated title: the provider
// is part of the finding's identity, so it belongs in the catalog (and in
// the id) rather than being spliced into the title at emit time.
const BUCKET_PROVIDER_CHECK: Record<BucketProvider, AsyncCheckDef> = {
  s3: A.publiclyListableAwsS3Bucket,
  gcs: A.publiclyListableGoogleCloudStorageBucket,
  azure: A.publiclyListableAzureBlobStorageBucket,
};

const BUCKET_PROVIDER_EXPLANATION: Record<BucketProvider, string> = {
  s3: "AWS S3 buckets can grant the s3:ListBucket permission to the public/AllUsers principal via a bucket ACL or bucket policy. When that grant is present, an unauthenticated GET to the bucket root returns an XML ListBucketResult enumerating every object's key, size, and last-modified date.",
  gcs: "Google Cloud Storage buckets can grant storage.objects.list (directly, or via a broader role like Storage Object Viewer) to allUsers through IAM. When that binding exists, the objects.list JSON API returns every object in the bucket to an unauthenticated caller.",
  azure:
    "Azure Blob Storage containers have a public access level setting. Setting it to 'Container' (rather than 'Blob' or 'Private') allows anonymous container listing (?restype=container&comp=list) in addition to anonymous reads of individual blobs.",
};

const BUCKET_PROVIDER_FIX_STEPS: Record<BucketProvider, string[]> = {
  s3: [
    "Enable S3 Block Public Access on the bucket, and at the account level, so public ACLs/policies stop taking effect.",
    "Remove any bucket policy or ACL grant that gives ListBucket to the public/AllUsers principal.",
    "If public read of specific objects is required, front the bucket with CloudFront using an origin access identity instead of making the bucket itself listable.",
    "Audit the bucket's contents for anything sensitive that was exposed while listing was public.",
  ],
  gcs: [
    "Remove the allUsers / allAuthenticatedUsers IAM binding that grants storage.objects.list (or a broader role such as Storage Object Viewer) on the bucket.",
    "Use uniform bucket-level access and grant IAM roles only to specific identities.",
    "If public read of specific objects is required, serve them through Cloud CDN rather than making the bucket itself listable.",
    "Audit the bucket's contents for anything sensitive that was exposed while listing was public.",
  ],
  azure: [
    "Set the container's public access level to 'Private' in Storage Account > Containers.",
    "If anonymous read of specific blobs is genuinely required, use the 'Blob' access level (not 'Container') — it allows reading a blob by its exact URL without allowing the container to be listed.",
    "Consider disabling anonymous blob access entirely at the storage account level (allowBlobPublicAccess: false).",
    "Audit the container's contents for anything sensitive that was exposed while listing was public.",
  ],
};

interface BucketCandidate {
  provider: BucketProvider;
  /** Bucket (or "account/container") name as referenced on the page. */
  name: string;
  /** Hostname the listing probe is actually sent to. */
  probeHost: string;
  /** Full URL of the provider's list-objects endpoint for this candidate. */
  probeUrl: string;
}

// Same reference shape the passive s3-bucket-exposed detector matches
// (checks/secrets-extended.ts), plus a capture group for the bucket name.
const S3_VHOST_RE = /https?:\/\/([\w.-]+)\.s3((?:\.[\w-]+)?)\.amazonaws\.com/gi;
const S3_PATH_RE =
  /https?:\/\/(s3(?:\.[\w-]+)?\.amazonaws\.com)\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])(?=[/"'\s?#]|$)/gi;
// S3's NoSuchBucket XML error (matched passively by aws-s3-nosuchbucket-error
// in checks/information-disclosure.ts) includes the bucket name in a
// <BucketName> tag, which that detector reports on but doesn't extract.
const S3_BUCKETNAME_TAG_RE = /<BucketName>([^<]+)<\/BucketName>/i;
const GCS_PATH_RE =
  /storage\.googleapis\.com\/([a-z0-9][a-z0-9_.-]{1,61}[a-z0-9])(?=[/"'\s?#]|$)/gi;
const AZURE_RE =
  /https?:\/\/([a-z0-9]+)\.blob\.core\.windows\.net\/([a-z0-9$][a-z0-9-]{1,61}[a-z0-9])/gi;

/**
 * Find candidate cloud storage buckets/containers referenced anywhere in
 * `body`, deduplicated by provider + probe target. Order of discovery is
 * preserved so the caller's cap keeps the first N distinct candidates
 * rather than an arbitrary subset.
 */
function extractBucketCandidates(body: string): BucketCandidate[] {
  const seen = new Map<string, BucketCandidate>();
  const add = (candidate: BucketCandidate) => {
    const key = `${candidate.provider}:${candidate.probeUrl.toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, candidate);
  };

  for (const m of body.matchAll(S3_VHOST_RE)) {
    const bucket = m[1];
    const region = m[2] || "";
    const host = `${bucket}.s3${region}.amazonaws.com`;
    add({
      provider: "s3",
      name: bucket,
      probeHost: host,
      probeUrl: `https://${host}/`,
    });
  }

  for (const m of body.matchAll(S3_PATH_RE)) {
    const host = m[1];
    const bucket = m[2];
    add({
      provider: "s3",
      name: bucket,
      probeHost: host,
      probeUrl: `https://${host}/${bucket}/`,
    });
  }

  const bucketNameMatch = body.match(S3_BUCKETNAME_TAG_RE);
  if (bucketNameMatch) {
    const bucket = bucketNameMatch[1].trim();
    if (/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/i.test(bucket)) {
      const host = `${bucket}.s3.amazonaws.com`;
      add({
        provider: "s3",
        name: bucket,
        probeHost: host,
        probeUrl: `https://${host}/`,
      });
    }
  }

  for (const m of body.matchAll(GCS_PATH_RE)) {
    const bucket = m[1];
    add({
      provider: "gcs",
      name: bucket,
      probeHost: "storage.googleapis.com",
      probeUrl: `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o`,
    });
  }

  for (const m of body.matchAll(AZURE_RE)) {
    const account = m[1];
    const container = m[2];
    const host = `${account}.blob.core.windows.net`;
    add({
      provider: "azure",
      name: `${account}/${container}`,
      probeHost: host,
      probeUrl: `https://${host}/${container}?restype=container&comp=list`,
    });
  }

  return [...seen.values()];
}

interface BucketProbeOutcome {
  candidate: BucketCandidate;
  status: number;
  publiclyListable: boolean;
  snippet: string;
}

/**
 * GET a single candidate's list-objects endpoint and classify the response.
 * Routed through safeFetch (not raw fetch) so the request goes through the
 * same SSRF guard (DNS-resolved private-IP check, redirect re-validation)
 * as every other outbound request the scanner makes to a target it doesn't
 * control — the discovered hostname is third-party infrastructure, not the
 * site under scan.
 */
async function probeBucketCandidate(
  candidate: BucketCandidate,
): Promise<BucketProbeOutcome | null> {
  try {
    const res = await safeFetch(candidate.probeUrl, {
      method: "GET",
      headers: FETCH_OPTS.headers,
      signal: AbortSignal.timeout(BUCKET_PROBE_TIMEOUT_MS),
    });
    const text = await safeReadBody(res, 4096, BUCKET_PROBE_TIMEOUT_MS);
    let publiclyListable = false;
    if (res.status === 200) {
      if (candidate.provider === "s3") {
        publiclyListable = /<ListBucketResult[\s>]/i.test(text);
      } else if (candidate.provider === "gcs") {
        // GCS omits the "items" array entirely when a bucket is empty, so a
        // successful objects.list call is identified by its response
        // "kind" rather than requiring "items" to be present.
        publiclyListable = /"kind"\s*:\s*"storage#objects"/i.test(text);
      } else {
        publiclyListable = /<EnumerationResults[\s>]/i.test(text);
      }
    }
    return { candidate, status: res.status, publiclyListable, snippet: text };
  } catch {
    // Network error, timeout, or the SSRF guard rejecting the target —
    // inconclusive, not a finding.
    return null;
  }
}

/**
 * Discover bucket/container references on the page and actively probe
 * whether each one allows public listing. This is read-only (GET) and never
 * attempts to write, delete, or modify anything in a discovered bucket.
 *
 * The other checkLiveFetch sub-checks each fetch their own narrow target
 * (robots.txt, a handful of sensitive file paths, a GraphQL endpoint) — none
 * of them hold the homepage body, so this check fetches it independently
 * via safeFetch rather than threading the body through the whole async
 * pipeline for the sake of one check.
 */
export async function checkBucketListing(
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

  const page = await readPage(url);
  if (!page) return [];
  const body = page.body;

  // Ceiling on how many distinct bucket hostnames get an active listing
  // probe per scan. A page can reference (or fabricate) far more bucket-
  // shaped URLs than any real site would use; without a cap, a malicious
  // page could make the scanner hammer an unbounded number of arbitrary
  // third-party storage hosts.
  const maxBucketListingProbes = await getSetting(
    "SCANNER_BUCKET_PROBE_MAX_CANDIDATES",
  );
  const candidates = extractBucketCandidates(body).slice(
    0,
    maxBucketListingProbes,
  );
  if (candidates.length === 0) return [];

  const outcomes = await Promise.allSettled(
    candidates.map((c) => probeBucketCandidate(c)),
  );

  const findings: Vulnerability[] = [];
  for (const outcome of outcomes) {
    if (outcome.status !== "fulfilled" || !outcome.value) continue;
    const { candidate, status, publiclyListable, snippet } = outcome.value;
    if (!publiclyListable) continue;

    const providerLabel = BUCKET_PROVIDER_LABEL[candidate.provider];

    findings.push(
      makeVuln(
        url,
        BUCKET_PROVIDER_CHECK[candidate.provider],
        `A ${providerLabel} bucket referenced on this page (${candidate.probeHost}) allows anyone to list its full contents with no authentication. This is a misconfiguration of the bucket itself, which may belong to a third party (a CDN, analytics vendor, or embedded widget) rather than this site's own infrastructure.`,
        `GET ${candidate.probeUrl} -> HTTP ${status} with a public listing response.\n${snippet.slice(0, 300)}`,
        "Anyone can enumerate every object in the bucket, potentially exposing backups, internal documents, PII, or configuration files stored there. Because the bucket's owner may differ from the scanned site, identifying and notifying the actual owner may require separate research.",
        BUCKET_PROVIDER_EXPLANATION[candidate.provider],
        BUCKET_PROVIDER_FIX_STEPS[candidate.provider],
        [],
        90,
      ),
    );
  }
  return findings;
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
    const path = value.toLowerCase().replace(/[*$]/g, "").replace(/\/+$/, "");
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
    if (!/^\s*(?:user-agent|disallow|allow)\s*:/im.test(body)) return findings;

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
  // shell, which used to suppress the missing finding and then draw a
  // "no Expires field" one against markup. Only text/plain or a Contact line
  // counts, and never a body that opens as an HTML document.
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
      /^[ \t]*Contact[ \t]*:/im.test(body) || /^\s*text\/plain/i.test(ct);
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
            code: "Contact: mailto:security@yourdomain.com\nExpires: 2026-12-31T23:59:59z\nPreferred-Languages: en",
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
  const expires = /^[ \t]*Expires[ \t]*:[ \t]*(\S+)[ \t]*$/im.exec(body);
  if (!expires) {
    return [
      makeVuln(
        origin,
        A.securityTxtMissingExpires,
        "The security.txt file has no Expires field, which RFC 9116 requires.",
        `${hit.url} was served without an Expires line.`,
        "Expires is what tells a researcher whether the contact details in front of them are still maintained. Without it there is nothing to distinguish a file reviewed last month from one written four years ago by somebody who has since left, and the addresses in an unmaintained file are usually the ones that no longer reach anyone.",
        "RFC 9116 lists exactly two required fields, Contact and Expires, and says the file should not be used past its expiry. The field exists to force a review rather than to describe one.",
        [
          "Add an Expires line no more than a year out.",
          "Put the renewal in the same calendar as the certificate renewals it will sit next to.",
          `Verify: curl -s ${new URL(".well-known/security.txt", origin).toString()}`,
        ],
        [
          {
            label: "security.txt",
            language: "text",
            code: "Contact: mailto:security@yourdomain.com\nExpires: 2027-12-31T23:59:59z\nPreferred-Languages: en",
          },
        ],
      ),
    ];
  }

  const expiresAt = Date.parse(expires[1]);
  if (Number.isFinite(expiresAt) && expiresAt < Date.now()) {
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
            code: "Contact: mailto:security@yourdomain.com\nExpires: 2027-12-31T23:59:59z\nPreferred-Languages: en",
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

export async function checkLiveFetch(
  url: string,
  scope: AsyncBranchScope = "all",
): Promise<Vulnerability[]> {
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
    tasks.push(
      checkRobotsTxt(origin),
      checkSecurityTxt(origin),
      checkExposedFiles(origin, url),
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

// ── Main runner ──────────────────────────────────────────────────────────────

const NO_FINDINGS: Vulnerability[] = [];

/**
 * Race a labeled branch against the admin-configurable async-branch timeout
 * so one slow branch can never block the others past the scan route's own
 * budget for the whole async layer. Every individual DNS/TLS/HTTP call
 * inside these branches already has its own shorter timeout; this is the
 * outer guarantee that holds even if a future check forgets to add one.
 */
async function boundedBranch(
  label: string,
  promise: Promise<Vulnerability[]>,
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
    (findings) => ({ label, findings, timedOut: false }),
    (err) => {
      console.error(
        `[scanner] async check branch "${label}" failed, reporting it as not checked:`,
        err,
      );
      return { label, findings: NO_FINDINGS, timedOut: true };
    },
  );
  const branchTimeoutMs = await getSetting("SCANNER_ASYNC_BRANCH_TIMEOUT_MS");
  return resolveWithin(settled, branchTimeoutMs, {
    label,
    findings: NO_FINDINGS,
    timedOut: true,
  });
}

/**
 * Settle with `promise`, or resolve with `fallback` once `ms` have passed,
 * whichever comes first. withDeadline's sibling for a caller that wants a
 * value on timeout rather than a rejection.
 *
 * The two Promise.race sites this replaced paired the work with a bare
 * `new Promise(resolve => setTimeout(...))`. That timer was never cleared, so
 * every branch that finished in a second still left a 12 second timer pending
 * behind it, and the 8 second extended-DNS timer likewise: a worker could not
 * go idle, and a test using fake timers saw them as outstanding. The timer is
 * cleared the moment the race is decided and unref'd, as withDeadline's is.
 * The work itself is abandoned, not cancelled; a late rejection is absorbed
 * by the handler attached here.
 */
function resolveWithin<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    if (typeof timer.unref === "function") timer.unref();
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Which half of the async layer to plan.
 *
 * "all" is every branch and is what a single-URL scan uses.
 *
 * A crawl splits them. "host" is the work that answers a question about the
 * HOST, not the page: DNS (28 sub-checks, including checkDKIM's 26 selector
 * probes), the TLS handshake, reputation, and robots.txt / security.txt /
 * the exposed-file probes. Running that per page meant a 25-page crawl fired
 * roughly 1,300 DKIM DNS queries at one domain, fetched /.git/config, /.env
 * and 21 other paths off the same origin 25 times, and performed 25 TLS
 * handshakes, all to produce 25 identical copies of findings that were then
 * deduped away. "page" is the work that genuinely differs per page: this
 * page's client-side libraries, its bucket references, and the active
 * probes. ref: AUDIT-012#perf-03
 *
 * "network" is for a site that answered the scanner with a bot challenge
 * (lib/scanner/bot-challenge.ts): only the work that never reads an HTTP
 * response from it. DNS, reputation and the TLS handshake still describe the
 * real site; robots.txt, security.txt, the exposed-file probes and the
 * HTTP-to-HTTPS redirect check would each be answered by the same challenge,
 * and a "missing security.txt" read off a challenge page is not a finding.
 */
export type AsyncBranchScope = "all" | "host" | "page" | "network";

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
type AsyncBranch = { label: string; run: () => Promise<Vulnerability[]> };

/**
 * Ceiling for the DNSSEC-parameter / zone-hygiene / email-policy group that
 * runs alongside checkDNSSecurity in the "dns" branch. Deliberately well
 * below CONFIG_SCANNER_ASYNC_BRANCH_TIMEOUT_MS (12s): those probes are
 * additive, and a slow one must never take the branch's established checks
 * down with it. See the call site in buildBranches.
 */
const EXTENDED_DNS_BUDGET_MS = 8000;

function buildBranches(
  url: string,
  categories?: string[] | null,
  signal?: AbortSignal,
  scope: AsyncBranchScope = "all",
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
      run: () =>
        isPlatformSubdomain(hostname)
          ? Promise.resolve([])
          : Promise.allSettled([
              checkDNSSecurity(hostname, url, mailDomain),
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
              resolveWithin<Vulnerability[]>(
                withDnsMemo(() =>
                  Promise.allSettled([
                    checkDnssecAlgorithmStrength(hostname, url),
                    checkDsDigestAlgorithm(hostname, url),
                    checkNsecParameters(hostname, url),
                    checkCnameChain(hostname, url),
                    checkCaaIodef(hostname, url),
                    checkVerificationTokenSprawl(hostname, url),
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
                [],
              ),
            ]).then((results) =>
              results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
            ),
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
      run: () => checkLiveFetch(url, scope),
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
      run: () => checkOsvVulnerableLibraries(url, signal),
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
  const selectedProbes = new Set(resolveSelectedActiveProbes(categories));
  if (wantsPage && selectedProbes.size > 0) {
    branches.push({
      label: "active-probes",
      run: () => {
        const tasks: Promise<Vulnerability[]>[] = [];
        if (selectedProbes.has("xss"))
          tasks.push(checkActiveProbes(url, signal));
        if (selectedProbes.has("sqli"))
          tasks.push(checkSqlInjectionProbe(url, signal));
        if (selectedProbes.has("ssti")) tasks.push(checkSstiProbe(url, signal));
        if (selectedProbes.has("command-injection"))
          tasks.push(checkCommandInjectionProbe(url, signal));
        if (selectedProbes.has("open-redirect"))
          tasks.push(checkOpenRedirectProbe(url, signal));
        if (selectedProbes.has("graphql"))
          tasks.push(checkGraphQLIntrospection(origin, url));
        if (selectedProbes.has("cors"))
          tasks.push(checkActiveCORS(url, signal));
        if (selectedProbes.has("http-methods"))
          tasks.push(checkActiveHttpMethods(origin, signal));
        if (selectedProbes.has("x-forwarded-host"))
          tasks.push(checkXForwardedHostInjection(url, signal));
        return Promise.allSettled(tasks).then((results) =>
          results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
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
 */
export async function runAsyncChecksDetailed(
  url: string,
  categories?: string[] | null,
  onProgress?: ScanProgressHook,
  signal?: AbortSignal,
  scope: AsyncBranchScope = "all",
): Promise<AsyncCheckResult> {
  const branches = buildBranches(url, categories, signal, scope);
  if (branches.length === 0) return { findings: [], incomplete: [] };

  const results = await Promise.allSettled(
    branches.map((b) => {
      onProgress?.(b.label, "start");
      // Started HERE, not in buildBranches: every branch still begins in this
      // same synchronous pass, so they run concurrently exactly as before,
      // but a caller that only wants the labels never starts any of them.
      return boundedBranch(b.label, b.run()).then((r) => {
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
