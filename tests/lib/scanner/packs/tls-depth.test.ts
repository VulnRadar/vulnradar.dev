import { describe, expect, it } from "vitest";
import { pack } from "@/lib/scanner/packs/tls-depth";
import { CLASS_RANGE } from "@/lib/scanner/evidence-class";
import { runTlsPackChecks } from "@/lib/scanner/checks/tls";
import type { TlsHandshake } from "@/lib/scanner/tls-handshake";
import { CHECK_IDS, loadCorpus, runCase } from "../corpus/_harness";
import { handshakeOf } from "../corpus/kinds/tls-pack";

const checks = pack.tlsChecks;
const ids = checks.map((c) => c.id);
const corpus = loadCorpus().filter((c) => c.id.startsWith("tls-depth/"));

describe("the tls-depth pack", () => {
  it("declares 7 TLS checks, once each, and nothing of another kind", () => {
    expect(checks).toHaveLength(7);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(CHECK_IDS.has(id), id).toBe(true);
    expect(pack.pageChecks).toEqual([]);
    expect(pack.dnsChecks).toEqual([]);
    expect(pack.pathProbes).toEqual([]);
    expect(pack.referenced).toEqual([]);
  });

  it.each(checks.map((c) => [c.id, c] as const))(
    "%s carries a full write-up",
    (_id, check) => {
      expect(check.category).toBe("tls");
      expect(["info", "low", "medium"]).toContain(check.severity);
      expect(check.evidenceClass).toBe("observed");
      const [low, high] = CLASS_RANGE[check.evidenceClass];
      if (check.confidence !== undefined) {
        expect(check.confidence).toBeGreaterThanOrEqual(low);
        expect(check.confidence).toBeLessThanOrEqual(high);
      }
      expect(check.evidenceNote?.endsWith(".")).toBe(true);
      expect(check.cwe).toMatch(/^CWE-\d+$/);
      expect(check.owasp).toMatch(/^A\d{2}:2021$/);
      expect(check.fixSteps.length).toBeGreaterThanOrEqual(2);
      expect(check.codeExamples.length).toBeGreaterThanOrEqual(1);
      expect(check.references.length).toBeGreaterThanOrEqual(2);
      for (const ref of check.references) expect(ref).toMatch(/^https:\/\//);
      const seo = check.seoDescription ?? "";
      expect(seo.length).toBeGreaterThanOrEqual(90);
      expect(seo.length).toBeLessThanOrEqual(150);
      const prose = [
        check.title,
        check.description,
        check.riskImpact,
        check.explanation,
        check.evidenceNote ?? "",
        seo,
        ...check.fixSteps,
      ].join("\n");
      expect(prose).not.toMatch(/[—–·]/);
    },
  );
});

describe("the corpus cases", () => {
  it("gives every check a true positive and a look-alike", () => {
    for (const id of ids) {
      const named = (kind: string) =>
        corpus.some(
          (c) =>
            c.expect.kind === kind &&
            (kind === "true-positive"
              ? c.expect.mustFire.includes(id)
              : c.expect.mustNotFire === "*" ||
                c.expect.mustNotFire.includes(id)),
        );
      expect(named("true-positive"), `${id} true positive`).toBe(true);
      expect(named("look-alike"), `${id} look-alike`).toBe(true);
    }
  });

  const NAMES: Record<string, RegExp> = {
    "tls-cert-leaf-is-ca":
      /marked CA:TRUE and was issued by Example Trust Issuing CA 1/,
    "tls-cert-eku-no-server-auth":
      /lists the purposes clientAuth and not serverAuth/,
    "tls-chain-weak-ca-key":
      /Example Trust Issuing CA 1 \((?:RSA, 1024|EC P-192, 192) bits\)/,
    "tls-cert-san-internal-names":
      /(?:db01\.corp, vault\.internal, 10\.0\.4\.12, intranet|FD00:0:0:0:0:0:0:5, 0:0:0:0:0:0:0:1)/,
    "tls-cert-issued-by-test-ca":
      /issuer "(?:\(STAGING\) Artificial Apricot R3|mkcert dev@workstation)"/,
    "tls-cipher-broken-primitive":
      /(?:TLS_RSA_WITH_3DES_EDE_CBC_SHA over TLSv1\.2, a suite with 3DES|TLS_ECDHE_RSA_WITH_RC4_128_SHA over TLSv1\.2, a suite with RC4)/,
    "tls-chain-ca-expires-before-leaf":
      /Example Trust Issuing CA 1 expires on Jun {2}1 00:00:00 2044 GMT, 214 days before/,
  };

  it("names the thing seen in every finding, with an excerpt", () => {
    const seen = new Set<string>();
    for (const c of corpus.filter((x) => x.expect.kind === "true-positive")) {
      for (const f of runCase(c).fired) {
        if (!ids.includes(f.checkId)) continue;
        seen.add(f.checkId);
        expect(f.evidence, `${c.id} ${f.checkId}`).toMatch(NAMES[f.checkId]!);
        expect(f.excerpt, `${c.id} ${f.checkId} excerpt`).toBeTruthy();
      }
    }
    expect([...seen].sort()).toEqual([...ids].sort());
  });
});

const caseOf = (name: string): TlsHandshake =>
  handshakeOf(
    JSON.parse(
      JSON.stringify(
        (corpus.find((c) => c.id === `tls-depth/${name}`)! as { tls: unknown })
          .tls,
      ),
    ),
  );
const target = {
  hostname: "www.example.test",
  url: "https://www.example.test/",
  port: 443,
};
const findings = (handshake: TlsHandshake) =>
  runTlsPackChecks(handshake, target, checks).findings;

describe("what the checks decide", () => {
  it("rates RC4 high and 3DES medium", () => {
    expect(findings(caseOf("cipher-rc4")).map((f) => f.severity)).toEqual([
      "high",
    ]);
    expect(
      findings(caseOf("cipher-3des-sweet32")).map((f) => f.severity),
    ).toEqual(["medium"]);
  });

  it("reads OpenSSL's DES-CBC3 as 3DES, not single DES", () => {
    const [f] = findings(caseOf("cipher-3des-sweet32"));
    expect(f!.evidence).toMatch(/3DES/);
    expect(f!.evidence).not.toMatch(/single DES/);
  });

  it("reads 3DES from the standard name alone, not just OpenSSL's", () => {
    const hs = caseOf("cipher-3des-sweet32");
    const only = { ...hs, cipher: { ...hs.cipher!, name: "" } };
    const [f] = findings(only);
    expect(f!.evidence).toMatch(/a suite with 3DES/);
    expect(f!.severity).toBe("medium");
  });

  it("stays quiet when the server sent nothing to read", () => {
    const empty = { ...caseOf("normal-90-day-chain"), cert: null };
    expect(findings(empty)).toEqual([]);
    expect(findings({ ...empty, cipher: null })).toEqual([]);
  });

  it("does not loop on a chain that points back at itself", () => {
    const hs = caseOf("ca-key-rsa-1024");
    const leaf = hs.cert as unknown as Record<string, unknown>;
    const ca = leaf.issuerCertificate as Record<string, unknown>;
    ca.issuerCertificate = leaf;
    expect(() => findings(hs)).not.toThrow();
  });

  it("only reports a name list entry as internal when it is one", () => {
    const hs = caseOf("san-internal-names");
    const base = hs.cert!;
    const run = (san: string) =>
      findings({ ...hs, cert: { ...base, subjectaltname: san } }).length;
    expect(run("DNS:a.example.test, DNS:host.local")).toBe(1);
    expect(run("DNS:a.example.test, IP Address:172.15.0.1")).toBe(0);
    expect(run("DNS:a.example.test, IP Address:172.16.0.1")).toBe(1);
    expect(run("DNS:a.example.test, IP Address:192.168.1.1")).toBe(1);
    expect(run("DNS:a.example.test, IP Address:8.8.8.8")).toBe(0);
    expect(run("DNS:*.example.test, DNS:app.internal.example.test")).toBe(0);
  });
});

describe("linear time on a hostile handshake", () => {
  it("reads a 100,000-entry name list and a huge issuer name inside the ceiling", () => {
    const hs = caseOf("normal-90-day-chain");
    const cert = {
      ...hs.cert!,
      subjectaltname: Array.from(
        { length: 100_000 },
        (_, i) => `DNS:h${i}.example.test`,
      ).join(", "),
      issuer: { CN: "(".repeat(200_000), O: "Pebble ".repeat(30_000) },
    };
    const started = performance.now();
    findings({ ...hs, cert });
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
