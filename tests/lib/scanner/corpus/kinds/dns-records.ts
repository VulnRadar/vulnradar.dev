import { vi } from "vitest";
import { extractCheckId } from "@/lib/scanner/check-id";
import dnsChecks from "@/lib/scanner/checks-data/dns.json";
import emailChecks from "@/lib/scanner/checks-data/email.json";
import { withDnsMemo } from "@/lib/scanner/dns-memo";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing } from "../_harness";
import { casesWith, storedDns } from "../_probe-fixtures";

/**
 * The DNSSEC, name server and SPF checks over a case's dns.json. Their
 * findings carry the async layer's ids, so each is read back to the checks
 * that document it (dns.json's emittedAs), as the tls-certificate kind does.
 */

vi.doMock("@/lib/config/runtime-config", () => ({ getSetting: vi.fn() }));
// The module reads its time limits from settings, and those from the database.
const {
  axfrRecordCount,
  checkDanglingCNAME,
  checkDNSKEYRecord,
  checkDNSSEC,
  checkNSCount,
  checkZoneTransfer,
} = await import("@/lib/scanner/async/dns");
const { checkSPF, checkSPFChain } = await import("@/lib/scanner/async/mail");
vi.doUnmock("@/lib/config/runtime-config");

const EMITS = [
  "async-potential-subdomain-takeover-via-dangling-cname",
  "async-dangling-cname-record",
  "async-dnskey-record-missing",
  "async-dnssec-validation-failing",
  "async-single-authoritative-nameserver",
  "async-dns-zone-transfer-axfr-allowed-from-public-ips",
  "async-weak-spf-record-all-",
  "async-spf-exceeds-10-dns-lookup-limit",
  "async-spf-redirect-loop",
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

const documents = new Map(
  EMITS.map((emitted) => [
    emitted,
    ([...dnsChecks, ...emailChecks] as { id: string; emittedAs?: string[] }[])
      .filter((check) => check.emittedAs?.includes(emitted))
      .map((check) => check.id),
  ]),
);

const results = new Map<string, Firing[]>();
for (const c of casesWith("dns.json")) {
  const { lookup, hasAnswer, table } = storedDns(c);
  const { url } = c.response;
  const host = new URL(url).hostname;
  const findings = [
    ...(await checkDanglingCNAME(host, url, {
      cname: (name) => lookup(name, "cname") as Promise<string[]>,
      a: (name) => lookup(name, "a") as Promise<string[]>,
      aaaa: (name) => lookup(name, "aaaa") as Promise<string[]>,
    })),
    ...(await checkDNSKEYRecord(host, url, hasAnswer)),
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
            checkZoneTransfer(host, url, {
              addressesOf: (name) => lookup(name, "a") as Promise<string[]>,
              transfer: async (_domain, address) => {
                const server = Object.values(table).find((entry) =>
                  entry.a?.includes(address),
                );
                const sent = (server?.axfr ?? []).map(axfrMessage);
                const count = axfrRecordCount(Buffer.concat(sent)) ?? 0;
                return { open: count >= 2, recordCount: count };
              },
            }),
            checkSPF(host, url),
            checkSPFChain(host, url),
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
