import { describe, expect, it, vi } from "vitest";
import {
  SAMPLE_DNS_ID,
  SAMPLE_IDS,
  SAMPLE_MARKER,
  SAMPLE_PAGE_ID,
  SAMPLE_TLS_ID,
  samplePack,
} from "./_sample-pack";

/**
 * The sample pack in place of the (empty) csp-depth pack, followed from the
 * pack file to every place a check has to reach.
 */

vi.mock("@/lib/scanner/packs/csp-depth", async () => ({
  pack: (await import("./_sample-pack")).samplePack,
}));

// The safety rating reads the tiers from the generated table; this is the
// table pack-tiers.test.ts would write with the sample pack in place.
vi.mock("@/lib/scanner/packs/tiers.generated.json", async () => {
  const { packChecks } = await import("@/lib/scanner/packs");
  return {
    default: Object.fromEntries(
      packChecks.flatMap(({ check }) =>
        check.tier ? [[check.id, check.tier]] : [],
      ),
    ),
  };
});

// A TLS check whose class is not its method's, so a finding that lost its
// declared class would show the method's.
const INFERRED_TLS_ID = "sample-pack-tls-v11-inferred";
const INFERRED_NOTE = "The handshake fell back to TLS 1.1.";
vi.mock("@/lib/scanner/packs/tls-depth", async () => {
  const { samplePack } = await import("./_sample-pack");
  return {
    pack: {
      ...samplePack,
      pageChecks: [],
      dnsChecks: [],
      pathProbes: [],
      referenced: [],
      tlsChecks: [
        {
          ...samplePack.tlsChecks[0],
          id: "sample-pack-tls-v11-inferred",
          evidenceClass: "inferred",
          evidenceNote: "The handshake fell back to TLS 1.1.",
          run: (hs: { protocol: string | null }) =>
            hs.protocol === "TLSv1.1" ? { evidence: "TLSv1.1" } : null,
        },
      ],
    },
  };
});

const handshake = vi.hoisted(() => ({
  authorized: false,
  authorizationError: null,
  cert: {},
  protocol: "TLSv1.2",
  cipher: null,
  ephemeral: null,
  stapled: false,
}));
vi.mock("@/lib/scanner/tls-handshake", () => ({
  readTlsHandshake: vi.fn(async () => handshake),
}));

vi.mock("@/lib/logging/log", () => ({ logError: vi.fn() }));
// adaptive-confidence.ts reaches the database through its settings; nothing here queries.
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

import {
  allCheckDefs,
  getCategoryCounts,
  getCheckDef,
} from "@/lib/scanner/registry";
import { pageChecks } from "@/lib/scanner/checks/page-checks";
import { dedupeScanFindings, runSyncChecks } from "@/lib/scanner/engine";
import {
  packChecks,
  packFinding,
  PROBE_PACK_METHOD,
} from "@/lib/scanner/packs";
import type { Vulnerability } from "@/lib/scanner/types";
import {
  checkTlsHandshakeDetails,
  runTlsPackChecks,
} from "@/lib/scanner/checks/tls";
import { tierOf } from "@/lib/scanner/finding-tier";
import {
  getAllChecks,
  getCheckById,
  getChecksInCategory,
} from "@/lib/seo/checks-content";
import {
  CLASS_BASE,
  type ResolvedEvidence,
} from "@/lib/scanner/evidence-class";
import {
  evidenceOf,
  withCurrentEvidence,
} from "@/lib/scanner/adaptive-confidence";
import { logError } from "@/lib/logging/log";
import dnsDefs from "@/lib/scanner/checks-data/dns.json";
import { runCase, validateCase, type CorpusCase } from "../corpus/_harness";
import type { TlsHandshake } from "@/lib/scanner/tls-handshake";

const URL_ = "https://www.example.test/";
const markedBody = `<html><body><p>${SAMPLE_MARKER}</p></body></html>`;

