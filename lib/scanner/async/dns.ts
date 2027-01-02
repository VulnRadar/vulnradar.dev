/**
 * The other DNS checks: DNSSEC, CAA, name servers, SOA, dangling CNAMEs, zone
 * transfer, and checkDNSSecurity, which runs them all together.
 */

import * as dns from "dns/promises";
import { createConnection } from "net";
import type { Vulnerability } from "@/lib/scanner/types";
import { ASYNC_CHECKS as A } from "@/lib/scanner/async-check-catalog";
import { isPrivateIP } from "@/lib/scanner/safe-fetch";
import { extractRootDomain } from "@/lib/scanner/root-domain";
import {
  resolveDnsRecords,
  recordDnsRecords,
  hasAnyDnsRecords,
  type DnsRecords,
} from "@/lib/scanner/dns-records";
import {
  withDnsMemo,
  resolveMxOnce,
  resolveNsOnce,
  resolveSoaOnce,
  resolveCnameOnce,
  resolveCaaOnce,
} from "@/lib/scanner/dns-memo";
import { withDeadline } from "@/lib/scanner/_helpers";
import { makeVuln } from "@/lib/scanner/async-finding";
import { getSetting } from "@/lib/config/runtime-config";
import {
  checkNsProviderConcentration,
  checkWildcardDns,
  checkNullMxRecommended,
} from "@/lib/scanner/checks/dns";
import { runDnsPacks } from "@/lib/scanner/probe-runner";
import type { PackMainResponse } from "@/lib/scanner/packs/types";
import {
  DNS_LOOKUP_TIMEOUT_MS,
  resolveWithin,
} from "@/lib/scanner/async/shared";
import {
  checkSPF,
  checkDMARC,
  checkDKIM,
  checkMTASTS,
  checkTLSRPT,
  checkMTASTSPolicyFile,
  checkSPFChain,
  checkBackupMX,
  checkMXHostnameCname,
  checkDanglingMX,
  checkDMARCSubdomainPolicy,
  checkBIMI,
  checkDKIMWeakKey,
  readSpf,
  mailPostureOf,
  readMxState,
  checkMX,
} from "@/lib/scanner/async/mail";

