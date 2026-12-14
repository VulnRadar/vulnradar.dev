import { describe, expect, it } from "vitest";
import { LISTED_CHECK_IDS, tierOf } from "@/lib/scanner/finding-tier";
import { RETIRED_CHECK_REDIRECTS } from "@/lib/seo/retired-checks";
import { allCheckDefs } from "@/lib/scanner/registry";
import { ASYNC_CHECKS } from "@/lib/scanner/async-check-catalog";
import { pageChecks } from "@/lib/scanner/checks/page-checks";
import { packChecks } from "@/lib/scanner/packs";

// Everything the registry, the page checks and the async layer can report.
const EMITTABLE_IDS = new Set<string>([
  ...allCheckDefs.map((d) => d.id),
  ...pageChecks.map((c) => c.id),
  ...Object.values(ASYNC_CHECKS).map((a) => a.checkId),
]);

const LISTED = Object.entries(LISTED_CHECK_IDS).flatMap(([tier, ids]) =>
  ids.map((id) => ({ tier, id })),
);

describe("the tier table", () => {
  it("names only checks a scan can emit, so a renamed or retired id cannot rot in it", () => {
    const stale = LISTED.filter(({ id }) => !EMITTABLE_IDS.has(id)).map(
      ({ id }) => id,
    );
    expect(stale).toEqual([]);
  });

  it("lists no check twice, in one tier or across two", () => {
    const seen = new Set<string>();
    const repeated = LISTED.filter(({ id }) => {
      if (seen.has(id)) return true;
      seen.add(id);
      return false;
    }).map(({ id }) => id);
    expect(repeated).toEqual([]);
  });

  it("lists no check that its pack already gives a tier", () => {
    const declared = new Set(
      packChecks.filter(({ check }) => check.tier).map(({ check }) => check.id),
    );
    expect(LISTED.filter(({ id }) => declared.has(id))).toEqual([]);
  });

  it("gives every check pack check the tier it declares", () => {
    for (const { check } of packChecks) {
      if (check.tier)
        expect(tierOf({ id: check.id, severity: "low" }), check.id).toBe(
          check.tier,
        );
    }
  });

  it("gives every listed check the tier it is listed under", () => {
    for (const { tier, id } of LISTED) {
      expect(tierOf({ id: `${id}--abc123`, severity: "medium" }), id).toBe(
        tier,
      );
    }
  });

  // These checks were switched off by an informational title pattern at medium
  // severity or higher. Each placement below is a decision, not a default.
  it.each([
    ["code-xss-documentwrite-jsonparse", "exploitable"],
    ["page-outdated-vulnerable-library", "exploitable"],
    ["open-redirect-meta-refresh-confirmed", "exploitable"],
    ["html-comment-leaks", "exploitable"],
    ["directory-listing", "hardening"],
    ["outdated-js-libs", "hardening"],
    ["base-tag-insecure", "hardening"],
    ["base-tag", "hardening"],
    ["document-write-sink", "hardening"],
    ["cs-document-write-usage", "hardening"],
    ["sensitive-files", "hardening"],
    ["dangerous-inline-js", "hardening"],
    ["sensitive-comments", "hardening"],
    ["ssl-meta-refresh-http-target", "hardening"],
    ["async-sensitive-paths-exposed-in-robots-txt", "informational"],
  ])("places %s in %s", (id, tier) => {
    expect(tierOf({ id: `${id}--abc123`, severity: "high" })).toBe(tier);
  });
});

describe("tierOf", () => {
  it("reads the check id off a finding id, and a bare check id works too", () => {
    expect(
      tierOf({ id: "sql-injection-error-based--k3j2", severity: "low" }),
    ).toBe("exploitable");
    expect(tierOf({ id: "sql-injection-error-based", severity: "low" })).toBe(
      "exploitable",
    );
  });

  it("lets a listed check keep its tier whatever severity it was emitted at", () => {
    expect(
      tierOf({ id: "server-header-disclosure--a", severity: "critical" }),
    ).toBe("informational");
  });

  it("falls back to severity for an unlisted check: critical, high, then nothing", () => {
    expect(tierOf({ id: "unlisted--a", severity: "critical" })).toBe(
      "exploitable",
    );
    expect(tierOf({ id: "unlisted--a", severity: "high" })).toBe("hardening");
    expect(tierOf({ id: "unlisted--a", severity: "medium" })).toBe("other");
    expect(tierOf({ id: "unlisted--a", severity: "low" })).toBe("other");
    expect(tierOf({ id: "unlisted--a", severity: "info" })).toBe("other");
  });

  it("rates a stored finding of a retired check like the check that now covers it", () => {
    // A 3.9.1 scan with a high mixed-content finding must not rate safer than
    // the same page scanned today, which reports page-mixed-content-active.
    expect(tierOf({ id: "mixed-content--x", severity: "high" })).toBe(
      "exploitable",
    );
    expect(tierOf({ id: "mixed-content", severity: "high" })).toBe(
      tierOf({ id: "page-mixed-content-active--x", severity: "high" }),
    );
  });

  it("follows every retired id that redirects to a listed check, and only those", () => {
    for (const [retired, target] of Object.entries(RETIRED_CHECK_REDIRECTS)) {
      const covering = target.replace(/^\/checks\//, "");
      const expected = tierOf({ id: covering, severity: "medium" });
      const listed = LISTED.some(({ id }) => id === covering);
      expect(tierOf({ id: `${retired}--x`, severity: "medium" }), retired).toBe(
        listed ? expected : "other",
      );
    }
  });
});
