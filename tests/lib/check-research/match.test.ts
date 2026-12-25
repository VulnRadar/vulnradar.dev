import { describe, expect, it, vi } from "vitest";
import { type Advisory, advisorySeverity } from "@/lib/check-research/advisory";
import {
  byPriority,
  type MatchDeps,
  matchAdvisories,
  matchAdvisory,
  readableRanges,
  toAdvisoryRow,
} from "@/lib/check-research/match";

function advisory(overrides: Partial<Advisory> = {}): Advisory {
  return {
    source: "nvd",
    id: "CVE-2021-23017",
    cveIds: ["CVE-2021-23017"],
    ghsaIds: [],
    product: "nginx",
    ranges: [{ introduced: "0.6.18", fixed: "1.20.1" }],
    cvss: {
      version: "3.1",
      vector: "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:L",
      score: 7.7,
    },
    dbSeverity: null,
    kev: null,
    cwe: ["CWE-193"],
    published: "2021-06-01T13:15:07.853",
    modified: "2026-06-17T03:38:13.130",
    withdrawn: false,
    title: "nginx resolver off-by-one",
    summary: "A security issue in nginx resolver.",
    references: ["https://nginx.org/en/security_advisories.html"],
    ...overrides,
  };
}

// Stands in for version-range.ts: numeric components plus one letter, "0" allowed.
const readable = (v: string) => /^\d+(?:\.\d+)*[a-z]?$/.test(v);

function deps(overrides: Partial<MatchDeps> = {}): MatchDeps {
  return {
    researchable: new Set(["nginx", "jquery"]),
    rangesParse: (ranges) =>
      ranges.every(
        (r) =>
          readable(r.introduced) &&
          (r.fixed === undefined || readable(r.fixed)) &&
          (r.lastAffected === undefined || readable(r.lastAffected)),
      ),
    canFire: (ranges) => ranges.some((r) => r.introduced !== "0" || r.fixed),
    coveredBy: () => null,
    ...overrides,
  };
}

describe("readableRanges", () => {
  const kept = (ranges: Advisory["ranges"]) =>
    readableRanges(advisory({ ranges })).ranges;

  it("keeps what it can read of a Tomcat advisory that also lists milestones", () => {
    const ranges = [
      { introduced: "0", fixed: "9.0.99" },
      { introduced: "10.1.1", fixed: "10.1.35" },
      {
        introduced: "10.1.0-milestone1",
        lastAffected: "10.1.0-milestone1",
      },
    ];
    const read = readableRanges(advisory({ ranges }));
    expect(read.ranges).toEqual(ranges.slice(0, 2));
    // The list still shows what the database published.
    expect(toAdvisoryRow(matchAdvisory(read, deps()))).toMatchObject({
      state: "draft-ready",
      ranges,
    });
  });

  it("starts a range that opens at a pre-release at its release", () => {
    expect(
      kept([
        { introduced: "16.0.0-beta.0", fixed: "16.2.3" },
        { introduced: "2.0.0rc1", fixed: "3.0.6" },
        { introduced: "9.0.0.M1", lastAffected: "9.0.0" },
      ]),
    ).toEqual([
      { introduced: "16.0.0", fixed: "16.2.3" },
      { introduced: "2.0.0", fixed: "3.0.6" },
      { introduced: "9.0.0", lastAffected: "9.0.0" },
    ]);
  });

  it.each([
    // OpenSSL's 1.0.2zg came after 1.0.2, not before it.
    ["a two-letter release", { introduced: "1.0.2zg", fixed: "1.1.0" }],
    [
      "a distribution build",
      { introduced: "1.18.0-0ubuntu1", fixed: "1.19.0" },
    ],
    ["build metadata", { introduced: "1.2.3+rc.1", fixed: "1.3.0" }],
    ["an exclusive start", { introduced: ">12.0.0", fixed: "12.0.1" }],
    ["pre-releases only", { introduced: "3.0.0-rc.1", fixed: "3.0.0" }],
    ["an end it cannot read", { introduced: "1.0.2", fixed: "1.0.2zg" }],
  ])("leaves out %s and never widens it", (_name, range) => {
    const good = { introduced: "3.0.0", fixed: "3.0.8" };
    expect(kept([range, good])).toEqual([good]);
    // Alone, nothing is left to hold a check to.
    expect(
      matchAdvisory(readableRanges(advisory({ ranges: [range] })), deps())
        .state,
    ).toBe("unprovable");
  });

  it("leaves the whole advisory unprovable when a source says versions do not decide it", () => {
    const ranges = [
      { introduced: "*" },
      { introduced: "1.0.0", fixed: "2.0.1" },
    ];
    expect(kept(ranges)).toBe(ranges);
    expect(
      matchAdvisory(readableRanges(advisory({ ranges })), deps()).state,
    ).toBe("unprovable");
  });
});