/** What each validating resolver says about the name. */
function askValidatingResolvers(
  domain: string,
): Promise<PromiseSettledResult<{ ad: boolean; servfail: boolean }>[]> {
  // Query Google and Cloudflare DoH in parallel, both validating resolvers:
  // the AD (Authenticated Data) flag says the answer validated, and Status 2
  // (SERVFAIL) is what a validating resolver returns instead of an answer it
  // could not validate.
  const answer = (d: { AD?: unknown; Status?: unknown }) => ({
    ad: d.AD === true,
    servfail: d.Status === 2,
  });
  return Promise.allSettled([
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
}

export async function checkDNSSEC(
  domain: string,
  url: string,
  {
    validated = askValidatingResolvers,
    hasAnswer = dohHasAnswer,
    withoutValidation = dohAnswersWithoutValidation,
  } = {},
): Promise<Vulnerability[]> {
  const answered = (await validated(domain)).flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );

  // If both DoH resolvers failed (network error, timeout), we cannot determine
  // DNSSEC status. Skip rather than false-positive every site.
  if (answered.length === 0) return [];

  if (answered.some((a) => a.ad)) return [];
  const refused = answered.some((a) => a.servfail);

  // The AD flag alone cannot tell "never signed" from "signed and broken",
  // and those two want opposite advice. The chain, read with validation off
  // so a broken zone still shows what it publishes, separates them: nothing
  // published is a domain that never turned DNSSEC on; one half published is
  // owned by the two records-missing checks; both halves published with a
  // resolver refusing to answer is a chain that does not validate.
  let zone = domain;
  let chain = await readDnssecChain(zone, hasAnswer);
  // www publishes no keys of its own: the zone it is in holds them, and a
  // broken zone takes every name in it down.
  if (refused && chain && !chain.dnskey && !chain.ds) {
    zone = extractRootDomain(domain);
    if (zone !== domain) chain = await readDnssecChain(zone, hasAnswer);
  }
  if (!chain) return [];

  if (chain.dnskey && chain.ds) {
    if (!refused) return [];
    // A SERVFAIL on its own is also what an unreachable nameserver produces.
    // Asking again with checking disabled tells the two apart: if the answer
    // comes back once validation is off, validation is what failed.
    if (!(await withoutValidation(domain, "A"))) return [];
    return [
      makeVuln(
        url,
        A.dnssecValidationFailing,
        `${zone} publishes DNSKEY records and the parent zone publishes a DS record, but validating resolvers refuse to answer for ${domain}: its DNSSEC signatures do not validate.`,
        `A validating DoH resolver returned SERVFAIL for ${domain}, and the same query with checking disabled (cd) was answered normally.`,
        "Every client behind a validating resolver gets no address for this domain at all, so it is down for them while it resolves normally from any resolver that does not validate. Google Public DNS, Cloudflare 1.1.1.1, Quad9 and many ISP resolvers validate, so this is a partial outage that the operator's own machine usually cannot reproduce.",
        "Validation fails when the chain from the parent's DS record to the zone's own signatures breaks. The usual causes are a DS record at the registrar that no longer matches any DNSKEY after a key rollover or a move to a new DNS provider, and RRSIG signatures that expired because the zone stopped being re-signed.",
        [
          "Compare the DS record at your registrar with the zone's current KSK: the DS digest must match a published DNSKEY with flags 257.",
          "If the zone moved providers or rolled its key, publish the new DS at the registrar, or remove the DS entirely to fall back to unsigned while you fix signing.",
          "Check RRSIG expiry dates and confirm the DNS host is still re-signing the zone.",
          `Diagnose: https://dnsviz.net/d/${zone}/dnssec/ or dig +dnssec +cd A ${domain}`,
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

  // An empty value names no authority, which forbids them all (RFC 8659 4.2).
  const hasIssue = records.some((r) => typeof r.issue === "string");
  if (hasIssue) return []; // "issue" alone protects non-wildcard issuance,
  // and (per the fallback rule above) wildcard issuance too when
  // "issuewild" is absent.

  const hasIssuewild = records.some((r) => typeof r.issuewild === "string");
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

/** The zone's SOA record. It is at the top of the zone: www has none. */
function readZoneSoa(domain: string) {
  return withDeadline(
    resolveSoaOnce(domain).catch((err: unknown) => {
      const zone = extractRootDomain(domain);
      if (zone === domain) throw err;
      return resolveSoaOnce(zone);
    }),
    4000,
  );
}

export async function checkSOARefresh(
  domain: string,
  url: string,
): Promise<Vulnerability[]> {
  try {
    const soa = await readZoneSoa(domain);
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
    const soa = await readZoneSoa(domain);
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
  hasAnswer = dohHasAnswer,
): Promise<{ dnskey: boolean; ds: boolean } | null> {
  const [dnskey, ds] = await Promise.all([
    hasAnswer(domain, "DNSKEY"),
    hasAnswer(domain, "DS"),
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
  hasAnswer = dohHasAnswer,
): Promise<Vulnerability[]> {
  const chain = await readDnssecChain(domain, hasAnswer);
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
  hasAnswer = dohHasAnswer,
): Promise<Vulnerability[]> {
  const chain = await readDnssecChain(domain, hasAnswer);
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
  hasAnswer = dohHasAnswer,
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
  // yet the right next step for an unsigned zone. Neither is it for a signed
  // zone with no DS record, which every resolver reads as unsigned.
  const [signed, delegated] = await Promise.all([
    hasAnswer(domain, "DNSKEY"),
    hasAnswer(domain, "DS"),
  ]);
  if (!signed || delegated === false) return [];

  const results = await Promise.all(
    exchanges.map((mx) => hasAnswer(`_25._tcp.${mx}`, "TLSA")),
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
  [/\.(?:blob|web)\.core\.windows\.net$/i, "Azure Blob Storage"],
  [/\.azurefd\.net$/i, "Azure Front Door"],
  [/\.azurecontainer\.io$/i, "Azure Container Instances"],
  [/\.azure-api\.net$/i, "Azure API Management"],
  [/\.trydiscourse\.com$/i, "Discourse"],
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
  [/\.custhelp\.com$/i, "Oracle Service Cloud"],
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
  resolve = {
    cname: resolveCnameOnce,
    a: (name: string) => dns.resolve4(name),
    aaaa: (name: string) => dns.resolve6(name),
  },
): Promise<Vulnerability[]> {
  try {
    let cnames: string[];
    try {
      cnames = await withDeadline(resolve.cname(domain), DNS_LOOKUP_TIMEOUT_MS);
    } catch {
      return []; // No CNAME record — not applicable
    }
    if (!cnames.length) return [];
    const cnameTarget = cnames[0];

    try {
      await withDeadline(resolve.a(cnameTarget), DNS_LOOKUP_TIMEOUT_MS);
      return []; // CNAME target resolves — not dangling
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      if (code !== "ENOTFOUND" && code !== "ENODATA") return [];
      if (code === "ENODATA") {
        try {
          const v6 = await withDeadline(
            resolve.aaaa(cnameTarget),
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
 * How many records the messages of a transfer hold so far, or null while the
 * next one can still decide. An older server sends one record a message, so
 * the first message alone, the zone's SOA, does not tell an open transfer from
 * a server that stops there.
 */
export function axfrRecordCount(data: Buffer): number | null {
  let count = 0;
  let at = 0;
  while (data.length >= at + 14) {
    const answers = data.readUInt16BE(at + 8);
    // An error code, or an answer with nothing in it, ends the transfer.
    if ((data[at + 5] & 0x0f) !== 0 || answers === 0) return 0;
    count += answers;
    if (count >= 2) return count;
    at += 2 + data.readUInt16BE(at);
  }
  return null;
}

/**
 * Opens a raw TCP connection to a nameserver and sends an AXFR query.
 * A real zone transfer starts with the zone's SOA record and contains
 * every record in the zone, so a properly-restricted server refusing the
 * transfer answers with no records, or with a bare SOA and nothing after it;
 * an open one answers with two or more. Confirmed against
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
      clearTimeout(deadline);
      socket.destroy();
      resolve(result);
    };
    // The socket's own timeout starts again with every byte that arrives.
    const deadline = setTimeout(
      () => finish({ open: false, recordCount: 0 }),
      5000,
    );
    socket.on("connect", () => socket.write(buildAxfrQuery(domain)));
    socket.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      data = Buffer.concat([data, buf]);
      const count = axfrRecordCount(data);
      if (count !== null) finish({ open: count >= 2, recordCount: count });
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
  {
    addressesOf = (host: string) => dns.resolve4(host),
    transfer = probeAxfr,
  } = {},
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
      const addrs = await withDeadline(addressesOf(ns), DNS_LOOKUP_TIMEOUT_MS);
      ip = addrs[0];
    } catch {
      continue;
    }
    // A malicious NS record could point at internal infrastructure
    // (DNS rebinding); refuse to open a raw socket to a private target.
    if (!ip || isPrivateIP(ip)) continue;

    const result = await transfer(domain, ip);
    if (result.open) {
      return [
        makeVuln(
          url,
          A.dnsZoneTransferAxfrAllowedFromPublicIps,
          `The authoritative nameserver ${ns} (${ip}) completed a full AXFR zone transfer for ${domain} to an unauthenticated client, returning at least ${result.recordCount} records.`,
          `AXFR query to ${ns} (${ip}) for ${domain} returned at least ${result.recordCount} resource records instead of being refused.`,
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
 * Ceiling for the packs' DNS checks, which run after the established
 * sub-checks inside the same memo.
 */
const DNS_PACK_BUDGET_MS = 4000;

/** Left of the branch ceiling when the packs give up, so the branch is not. */
const DNS_PACK_MARGIN_MS = 500;

/**
 * What the packs' DNS checks may spend: their own ceiling, capped by what is
 * left of the branch's (the 28 sub-checks, checkMX and the record fetch have
 * already used `elapsedMs` of it). Zero or less means there is no time for
 * them. A slow resolver day costs the packs' findings, never the 28 the
 * branch already has.
 */
export function dnsPackBudgetMs(branchMs: number, elapsedMs: number): number {
  return Math.min(
    DNS_PACK_BUDGET_MS,
    branchMs - elapsedMs - DNS_PACK_MARGIN_MS,
  );
}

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
  mainResponse: () => Promise<PackMainResponse | null> = async () => null,
  /** Called when a check was dropped, so the branch reports as not complete. */
  onDropped: () => void = () => {},
): Promise<Vulnerability[]> {
  return withDnsMemo(() =>
    runDNSSecurityChecks(domain, url, mailDomain, mainResponse, onDropped),
  );
}

async function runDNSSecurityChecks(
  domain: string,
  url: string,
  mailDomain: string,
  mainResponse: () => Promise<PackMainResponse | null>,
  onDropped: () => void,
): Promise<Vulnerability[]> {
  const startedAt = Date.now();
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
  let records: DnsRecords | null = null;
  try {
    records = await resolveDnsRecords(domain);
    if (hasAnyDnsRecords(records)) recordDnsRecords(domain, records);
  } catch {
    /* structured DNS capture never affects findings */
  }

  // The packs' DNS checks read the record set just captured, so the names it
  // holds are never looked up twice; anything else goes through this same
  // memo, with a budget per pack.
  if (records && hasAnyDnsRecords(records)) {
    const budget = dnsPackBudgetMs(
      await getSetting("SCANNER_ASYNC_BRANCH_TIMEOUT_MS"),
      Date.now() - startedAt,
    );
    const packs =
      budget > 0
        ? await resolveWithin<Vulnerability[] | null>(
            runDnsPacks({ records, url, mainResponse, onCutOff: onDropped }),
            budget,
            null,
          ).catch(() => null)
        : null;
    if (packs) findings.push(...packs);
    else onDropped();
  }

  return findings;
}
