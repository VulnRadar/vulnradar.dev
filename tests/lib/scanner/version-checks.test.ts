import { describe, expect, it, vi } from "vitest";
import { buildCveIndex } from "@/lib/scanner/builtin-cve-index";
import { extractCheckId } from "@/lib/scanner/check-id";
import { LOOKUP_MIN_CONFIDENCE } from "@/lib/scanner/inventory/engine";
import type { Vulnerability } from "@/lib/scanner/types";
import { runVersionChecks } from "@/lib/scanner/version-checks";
import { nginxAt, nginxCheck } from "./_version-check-sample";

const URL_ = "https://www.example.test/";
const builtin = nginxCheck();
const index = buildCveIndex({
  defs: [],
  advisories: {},
  advisoryCheckId: "page-outdated-vulnerable-library",
  versionChecks: [builtin],
});
const empty = buildCveIndex({
  defs: [],
  advisories: {},
  advisoryCheckId: "page-outdated-vulnerable-library",
  versionChecks: [],
});

const run = (
  items = [nginxAt("1.18.0")],
  checks = [builtin],
  findings: Vulnerability[] = [],
  idx = index,
) => runVersionChecks(checks, items, findings, URL_, idx);

describe("runVersionChecks", () => {
  it("fires on a proven exact version inside the range and says why", () => {
    const [f] = run();
    expect(extractCheckId(f.id)).toBe("nginx-resolver-off-by-one");
    expect(f.component).toBe("nginx@1.18.0");
    expect(f.category).toBe("supply-chain");
    expect(f.evidence).toBe(
      "Server header nginx/1.18.0, inventory confidence 95; affected from 0.6.18 up to, not including, 1.20.1",
    );
    expect(f.cveIds).toEqual(["CVE-2021-23017"]);
    expect(f.cvssScore).toBe(8.1);
    expect(f.confidence).toBeGreaterThanOrEqual(80);
    expect(f.confidenceFactors?.[0]?.reason).toMatch(/^Built in:/);
  });

  it("stays quiet on everything that does not prove an affected version", () => {
    const quiet = [
      nginxAt("1.20.1"),
      nginxAt("0.6.17"),
      nginxAt("1.18", { versionKind: "partial" }),
      nginxAt("1", { versionKind: "major" }),
      nginxAt("1.18.0", { versionKind: "prerelease" }),
      nginxAt("1.18.0", { versionKind: undefined }),
      nginxAt("1.18.0", { patchedBy: "Ubuntu" }),
      nginxAt("1.18.0", { confidence: LOOKUP_MIN_CONFIDENCE - 1 }),
      nginxAt("1.18.0", { name: "OpenResty" }),
      nginxAt("1.18.0-0ubuntu1"),
      nginxAt("", { version: undefined }),
    ];
    for (const item of quiet)
      expect(run([item]), JSON.stringify(item)).toEqual([]);
  });

  it("names an instance check's source and carries its whole text", () => {
    const own = nginxCheck({
      id: "instance-nginx-2099",
      cves: ["CVE-2099-0001"],
      title: "Added here",
    });
    const [f] = run([nginxAt("1.18.0")], [own], [], empty);
    expect(f.title).toBe("Added here");
    expect(f.confidenceFactors?.[0]?.reason).toBe(
      "Added on this server by its admins from CVE-2099-0001.",
    );
  });

  describe("one CVE, one finding", () => {
    it("skips a CVE the correlation finding already names", () => {
      const correlation = {
        id: "software-known-cve--x",
        title: "nginx 1.18.0 has known vulnerabilities",
        description: "",
        evidence: "1 known CVE(s) affect this version per NVD: CVE-2021-23017.",
        riskImpact: "",
      } as Vulnerability;
      expect(run(undefined, undefined, [correlation])).toEqual([]);
    });

    it("skips a CVE the library snapshot's finding already names", () => {
      const library = {
        id: "page-outdated-vulnerable-library--x",
        title: "Outdated JavaScript library with a known vulnerability",
        description: "",
        evidence:
          "DOMPurify 2.4.0 is loaded. CVE-2024-47875 (CVSS 10.0): nesting-based mutation XSS.",
        riskImpact: "",
      } as Vulnerability;
      const purify = nginxCheck({
        product: "dompurify",
        cves: ["CVE-2024-47875"],
        ranges: [{ introduced: "0", fixed: "2.5.0" }],
      });
      const item = nginxAt("2.4.0", {
        name: "DOMPurify",
        category: "library",
      });
      expect(run([item], [purify], [], empty)).toHaveLength(1);
      expect(run([item], [purify], [library], empty)).toEqual([]);
    });

    it("lets the built-in win over an instance check naming the same CVE", () => {
      const own = nginxCheck({
        id: "instance-nginx",
        ranges: [{ introduced: "0", fixed: "9.0.0" }],
      });
      // The instance check is listed first and is not superseded by this index.
      const found = run([nginxAt("1.18.0")], [own, builtin], [], empty);
      expect(found.map((f) => extractCheckId(f.id))).toEqual([
        "nginx-resolver-off-by-one",
      ]);
    });

    it("never fires an instance check the built-in index supersedes", () => {
      const own = nginxCheck({ id: "instance-nginx" });
      expect(run([nginxAt("1.18.0")], [own], [], index)).toEqual([]);
      expect(run([nginxAt("1.18.0")], [own], [], empty)).toHaveLength(1);
    });
  });
});

describe("the reserved instance- prefix", () => {
  it("fails the packs at import on a built-in id that starts with it", async () => {
    vi.resetModules();
    vi.doMock("@/lib/scanner/packs/advisories", () => ({
      pack: {
        pageChecks: [],
        tlsChecks: [],
        dnsChecks: [],
        pathProbes: [],
        referenced: [],
        versionChecks: [nginxCheck({ id: "instance-shipped" })],
      },
    }));
    await expect(import("@/lib/scanner/packs")).rejects.toThrow(
      /instance- prefix is reserved/,
    );
    vi.doUnmock("@/lib/scanner/packs/advisories");
    vi.resetModules();
  });
});

describe("built-in version checks at import", () => {
  it("refuses a key the schema does not know and a range nobody can read", async () => {
    const { assertValidVersionChecks } = await import("@/lib/scanner/packs");
    const smuggled = { ...nginxCheck(), regex: "(a+)+$" };
    expect(() => assertValidVersionChecks([smuggled])).toThrow(/regex/);
    expect(() =>
      assertValidVersionChecks([
        nginxCheck({ ranges: [{ introduced: "1.x", fixed: "2.0" }] }),
      ]),
    ).toThrow(/comparator cannot read/);
    expect(() => assertValidVersionChecks([nginxCheck()])).not.toThrow();
  });

  it("files a check as supply-chain and as exploitable only when KEV lists it", async () => {
    const { versionCheckMeta } = await import("@/lib/scanner/packs");
    expect(versionCheckMeta(nginxCheck())).toMatchObject({
      category: "supply-chain",
      cwe: "CWE-193",
      owasp: "A06:2021",
      evidenceClass: "observed",
    });
    expect(versionCheckMeta(nginxCheck()).tier).toBeUndefined();
    expect(
      versionCheckMeta(nginxCheck({ kev: { dateAdded: "2021-11-03" } })).tier,
    ).toBe("exploitable");
  });
});
