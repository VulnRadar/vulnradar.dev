import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PATTERNS, pack } from "@/lib/scanner/packs/dns-email-depth";
import { PACKS } from "@/lib/scanner/packs";
import { runDnsPacks } from "@/lib/scanner/probe-runner";
import { extractCheckId } from "@/lib/scanner/check-id";
import { assertLinear } from "../inventory/_assert-linear";
import { casesWith, storedDns } from "../corpus/_probe-fixtures";
import type {
  DnsAnswer,
  DnsLookupType,
  DnsPackContext,
} from "@/lib/scanner/packs/types";
import type { DnsRecords } from "@/lib/scanner/dns-records";

/**
 * The dns-email-depth pack: record values the zone publishes, read from
 * DNS. The corpus cases under tests/fixtures/scanner-corpus/dns-email-depth
 * are the real-shaped answers; this file holds the rules around them.
 */

const CHECKS = pack.dnsChecks;
const byId = (id: string) => CHECKS.find((c) => c.id === id)!;
const cases = casesWith("dns.json").filter((c) =>
  c.id.startsWith("dns-email-depth/"),
);

const expectOf = (dir: string) =>
  JSON.parse(readFileSync(path.join(dir, "expect.json"), "utf8")) as {
    kind: string;
    mustFire: string[];
    mustNotFire: string[] | "*";
  };

const records = (over: Partial<DnsRecords> = {}): DnsRecords => ({
  hostname: "example.test",
  resolvedAt: "2026-01-01T00:00:00.000Z",
  a: [],
  aaaa: [],
  cname: [],
  mx: [],
  ns: [],
  txt: [],
  caa: [],
  soa: null,
  ...over,
});

/** A context whose resolver answers from `table`, keyed "type name", and logs what it was asked. */
function ctxOf(
  table: Record<string, DnsAnswer<DnsLookupType>>,
  own: Partial<DnsRecords> = {},
) {
  const asked: string[] = [];
  const ctx: DnsPackContext = {
    hostname: "example.test",
    records: records(own),
    cnameChain: [],
    resolve: (async (name: string, type: string) => {
      asked.push(`${type} ${name}`);
      return table[`${type} ${name}`] ?? { error: "failed" };
    }) as DnsPackContext["resolve"],
    mainResponse: null,
  };
  return { ctx, asked };
}

const txt = (...records: string[]): DnsAnswer<"txt"> => ({ records });

