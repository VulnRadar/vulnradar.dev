import { excerpt, type CheckHit } from "../check-types";
import { extractRootDomain } from "../root-domain";
import type { CheckPack, DnsPackCheck, DnsPackContext } from "./types";

/**
 * Check pack: DNS and email record depth.
 *
 * Eleven checks over records the scan can read from the zone: the delegation
 * (NS names that do not exist or are aliases), the SOA timers, and the mail
 * authentication records (SPF, DMARC, BIMI, TLS-RPT). Every one fires on a
 * value that is present in a record, never on a record that is missing: an
 * absent SPF or DMARC record is already reported by the checks in
 * checks/email.ts and async-checks.ts, which win every tie.
 *
 * What the existing checks already say, so these do not repeat it: SPF ptr,
 * +all, multiple records, macros, include targets without SPF, the ten lookup
 * limit and redirect loops; DMARC sp= weaker than p=, a rua that is not a
 * URI, two records; MX that is an alias or an IP literal; BIMI without a
 * certificate; a TLS-RPT record with no rua at all; SOA refresh and serial.
 *
 * Mail records live at the registrable domain, so every check reads the zone
 * of the scanned host (the same name checkDNSSecurity calls mailDomain). A
 * lookup that does not answer (a timeout, a spent budget, a name outside what
 * the scan reached) is unknown and stays quiet; only NXDOMAIN and an empty
 * answer count as answers.
 */

/** A real record is a few hundred characters; the cap bounds every regex below. */
const MAX_RECORD_CHARS = 4096;
/** Nameserver names looked up per scan: the pack's lookup budget is small. */
const NS_NAMES_LOOKED_UP = 4;
/** SPF terms read, and distinct names looked up to count void lookups. */
const SPF_TERMS_READ = 40;
const SPF_VOID_LOOKUPS = 5;
/** RFC 7208 section 4.6.4: more than two void lookups is a permanent error. */
const SPF_VOID_LIMIT = 2;
/** RFC 1912 section 2.2 suggests an expire of two to four weeks. */
const SOA_EXPIRE_FLOOR_SECONDS = 604_800;
/** An ip4 mechanism covering 2^20 addresses or more. */
const IP4_WIDE_PREFIX = 12;
/** An ip6 mechanism of /24 or shorter: far above the /32 of a whole provider. */
const IP6_WIDE_PREFIX = 24;

const RFC_7208 = "https://datatracker.ietf.org/doc/html/rfc7208";
const RFC_7489 = "https://datatracker.ietf.org/doc/html/rfc7489";
const RFC_8460 = "https://datatracker.ietf.org/doc/html/rfc8460";
const RFC_2181 = "https://datatracker.ietf.org/doc/html/rfc2181";
const RFC_1912 = "https://datatracker.ietf.org/doc/html/rfc1912";

