/**
 * The mail checks that ask DNS: SPF, DMARC, DKIM, MX, MTA-STS, TLS-RPT and BIMI.
 * checks/email.ts holds the ones added later.
 */

import * as dns from "dns/promises";
import * as crypto from "crypto";
import type { Vulnerability } from "@/lib/scanner/types";
import {
  ASYNC_CHECKS as A,
  asyncCheckVariant,
} from "@/lib/scanner/async-check-catalog";
import { safeFetch } from "@/lib/scanner/safe-fetch";
import { extractRootDomain } from "@/lib/scanner/root-domain";
import {
  resolveTxtOnce,
  resolveMxOnce,
  resolveCnameOnce,
} from "@/lib/scanner/dns-memo";
import { withDeadline } from "@/lib/scanner/_helpers";
import { makeVuln } from "@/lib/scanner/async-finding";
import { dnsErrorCode, spfAuthorizes } from "@/lib/scanner/checks/dns";
import { isRefusedRedirect } from "@/lib/scanner/checks/email";
import { safeReadBody } from "@/lib/scanner/read-bounded-body";
import {
  DNS_LOOKUP_TIMEOUT_MS,
  isProbeTimeout,
  makeProbeIncompleteVuln,
} from "@/lib/scanner/async/shared";
import { FETCH_OPTS } from "@/lib/scanner/async/pinned";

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
        .find((r) => SPF_RECORD.test(r.trim())) ?? null;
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

/**
 * The DMARC record that makes receivers quarantine or reject all failing mail
 * for `domain`, its own or the one inherited from the organizational domain.
 * Null when there is none, when it is only partly applied, or when a lookup
 * did not answer: the caller must not claim protection it did not see.
 * One deadline covers both lookups, so with the SPF read in front of it
 * checkSPF stays inside the DNS branch's ceiling.
 */
