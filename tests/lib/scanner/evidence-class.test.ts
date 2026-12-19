import { describe, expect, it } from "vitest";
import {
  CHECK_EVIDENCE_GROUPS,
  CLASS_BASE,
  CLASS_RANGE,
  METHOD_CLASS,
  evidenceClassOf,
  inClassRange,
  listedEvidence,
  resolveEvidence,
  type EvidenceClass,
} from "@/lib/scanner/evidence-class";
import {
  METHOD_CONFIDENCE,
  type DetectionMethod,
} from "@/lib/scanner/check-types";
import { LISTED_CHECK_IDS } from "@/lib/scanner/finding-tier";
import { allCheckDefs, allChecks, getCheckDef } from "@/lib/scanner/registry";
import { ASYNC_CHECKS } from "@/lib/scanner/async-check-catalog";
import { pageChecks } from "@/lib/scanner/checks/page-checks";
import { packChecks } from "@/lib/scanner/packs";
import { MAX_REASON_LENGTH } from "@/lib/scanner/confidence";
import { getCheckEmission } from "@/lib/scanner/check-emission";

// Everything the registry, the page checks and the async layer can report:
// the set finding-tier.test.ts holds its table to, less the write-ups no
// finding carries under their own id (a dns, email or tls entry reported as an
// async id, or documentation only).
const EMITTABLE_IDS = new Set<string>(
  [
    ...allCheckDefs.map((d) => d.id),
    ...pageChecks.map((c) => c.id),
    ...Object.values(ASYNC_CHECKS).map((a) => a.checkId),
  ].filter((id) => getCheckEmission(id).emitted),
);

const LISTED = CHECK_EVIDENCE_GROUPS.flatMap(
  ([evidenceClass, reason, ids, confidence]) =>
    ids.map((id) => ({ id, evidenceClass, reason, confidence })),
);

const packIds = new Set(packChecks.map(({ check }) => check.id));

const severityOf = new Map<string, string>([
  ...allCheckDefs.map((d) => [d.id, String(d.severity).toLowerCase()] as const),
  ...pageChecks.map((c) => [c.id, c.severity] as const),
  ...Object.values(ASYNC_CHECKS).map((a) => [a.checkId, a.severity] as const),
]);

describe("the classes", () => {
  it("start at proof 97, observed 95, inferred 65, heuristic 45, each inside its own range", () => {
    expect(CLASS_BASE).toEqual({
      proof: 97,
      observed: 95,
      inferred: 65,
      heuristic: 45,
    });
    for (const cls of Object.keys(CLASS_BASE) as EvidenceClass[]) {
      expect(inClassRange(cls, CLASS_BASE[cls]), cls).toBe(true);
    }
  });

  it("give every method a default that lies inside its default class's range", () => {
    for (const method of Object.keys(METHOD_CONFIDENCE) as DetectionMethod[]) {
      expect(
        inClassRange(METHOD_CLASS[method], METHOD_CONFIDENCE[method]),
        method,
      ).toBe(true);
    }
  });

  it("puts the methods the plan names in the classes it names", () => {
    for (const m of [
      "header-absence",
      "header-value",
      "cookie-attribute",
      "csp-analysis",
      "dom-structure",
      "tls-handshake",
      "dns-record",
      "network-probe",
    ] as const) {
      expect(METHOD_CLASS[m], m).toBe("observed");
    }
    for (const m of [
      "script-analysis",
      "url-pattern",
      "body-pattern",
    ] as const) {
      expect(METHOD_CLASS[m], m).toBe("inferred");
    }
  });
});

describe("the per-check table", () => {
  it("names only checks a scan can emit", () => {
    expect(
      LISTED.filter(({ id }) => !EMITTABLE_IDS.has(id)).map((l) => l.id),
    ).toEqual([]);
  });

  it("lists no check twice", () => {
    const seen = new Set<string>();
    const repeated = LISTED.filter(({ id }) => {
      if (seen.has(id)) return true;
      seen.add(id);
      return false;
    }).map(({ id }) => id);
    expect(repeated).toEqual([]);
  });

  it("gives every listed value a place inside its class's range, and a short reason", () => {
    for (const { id, evidenceClass, reason, confidence } of LISTED) {
      if (confidence !== undefined) {
        expect(inClassRange(evidenceClass, confidence), id).toBe(true);
      }
      expect(reason.length, id).toBeLessThanOrEqual(MAX_REASON_LENGTH);
      expect(reason, id).not.toMatch(/[–—·]/);
    }
  });

  it("classifies every exploitable check and every critical or high one", () => {
    const required = new Set<string>([
      ...LISTED_CHECK_IDS.exploitable,
      ...[...severityOf]
        .filter(([, s]) => s === "critical" || s === "high")
        .map(([id]) => id)
        .filter((id) => EMITTABLE_IDS.has(id))
        // A pack check declares its own class beside the check.
        .filter((id) => !packIds.has(id)),
    ]);
    const missing = [...required].filter((id) => !listedEvidence(id)).sort();
    expect(missing).toEqual([]);
  });

  it.each([
    ["sql-injection-error-based", "observed"],
    ["command-injection-indicators", "inferred"],
    ["path-traversal-indicators", "inferred"],
    ["ssti-indicators", "inferred"],
    ["ldap-injection-indicators", "inferred"],
    ["debug-indicators", "inferred"],
    ["confirmed-open-redirect", "proof"],
    ["open-redirect-location-confirmed", "proof"],
    ["open-redirect-meta-refresh-confirmed", "proof"],
    ["async-git-head-file-exposed", "proof"],
    ["secret-github-pat", "proof"],
    ["secret-aws-secret-key", "inferred"],
  ])("puts %s in %s", (id, cls) => {
    expect(listedEvidence(id)?.evidenceClass).toBe(cls);
    expect(evidenceClassOf(id)).toBe(cls);
  });

  it("gives no class by id alone to a check it does not list", () => {
    expect(evidenceClassOf("no-such-check")).toBeUndefined();
  });

  it("keeps every check's own declared confidence inside its class's range", () => {
    for (const check of pageChecks) {
      if (check.confidence === undefined) continue;
      const resolved = resolveEvidence(
        check.id,
        check.method,
        undefined,
        {},
        check,
      );
      const listed = listedEvidence(check.id);
      const effective = listed?.confidence ?? check.confidence;
      const cls =
        check.evidenceClass ??
        listed?.evidenceClass ??
        METHOD_CLASS[check.method];
      expect(inClassRange(cls, effective), check.id).toBe(true);
      expect(resolved.evidenceClass, check.id).toBe(cls);
    }
  });

  it("does not let a check's own class disagree with the table", () => {
    for (const check of pageChecks) {
      const listed = listedEvidence(check.id);
      if (check.evidenceClass && listed) {
        expect(check.evidenceClass, check.id).toBe(listed.evidenceClass);
      }
    }
  });
});