/** Every pattern that reads a record, exported so the test can hold each to linear time. */
export const PATTERNS = {
  spfMechanism:
    /^[+\-~?]?(a|mx|include|exists)(?::([^\s/]+))?(?:\/\d{1,3}(?:\/\d{1,3})?)?$/i,
  spfRedirect: /^redirect=(\S+)$/i,
  spfIp4: /^\+?ip4:(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?$/i,
  spfIp6: /^\+?ip6:([0-9a-f:.]{2,45})(?:\/(\d{1,3}))?$/i,
  reportUri: /^(?:mailto:[^\s@,;]+@[^\s@,;]+|https:\/\/[^\s,;]+)$/i,
};

const zoneOf = (ctx: DnsPackContext): string => extractRootDomain(ctx.hostname);

const nameOf = (raw: string): string =>
  raw.trim().toLowerCase().replace(/\.$/, "");

const inZone = (name: string, zone: string): boolean =>
  name === zone || name.endsWith(`.${zone}`);

/**
 * The TXT strings at a name: [] when the name answered with none, null when
 * the lookup did not answer, which proves nothing about the name.
 */
async function txtAt(
  ctx: DnsPackContext,
  name: string,
): Promise<string[] | null> {
  const answer = await ctx.resolve(name, "txt");
  if ("records" in answer)
    return answer.records.map((r) => r.slice(0, MAX_RECORD_CHARS));
  return answer.error === "ENODATA" || answer.error === "ENOTFOUND" ? [] : null;
}

/** The one SPF record at the zone; two records are another check's finding. */
async function spfOf(ctx: DnsPackContext): Promise<string | null> {
  const txt = await txtAt(ctx, zoneOf(ctx));
  const spf = (txt ?? []).filter((r) => /^v=spf1(?:\s|$)/i.test(r.trim()));
  return spf.length === 1 ? spf[0]!.trim() : null;
}

async function dmarcOf(ctx: DnsPackContext): Promise<string | null> {
  const txt = await txtAt(ctx, `_dmarc.${zoneOf(ctx)}`);
  const found = (txt ?? []).filter((r) => /^v=DMARC1\s*;/i.test(r.trim()));
  return found.length === 1 ? found[0]!.trim() : null;
}

/** The tag=value pairs of a DMARC or TLS-RPT record, first one of a tag wins. */
function tagsOf(record: string): Map<string, string> {
  const tags = new Map<string, string>();
  for (const part of record.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    if (!tags.has(key)) tags.set(key, part.slice(eq + 1).trim());
  }
  return tags;
}

const short = (value: string, max = 60): string =>
  value.length > max ? `${value.slice(0, max - 3)}...` : value;

// ── Delegation ──────────────────────────────────────────────────────────────

/**
 * The nameserver names the scanned host is delegated to, with what a CNAME
 * query for each answered: its own NS records when it is a delegated
 * subdomain, and its zone's.
 */
async function nameserverAnswers(ctx: DnsPackContext) {
  const zone = zoneOf(ctx);
  const named = new Map<string, string>();
  if (ctx.hostname !== zone)
    for (const n of ctx.records.ns) named.set(nameOf(n), ctx.hostname);
  const zoneNs = await ctx.resolve(zone, "ns");
  if ("records" in zoneNs)
    for (const n of zoneNs.records)
      if (!named.has(nameOf(n))) named.set(nameOf(n), zone);
  named.delete("");
  // A CNAME query is the cheapest way to ask both questions at once: NXDOMAIN
  // means the name does not exist at all, a record means the name is an alias.
  return Promise.all(
    [...named].slice(0, NS_NAMES_LOOKED_UP).map(async ([name, owner]) => ({
      name,
      owner,
      answer: await ctx.resolve(name, "cname"),
    })),
  );
}

/** "a and b" for the names that own the delegations a finding is about. */
const ownersOf = (found: { owner: string }[]): string =>
  [...new Set(found.map((f) => f.owner))].join(" and ");

const nsNameDoesNotExist: DnsPackCheck = {
  id: "dns-ns-name-does-not-exist",
  title: "Nameserver in the Delegation Does Not Exist",
  shortTitle: "NS Name Does Not Exist",
  category: "dns",
  severity: "high",
  description:
    "The zone lists a nameserver whose own name does not exist in DNS (NXDOMAIN), so the delegation points at a server nobody can reach.",
  riskImpact:
    "Resolvers that pick that nameserver get no answer and retry another one, so some lookups for your domain are slow or fail. If the name sits under a domain nobody has registered, whoever registers it can create that host and answer queries for your whole zone, which is a takeover of every record in it.",
  explanation:
    "A delegation names its nameservers by hostname, and a resolver has to resolve that hostname before it can ask the server anything. This check resolved each of the zone's nameserver names and the resolver answered that the name does not exist. The evidence class is observed: NXDOMAIN is read straight from the answer. What was not checked is whether the domain above that name is registered, and that is the difference between a dead server (reliability) and a claimable one (a hijack), so the severity assumes the worse case. Typical causes are a DNS provider that was shut down, a vanity nameserver whose glue was deleted, and a domain that lapsed. It looks only at names the scan reached, so a nameserver name outside the scanned host's own records is not asked about when the scan started from a subdomain.",
  fixSteps: [
    "Find the nameserver that does not resolve in the evidence and check at your registrar whether it is still listed for the domain.",
    "Remove it from the delegation, or restore the host record if the server is still wanted.",
    "If the name's domain has expired, renew or re-register it at once, or stop using it for delegation.",
    "Check the delegation from a resolver outside your network after the change, and again after the old TTL has passed.",
  ],
  codeExamples: [
    {
      label: "Resolve each nameserver name",
      language: "bash",
      code: "dig +short NS example.com\n# ns1.example.net.\n# ns2.gone-provider.example.\ndig ns2.gone-provider.example A\n# status: NXDOMAIN   <- this one is the problem",
    },
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc1034#section-4.2",
    "https://datatracker.ietf.org/doc/html/rfc1912#section-2.3",
    "https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/02-Configuration_and_Deployment_Management_Testing/10-Test_for_Subdomain_Takeover",
  ],
  cwe: "CWE-284",
  owasp: "A05:2021",
  seoDescription:
    "Finds a delegation that lists a nameserver whose name does not exist, a lame or claimable NS. What it risks and how to fix it.",
  evidenceClass: "observed",
  evidenceNote:
    "A nameserver the zone is delegated to was resolved and the resolver said the name does not exist.",
  async run(ctx) {
    const gone = (await nameserverAnswers(ctx)).filter(
      (n) => "error" in n.answer && n.answer.error === "ENOTFOUND",
    );
    if (gone.length === 0) return null;
    const list = gone.map((n) => n.name).join(", ");
    return {
      evidence: `${ownersOf(gone)} is delegated to ${list}, and DNS answers NXDOMAIN for ${gone.length === 1 ? "that name" : "those names"}.`,
      excerpts: gone.map((n) => excerpt("DNS answer", `${n.name}: NXDOMAIN`)),
    };
  },
};

const nsNameIsCname: DnsPackCheck = {
  id: "dns-ns-name-is-cname",
  title: "Nameserver Name Is an Alias (CNAME)",
  shortTitle: "NS Name Is a CNAME",
  category: "dns",
  severity: "low",
  description:
    "A nameserver the zone is delegated to is itself a CNAME, which the DNS specification forbids for the target of an NS record.",
  riskImpact:
    "Resolvers differ in how they treat an aliased nameserver: some follow it, some treat the delegation as broken and fail the lookup. The zone then resolves for some visitors and not others, and the failures follow the resolver, which makes them hard to reproduce.",
  explanation:
    "RFC 2181 section 10.3 says the name used as the value of an NS record must not be an alias. The check asked for a CNAME at each nameserver name and got one back. Whoever manages the alias target can also change where your delegation really points, so the nameserver name's owner and the target's owner are both in the trust path for the zone. The class is observed: the CNAME is read from the answer. The severity is low because most large resolvers tolerate it, which is also why it survives unnoticed.",
  fixSteps: [
    "Replace the NS value with the alias target, or give the nameserver name an A and AAAA record of its own instead of a CNAME.",
    "Update the glue at the registrar if the nameserver is inside the zone.",
    "Look the delegation up from two or three public resolvers after the change.",
  ],
  codeExamples: [
    {
      label: "An NS name must have addresses, not an alias",
      language: "dns",
      code: "; wrong\nexample.com.      IN NS    ns1.example.com.\nns1.example.com.  IN CNAME dns-host.provider.example.\n\n; right\nexample.com.      IN NS    ns1.example.com.\nns1.example.com.  IN A     192.0.2.53",
    },
  ],
  references: [`${RFC_2181}#section-10.3`, RFC_1912],
  cwe: "CWE-16",
  owasp: "A05:2021",
  seoDescription:
    "Finds a nameserver name that is a CNAME, which RFC 2181 forbids and some resolvers refuse. What it breaks and how to fix it.",
  evidenceClass: "observed",
  evidenceNote:
    "A nameserver the zone is delegated to answered a CNAME query with an alias.",
  async run(ctx) {
    const aliased = (await nameserverAnswers(ctx)).flatMap((n) =>
      "records" in n.answer && n.answer.records.length > 0
        ? [
            {
              name: n.name,
              owner: n.owner,
              target: nameOf(n.answer.records[0]!),
            },
          ]
        : [],
    );
    if (aliased.length === 0) return null;
    return {
      evidence: `${ownersOf(aliased)} is delegated to ${aliased.map((a) => a.name).join(", ")}, and ${aliased.length === 1 ? "it is" : "they are"} a CNAME instead of a host with addresses.`,
      excerpts: aliased.map((a) =>
        excerpt("DNS answer", `${a.name} CNAME ${a.target}`),
      ),
    };
  },
};

// ── SOA timers ──────────────────────────────────────────────────────────────

async function soaOf(ctx: DnsPackContext) {
  const answer = await ctx.resolve(zoneOf(ctx), "soa");
  return "records" in answer ? answer.records : null;
}

const SOA_EXAMPLE = {
  label: "A SOA with sane timers",
  language: "dns",
  code: "example.com. IN SOA ns1.example.net. hostmaster.example.com. (\n  2026010101 ; serial\n  7200       ; refresh: 2 hours\n  900        ; retry: 15 minutes\n  1209600    ; expire: 2 weeks\n  3600 )     ; negative cache TTL",
};

const soaExpireUnderAWeek: DnsPackCheck = {
  id: "dns-soa-expire-under-a-week",
  title: "SOA Expire Timer Is Under a Week",
  shortTitle: "SOA Expire Under a Week",
  category: "dns",
  severity: "low",
  description:
    "The zone's SOA record sets expire below seven days, so a secondary nameserver that cannot reach the primary stops answering for the zone sooner than the usual two to four weeks.",
  riskImpact:
    "If the primary is unreachable for longer than the expire value (a provider outage over a long weekend is enough), every secondary that relies on zone transfers drops the zone and answers SERVFAIL for your whole domain, website and mail included.",
  explanation:
    "The expire field is how long a secondary keeps serving a zone after it last reached the primary. RFC 1912 section 2.2 suggests two to four weeks so that a primary outage is a problem for the operator, not for visitors. The check read the SOA at the zone apex and found expire under 604800 seconds. It is observed, not guessed: the number is in the record. The severity is low because providers that run their own anycast fleet do not use zone transfers between servers, so the timer there never starts counting.",
  fixSteps: [
    "Raise the expire value in the SOA to at least 1209600 (two weeks).",
    "If a managed DNS provider owns the SOA, ask them or check whether the zone is transferred at all before spending time on it.",
    "Keep refresh well below expire so a secondary always gets several attempts before the zone lapses.",
  ],
  codeExamples: [SOA_EXAMPLE],
  references: [
    `${RFC_1912}#section-2.2`,
    "https://datatracker.ietf.org/doc/html/rfc1035#section-3.3.13",
  ],
  cwe: "CWE-16",
  owasp: "A05:2021",
  seoDescription:
    "Finds a SOA expire timer under one week, which lets secondary nameservers drop your zone during a long primary outage.",
  evidenceClass: "observed",
  evidenceNote:
    "The zone's SOA record was read and its expire field is under 604800 seconds.",
  async run(ctx) {
    const soa = await soaOf(ctx);
    if (!soa || !(soa.expire > 0) || soa.expire >= SOA_EXPIRE_FLOOR_SECONDS)
      return null;
    return {
      evidence: `The SOA record for ${zoneOf(ctx)} sets expire to ${soa.expire} seconds (${days(soa.expire)}), under the 604800 (7 days) floor.`,
      excerpts: [excerpt("SOA", soaText(soa))],
    };
  },
};

const soaExpireBeforeRefresh: DnsPackCheck = {
  id: "dns-soa-expire-before-refresh",
  title: "SOA Expire Is Not Longer Than Refresh",
  shortTitle: "SOA Expire Before Refresh",
  category: "dns",
  severity: "low",
  description:
    "The zone's SOA record sets expire at or below refresh, so a secondary's timer for dropping the zone runs out before it is due to check for a new copy.",
  riskImpact:
    "A secondary that polls on the refresh interval can expire the zone between two polls and answer SERVFAIL for your domain, even though the primary was up the whole time.",
  explanation:
    "A secondary asks the primary for the zone every refresh seconds and discards the zone if it has not heard back for expire seconds. When expire is not larger than refresh, the discard deadline arrives before the next scheduled poll, so the zone survives only if a NOTIFY message triggers an earlier transfer. The check compared the two numbers in the SOA record, which is an observed fact. The severity is low because the timers mean nothing to a provider that does not use zone transfers.",
  fixSteps: [
    "Set expire to several times refresh, and at least two weeks.",
    "Keep retry below refresh so a failed poll is tried again before the next one is due.",
    "If the values are generated by your DNS provider, ask them whether the zone is transferred to secondaries before changing anything.",
  ],
  codeExamples: [SOA_EXAMPLE],
  references: [
    `${RFC_1912}#section-2.2`,
    "https://datatracker.ietf.org/doc/html/rfc1035#section-3.3.13",
  ],
  cwe: "CWE-16",
  owasp: "A05:2021",
  seoDescription:
    "Finds a SOA record whose expire is not longer than refresh, so a secondary can drop the zone before it polls again.",
  evidenceClass: "observed",
  evidenceNote:
    "The zone's SOA record was read and its expire field is not larger than its refresh field.",
  async run(ctx) {
    const soa = await soaOf(ctx);
    if (!soa || !(soa.expire > 0) || !(soa.refresh > 0)) return null;
    if (soa.expire > soa.refresh) return null;
    return {
      evidence: `The SOA record for ${zoneOf(ctx)} sets expire to ${soa.expire} seconds and refresh to ${soa.refresh} seconds, so the zone can expire before the next refresh.`,
      excerpts: [excerpt("SOA", soaText(soa))],
    };
  },
};

function soaText(soa: {
  nsname: string;
  hostmaster: string;
  serial: number;
  refresh: number;
  retry: number;
  expire: number;
  minttl: number;
}): string {
  return `${soa.nsname} ${soa.hostmaster} serial=${soa.serial} refresh=${soa.refresh} retry=${soa.retry} expire=${soa.expire} minttl=${soa.minttl}`;
}

function days(seconds: number): string {
  const d = seconds / 86_400;
  return `${Number.isInteger(d) ? d : d.toFixed(1)} days`;
}

// ── SPF ─────────────────────────────────────────────────────────────────────

const SPF_FIX_EXAMPLE = (domain: string) => ({
  label: "Read the record back",
  language: "bash",
  code: `dig +short TXT ${domain} | grep spf1`,
});

/** The SPF terms after v=spf1, capped so a huge record costs nothing. */
const spfTerms = (record: string): string[] =>
  record
    .split(/\s+/)
    .slice(1, SPF_TERMS_READ + 1)
    .filter(Boolean);

interface VoidProbe {
  term: string;
  type: "a" | "mx" | "txt";
  name: string;
  /** a: only NXDOMAIN is certain, for either address family. Others: no answer either. */
  nxdomainOnly: boolean;
}

/** The terms whose lookup stays inside the zone, which is all a pack may ask about. */
function voidProbes(record: string, zone: string): VoidProbe[] {
  const probes: VoidProbe[] = [];
  for (const term of spfTerms(record)) {
    const m = PATTERNS.spfMechanism.exec(term);
    const redirect = PATTERNS.spfRedirect.exec(term);
    const mech = redirect ? "redirect" : m?.[1]?.toLowerCase();
    const raw = redirect ? redirect[1] : (m?.[2] ?? zone);
    if (!mech || !raw || raw.includes("%")) continue;
    const name = nameOf(raw);
    if (!inZone(name, zone)) continue;
    const type =
      mech === "a" || mech === "exists" ? "a" : mech === "mx" ? "mx" : "txt";
    probes.push({ term, type, name, nxdomainOnly: mech === "a" });
  }
  return probes;
}

const spfVoidLookups: DnsPackCheck = {
  id: "email-spf-void-lookups",
  title: "SPF Record Has More Than Two Void Lookups",
  shortTitle: "SPF Void Lookups Over Two",
  category: "email",
  severity: "low",
  description:
    "The SPF record points at names inside the domain that return nothing, and more than two of them. RFC 7208 tells receivers to treat that as a permanent error.",
  riskImpact:
    "A receiver that enforces the void lookup limit stops evaluating SPF and returns permerror for mail that reaches those terms, so the -all or ~all at the end of the record never applies. With DMARC, that mail then depends on DKIM alone.",
  explanation:
    "A void lookup is a DNS query made while evaluating SPF that returns NXDOMAIN or an empty answer. RFC 7208 section 4.6.4 says implementations SHOULD stop at more than two and return permerror. This check counts only terms whose target is inside the scanned domain, because those are the names the scan may query, so a record can have more voids than are reported here. For a: terms only NXDOMAIN is counted, since a name with no A record may still have an AAAA record that serves IPv6 senders. The usual cause is a mail server that was decommissioned while its a: or mx: term stayed in the record. The class is observed: each void is a lookup answer. The severity is low because the limit is a SHOULD and receivers differ in whether they enforce it.",
  fixSteps: [
    "Delete the a:, mx:, include: or exists: terms whose names no longer exist.",
    "Keep the record under ten DNS-querying terms in total and replace rarely changing includes with ip4: or ip6: ranges where the sender publishes them.",
    "Re-run an SPF checker against the domain and confirm there are no void lookups left.",
  ],
  codeExamples: [
    {
      label: "Drop the terms that return nothing",
      language: "dns",
      code: '; before: three names that no longer exist\n"v=spf1 a:old-mail1.example.com a:old-mail2.example.com a:old-mail3.example.com include:_spf.google.com -all"\n\n; after\n"v=spf1 include:_spf.google.com -all"',
    },
    SPF_FIX_EXAMPLE("example.com"),
  ],
  references: [
    `${RFC_7208}#section-4.6.4`,
    "https://www.rfc-editor.org/rfc/rfc7208#section-11.1",
  ],
  cwe: "CWE-16",
  owasp: "A05:2021",
  seoDescription:
    "Finds an SPF record with more than two void lookups, which RFC 7208 says should end in a permanent error for the receiver.",
  evidenceClass: "observed",
  evidenceNote:
    "Names the SPF record points at inside the domain were looked up and more than two returned nothing.",
  confidence: 90,
  async run(ctx) {
    const zone = zoneOf(ctx);
    const record = await spfOf(ctx);
    if (!record) return null;
    const probes = voidProbes(record, zone);
    if (probes.length <= SPF_VOID_LIMIT) return null;

    const distinct = [
      ...new Map(probes.map((p) => [`${p.type} ${p.name}`, p])).values(),
    ].slice(0, SPF_VOID_LOOKUPS);
    const answers = new Map<
      string,
      "nxdomain" | "empty" | "found" | "unknown"
    >();
    await Promise.all(
      distinct.map(async (p) => {
        const answer = await ctx.resolve(p.name, p.type);
        answers.set(
          `${p.type} ${p.name}`,
          "records" in answer
            ? answer.records.length > 0
              ? "found"
              : "empty"
            : answer.error === "ENOTFOUND"
              ? "nxdomain"
              : answer.error === "ENODATA"
                ? "empty"
                : "unknown",
        );
      }),
    );
    const voids = probes.filter((p) => {
      const a = answers.get(`${p.type} ${p.name}`);
      return a === "nxdomain" || (a === "empty" && !p.nxdomainOnly);
    });
    if (voids.length <= SPF_VOID_LIMIT) return null;
    return {
      evidence: `The SPF record for ${zone} has ${voids.length} terms whose lookup returns nothing: ${voids.map((v) => v.term).join(", ")}. RFC 7208 limits void lookups to two.`,
      excerpts: [
        excerpt("SPF record", record),
        ...voids.map((v) =>
          excerpt(
            "Void lookup",
            `${v.term} (${v.type.toUpperCase()} ${v.name}: ${answers.get(`${v.type} ${v.name}`) === "nxdomain" ? "NXDOMAIN" : "no answer"})`,
          ),
        ),
      ],
    };
  },
};

/** An SPF ip4 or ip6 term that lets mail pass, with its address and prefix length. */
interface SpfAddress {
  term: string;
  family: 4 | 6;
  address: string;
  /** The mask length, or the address length when the term has none. */
  prefix: number;
}

function spfAddresses(record: string): SpfAddress[] {
  const out: SpfAddress[] = [];
  for (const term of spfTerms(record)) {
    const v4 = PATTERNS.spfIp4.exec(term);
    if (v4) {
      const octets = v4[1]!.split(".").map(Number);
      const prefix = v4[2] === undefined ? 32 : Number(v4[2]);
      if (octets.every((o) => o <= 255) && prefix <= 32)
        out.push({ term, family: 4, address: v4[1]!, prefix });
      continue;
    }
    const v6 = PATTERNS.spfIp6.exec(term);
    if (v6) {
      const prefix = v6[2] === undefined ? 128 : Number(v6[2]);
      if (prefix <= 128)
        out.push({ term, family: 6, address: v6[1]!.toLowerCase(), prefix });
    }
  }
  return out;
}

/** RFC 1918, loopback, link-local and carrier-grade NAT for v4; ULA, link-local and ::1 for v6. */
function isPrivateAddress(a: SpfAddress): boolean {
  if (a.family === 4) {
    const [o1, o2] = a.address.split(".").map(Number) as [number, number];
    return (
      o1 === 10 ||
      o1 === 127 ||
      (o1 === 172 && o2 >= 16 && o2 <= 31) ||
      (o1 === 192 && o2 === 168) ||
      (o1 === 169 && o2 === 254) ||
      (o1 === 100 && o2 >= 64 && o2 <= 127)
    );
  }
  if (a.address === "::1") return true;
  const first = parseInt(a.address.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

const spfIpRangeTooWide: DnsPackCheck = {
  id: "email-spf-ip-range-too-wide",
  title: "SPF Record Authorizes a Very Large Address Range",
  shortTitle: "SPF Range Too Wide",
  category: "email",
  severity: "medium",
  description: `The SPF record lets mail pass from an ip4: block of /${IP4_WIDE_PREFIX} or larger, or an ip6: block of /${IP6_WIDE_PREFIX} or larger, which is more than a million IPv4 addresses.`,
  riskImpact:
    "Anyone who can send from any address in that block, a customer of a hosting or ISP range for example, can send mail as your domain and pass SPF. The record reads as locked down, and the -all at the end is still there, but the allow list in front of it covers machines you do not control.",
  explanation:
    "An ip4: or ip6: mechanism passes every address in its network. A single company rarely sends mail from a block this size; the usual cause is a typo in the prefix length (/8 for /28), a range copied from a firewall rule, or 0.0.0.0/0 pasted to make a failing test stop. The check reads the mask length from the record, so the class is observed. Private ranges are left to the check that names them, because a wide private range is not reachable from the internet. A prefix of /0 authorizes the whole address space and is reported as high. Be aware that a legitimately large network owner may publish a block this size on purpose: the evidence names the range so you can confirm it is yours.",
  fixSteps: [
    "Replace the range with the addresses your mail servers actually send from, or with the include: your mail provider documents.",
    "If the range is yours and every host in it is trusted, keep it and treat this finding as reviewed.",
    "Send a test message and read the Authentication-Results header to confirm SPF still passes for your real senders.",
  ],
  codeExamples: [
    {
      label: "Narrow the range",
      language: "dns",
      code: '; wrong: a /8 where a /28 was meant\n"v=spf1 ip4:203.0.0.0/8 -all"\n\n; right\n"v=spf1 ip4:203.0.113.0/28 -all"',
    },
  ],
  references: [`${RFC_7208}#section-5.6`, `${RFC_7208}#section-10.1`],
  cwe: "CWE-290",
  owasp: "A07:2021",
  seoDescription:
    "Finds an SPF record that authorizes a huge ip4 or ip6 block, so anyone in that range can send as your domain and pass.",
  evidenceClass: "observed",
  evidenceNote:
    "An ip4 or ip6 term in the SPF record covers a very large range, read from its prefix length.",
  confidence: 92,
  async run(ctx) {
    const record = await spfOf(ctx);
    if (!record) return null;
    const wide = spfAddresses(record).filter(
      (a) =>
        !isPrivateAddress(a) &&
        a.prefix <= (a.family === 4 ? IP4_WIDE_PREFIX : IP6_WIDE_PREFIX),
    );
    if (wide.length === 0) return null;
    const hit: CheckHit = {
      evidence: `The SPF record for ${zoneOf(ctx)} authorizes ${wide.map((w) => w.term).join(", ")}, ${wide.length === 1 ? "a range" : "ranges"} far larger than one organization's mail servers.`,
      excerpts: [
        excerpt("SPF record", record),
        ...wide.map((w) => excerpt("Wide range", w.term)),
      ],
    };
    return wide.some((w) => w.prefix === 0)
      ? { ...hit, severity: "high" }
      : hit;
  },
};

const spfPrivateAddress: DnsPackCheck = {
  id: "email-spf-private-address-authorized",
  title: "SPF Record Authorizes a Private or Loopback Address",
  shortTitle: "SPF Authorizes Private Address",
  category: "email",
  severity: "info",
  description:
    "The SPF record lists an address from a private, loopback, link-local or carrier-grade NAT range, which no receiving server on the internet will ever see mail from.",
  riskImpact:
    "The term does nothing for delivery and publishes part of your internal addressing to anyone who runs dig. The mail server it was meant to cover is most likely not covered at all, and mail from it is judged against the rest of the record.",
  explanation:
    "A receiving server compares the connecting address with the SPF record, and a connection from a private range is never what it sees across the public internet. Seeing one in the record usually means someone copied the mail server's internal address instead of its public one, or an old on-premises relay is still listed. The check reads the address out of the record, so the class is observed. It is informational: the term is harmless to the policy, it is a leak and a sign that the intended sender is missing.",
  fixSteps: [
    "Replace the private address with the public address the mail server connects from, or with your provider's include:.",
    "Remove the term if the server is gone.",
    "Look at the outbound mail's Received headers to confirm which public address the receiver actually sees.",
  ],
  codeExamples: [
    {
      label: "Public address instead of internal",
      language: "dns",
      code: '; wrong\n"v=spf1 ip4:10.0.4.25 -all"\n\n; right\n"v=spf1 ip4:203.0.113.25 -all"',
    },
  ],
  references: [
    `${RFC_7208}#section-5.6`,
    "https://datatracker.ietf.org/doc/html/rfc1918",
  ],
  cwe: "CWE-200",
  owasp: "A05:2021",
  seoDescription:
    "Finds an SPF record listing a private or loopback address, which receivers never see and which leaks internal addressing.",
  evidenceClass: "observed",
  evidenceNote:
    "An ip4 or ip6 term in the SPF record is an address from a private, loopback or link-local range.",
  async run(ctx) {
    const record = await spfOf(ctx);
    if (!record) return null;
    const priv = spfAddresses(record).filter(isPrivateAddress);
    if (priv.length === 0) return null;
    return {
      evidence: `The SPF record for ${zoneOf(ctx)} authorizes ${priv.map((p) => p.term).join(", ")}, ${priv.length === 1 ? "an address" : "addresses"} outside the public internet.`,
      excerpts: [
        excerpt("SPF record", record),
        ...priv.map((p) => excerpt("Private address", p.term)),
      ],
    };
  },
};

// ── DMARC ───────────────────────────────────────────────────────────────────

const dmarcInvalidTagValue: DnsPackCheck = {
  id: "email-dmarc-invalid-tag-value",
  title: "DMARC Record Has a Tag With an Invalid Value",
  shortTitle: "DMARC Invalid Tag Value",
  category: "email",
  severity: "medium",
  description:
    "The DMARC record has a p, sp, pct, adkim or aspf tag whose value is not one the specification allows, so a receiver does not apply the policy as written.",
  riskImpact:
    "A domain that wrote p=rejected believes spoofed mail is being rejected. A receiver that cannot read the policy falls back to p=none when the record has a valid rua address, or ignores the record when it does not, so spoofed mail is delivered.",
  explanation:
    "RFC 7489 section 6.6.3 says a record without a valid p tag, or with an sp tag that is not valid, is treated as p=none when a rua address is present, and as if no record had been published otherwise. The other tags are discarded or ignored when they hold a value outside their set. The check reads the record at the zone's _dmarc name and compares each of p and sp against none, quarantine and reject, pct against 0 to 100, and adkim and aspf against r and s. The class is observed: the value is read from the record. Typos such as rejected or quarantined are the common cause. A missing p tag, two DMARC records and a missing rua are other checks' findings, not this one's.",
  fixSteps: [
    "Correct the value in the evidence: p and sp take none, quarantine or reject; pct is a whole number from 0 to 100; adkim and aspf take r or s.",
    "Publish the fixed record and wait for the TTL.",
    "Check it with a DMARC validator, and read the next aggregate report to confirm receivers apply the policy.",
  ],
  codeExamples: [
    {
      label: "A policy value receivers can read",
      language: "dns",
      code: '_dmarc.example.com. IN TXT "v=DMARC1; p=rejected; rua=mailto:dmarc@example.com"   ; wrong\n_dmarc.example.com. IN TXT "v=DMARC1; p=reject; rua=mailto:dmarc@example.com"     ; right',
    },
  ],
  references: [`${RFC_7489}#section-6.3`, `${RFC_7489}#section-6.6.3`],
  cwe: "CWE-1286",
  owasp: "A05:2021",
  seoDescription:
    "Finds a DMARC record with an invalid p, sp, pct, adkim or aspf value, so receivers fall back to p=none or ignore it.",
  evidenceClass: "observed",
  evidenceNote:
    "A tag in the DMARC record holds a value outside what the specification allows for it.",
  async run(ctx) {
    const record = await dmarcOf(ctx);
    if (!record) return null;
    const tags = tagsOf(record);
    const bad: string[] = [];
    for (const key of ["p", "sp"]) {
      const v = tags.get(key);
      if (v !== undefined && !/^(?:none|quarantine|reject)$/i.test(v))
        bad.push(`${key}=${short(v, 30)}`);
    }
    const pct = tags.get("pct");
    if (pct !== undefined && !(/^\d{1,3}$/.test(pct) && Number(pct) <= 100))
      bad.push(`pct=${short(pct, 30)}`);
    for (const key of ["adkim", "aspf"]) {
      const v = tags.get(key);
      if (v !== undefined && !/^[rs]$/i.test(v))
        bad.push(`${key}=${short(v, 30)}`);
    }
    if (bad.length === 0) return null;
    return {
      evidence: `The DMARC record at _dmarc.${zoneOf(ctx)} has ${bad.length === 1 ? "an invalid value" : "invalid values"}: ${bad.join(", ")}.`,
      excerpts: [excerpt("DMARC record", record)],
    };
  },
};

// ── BIMI and TLS-RPT ────────────────────────────────────────────────────────

const bimiDmarcNotEnforced: DnsPackCheck = {
  id: "email-bimi-dmarc-not-enforced",
  title: "BIMI Record Published Without Enforced DMARC",
  shortTitle: "BIMI Without Enforced DMARC",
  category: "email",
  severity: "info",
  description:
    "The domain publishes a BIMI record, but its DMARC policy is p=none or applies to under 100% of mail, which mailbox providers do not accept for showing a brand logo.",
  riskImpact:
    "The logo is never displayed, so the effort of preparing the image and the certificate buys nothing. The same DMARC policy also lets spoofed mail from the domain through, which is the problem the logo was meant to help recipients spot.",
  explanation:
    "BIMI asks a mailbox provider to show a logo next to mail that passes DMARC, and the BIMI specification requires the domain to be at p=quarantine or p=reject and to apply the policy to all mail (pct 100). The check found a BIMI record at default._bimi and a DMARC record whose policy is p=none or whose pct is below 100. The class is observed: both records are read directly. It differs from the check for a BIMI record with no certificate: that one is about the logo's own document, this one is about the DMARC policy it depends on, and both can apply to one domain. A domain with no DMARC record at all is not reported here, because a missing record is another check's finding.",
  fixSteps: [
    "Move the DMARC policy to p=quarantine or p=reject once the aggregate reports show your own mail passing.",
    "Set pct=100 or drop the tag.",
    "Wait for the policy to be live for a few weeks of reports before expecting a mailbox provider to show the logo.",
  ],
  codeExamples: [
    {
      label: "DMARC that BIMI accepts",
      language: "dns",
      code: '_dmarc.example.com. IN TXT "v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@example.com"',
    },
  ],
  references: [
    "https://bimigroup.org/implementation-guide/",
    `${RFC_7489}#section-6.3`,
  ],
  cwe: "CWE-16",
  owasp: "A05:2021",
  seoDescription:
    "Finds a BIMI record on a domain whose DMARC is p=none or under 100 percent, so no mailbox provider will show the logo.",
  evidenceClass: "observed",
  evidenceNote:
    "A BIMI record and a DMARC record that does not enforce a policy on all mail were both read from DNS.",
  async run(ctx) {
    const zone = zoneOf(ctx);
    const bimi = (await txtAt(ctx, `default._bimi.${zone}`))?.find((r) =>
      /^v=BIMI1\s*;/i.test(r.trim()),
    );
    if (!bimi) return null;
    const dmarc = await dmarcOf(ctx);
    if (!dmarc) return null;
    const tags = tagsOf(dmarc);
    const policy = tags.get("p")?.toLowerCase();
    const pct = tags.get("pct");
    const reason =
      policy === "none"
        ? "p=none"
        : (policy === "quarantine" || policy === "reject") &&
            pct !== undefined &&
            /^\d{1,3}$/.test(pct) &&
            Number(pct) < 100
          ? `pct=${pct}`
          : null;
    if (!reason) return null;
    return {
      evidence: `default._bimi.${zone} publishes a BIMI record, and the DMARC record at _dmarc.${zone} has ${reason}, which BIMI does not accept.`,
      excerpts: [
        excerpt("BIMI record", bimi.trim()),
        excerpt("DMARC record", dmarc),
      ],
    };
  },
};

async function tlsRptRecords(ctx: DnsPackContext): Promise<string[]> {
  const txt = await txtAt(ctx, `_smtp._tls.${zoneOf(ctx)}`);
  return (txt ?? [])
    .map((r) => r.trim())
    .filter((r) => /^v=TLSRPTv1\s*;/i.test(r));
}

const TLS_RPT_EXAMPLE = (domain: string) => ({
  label: "One TLS-RPT record",
  language: "dns",
  code: `_smtp._tls.${domain}. IN TXT "v=TLSRPTv1; rua=mailto:tls-reports@${domain}"`,
});

const tlsRptRuaInvalidUri: DnsPackCheck = {
  id: "email-tls-rpt-rua-invalid-uri",
  title: "TLS-RPT Report Address Is Not a mailto or https URI",
  shortTitle: "TLS-RPT Invalid rua",
  category: "email",
  severity: "low",
  description:
    "The TLS-RPT record has a rua value that is not a mailto: or https: URI, so senders have nowhere valid to deliver SMTP TLS failure reports.",
  riskImpact:
    "TLS-RPT is the only report that tells you a sender could not negotiate TLS with your mail server, or that someone is downgrading the connection. With an address a sender cannot parse, those reports are never delivered and a downgrade or a broken certificate goes unseen.",
  explanation:
    "RFC 8460 section 3 defines rua as a comma-separated list of URIs, each starting mailto: or https:. The check reads the single TLS-RPT record at _smtp._tls and tests each entry of rua against that shape. The class is observed: the entries are read from the record. The usual mistake is a bare address without mailto:. A missing rua tag is a different check, and so is more than one record.",
  fixSteps: [
    "Prefix every report mailbox with mailto: and separate several destinations with commas.",
    "Use an https: URL only if you run an endpoint that accepts the JSON reports by POST.",
    "Send yourself a test report, or wait for the first report from a large sender, to confirm delivery.",
  ],
  codeExamples: [TLS_RPT_EXAMPLE("example.com")],
  references: [`${RFC_8460}#section-3`],
  cwe: "CWE-16",
  owasp: "A05:2021",
  seoDescription:
    "Finds a TLS-RPT record whose rua is not a mailto or https URI, so SMTP TLS failure reports are never delivered.",
  evidenceClass: "observed",
  evidenceNote:
    "The TLS-RPT record's rua tag has an entry that is not a mailto: or https: URI.",
  async run(ctx) {
    const records = await tlsRptRecords(ctx);
    if (records.length !== 1) return null;
    const rua = tagsOf(records[0]!).get("rua");
    if (rua === undefined) return null;
    const bad = rua
      .split(",")
      .map((u) => u.trim())
      .filter((u) => !PATTERNS.reportUri.test(u));
    if (bad.length === 0) return null;
    return {
      evidence: `The TLS-RPT record at _smtp._tls.${zoneOf(ctx)} has a rua entry that is not a mailto: or https: URI: ${bad.map((u) => `"${short(u, 80)}"`).join(", ")}.`,
      excerpts: [excerpt("TLS-RPT record", records[0]!)],
    };
  },
};

const tlsRptMultipleRecords: DnsPackCheck = {
  id: "email-tls-rpt-multiple-records",
  title: "Multiple TLS-RPT Records Published",
  shortTitle: "Multiple TLS-RPT Records",
  category: "email",
  severity: "low",
  description:
    "_smtp._tls returns more than one TXT record beginning v=TLSRPTv1. RFC 8460 tells senders to act as if the domain had no TLS-RPT policy at all.",
  riskImpact:
    "No sender delivers TLS failure reports, because none of them will pick one record out of two. A downgrade or a broken certificate on your mail server is invisible while the record set looks configured.",
  explanation:
    "RFC 8460 section 3 says that when the number of TLS-RPT records found is not one, senders must assume the recipient domain does not implement TLS-RPT. A second record usually comes from onboarding a reporting service whose guide says to add a record, while the first one is still there. The check counts the TXT records at _smtp._tls that start with v=TLSRPTv1. The class is observed: the count is the number of answers.",
  fixSteps: [
    "Keep one TLS-RPT record and delete the others.",
    "Put every report destination in that one record's rua, comma-separated.",
    "Look the name up again to confirm one record is returned.",
  ],
  codeExamples: [
    {
      label: "One record, two destinations",
      language: "dns",
      code: '_smtp._tls.example.com. IN TXT "v=TLSRPTv1; rua=mailto:tls@example.com,https://reports.vendor.example/tlsrpt"',
    },
  ],
  references: [`${RFC_8460}#section-3`],
  cwe: "CWE-16",
  owasp: "A05:2021",
  seoDescription:
    "Finds two or more TLS-RPT records at _smtp._tls, which RFC 8460 says senders must treat as no TLS-RPT policy.",
  evidenceClass: "observed",
  evidenceNote:
    "More than one TXT record beginning v=TLSRPTv1 was read at the zone's _smtp._tls name.",
  async run(ctx) {
    const records = await tlsRptRecords(ctx);
    if (records.length < 2) return null;
    return {
      evidence: `_smtp._tls.${zoneOf(ctx)} returns ${records.length} TLS-RPT records, and RFC 8460 says senders must then assume there is no TLS-RPT policy.`,
      excerpts: records.map((r) => excerpt("TLS-RPT record", r)),
    };
  },
};

export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  // The order is the order of the lookups against the pack's small budget:
  // delegation first, because a claimable nameserver is the one to find.
  dnsChecks: [
    nsNameDoesNotExist,
    nsNameIsCname,
    soaExpireUnderAWeek,
    soaExpireBeforeRefresh,
    dmarcInvalidTagValue,
    bimiDmarcNotEnforced,
    tlsRptRuaInvalidUri,
    tlsRptMultipleRecords,
    spfIpRangeTooWide,
    spfPrivateAddress,
    spfVoidLookups,
  ],
  pathProbes: [],
  referenced: [],
};
