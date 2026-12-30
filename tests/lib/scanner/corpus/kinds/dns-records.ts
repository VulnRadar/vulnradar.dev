import { vi } from "vitest";
import { extractCheckId } from "@/lib/scanner/check-id";
import dnsChecks from "@/lib/scanner/checks-data/dns.json";
import emailChecks from "@/lib/scanner/checks-data/email.json";
import { withDnsMemo } from "@/lib/scanner/dns-memo";
import { extractRootDomain } from "@/lib/scanner/root-domain";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing } from "../_harness";
import { casesWith, storedDns } from "../_probe-fixtures";

/**
 * The DNSSEC, name server, CAA and mail checks over a case's dns.json. Their
 * findings carry the async layer's ids, so each is read back to the checks
 * that document it (dns.json's emittedAs), as the tls-certificate kind does.
 */

vi.doMock("@/lib/config/runtime-config", () => ({ getSetting: vi.fn() }));
// The module reads its time limits from settings, and those from the database.
const {
  axfrRecordCount,
  checkCAAPermissive,
  checkDanglingCNAME,
  checkDNSKEYRecord,
  checkDNSSEC,
  checkDSRecord,
  checkNSCount,
  checkSOARefresh,
  checkSOASerialStale,
  checkTLSARecord,
  checkZoneTransfer,
} = await import("@/lib/scanner/async/dns");
const {
  checkBackupMX,
  checkBIMI,
  checkDanglingMX,
  checkDKIM,
  checkDKIMWeakKey,
  checkDMARC,
  checkDMARCSubdomainPolicy,
  checkMTASTS,
  checkMTASTSPolicyFile,
  checkMX,
  checkMXHostnameCname,
  checkSPF,
  checkSPFChain,
  checkTLSRPT,
  mailPostureOf,
  readMxState,
  readSpf,
} = await import("@/lib/scanner/async/mail");
const {
  checkNsProviderConcentration,
  checkNullMxRecommended,
  checkWildcardDns,
} = await import("@/lib/scanner/checks/dns");
vi.doUnmock("@/lib/config/runtime-config");

const EMITS = [
  "async-potential-subdomain-takeover-via-dangling-cname",
  "async-dangling-cname-record",
  "async-dnskey-record-missing",
  "async-dnssec-validation-failing",
  "async-single-authoritative-nameserver",
  "async-dns-zone-transfer-axfr-allowed-from-public-ips",
  "async-missing-spf-record",
  "async-weak-spf-record-all-",
  "async-spf-exceeds-10-dns-lookup-limit",
  "async-spf-redirect-loop",
  "async-caa-record-present-but-restricts-no-certificate-authority",
  "async-dnssec-ds-record-missing",
  "async-missing-dmarc-record",
  "async-dmarc-subdomain-policy-weaker-than-domain-policy",
  "async-dkim-public-key-uses-a-weak-rsa-key-size",
  "async-mail-server-host-does-not-exist",
  "async-mx-hostname-is-a-cname-rfc-violation-",
  "async-mta-sts-mode-not-enforcing",
  "async-mta-sts-policy-file-missing",
  "async-mx-record-missing",
  "async-no-backup-mx-server",
  "async-soa-refresh-interval-too-high",
  "async-caa-record-restricts-wildcard-certificates-only",
  "async-tls-rpt-record-missing-rua-reporting-uri",
  "async-dmarc-pct-below-100",
  "async-dmarc-policy-set-to-none",
  "async-no-dkim-records-found",
  "async-spf-uses-deprecated-ptr-mechanism",
  "async-bimi-logo-url-does-not-meet-bimi-requirements",
  "async-dnssec-not-enabled",
  "async-soa-serial-looks-stale-date-based-convention-",
  "async-tlsa-dane-record-missing",
  "async-mta-sts-record-missing",
  "async-tls-rpt-record-missing",
  "async-dmarc-missing-aggregate-report-address-rua-",
];
/** These are reported under the id they are documented by. */
const OWN_IDS = [
  "dns-ns-single-provider-concentration",
  "dns-wildcard-record-present",
  "dns-null-mx-recommended",
];

/** One transfer message of a stated number of records: length, then header. */
function axfrMessage(records: number): Buffer {
  const message = Buffer.alloc(14);
  message.writeUInt16BE(12, 0);
  message.writeUInt16BE(records, 8);
  return message;
}