describe("resolveEvidence", () => {
  it("gives an unlisted check its method's default and reason", () => {
    expect(
      resolveEvidence("unlisted-check", "body-pattern", undefined),
    ).toMatchObject({
      evidenceClass: "inferred",
      confidence: METHOD_CONFIDENCE["body-pattern"],
    });
  });

  it("keeps an unlisted check's own value, whatever it is", () => {
    expect(
      resolveEvidence("unlisted-check", "header-value", 80).confidence,
    ).toBe(80);
  });

  it("uses the class base when a listed class differs from the method's", () => {
    // A url-check definition the table calls proof.
    expect(
      resolveEvidence("os-command-injection", "url-pattern", undefined),
    ).toMatchObject({ evidenceClass: "proof", confidence: CLASS_BASE.proof });
  });

  it("keeps a listed check's value inside the range and pulls one outside it to the nearest end", () => {
    expect(
      resolveEvidence("confirmed-open-redirect", "url-pattern", 95).confidence,
    ).toBe(95);
    expect(
      resolveEvidence("confirmed-open-redirect", "url-pattern", 90).confidence,
    ).toBe(CLASS_RANGE.proof[0]);
  });

  it("prefers the table's own value to an out-of-range one", () => {
    expect(
      resolveEvidence("page-source-map-reference", "script-analysis", 80),
    ).toMatchObject({ evidenceClass: "observed", confidence: 88 });
  });

  it("falls back to 85 for a finding nothing classifies and nothing scored", () => {
    const resolved = resolveEvidence("async-something", undefined, undefined);
    expect(resolved.confidence).toBe(85);
    expect(resolved.evidenceClass).toBeUndefined();
  });

  it("calls hardcoded-secrets-high-risk proof only for a provider-prefixed shape", () => {
    const check = allChecks.find(
      (c) => c.checkId === "hardcoded-secrets-high-risk",
    )!;
    const token = `hf_${"aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hJ6"}`;
    const finding = check(
      "https://example.test/",
      new Headers(),
      `const t = "${token}";`,
    )!;
    expect(finding).not.toBeNull();
    expect(
      resolveEvidence(
        "hardcoded-secrets-high-risk",
        "body-pattern",
        undefined,
        finding,
      ).evidenceClass,
    ).toBe("proof");
    expect(finding.confidence).toBe(CLASS_BASE.proof);
    expect(
      resolveEvidence(
        "hardcoded-secrets-high-risk",
        "body-pattern",
        undefined,
        {
          evidence: "Potential secrets detected:\nSome Unprefixed Key: abc...",
        },
      ).evidenceClass,
    ).toBe("inferred");
  });

  it("calls page-outdated-vulnerable-library observed only when the version came from the file's banner", () => {
    expect(
      resolveEvidence("page-outdated-vulnerable-library", "url-pattern", 82, {
        evidenceExcerpts: [{ label: "script src" }],
      }),
    ).toMatchObject({ evidenceClass: "inferred", confidence: 75 });
    expect(
      resolveEvidence("page-outdated-vulnerable-library", "url-pattern", 82, {
        evidenceExcerpts: [{ label: "file banner" }],
      }),
    ).toMatchObject({ evidenceClass: "observed", confidence: 90 });
  });

  it("lets a check's own evidence note stand as the reason", () => {
    expect(
      resolveEvidence(
        "unlisted-check",
        "dom-structure",
        undefined,
        {},
        {
          evidenceNote: "Saw a form with no token.",
        },
      ).reason,
    ).toBe("Saw a form with no token.");
  });

  it("has a definition for every legacy check it classifies by method", () => {
    expect(getCheckDef("sql-injection-error-based")?.type).toBe("url-check");
  });
});