describe("a pack check in the registry", () => {
  it("is in allCheckDefs and getCheckDef, with its CWE and OWASP", () => {
    const ids = new Set(allCheckDefs.map((d) => d.id));
    for (const id of SAMPLE_IDS) {
      expect(ids.has(id), id).toBe(true);
      expect(getCheckDef(id), id).toMatchObject({
        cwe: "CWE-200",
        owasp: "A05:2021",
      });
    }
    expect(allCheckDefs.filter((d) => d.id === SAMPLE_PAGE_ID)).toHaveLength(1);
  });

  it("carries its method as the definition's type, which confidence.ts reads", () => {
    expect(getCheckDef(SAMPLE_PAGE_ID)?.type).toBe("body-pattern");
    expect(getCheckDef(SAMPLE_TLS_ID)?.type).toBe("tls-handshake");
    expect(getCheckDef(SAMPLE_DNS_ID)?.type).toBe("dns-record");
    expect(getCheckDef("sample-pack-path-file")?.type).toBe("network-probe");
  });

  it("counts in its category", () => {
    // Every real pack that has filled in its dns checks counts too, not only the sample.
    const packDns = packChecks.filter(({ check }) => check.category === "dns");
    expect(getCategoryCounts().dns).toBe(dnsDefs.length + packDns.length);
  });
});

describe("a pack page check in the engine", () => {
  it("is one of the page checks, starting at its class's base confidence", () => {
    const check = pageChecks.find((c) => c.id === SAMPLE_PAGE_ID);
    expect(check?.confidence).toBe(CLASS_BASE.proof);
  });

  it("fires on a page that carries the marker, and only there", () => {
    const fired = (body: string) =>
      runSyncChecks(
        URL_,
        new Headers({ "content-type": "text/html" }),
        body,
      ).findings.filter((f) => f.id.startsWith(`${SAMPLE_PAGE_ID}--`));
    const [finding] = fired(markedBody);
    expect(finding).toMatchObject({
      category: "information-disclosure",
      confidence: CLASS_BASE.proof,
      cwe: "CWE-200",
      owasp: "A05:2021",
    });
    expect(fired("<html><body>nothing</body></html>")).toEqual([]);
  });
});

describe("a pack check's dedupe group, whatever its kind", () => {
  it("folds a path probe's finding into the legacy finding of the same group", () => {
    const probeFinding = packFinding(
      samplePack.pathProbes[0]!,
      PROBE_PACK_METHOD,
      { evidence: "the file answered" },
      URL_,
      false,
    );
    const legacy = {
      id: "document-write-usage--a1",
      severity: "low",
      title: "document.write",
    } as Vulnerability;
    const out = dedupeScanFindings([legacy, probeFinding]);
    expect(out).toHaveLength(1);
    expect(out[0]!.id).toBe(probeFinding.id);
    expect(out[0]!.alsoReportedBy).toEqual(["document-write-usage"]);
  });
});

describe("a pack TLS check", () => {
  it("runs on the handshake checks/tls.ts already made", async () => {
    const findings = await checkTlsHandshakeDetails("www.example.test", URL_);
    expect(findings.map((f) => f.id.split("--")[0])).toContain(SAMPLE_TLS_ID);
  });

  it("is logged and skipped when it throws, and the others still run", () => {
    const broken = {
      ...samplePack.tlsChecks[0],
      id: "sample-pack-broken",
      run: () => {
        throw new Error("boom");
      },
    };
    const { findings, errored } = runTlsPackChecks(
      handshake as unknown as TlsHandshake,
      { hostname: "www.example.test", url: URL_, port: 443 },
      [broken, samplePack.tlsChecks[0]],
    );
    expect(errored).toEqual(["sample-pack-broken"]);
    expect(findings.map((f) => f.id.split("--")[0])).toEqual([SAMPLE_TLS_ID]);
    expect(vi.mocked(logError)).toHaveBeenCalledWith(
      "scanner",
      'check "sample-pack-broken" threw and did not run',
      expect.any(Error),
      expect.objectContaining({ url: URL_ }),
    );
  });
});