describe("matchAdvisory", () => {
  it("is draft-ready for a provable, uncovered, high advisory", () => {
    expect(matchAdvisory(advisory(), deps())).toMatchObject({
      state: "draft-ready",
      severity: "high",
      note: null,
      coveredBy: null,
    });
  });

  it("is unprovable with no CVE alias, which the schema requires", () => {
    const m = matchAdvisory(
      advisory({ id: "GHSA-aaaa-bbbb-cccc", cveIds: [] }),
      deps(),
    );
    expect(m.state).toBe("unprovable");
    expect(m.note).toMatch(/No CVE alias/);
  });

  it("is unprovable when it names more CVEs than a check may", () => {
    const cveIds = Array.from({ length: 11 }, (_, i) => `CVE-2021-${1000 + i}`);
    const m = matchAdvisory(advisory({ cveIds }), deps());
    expect(m.state).toBe("unprovable");
    expect(m.note).toMatch(/more than 10 CVEs/);
    expect(
      matchAdvisory(advisory({ cveIds: cveIds.slice(0, 10) }), deps()).state,
    ).toBe("draft-ready");
  });

  it("is unprovable when it lists more ranges than a check may hold", () => {
    const ranges = Array.from({ length: 17 }, (_, i) => ({
      introduced: `7.0.${i}`,
      lastAffected: `7.0.${i}`,
    }));
    const m = matchAdvisory(advisory({ ranges }), deps());
    expect(m.state).toBe("unprovable");
    expect(m.note).toMatch(/17 separate ranges/);
    expect(
      matchAdvisory(advisory({ ranges: ranges.slice(1) }), deps()).state,
    ).toBe("draft-ready");
  });

  it("is unprovable when no version the ranges name can fire a check", () => {
    const m = matchAdvisory(
      advisory({ ranges: [{ introduced: "0" }] }),
      deps(),
    );
    expect(m.state).toBe("unprovable");
    expect(m.note).toMatch(/No version the ranges name/);
  });

  it("skips a product the inventory cannot read a version of", () => {
    expect(matchAdvisory(advisory({ product: "joomla" }), deps()).state).toBe(
      "skipped",
    );
  });

  it("skips a withdrawn advisory", () => {
    const m = matchAdvisory(advisory({ withdrawn: true }), deps());
    expect(m.state).toBe("skipped");
    expect(m.note).toMatch(/^Withdrawn by its database/);
  });

  it.each([
    ["a wildcard-only CPE", [{ introduced: "*" }]],
    ["an exclusive start", [{ introduced: ">1.18.0", lastAffected: "1.20.0" }]],
    ["no range at all", []],
  ])("is unprovable for %s", (_name, ranges) => {
    expect(matchAdvisory(advisory({ ranges }), deps()).state).toBe(
      "unprovable",
    );
  });

  it("is unprovable before the built-in index is even asked", () => {
    const coveredBy = vi.fn(() => "nginx-version");
    matchAdvisory(
      advisory({ ranges: [{ introduced: "*" }] }),
      deps({ coveredBy }),
    );
    expect(coveredBy).not.toHaveBeenCalled();
  });

  it("is covered, with the built-in check's id", () => {
    const m = matchAdvisory(
      advisory(),
      deps({
        coveredBy: (a) =>
          a.cveIds.includes("CVE-2021-23017") ? "nginx-resolver" : null,
      }),
    );
    expect(m).toMatchObject({
      state: "covered",
      coveredBy: "nginx-resolver",
      note: "The built-in check nginx-resolver already reports it.",
    });
  });

  it("is below the threshold when not in KEV and below high", () => {
    const medium = advisory({
      cvss: { version: "3.1", vector: "x", score: 5.3 },
    });
    expect(matchAdvisory(medium, deps())).toMatchObject({
      state: "below-threshold",
      severity: "medium",
    });
  });

  it("drafts a medium advisory once KEV lists it, raised to high", () => {
    const listed = advisory({
      cvss: { version: "3.1", vector: "x", score: 5.3 },
      kev: { dateAdded: "2025-01-23", ransomware: false },
    });
    expect(matchAdvisory(listed, deps())).toMatchObject({
      state: "draft-ready",
      severity: "high",
    });
  });

  it("drafts an advisory with no severity and asks for one", () => {
    const m = matchAdvisory(advisory({ cvss: null, dbSeverity: null }), deps());
    expect(m).toMatchObject({ state: "draft-ready", severity: null });
    expect(m.note).toMatch(/an admin sets the severity before approval/);
  });
});