describe("the dns-email-depth pack", () => {
  it("is 11 dns checks and nothing else", () => {
    expect(CHECKS).toHaveLength(11);
    for (const list of [
      pack.pageChecks,
      pack.tlsChecks,
      pack.pathProbes,
      pack.referenced,
    ])
      expect(list).toEqual([]);
  });

  it("is registered with the other packs", () => {
    expect(PACKS).toContain(pack);
  });

  it("gives every check the metadata a developer can act on", () => {
    for (const c of CHECKS) {
      expect(c.id, c.id).toMatch(/^(?:dns|email)-[a-z0-9-]+$/);
      expect(c.category, c.id).toBe(c.id.startsWith("dns-") ? "dns" : "email");
      expect(c.evidenceClass).toBe("observed");
      expect(c.cwe).toMatch(/^CWE-\d+$/);
      expect(c.owasp).toMatch(/^A\d\d:2021$/);
      expect(c.fixSteps.length, c.id).toBeGreaterThanOrEqual(3);
      expect(c.codeExamples.length, c.id).toBeGreaterThan(0);
      expect(c.evidenceNote, c.id).toMatch(/\.$/);
      expect(c.seoDescription!.length, c.id).toBeGreaterThanOrEqual(90);
      expect(c.seoDescription!.length, c.id).toBeLessThanOrEqual(150);
      expect(c.references.length, c.id).toBeGreaterThanOrEqual(1);
      for (const ref of c.references) expect(ref).toMatch(/^https:\/\//);
    }
  });

  it("writes copy without dashes or middle dots", () => {
    for (const c of CHECKS) {
      const text = JSON.stringify([
        c.title,
        c.shortTitle,
        c.description,
        c.riskImpact,
        c.explanation,
        c.fixSteps,
        c.seoDescription,
        c.evidenceNote,
      ]);
      expect(text, c.id).not.toMatch(/[—–·]/);
    }
  });
});

describe("the patterns", () => {
  it("run in linear time", () => {
    for (const re of Object.values(PATTERNS)) assertLinear(re);
  });

  it("stay inside the per-check time budget on a full-size record", async () => {
    const huge = `v=spf1 ${"a:x.example.test ip4:10.0.0.1/8 ".repeat(200)}`;
    const dmarc = `v=DMARC1; ${"p=reject;pct=1;".repeat(400)}`;
    const table: Record<string, DnsAnswer<DnsLookupType>> = {
      "txt example.test": txt(huge),
      "txt _dmarc.example.test": txt(dmarc),
      "txt default._bimi.example.test": txt("v=BIMI1; l=x"),
      "txt _smtp._tls.example.test": txt(`v=TLSRPTv1; rua=${",".repeat(3000)}`),
    };
    for (const c of CHECKS) {
      const { ctx } = ctxOf(table, { txt: [huge] });
      const started = performance.now();
      await c.run(ctx);
      expect(performance.now() - started, c.id).toBeLessThan(100);
    }
  });
});

describe("the corpus cases", () => {
  it("has a true positive and a look-alike for every check", () => {
    const kinds = (id: string) =>
      new Set(
        cases
          .filter((c) => {
            const e = expectOf(c.dir);
            return (
              e.mustFire.includes(id) ||
              (e.mustNotFire === "*" ? false : e.mustNotFire.includes(id))
            );
          })
          .map((c) => expectOf(c.dir).kind),
      );
    for (const c of CHECKS)
      expect([...kinds(c.id)].sort(), c.id).toEqual([
        "look-alike",
        "true-positive",
      ]);
  });

  for (const c of cases) {
    it(`${c.id} runs through the real runner`, async () => {
      const { records: rec, lookup } = storedDns(c);
      const findings = await runDnsPacks({
        records: rec,
        url: c.response.url,
        mainResponse: async () => null,
        lookup,
        packs: [pack],
      });
      const fired = findings.map((f) => extractCheckId(f.id)).sort();
      const { kind, mustFire } = expectOf(c.dir);
      // A true positive fires what it names and nothing else; a look-alike nothing.
      expect(fired).toEqual(kind === "look-alike" ? [] : [...mustFire].sort());
      for (const f of findings) {
        // The evidence names the zone and what was read from it.
        expect(f.evidence).toContain("example.test");
        expect(f.detectionMethod).toBe("dns-record");
        expect(f.evidenceExcerpts?.length ?? 0).toBeGreaterThan(0);
      }
    });
  }
});

describe("the delegation checks", () => {
  const gone = byId("dns-ns-name-does-not-exist");
  const alias = byId("dns-ns-name-is-cname");

  it("asks one CNAME question per nameserver and reads both checks from it", async () => {
    const { ctx, asked } = ctxOf({
      "ns example.test": { records: ["NS1.Example.test.", "ns2.gone.test"] },
      "cname ns1.example.test": { error: "ENODATA" },
      "cname ns2.gone.test": { error: "ENOTFOUND" },
    });
    expect(await gone.run(ctx)).toMatchObject({
      evidence: expect.stringContaining("ns2.gone.test"),
    });
    expect(await alias.run(ctx)).toBeNull();
    expect(asked.filter((a) => a.startsWith("cname"))).toHaveLength(4);
    expect(new Set(asked).size).toBe(3);
  });

  it("does not read a spent budget, a failed lookup or an empty answer as NXDOMAIN", async () => {
    for (const error of ["budget", "failed", "ENODATA"] as const) {
      const { ctx } = ctxOf({
        "ns example.test": { records: ["ns1.gone.test"] },
        "cname ns1.gone.test": { error },
      });
      expect(await gone.run(ctx), error).toBeNull();
    }
  });

  it("reports an alias with its target", async () => {
    const { ctx } = ctxOf({
      "ns example.test": { records: ["ns1.example.test"] },
      "cname ns1.example.test": { records: ["host.provider.test."] },
    });
    expect(await alias.run(ctx)).toMatchObject({
      excerpts: [{ value: "ns1.example.test CNAME host.provider.test" }],
    });
    expect(await gone.run(ctx)).toBeNull();
  });
});

describe("the SOA checks", () => {
  const soa = (over: Partial<NonNullable<DnsRecords["soa"]>>) => ({
    nsname: "ns1.example.test",
    hostmaster: "h.example.test",
    serial: 1,
    refresh: 7200,
    retry: 900,
    expire: 1209600,
    minttl: 3600,
    ...over,
  });
  const run = (id: string, over: Partial<NonNullable<DnsRecords["soa"]>>) =>
    byId(id).run(ctxOf({ "soa example.test": { records: soa(over) } }).ctx);

  it("fires below a week and not at it", async () => {
    expect(
      await run("dns-soa-expire-under-a-week", { expire: 604799 }),
    ).not.toBeNull();
    expect(
      await run("dns-soa-expire-under-a-week", { expire: 604800 }),
    ).toBeNull();
  });

  it("ignores a zeroed record, which is a provider hiding its timers", async () => {
    expect(await run("dns-soa-expire-under-a-week", { expire: 0 })).toBeNull();
    expect(
      await run("dns-soa-expire-before-refresh", { expire: 0, refresh: 0 }),
    ).toBeNull();
  });

  it("fires when expire is not larger than refresh", async () => {
    expect(
      await run("dns-soa-expire-before-refresh", {
        refresh: 900000,
        expire: 900000,
      }),
    ).not.toBeNull();
    expect(
      await run("dns-soa-expire-before-refresh", {
        refresh: 900000,
        expire: 900001,
      }),
    ).toBeNull();
  });
});

describe("the SPF checks", () => {
  const spf = (record: string) => ctxOf({ "txt example.test": txt(record) });
  const wide = byId("email-spf-ip-range-too-wide");
  const priv = byId("email-spf-private-address-authorized");

  it("calls /12 wide and /13 not, for ip4", async () => {
    expect(
      await wide.run(spf("v=spf1 ip4:203.0.0.0/12 -all").ctx),
    ).not.toBeNull();
    expect(await wide.run(spf("v=spf1 ip4:203.0.0.0/13 -all").ctx)).toBeNull();
  });

  it("calls /24 wide and /25 not, for ip6", async () => {
    expect(
      await wide.run(spf("v=spf1 ip6:2001:db8::/24 -all").ctx),
    ).not.toBeNull();
    expect(await wide.run(spf("v=spf1 ip6:2001:db8::/25 -all").ctx)).toBeNull();
  });

  it("rates the whole address space high and a smaller block as declared", async () => {
    expect(await wide.run(spf("v=spf1 ip4:0.0.0.0/0 -all").ctx)).toMatchObject({
      severity: "high",
    });
    expect(
      (await wide.run(spf("v=spf1 ip4:203.0.0.0/8 -all").ctx)) as {
        severity?: string;
      },
    ).not.toHaveProperty("severity");
  });

  it("does not count a denied range or a private one as wide", async () => {
    expect(await wide.run(spf("v=spf1 -ip4:203.0.0.0/8 -all").ctx)).toBeNull();
    expect(await wide.run(spf("v=spf1 ip4:10.0.0.0/8 -all").ctx)).toBeNull();
    expect(
      await priv.run(spf("v=spf1 ip4:10.0.0.0/8 -all").ctx),
    ).not.toBeNull();
  });

  it("refuses an address with an octet above 255 or a prefix above 32", async () => {
    expect(await wide.run(spf("v=spf1 ip4:300.0.0.0/8 -all").ctx)).toBeNull();
    expect(await priv.run(spf("v=spf1 ip4:10.0.0.1/33 -all").ctx)).toBeNull();
  });

  it("names the private ranges and stops at their edges", async () => {
    for (const ok of [
      "10.1.2.3",
      "127.0.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "169.254.1.1",
      "100.64.0.1",
      "100.127.255.255",
    ])
      expect(
        await priv.run(spf(`v=spf1 ip4:${ok} -all`).ctx),
        ok,
      ).not.toBeNull();
    for (const no of [
      "172.15.0.1",
      "172.32.0.1",
      "192.169.0.1",
      "100.63.0.1",
      "100.128.0.1",
      "11.0.0.1",
    ])
      expect(await priv.run(spf(`v=spf1 ip4:${no} -all`).ctx), no).toBeNull();
    for (const ok of ["::1", "fc00::1", "fd12:3456::25", "fe80::1", "febf::1"])
      expect(
        await priv.run(spf(`v=spf1 ip6:${ok} -all`).ctx),
        ok,
      ).not.toBeNull();
    for (const no of ["2001:db8::1", "fec0::1", "fb00::1", "ff02::1"])
      expect(await priv.run(spf(`v=spf1 ip6:${no} -all`).ctx), no).toBeNull();
  });

  it("stays quiet when the record is missing, doubled or unreadable", async () => {
    expect(await wide.run(ctxOf({}).ctx)).toBeNull();
    expect(
      await wide.run(
        ctxOf({
          "txt example.test": txt("v=spf1 ip4:0.0.0.0/0 -all", "v=spf1 -all"),
        }).ctx,
      ),
    ).toBeNull();
    expect(
      await wide.run(ctxOf({ "txt example.test": { error: "failed" } }).ctx),
    ).toBeNull();
  });

  describe("void lookups", () => {
    const voids = byId("email-spf-void-lookups");
    const run = (
      record: string,
      extra: Record<string, DnsAnswer<DnsLookupType>> = {},
    ) =>
      voids.run(
        ctxOf({
          "txt example.test": txt(record),
          "a o1.example.test": { error: "ENOTFOUND" },
          "a o2.example.test": { error: "ENOTFOUND" },
          "a o3.example.test": { error: "ENOTFOUND" },
          "a ok.example.test": { records: ["192.0.2.1"] },
          "a six.example.test": { error: "ENODATA" },
          "mx m.example.test": { error: "ENODATA" },
          "txt i.example.test": { error: "ENODATA" },
          ...extra,
        }).ctx,
      );

    it("needs three, because two is the limit", async () => {
      expect(
        await run("v=spf1 a:o1.example.test a:o2.example.test -all"),
      ).toBeNull();
      expect(
        await run(
          "v=spf1 a:o1.example.test a:o2.example.test a:o3.example.test -all",
        ),
      ).not.toBeNull();
    });

    it("counts an empty MX and an include with no TXT, but not an a: that only lacks IPv4", async () => {
      expect(
        await run(
          "v=spf1 a:o1.example.test mx:m.example.test include:i.example.test -all",
        ),
      ).not.toBeNull();
      expect(
        await run(
          "v=spf1 a:o1.example.test a:six.example.test a:ok.example.test -all",
        ),
      ).toBeNull();
    });

    it("does not look up a name outside the zone or one with a macro", async () => {
      const { ctx, asked } = ctxOf({
        "txt example.test": txt(
          "v=spf1 a:o1.other.test a:o2.other.test include:%{d}.example.test exists:%{i}._spf.example.test -all",
        ),
      });
      expect(await voids.run(ctx)).toBeNull();
      expect(asked).toEqual(["txt example.test"]);
    });

    it("does not read an unanswered lookup as a void", async () => {
      expect(
        await run(
          "v=spf1 a:o1.example.test a:o2.example.test a:o3.example.test -all",
          { "a o3.example.test": { error: "budget" } },
        ),
      ).toBeNull();
    });

    it("reads the redirect target too", async () => {
      expect(
        await run(
          "v=spf1 a:o1.example.test a:o2.example.test redirect=i.example.test",
        ),
      ).not.toBeNull();
    });

    it("looks up at most five distinct names", async () => {
      const { ctx, asked } = ctxOf({
        "txt example.test": txt(
          `v=spf1 ${Array.from({ length: 12 }, (_, i) => `a:h${i}.example.test`).join(" ")} -all`,
        ),
      });
      await voids.run(ctx);
      expect(asked.filter((a) => a.startsWith("a "))).toHaveLength(5);
    });
  });
});

describe("the DMARC and BIMI checks", () => {
  const invalid = byId("email-dmarc-invalid-tag-value");
  const bimiCheck = byId("email-bimi-dmarc-not-enforced");
  const dmarc = (record: string) =>
    ctxOf({ "txt _dmarc.example.test": txt(record) }).ctx;

  it("names each invalid value", async () => {
    const hit = await invalid.run(
      dmarc(
        "v=DMARC1; p=rejected; sp=reject; pct=101; adkim=x; aspf=s; rua=mailto:a@example.test",
      ),
    );
    expect(hit).toMatchObject({
      evidence: expect.stringContaining("p=rejected, pct=101, adkim=x"),
    });
    expect((hit as { evidence: string }).evidence).not.toContain("sp=");
  });

  it("accepts every legal value, in any case", async () => {
    expect(
      await invalid.run(
        dmarc(
          "v=DMARC1; p=NONE; sp=Quarantine; pct=0; adkim=R; aspf=S; rua=mailto:a@example.test",
        ),
      ),
    ).toBeNull();
  });

  it("leaves two records and a missing record to the existing checks", async () => {
    expect(
      await invalid.run(
        ctxOf({
          "txt _dmarc.example.test": txt("v=DMARC1; p=x", "v=DMARC1; p=y"),
        }).ctx,
      ),
    ).toBeNull();
    expect(await invalid.run(ctxOf({}).ctx)).toBeNull();
  });

  const bimi = txt("v=BIMI1; l=https://example.test/l.svg");
  const both = (dmarcRecord: string) =>
    ctxOf({
      "txt default._bimi.example.test": bimi,
      "txt _dmarc.example.test": txt(dmarcRecord),
    }).ctx;

  it("fires on p=none and on a partial policy, not on an enforced one", async () => {
    expect(await bimiCheck.run(both("v=DMARC1; p=none"))).not.toBeNull();
    expect(
      await bimiCheck.run(both("v=DMARC1; p=reject; pct=90")),
    ).not.toBeNull();
    expect(await bimiCheck.run(both("v=DMARC1; p=reject"))).toBeNull();
    expect(
      await bimiCheck.run(both("v=DMARC1; p=quarantine; pct=100")),
    ).toBeNull();
  });

  it("needs both records, and says nothing when DMARC is missing", async () => {
    expect(
      await bimiCheck.run(
        ctxOf({ "txt _dmarc.example.test": txt("v=DMARC1; p=none") }).ctx,
      ),
    ).toBeNull();
    expect(
      await bimiCheck.run(
        ctxOf({ "txt default._bimi.example.test": bimi }).ctx,
      ),
    ).toBeNull();
  });
});

describe("the TLS-RPT checks", () => {
  const rua = byId("email-tls-rpt-rua-invalid-uri");
  const multiple = byId("email-tls-rpt-multiple-records");
  const at = (...records: string[]) =>
    ctxOf({ "txt _smtp._tls.example.test": txt(...records) }).ctx;

  it("accepts mailto and https, and names anything else", async () => {
    expect(
      await rua.run(
        at("v=TLSRPTv1; rua=mailto:a@example.test,https://r.example.test/x"),
      ),
    ).toBeNull();
    for (const bad of [
      "a@example.test",
      "http://r.example.test",
      "mailto:",
      "mailto:a@",
      "",
    ])
      expect(await rua.run(at(`v=TLSRPTv1; rua=${bad}`)), bad).not.toBeNull();
  });

  it("leaves a missing rua to the existing check", async () => {
    expect(await rua.run(at("v=TLSRPTv1"))).toBeNull();
  });

  it("does not judge a rua when there are two records", async () => {
    expect(
      await rua.run(at("v=TLSRPTv1; rua=bad", "v=TLSRPTv1; rua=also-bad")),
    ).toBeNull();
    expect(
      await multiple.run(
        at("v=TLSRPTv1; rua=bad", "v=TLSRPTv1; rua=mailto:a@b.test"),
      ),
    ).not.toBeNull();
  });

  it("does not count another TXT record at the name", async () => {
    expect(
      await multiple.run(
        at("v=TLSRPTv1; rua=mailto:a@b.test", "some other text"),
      ),
    ).toBeNull();
  });
});