describe("a pack finding's evidence after the scan", () => {
  const [finding] = runTlsPackChecks(
    { ...handshake, protocol: "TLSv1.1" } as unknown as TlsHandshake,
    { hostname: "www.example.test", url: URL_, port: 443 },
  ).findings.filter((f) => f.id.startsWith(`${INFERRED_TLS_ID}--`));

  it("keeps the class and note its check declared", () => {
    expect(finding.confidence).toBe(CLASS_BASE.inferred);
    expect(evidenceOf(finding) as ResolvedEvidence).toMatchObject({
      evidenceClass: "inferred",
      confidence: CLASS_BASE.inferred,
      reason: INFERRED_NOTE,
    });
  });

  it("is not re-scored as a legacy check when a later scan grades it", () => {
    expect(withCurrentEvidence(finding).confidence).toBe(CLASS_BASE.inferred);
  });
});

describe("a pack check on the /checks pages", () => {
  it("has a page of its own, in its category", () => {
    for (const id of SAMPLE_IDS) {
      expect(getCheckById(id), id).toMatchObject({ id, cwe: "CWE-200" });
    }
    expect(getCheckById(SAMPLE_PAGE_ID)?.seoDescription).toMatch(/sample/);
    expect(getChecksInCategory("tls").map((c) => c.id)).toContain(
      SAMPLE_TLS_ID,
    );
    expect(getAllChecks().filter((c) => c.id === SAMPLE_TLS_ID)).toHaveLength(
      1,
    );
  });
});

describe("a pack check's declared tier", () => {
  it("decides the bucket", () => {
    expect(tierOf({ id: `${SAMPLE_PAGE_ID}--a1`, severity: "low" })).toBe(
      "exploitable",
    );
    expect(tierOf({ id: `${SAMPLE_TLS_ID}--a1`, severity: "low" })).toBe(
      "hardening",
    );
  });

  it("leaves severity to decide when the check declares none", () => {
    expect(tierOf({ id: `${SAMPLE_DNS_ID}--a1`, severity: "medium" })).toBe(
      "other",
    );
  });
});

describe("a pack check in the corpus", () => {
  const sampleCase: CorpusCase = {
    id: "sample/pack",
    dir: "",
    response: {
      url: URL_,
      status: 200,
      headers: { "content-type": "text/html" },
    },
    headers: new Headers({ "content-type": "text/html" }),
    body: markedBody,
    expect: {
      kind: "true-positive",
      mustFire: [SAMPLE_PAGE_ID, SAMPLE_TLS_ID],
      mustNotFire: [],
    },
    tls: {
      authorized: true,
      protocol: "TLSv1.2",
      cipher: null,
      ephemeral: null,
      stapled: false,
      cert: {
        subject: { CN: "www.example.test" },
        raw: "3082",
        issuerCertificate: "self",
      },
    },
  };

  it("is run by a kind, so a case may name it", () => {
    expect(validateCase(sampleCase)).toEqual([]);
  });

  it("fires on the case: the page check through the page kind, the TLS check through tls-pack", () => {
    const fired = runCase(sampleCase).fired.map((f) => f.checkId);
    expect(fired).toContain(SAMPLE_PAGE_ID);
    expect(fired).toContain(SAMPLE_TLS_ID);
  });

  it("stays quiet on a case without the marker or the old protocol", () => {
    const quiet = runCase({
      ...sampleCase,
      body: "<html><body>nothing</body></html>",
      tls: { ...(sampleCase.tls as object), protocol: "TLSv1.3" },
    }).fired.map((f) => f.checkId);
    expect(quiet).not.toContain(SAMPLE_PAGE_ID);
    expect(quiet).not.toContain(SAMPLE_TLS_ID);
  });
});