async function readEnforcingDmarc(
  domain: string,
): Promise<{ host: string; record: string } | null> {
  const read = async () => {
    for (const name of new Set([domain, extractRootDomain(domain)])) {
      const host = `_dmarc.${name}`;
      let txt: string[][];
      try {
        txt = await resolveTxtOnce(host);
      } catch (err: unknown) {
        const code = dnsErrorCode(err);
        if (code === "ENODATA" || code === "ENOTFOUND" || code === "ENOENT")
          continue;
        return null;
      }
      const records = txt
        .map((r) => r.join("").trim())
        .filter((r) => /^v=DMARC1\s*;/i.test(r));
      if (records.length === 0) continue;
      // RFC 7489 6.6.3: more than one record means no policy is applied.
      if (records.length > 1) return null;
      const tags = new Map(
        records[0].split(";").map((tag) => {
          const [key, value = ""] = tag.split("=", 2);
          return [key.trim().toLowerCase(), value.trim().toLowerCase()];
        }),
      );
      const policy =
        (name === domain ? undefined : tags.get("sp")) ?? tags.get("p");
      const enforced =
        (policy === "quarantine" || policy === "reject") &&
        (tags.get("pct") ?? "100") === "100" &&
        tags.get("t") !== "y"; // t=y: the owner asks receivers not to act yet
      return enforced ? { host, record: records[0] } : null;
    }
    return null;
  };
  return withDeadline(read(), DNS_LOOKUP_TIMEOUT_MS).catch(() => null);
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
  } else if (spfAll(spf)?.sign === "+") {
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
  } else if (spfAll(spf)?.sign === "~") {
    const dmarc = await readEnforcingDmarc(domain);
    findings.push(
      dmarc
        ? makeVuln(
            url,
            asyncCheckVariant(A.spfRecordUsesSoftFailAll, { severity: "info" }),
            "SPF record uses ~all (soft fail), and an enforcing DMARC policy already covers this domain. That is a sound setup, listed for information only.",
            `SPF record: ${spf}\nDMARC record at ${dmarc.host}: ${dmarc.record}`,
            "None. Mail that fails both SPF and DKIM is quarantined or rejected by the DMARC policy, whether SPF ends in ~all or -all.",
            "DMARC treats an SPF soft fail and a hard fail the same way: neither counts as a pass. Under an enforcing policy -all adds no protection, and it can make some receivers reject forwarded mail before they read its DKIM signature.",
            [
              "Nothing needs changing. Keep ~all while the DMARC policy stays at quarantine or reject.",
            ],
            [],
            75,
          )
        : makeVuln(
            url,
            A.spfRecordUsesSoftFailAll,
            "SPF record uses ~all (soft fail), and no fully enforcing DMARC policy was confirmed for this domain. Unauthorized senders are flagged but their mail may still be delivered.",
            `SPF record: ${spf}`,
            "Without DMARC enforcement, a receiver may still deliver a spoofed message that soft fails SPF.",
            "~all on its own only asks receivers to be suspicious. An enforcing DMARC policy (p=quarantine or p=reject, applied to all mail) is what tells them to act, and it treats ~all and -all alike.",
            [
              "Add an enforcing DMARC policy: publish p=none with rua= reporting first, then move to p=quarantine or p=reject once your legitimate mail passes.",
              "With that in place ~all is fine to keep. If you cannot enforce DMARC, change ~all to -all once every legitimate mail source is in your SPF record; forwarded mail may then be rejected.",
            ],
            [
              {
                label: "DMARC TXT Record",
                language: "dns",
                code: `_dmarc.${domain}. IN TXT "v=DMARC1; p=quarantine; rua=mailto:dmarc-reports@${domain}"`,
              },
            ],
            75,
          ),
    );
  }
  if (spf && SPF_PTR.test(spf)) {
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

/** The ptr mechanism, and not a sender with ptr in its name. */
const SPF_PTR = /(?<!\S)[+?~-]?ptr(?=[:\s]|$)/i;

/** What a tag of a `v=...; tag=value` record is set to. */
function recordTag(record: string, name: string): string | undefined {
  return new Map(
    record.split(";").map((tag) => {
      const at = tag.indexOf("=");
      return [
        tag.slice(0, Math.max(at, 0)).trim().toLowerCase(),
        tag.slice(at + 1).trim(),
      ];
    }),
  ).get(name);
}

/** How every SPF record in a chain is told from the other TXT records. */
const SPF_RECORD = /^v=spf1(?:\s|$)/i;

/**
 * The record's first `all`, where a receiver stops reading, with its sign.
 * No sign means "+": a bare `all` lets every server send.
 */
function spfAll(record: string): { sign: string; index: number } | null {
  const m = /(?:^|\s)([+\-~?]?)all(?=\s|$)/i.exec(record);
  return m && { sign: m[1] || "+", index: m.index };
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
  /** The record in the chain that passes every sender, by ending in +all. */
  openAt?: string;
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
  const key = domain.toLowerCase().replace(/\.$/, "");
  if (ancestors.has(key)) return { lookupCount: 0, loop: true, loopAt: key };
  if (budget.remaining <= 0) return { lookupCount: 0, loop: false };
  budget.remaining--;
  ancestors.add(key);
  try {
    let spf: string | undefined;
    try {
      const records = await withDeadline(resolveTxtOnce(domain), 2500);
      spf = records
        .map((r) => r.join("").trim())
        .find((r) => SPF_RECORD.test(r));
    } catch {
      return { lookupCount: 0, loop: false };
    }
    if (!spf) return { lookupCount: 0, loop: false };

    let count = 0;
    let loop = false;
    let loopAt: string | undefined;
    let openAt = spfAll(spf)?.sign === "+" ? key : undefined;

    // Collect every lookup mechanism up front with a FRESH regex (a new
    // RegExp from the shared pattern's source), not the stateful module-level
    // object: the recursive walkSpfChain call below runs its own exec loop on
    // the same /gi regex and leaves its lastIndex at 0, which made this outer
    // loop re-scan from the start and multiply the lookup count -- a false
    // "SPF Exceeds 10 DNS Lookup Limit" on healthy chains (e.g. Microsoft 365).
    // The target guard allows "_" so records like _spf.google.com (Google
    // Workspace) are actually walked, not skipped.
    // Nothing after the first `all` is ever evaluated.
    const all = spfAll(spf);
    const evaluated = all ? spf.slice(0, all.index) : spf;
    const mechanisms = [
      ...evaluated.matchAll(new RegExp(SPF_LOOKUP_MECHANISM_RE.source, "gi")),
    ];
    for (const m of mechanisms) {
      count++;
      if (
        m[1].toLowerCase() === "include" &&
        m[2] !== undefined &&
        /^[a-z0-9._-]+$/i.test(m[2])
      ) {
        const sub = await walkSpfChain(m[2], ancestors, budget);
        count += sub.lookupCount;
        // "-include:" and its like do not pass what the other record passes.
        if (!/^\s*[-~?]/.test(m[0])) openAt ??= sub.openAt;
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
    const redirectMatch = all
      ? null
      : spf.match(/(?:^|\s)redirect=([a-z0-9._-]+)/i);
    if (redirectMatch) {
      count++; // the redirect= fetch itself is a lookup
      const sub = await walkSpfChain(redirectMatch[1], ancestors, budget);
      count += sub.lookupCount;
      openAt ??= sub.openAt;
      if (sub.loop) {
        loop = true;
        loopAt = sub.loopAt;
      }
    }

    return { lookupCount: count, loop, loopAt, openAt };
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

  // The domain's own +all is checkSPF's finding.
  const { openAt } = result;
  if (openAt && openAt !== domain.toLowerCase().replace(/\.$/, "")) {
    return [
      makeVuln(
        url,
        A.weakSpfRecordAll,
        `The SPF record for ${domain} uses the record at ${openAt}, which ends in +all and allows any server to send email as your domain.`,
        `Following include: and redirect= from ${domain} reached ${openAt}, whose SPF record ends in +all.`,
        "An include passes every sender the other record passes. This one passes everybody, so anyone can send email that passes SPF for your domain, whatever your own record ends in.",
        "SPF with +all means 'allow all senders' which defeats the purpose of having SPF at all.",
        [
          `Remove ${openAt} from your SPF record, or ask whoever runs it to end the record in -all or ~all.`,
          "Audit which mail servers need to be in your SPF record.",
        ],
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

/** The tag every DMARC record starts with. Anything but ; after it voids it. */
const DMARC_RECORD = /^v\s*=\s*DMARC1\s*(?:;|$)/;

/**
 * Looks up _dmarc.<hostname> and returns the v=DMARC1 record, or null if
 * genuinely absent (ENODATA/ENOTFOUND/ENOENT). Rethrows on a transient DNS
 * error (timeout, SERVFAIL) so the caller can skip rather than
 * false-positive "missing".
 */
async function lookupDmarcTxt(
  hostname: string,
  onUnreadable?: (record: string) => void,
): Promise<string | null> {
  const records = await withDeadline(
    resolveTxtOnce(`_dmarc.${hostname}`),
    DNS_LOOKUP_TIMEOUT_MS,
  );
  const flat = records.map((r) => r.join(""));
  const record = flat.find((r) => DMARC_RECORD.test(r));
  const near = record ? undefined : flat.find((r) => /^v\s*=\s*DMARC1/.test(r));
  if (near) onUnreadable?.(near);
  return record ?? null;
}

/** One tag of a DMARC record, which may have spaces around its equals sign. */
function dmarcTag(record: string, name: string): string | undefined {
  return new RegExp(`\\b${name}\\s*=\\s*(\\w+)`, "i").exec(record)?.[1];
}

export async function checkDMARC(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  const findings: Vulnerability[] = [];
  let dmarc: string | null;
  let unreadable = "";
  try {
    dmarc = await lookupDmarcTxt(domain, (record) => (unreadable = record));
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
        unreadable
          ? "The DMARC record cannot be read, so mail receivers act as if there were none."
          : "No DMARC (Domain-based Message Authentication) record was found.",
        unreadable
          ? `The record at _dmarc.${domain} has something other than a semicolon after v=DMARC1: ${unreadable.slice(0, 200)}`
          : `No TXT record at _dmarc.${domain} starting with 'v=DMARC1', and no organizational-domain policy to inherit from either.`,
        "Without DMARC, there is no policy telling email receivers how to handle messages that fail SPF/DKIM checks.",
        "DMARC builds on SPF and DKIM to provide email authentication.",
        [
          unreadable
            ? "Separate the tags with semicolons only: no commas and no backslashes."
            : "Add a TXT record at _dmarc.yourdomain.com.",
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

  // Without p= a receiver falls back to none (RFC 7489 section 6.6.3).
  const policy = dmarcTag(dmarc, "p")?.toLowerCase() ?? "none";
  if (policy === "none") {
    findings.push(
      makeVuln(
        url,
        A.dmarcPolicySetToNone,
        dmarcTag(dmarc, "p")
          ? "DMARC record exists but policy is set to 'none', meaning failed emails are still delivered."
          : "DMARC record exists but has no p= tag, which receivers read as 'none', meaning failed emails are still delivered.",
        `DMARC record: ${dmarc}`,
        "With p=none, DMARC only monitors but does not prevent spoofed emails from being delivered.",
        "A DMARC policy of 'none' is useful for initial monitoring but should be upgraded to 'quarantine' or 'reject'.",
        [
          "Upgrade to p=quarantine (send to spam) or p=reject (block entirely).",
          "Review DMARC reports first.",
        ],
      ),
    );
  } else if (policy === "quarantine") {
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
  if (!recordTag(dmarc, "rua")) {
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
  const pct = dmarcTag(dmarc, "pct");
  // A share of p=none is still nothing, and that policy is reported above.
  if (pct && policy !== "none") {
    const pctValue = parseInt(pct, 10);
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

  const policy = dmarcTag(dmarc, "p");
  const subPolicy = dmarcTag(dmarc, "sp");
  if (!policy || !subPolicy) return []; // sp absent -- subdomains inherit p=, no gap

  const rank: Record<string, number> = { none: 0, quarantine: 1, reject: 2 };
  const pRank = rank[policy.toLowerCase()];
  const spRank = rank[subPolicy.toLowerCase()];
  if (pRank === undefined || spRank === undefined) return []; // nonstandard value -- don't guess
  if (spRank >= pRank) return [];

  return [
    makeVuln(
      url,
      A.dmarcSubdomainPolicyWeakerThanDomainPolicy,
      `DMARC sp=${subPolicy} is weaker than p=${policy}. Mail claiming to be from any subdomain of ${domain} (including subdomains that don't exist) is evaluated against the weaker sp= policy.`,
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
          code: `_dmarc.${domain}. IN TXT "v=DMARC1; p=${policy}; sp=${policy}; rua=mailto:dmarc@${domain}"`,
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
      // A wildcard record answers here with the domain's SPF or DMARC text.
      if (
        flat.some(
          (r) =>
            r.includes("v=DKIM1") ||
            (/^(?:DKIM1)?$/i.test(recordTag(r, "v") ?? "") &&
              recordTag(r, "p") !== undefined),
        )
      ) {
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
      const rec = flat.find((r) => /\bp\s*=/.test(r));
      return rec ? { sel, record: rec } : null;
    } catch {
      return null;
    }
  }

  const results = await Promise.allSettled(DKIM_WEAK_KEY_SELECTORS.map(probe));

  for (const r of results) {
    if (r.status !== "fulfilled" || !r.value) continue;
    const { sel, record } = r.value;

    const kMatch = record.match(/\bk\s*=\s*([a-z0-9]+)/i);
    const keyType = (kMatch?.[1] ?? "rsa").toLowerCase();
    if (keyType !== "rsa") continue; // ed25519 etc. -- fixed size, not evaluated here

    // The key may be folded, with a space wherever a line ended.
    const key = record.match(/\bp\s*=([A-Za-z0-9+/=\s]*)/)?.[1].trim();
    if (!key) continue; // empty p= is a revoked key, not a size issue

    let modulusLength: number | undefined;
    try {
      const der = Buffer.from(key, "base64");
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

export async function checkMTASTS(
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
export async function checkMTASTSPolicyFile(
  domain: string,
  url: string,
  fetchPolicy: typeof safeFetch = safeFetch,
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
    const res = await fetchPolicy(policyUrl, {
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

export async function checkTLSRPT(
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
    if (!recordTag(tlsRptRecord, "rua")) {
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

  // No l= tag at all is rare and not confidently a bug, and an empty one is
  // valid BIMI (opts out of a logo).
  const logoUrl = recordTag(record, "l");
  if (!logoUrl) return [];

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
  resolve = {
    a: (name: string) => dns.resolve4(name),
    aaaa: (name: string) => dns.resolve6(name),
  },
): Promise<Vulnerability[]> {
  try {
    const records = await withDeadline(resolveMxOnce(domain), 4000);
    // No MX at all is dns-mx-record-missing's job, not this check's.
    if (records.length !== 1) return [];
    // Mail providers give one name with several servers behind it, and a
    // sender tries each of its addresses (RFC 5321 5.1).
    const addresses = await Promise.allSettled(
      [resolve.a, resolve.aaaa].map((ask) =>
        withDeadline(ask(records[0].exchange), DNS_LOOKUP_TIMEOUT_MS),
      ),
    );
    if (addresses.some((r) => r.status === "fulfilled" && r.value?.length > 1))
      return [];
    return [
      makeVuln(
        url,
        A.noBackupMxServer,
        `Only a single MX server exists for ${domain} (${records[0].exchange}), with no lower-priority fallback.`,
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
  resolve = {
    a: (name: string) => dns.resolve4(name),
    aaaa: (name: string) => dns.resolve6(name),
  },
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
      withDeadline(resolve.a(host), DNS_LOOKUP_TIMEOUT_MS),
      withDeadline(resolve.aaaa(host), DNS_LOOKUP_TIMEOUT_MS),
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
