import { describe, expect, it } from "vitest";
import { allCheckDefs } from "@/lib/scanner/registry";
import {
  STRANGER_META_KEYS,
  limitedView,
  strangerFindings,
  strangerHeaders,
  strangerVisible,
} from "@/lib/shared/stranger-view";
import type { Vulnerability } from "@/lib/scanner/types";

function finding(fields: Partial<Vulnerability>): Vulnerability {
  return {
    id: "csp-missing--1a2b",
    title: "Missing CSP",
    severity: "medium",
    category: "headers",
    description: "d",
    evidence: "copied from the site",
    riskImpact: "r",
    explanation: "e",
    fixSteps: ["f"],
    codeExamples: [],
    ...fields,
  } as Vulnerability;
}

/** Looks like a way in or an internal by its name, and was read and is not. */
const REVIEWED = new Set([
  // A response header list, a CSP token and a preload directive.
  "access-control-expose",
  "access-control-expose-broad",
  "referrer-policy-no-valid-token",
  "referrer-policy-unsafe-in-token-list",
  "hsts-no-preload",
  // Protocol versions and record facts, not a software version.
  "tls-protocol-version",
  "dns-txt-verification-tokens-stale",
]);

describe("what a stranger may see of an unverified site", () => {
  it("keeps header, TLS and DNS findings and drops every other category", () => {
    const kept = strangerFindings([
      finding({}),
      finding({ id: "tls-certificate-expiry--1", category: "tls" }),
      finding({ id: "dns-caa-record-missing--1", category: "dns" }),
      finding({
        id: "exposed-env-file--1",
        category: "information-disclosure",
      }),
      finding({ id: "active-probes:sqli-time--1", category: "active-probes" }),
      finding({ id: "made-up--1", category: "added-later" as never }),
    ]);
    expect(kept.map((f) => f.id)).toEqual([
      "csp-missing--1a2b",
      "tls-certificate-expiry--1",
      "dns-caa-record-missing--1",
    ]);
  });

  it("holds back a finding that names a CVE, wherever it is filed", () => {
    expect(
      strangerVisible([finding({ cveIds: ["CVE-2024-0001"] })]),
    ).toHaveLength(0);
  });

  it("carries no evidence and no field it does not name", () => {
    const [shown] = strangerFindings([
      finding({
        evidenceExcerpts: ["secret"],
        aiReason: "secret",
        affectedPages: ["https://example.com/secret"],
      } as never),
    ]);
    expect(JSON.stringify(shown)).not.toMatch(/secret|copied from the site/);
    expect(shown.evidence).toBe("");
  });

  it("keeps only headers that are a security setting", () => {
    expect(
      strangerHeaders({
        "Strict-Transport-Security": "max-age=1",
        Server: "nginx/1.2.3",
        "set-cookie": "sid=1",
      }),
    ).toEqual({ "Strict-Transport-Security": "max-age=1" });
    expect(strangerHeaders(null)).toBeNull();
  });

  it("rates every finding, shown or not", () => {
    const all = [
      finding({
        id: "exposed-env-file--1",
        severity: "critical",
        category: "information-disclosure",
      }),
    ];
    expect(strangerVisible(all)).toHaveLength(0);
    expect(limitedView(all).verdict).not.toBe("safe");
  });

  it("has every risky-sounding header, TLS and DNS check held back or reviewed", () => {
    const risky =
      /takeover|dangling|version|exposes?\b|expose|reveal|disclos|internal|secret|token|does not exist|unclaimed|unresolvable|zone.transfer/i;
    const unreviewed = allCheckDefs
      .filter((d) => risky.test(`${d.id} ${d.title}`))
      .filter(
        (d) =>
          strangerVisible([{ id: `${d.id}--1`, category: d.category }]).length,
      )
      .map((d) => d.id)
      .filter((id) => !REVIEWED.has(id));
    expect(unreviewed).toEqual([]);
  });
});

describe("the keys a stranger gets", () => {
  // A rule's id says what was found: F2 is an open private file.
  it("leave out the rules that hold the grade back", () => {
    expect(STRANGER_META_KEYS).not.toContain("gradeRules");
  });
});
