/**
 * The scan profile per target type (lib/scanner/scan-profile.ts): which
 * categories run, which check ids are not applicable and why, and that the
 * table cannot rot.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ALWAYS_RUN_CATEGORIES,
  ALWAYS_RUN_IDS,
  BROWSER_ONLY_GROUPS,
  FULL_PROFILE,
  detectedTarget,
  effectiveScanners,
  profileFor,
  splitNotApplicable,
} from "@/lib/scanner/scan-profile";
import { TARGET_TYPES } from "@/lib/scanner/target-type";
import { allCheckDefs, getCheckDef } from "@/lib/scanner/registry";
import { ASYNC_CHECKS } from "@/lib/scanner/async-check-catalog";
import { pageChecks } from "@/lib/scanner/checks/page-checks";
import { ALL_CATEGORIES, type Vulnerability } from "@/lib/scanner/types";

// Everything the registry, the page checks and the async layer can report,
// the same set tests/lib/scanner/finding-tier.test.ts holds its table to.
const EMITTABLE = new Map<string, string>([
  ...allCheckDefs.map((d) => [d.id, d.category] as [string, string]),
  ...pageChecks.map((c) => [c.id, c.category] as [string, string]),
  ...Object.values(ASYNC_CHECKS).map(
    (a) => [a.checkId, a.category] as [string, string],
  ),
]);

const LISTED = BROWSER_ONLY_GROUPS.flatMap(([, ids]) => ids);

const finding = (checkId: string, category = "headers"): Vulnerability =>
  ({
    id: `${checkId}--abc123`,
    title: checkId,
    severity: "medium",
    category,
  }) as Vulnerability;

describe("the not-applicable table", () => {
  it("names only checks a scan can emit", () => {
    expect(LISTED.filter((id) => !EMITTABLE.has(id))).toEqual([]);
    expect(ALWAYS_RUN_IDS.filter((id) => !EMITTABLE.has(id))).toEqual([]);
  });

  it("lists no check twice", () => {
    expect(LISTED.filter((id, i) => LISTED.indexOf(id) !== i)).toEqual([]);
  });

  it("never marks a check from a keep list not applicable", () => {
    const kept = LISTED.filter(
      (id) =>
        ALWAYS_RUN_IDS.includes(id) ||
        ALWAYS_RUN_CATEGORIES.includes(
          EMITTABLE.get(id) as (typeof ALWAYS_RUN_CATEGORIES)[number],
        ),
    );
    expect(kept).toEqual([]);
  });

  it("lists the csp-depth pack and the two newer SRI checks with their older twins", () => {
    const newer = readFileSync("lib/scanner/packs/csp-depth.ts", "utf8")
      .match(/^ {2}id: "(csp-[a-z0-9-]+)"/gm)!
      .map((m) => m.replace(/^ {2}id: "|"$/g, ""))
      // information-disclosure: it leaks a hostname on any response, so it runs
      .filter((id) => id !== "csp-internal-host-in-sources")
      .concat([
        "supply-chain-sri-integrity-unparseable",
        "supply-chain-modulepreload-third-party-no-integrity",
      ]);
    expect(newer.length).toBeGreaterThanOrEqual(18);
    expect(newer.filter((id) => !LISTED.includes(id))).toEqual([]);
  });

  it("gives every group a one-line reason", () => {
    for (const [why] of BROWSER_ONLY_GROUPS) {
      expect(why).toMatch(/^[a-zA-Z].*\.$/);
      expect(why).not.toMatch(/[–—·\n]/);
    }
  });
});

describe("profileFor", () => {
  it("skips the HTML and script categories for every API type", () => {
    for (const type of [
      "rest-api",
      "graphql",
      "openapi-api",
      "grpc-web",
    ] as const) {
      const p = profileFor(type, "high");
      expect([...p.skipCategories].sort()).toEqual([
        "client-side",
        "supply-chain",
        "vibe-code",
      ]);
      expect(p.notApplicableIds.get("csp-missing")).toMatch(
        /so a browser never renders it as a page/,
      );
      for (const keep of ["hsts-missing", "xcto-missing", "cors-wildcard"])
        expect(p.notApplicableIds.has(keep), keep).toBe(false);
    }
    expect(
      profileFor("rest-api", "high").notApplicableIds.get("csp-missing"),
    ).toMatch(
      /^This response is JSON, so a browser never renders it as a page: /,
    );
  });

  it("runs everything for a site, a single-page app and a static site", () => {
    for (const type of ["website", "spa", "static-site", "unknown"] as const)
      expect(profileFor(type, "high")).toBe(FULL_PROFILE);
  });

  it("runs only DNS, mail, reputation and the transport for a host without a website", () => {
    for (const type of ["mail-only", "dns-only"] as const) {
      const p = profileFor(type, "high");
      const runs = ALL_CATEGORIES.filter((c) => !p.skipCategories.includes(c));
      expect(runs.sort()).toEqual(["dns", "email", "reputation", "ssl", "tls"]);
      expect(p.note).toMatch(/graded on/);
    }
  });

  it("says a redirect-only host had no page for the content checks", () => {
    const p = profileFor("redirect-only", "high");
    expect(p.skipCategories).toContain("content");
    expect(p.skipCategories).not.toContain("tls");
    expect(p.note).toMatch(/no page/);
  });

  it("changes nothing for a medium or low classification", () => {
    for (const type of TARGET_TYPES) {
      expect(profileFor(type, "medium")).toBe(FULL_PROFILE);
      expect(profileFor(type, "low")).toBe(FULL_PROFILE);
    }
  });
});

describe("effectiveScanners", () => {
  const api = profileFor("rest-api", "high");

  it("keeps exactly the categories a person picked", () => {
    expect(effectiveScanners(["client-side", "headers"], api)).toEqual([
      "client-side",
      "headers",
    ]);
  });

  it("drops the skipped categories from a default scan", () => {
    const scanners = effectiveScanners(null, api)!;
    expect(scanners).not.toContain("client-side");
    expect(scanners).toContain("headers");
    expect(scanners).not.toContain("active-probes");
  });

  it("leaves a default scan default when nothing is skipped", () => {
    expect(effectiveScanners(null, FULL_PROFILE)).toBeNull();
  });
});

describe("splitNotApplicable", () => {
  it("moves the browser-only findings out and keeps the rest", () => {
    const { findings, notApplicable } = splitNotApplicable(
      [
        finding("csp-missing"),
        finding("hsts-missing"),
        finding("clickjack-missing"),
      ],
      profileFor("rest-api", "high"),
    );
    expect(findings.map((f) => f.title)).toEqual(["hsts-missing"]);
    expect(notApplicable.map((n) => n.finding.title)).toEqual([
      "csp-missing",
      "clickjack-missing",
    ]);
    expect(notApplicable[0].reason).toMatch(/Content-Security-Policy/);
  });

  it("does not drop a finding from a category the person picked by hand", () => {
    const { findings } = splitNotApplicable(
      [finding("dom-xss-sinks", "client-side")],
      profileFor("rest-api", "high"),
    );
    expect(findings).toHaveLength(1);
  });
});

describe("detectedTarget", () => {
  it("stores the label and the note with the classification", () => {
    const { target, profile } = detectedTarget({
      type: "mail-only",
      confidence: 95,
      evidenceClass: "observed",
      evidence: [{ signal: "Mail", detail: "MX" }],
    });
    expect(target).toMatchObject({
      type: "mail-only",
      label: "high",
      source: "detected",
    });
    expect(target.note).toBe(profile.note);
  });

  it("acts only on a high classification", () => {
    const { target, profile } = detectedTarget({
      type: "rest-api",
      confidence: 65,
      evidenceClass: "inferred",
      evidence: [{ signal: "JSON label", detail: "x" }],
    });
    expect(target.label).toBe("medium");
    expect(profile).toBe(FULL_PROFILE);
  });

  it("knows every category it names", () => {
    for (const type of TARGET_TYPES) {
      for (const c of profileFor(type, "high").skipCategories)
        expect(ALL_CATEGORIES).toContain(c);
    }
    expect(getCheckDef("csp-missing")?.category).toBe("headers");
  });
});