describe("advisorySeverity", () => {
  it("uses the CVSS band, then the database rating, then nothing", () => {
    expect(advisorySeverity(advisory())).toBe("high");
    expect(
      advisorySeverity(
        advisory({ cvss: { version: "3.1", vector: "x", score: 9.8 } }),
      ),
    ).toBe("critical");
    expect(advisorySeverity(advisory({ cvss: null, dbSeverity: "low" }))).toBe(
      "low",
    );
    expect(advisorySeverity(advisory({ cvss: null }))).toBeNull();
  });

  it("raises a KEV listing to at least high and never lowers a critical", () => {
    const kev = { dateAdded: "2021-11-03", ransomware: true };
    expect(advisorySeverity(advisory({ cvss: null, kev }))).toBe("high");
    expect(
      advisorySeverity(advisory({ cvss: null, dbSeverity: "low", kev })),
    ).toBe("high");
    expect(
      advisorySeverity(
        advisory({ cvss: { version: "3.1", vector: "x", score: 9.8 }, kev }),
      ),
    ).toBe("critical");
  });
});

describe("priority", () => {
  it("puts KEV-listed first, then higher CVSS, then newest", () => {
    const list = [
      advisory({
        id: "old-high",
        cvss: { version: "3.1", vector: "x", score: 8 },
        published: "2020-01-01",
      }),
      advisory({ id: "unscored", cvss: null, dbSeverity: "critical" }),
      advisory({
        id: "new-high",
        cvss: { version: "3.1", vector: "x", score: 8 },
        published: "2025-01-01",
      }),
      advisory({
        id: "kev",
        cvss: { version: "3.1", vector: "x", score: 5 },
        kev: { dateAdded: "2024-01-01", ransomware: false },
      }),
      advisory({
        id: "critical",
        cvss: { version: "3.1", vector: "x", score: 9.8 },
      }),
    ];
    expect(matchAdvisories(list, deps()).map((m) => m.advisory.id)).toEqual([
      "kev",
      "critical",
      "new-high",
      "old-high",
      "unscored",
    ]);
    const a = matchAdvisory(list[0], deps());
    expect(byPriority(a, a)).toBe(0);
  });
});

describe("toAdvisoryRow", () => {
  it("maps a match to the advisories table's columns, without raw upstream data", () => {
    const m = matchAdvisory(
      advisory({ kev: { dateAdded: "2021-11-03", ransomware: true } }),
      deps({ coveredBy: () => "nginx-resolver" }),
    );
    expect(toAdvisoryRow(m)).toEqual({
      source: "nvd",
      advisoryId: "CVE-2021-23017",
      cveIds: ["CVE-2021-23017"],
      ghsaIds: [],
      product: "nginx",
      ranges: [{ introduced: "0.6.18", fixed: "1.20.1" }],
      cvss: {
        version: "3.1",
        vector: "CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:L",
        score: 7.7,
      },
      dbSeverity: null,
      kevDate: "2021-11-03",
      cwe: ["CWE-193"],
      published: "2021-06-01T13:15:07.853",
      modified: "2026-06-17T03:38:13.130",
      title: "nginx resolver off-by-one",
      summary: "A security issue in nginx resolver.",
      references: ["https://nginx.org/en/security_advisories.html"],
      state: "covered",
      stateNote: "The built-in check nginx-resolver already reports it.",
      coveredBy: "nginx-resolver",
    });
  });
});