/** A per-scan memo in which every lookup is already answered by dns.json. */
class StoredAnswers extends Map<string, Promise<unknown>> {
  constructor(private answer: ReturnType<typeof storedDns>["lookup"]) {
    super();
  }
  override get(key: string) {
    const [, type, name] = /^(\w+):(.*)$/.exec(key)!;
    const stored = this.answer(name, type as "txt");
    // dns.json holds a record whole; the resolver hands it over in pieces.
    return type === "txt"
      ? stored.then((records) => (records as string[]).map((r) => [r]))
      : stored;
  }
}

const documents = new Map([
  ...EMITS.map((emitted): [string, string[]] => [
    emitted,
    ([...dnsChecks, ...emailChecks] as { id: string; emittedAs?: string[] }[])
      .filter((check) => check.emittedAs?.includes(emitted))
      .map((check) => check.id),
  ]),
  ...OWN_IDS.map((id): [string, string[]] => [id, [id]]),
]);

const results = new Map<string, Firing[]>();
for (const c of casesWith("dns.json")) {
  const { lookup, hasAnswer, table } = storedDns(c);
  const { url } = c.response;
  const host = new URL(url).hostname;
  // Mail is a matter for the registrable domain, as checkDNSSecurity has it.
  const mailDomain = extractRootDomain(host);
  const addresses = {
    a: (name: string) => lookup(name, "a") as Promise<string[]>,
    aaaa: (name: string) => lookup(name, "aaaa") as Promise<string[]>,
  };
  const findings = [
    ...(await checkDanglingCNAME(host, url, {
      cname: (name) => lookup(name, "cname") as Promise<string[]>,
      ...addresses,
    })),
    ...(await checkDNSKEYRecord(host, url, hasAnswer)),
    ...(await checkDSRecord(host, url, hasAnswer)),
    ...(await checkDNSSEC(host, url, {
      validated: async (name) => {
        const validated = table[name]?.validated;
        return Promise.allSettled([
          {
            ad: validated === true,
            servfail: validated === false || validated === null,
          },
        ]);
      },
      hasAnswer,
      withoutValidation: async (name) => table[name]?.validated !== null,
    })),
    ...(
      await withDnsMemo(
        () =>
          Promise.all([
            checkNSCount(host, url),
            checkSOARefresh(host, url),
            checkSOASerialStale(host, url),
            checkNsProviderConcentration(host, url),
            checkWildcardDns(mailDomain, url),
            checkNullMxRecommended(host, url),
            readSpf(mailDomain).then(async (spf) => {
              const mail = [checkMX(mailDomain, url, spf)];
              // As checkDNSSecurity has it: these protect mail that flows.
              const posture = mailPostureOf(await readMxState(mailDomain), spf);
              if (posture === "active" || posture === "unknown")
                mail.push(
                  checkBackupMX(mailDomain, url, addresses),
                  checkBIMI(mailDomain, url),
                  checkDKIM(mailDomain, url),
                  checkTLSRPT(mailDomain, url),
                  checkMTASTS(mailDomain, url),
                  checkTLSARecord(mailDomain, url, hasAnswer),
                );
              return (await Promise.all(mail)).flat();
            }),
            checkZoneTransfer(host, url, {
              addressesOf: addresses.a,
              transfer: async (_domain, address) => {
                const server = Object.values(table).find((entry) =>
                  entry.a?.includes(address),
                );
                const sent = (server?.axfr ?? []).map(axfrMessage);
                const count = axfrRecordCount(Buffer.concat(sent)) ?? 0;
                return { open: count >= 2, recordCount: count };
              },
            }),
            checkSPF(mailDomain, url),
            checkSPFChain(mailDomain, url),
            checkCAAPermissive(host, url),
            checkDMARC(mailDomain, url),
            checkDMARCSubdomainPolicy(mailDomain, url),
            checkDKIMWeakKey(mailDomain, url),
            checkDanglingMX(mailDomain, url, addresses),
            checkMXHostnameCname(mailDomain, url),
            checkMTASTSPolicyFile(mailDomain, url, async (address) => {
              const policy = table[new URL(address).hostname]?.policy;
              if (!policy) throw new Error("no server answers");
              return new Response(policy.body, { status: policy.status });
            }),
          ]),
        new StoredAnswers(lookup),
      )
    ).flat(),
  ];
  results.set(
    c.id,
    findings.flatMap((f) =>
      (documents.get(extractCheckId(f.id)) ?? []).map((checkId) => ({
        checkId,
        severity: f.severity,
        evidence: f.evidence,
      })),
    ),
  );
}

export const kind: CorpusKind = {
  name: "dns-records",
  checkIds: new Set([...documents.values()].flat()),
  applies: (c: CorpusCase) => results.has(c.id),
  run: (c: CorpusCase) => ({ fired: results.get(c.id) ?? [], errored: [] }),
};
