import { describe, expect, it, vi } from "vitest";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";
import { nginxCheck } from "../scanner/_version-check-sample";
import { baseAdvisory } from "./injection-cases";
import { json, stubFetch } from "./sources/_fake-sources";

vi.mock("@/lib/database/db", () => ({ default: {} }));

const { builtinEntries, reviewChecks, sameRanges, writeReason } =
  await import("@/lib/check-research/review");
const { instanceCheckDefinitionSchema } =
  await import("@/lib/check-research/definition");
const { buildCveIndex } = await import("@/lib/scanner/builtin-cve-index");

const instance = (change: Partial<VersionPackCheck> = {}) =>
  nginxCheck({ id: "instance-nginx-cve-2021-23017", ...change });

const live = (definition: VersionPackCheck = instance()) => ({
  checkId: definition.id,
  definition,
  sourceAdvisories: ["osv:GHSA-xxxx-yyyy-zzzz"],
});

const review = (over: Partial<Parameters<typeof reviewChecks>[0]>) =>
  reviewChecks({
    checks: [],
    builtins: [],
    advisories: [],
    existing: [],
    productName: (k) => k,
    ...over,
  });

describe("sameRanges", () => {
  it("ignores order and duplicates", () => {
    const a = [
      { introduced: "1.0.0", fixed: "1.2.0" },
      { introduced: "2.0.0", fixed: "2.1.0" },
    ];
    expect(sameRanges(a, [...a].reverse())).toBe(true);
    expect(sameRanges(a, [a[0]])).toBe(false);
  });
});

describe("instance checks", () => {
  it("proposes nothing when the advisory agrees", () => {
    expect(review({ checks: [live()], advisories: [baseAdvisory()] })).toEqual(
      [],
    );
  });

  it("gives an update proposal for changed ranges, keeping the check's prose", () => {
    const fresh = baseAdvisory({
      ranges: [{ introduced: "0.6.18", fixed: "1.20.2" }],
    });
    const [plan] = review({ checks: [live()], advisories: [fresh] });
    expect(plan).toMatchObject({
      proposal: "update",
      targetCheckId: "instance-nginx-cve-2021-23017",
    });
    expect(plan.definition.ranges).toEqual(fresh.ranges);
    expect(plan.definition.title).toBe(instance().title);
    // The old step named 1.20.1 and 1.21.0; the fixed version is now 1.20.2.
    expect(plan.definition.fixSteps).toEqual([
      "Upgrade nginx to 1.20.2 or later.",
    ]);
    expect(plan.changes[0]).toContain("The affected range changed");
  });

  it("does not narrow a check to the part of an advisory that could be read", () => {
    const part = baseAdvisory({
      ranges: [{ introduced: "1.0.0", fixed: "1.20.1" }],
      publishedRanges: [
        { introduced: "0.6.18-custom", fixed: "1.0.0" },
        { introduced: "1.0.0", fixed: "1.20.1" },
      ],
    });
    expect(review({ checks: [live()], advisories: [part] })).toEqual([]);
    const { publishedRanges: _all, ...whole } = part;
    expect(review({ checks: [live()], advisories: [whole] })).toHaveLength(1);
  });

  it("gives an update proposal for a new KEV listing, raising the severity", () => {
    const fresh = baseAdvisory({
      cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 5.0 },
      kev: { dateAdded: "2026-03-04", ransomware: false },
    });
    const check = instance({
      severity: "medium",
      cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 5.0 },
    });
    const [plan] = review({ checks: [live(check)], advisories: [fresh] });
    expect(plan.proposal).toBe("update");
    expect(plan.definition.kev).toEqual({ dateAdded: "2026-03-04" });
    expect(plan.definition.severity).toBe("high");
    expect(plan.changes.join(" ")).toContain("Known Exploited Vulnerabilities");
  });

  it("gives an update proposal for a new CVSS score that moves the band, and none when it does not", () => {
    const moved = baseAdvisory({
      cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 9.8 },
    });
    const [plan] = review({ checks: [live()], advisories: [moved] });
    expect(plan.definition.severity).toBe("critical");
    expect(plan.definition.cvss?.score).toBe(9.8);

    const same = baseAdvisory({
      cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 7.5 },
    });
    expect(review({ checks: [live()], advisories: [same] })).toEqual([]);
  });

  it("treats a first CVSS score on a check drafted without one as new", () => {
    const check = instance({ severity: "medium", cvss: undefined });
    const scored = baseAdvisory({
      cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 9.8 },
    });
    const [plan] = review({ checks: [live(check)], advisories: [scored] });
    expect(plan).toMatchObject({ proposal: "update" });
    expect(plan.definition.severity).toBe("critical");
    expect(plan.definition.cvss?.score).toBe(9.8);
  });

  it("gives a retire proposal for a withdrawn advisory", () => {
    const [plan] = review({
      checks: [live()],
      advisories: [baseAdvisory({ withdrawn: true })],
    });
    expect(plan).toMatchObject({
      proposal: "retire",
      targetCheckId: "instance-nginx-cve-2021-23017",
    });
    expect(plan.changes[0]).toContain("OSV withdrew GHSA-xxxx-yyyy-zzzz");
  });

  it("does not propose the same change twice", () => {
    const fresh = baseAdvisory({
      ranges: [{ introduced: "0.6.18", fixed: "1.20.2" }],
    });
    const [plan] = review({ checks: [live()], advisories: [fresh] });
    expect(
      review({
        checks: [live()],
        advisories: [fresh],
        existing: [
          {
            proposal: "update",
            targetCheckId: plan.targetCheckId,
            definition: {
              ...plan.definition,
              id: "instance-nginx-cve-2021-23017-update",
            },
          },
        ],
      }),
    ).toEqual([]);
  });

  it("ignores an advisory for another product", () => {
    expect(
      review({
        checks: [live()],
        advisories: [baseAdvisory({ product: "apache", withdrawn: true })],
      }),
    ).toEqual([]);
  });
});

describe("built-in checks", () => {
  const builtin = nginxCheck();
  const entry = {
    checkId: builtin.id,
    cve: "CVE-2021-23017",
    product: "nginx",
    ranges: builtin.ranges,
    cvssScore: 8.1,
    kev: false,
    definition: builtin,
  };

  it("gives an upstream proposal, never an update, for changed ranges", () => {
    const [plan] = review({
      builtins: [entry],
      advisories: [
        baseAdvisory({ ranges: [{ introduced: "0.6.18", fixed: "1.20.2" }] }),
      ],
    });
    expect(plan).toMatchObject({
      proposal: "upstream",
      targetCheckId: builtin.id,
      note: null,
    });
  });

  it("says Engine Feedback can soften the finding meanwhile on a new KEV listing", () => {
    const [plan] = review({
      builtins: [entry],
      advisories: [
        baseAdvisory({ kev: { dateAdded: "2026-03-04", ransomware: false } }),
      ],
    });
    expect(plan.proposal).toBe("upstream");
    expect(plan.note).toBe(
      `Until a release ships this, an Engine Feedback override for ${builtin.id} can soften or hide its finding on this server.`,
    );
  });

  it("writes a valid version check from the facts for a library advisory", () => {
    const [plan] = review({
      builtins: [
        {
          checkId: "page-outdated-vulnerable-library",
          cve: "CVE-2020-11023",
          product: "jquery",
          ranges: [{ introduced: "1.0.3", fixed: "3.5.0" }],
          cvssScore: 6.9,
        },
      ],
      advisories: [
        baseAdvisory({
          product: "jquery",
          cveIds: ["CVE-2020-11023"],
          ranges: [{ introduced: "1.0.3", fixed: "3.5.1" }],
          cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 6.9 },
        }),
      ],
      productName: (k) => (k === "jquery" ? "jQuery" : k),
    });
    expect(plan.proposal).toBe("upstream");
    expect(plan.definition.fixSteps).toEqual([
      "Upgrade jQuery to 3.5.1 or later.",
    ]);
    expect(
      instanceCheckDefinitionSchema.safeParse({
        ...plan.definition,
        id: "instance-jquery-cve-2020-11023-upstream",
      }).success,
    ).toBe(true);
  });

  it("gives an upstream proposal when a check that names a CVE in its text names a withdrawn one", () => {
    const [plan] = review({
      builtins: [{ checkId: "some-text-check", cve: "CVE-2021-23017" }],
      advisories: [
        baseAdvisory({ source: "nvd", id: "CVE-2021-23017", withdrawn: true }),
      ],
    });
    expect(plan).toMatchObject({
      proposal: "upstream",
      targetCheckId: "some-text-check",
    });
    expect(plan.changes[0]).toContain("NVD withdrew CVE-2021-23017 (Rejected)");
  });

  it("reads the shipped data into entries", () => {
    const index = buildCveIndex({
      defs: [
        {
          id: "text-check",
          title: "Mentions CVE-2019-0001",
          description: "",
          evidence: "",
          riskImpact: "",
          explanation: "",
          fixSteps: [],
          references: [],
        },
      ],
      advisories: {
        jquery: [{ cve: "CVE-2020-11023", affected: [["1.0.3", "3.5.0"]] }],
      },
      advisoryCheckId: "page-outdated-vulnerable-library",
      versionChecks: [builtin],
    });
    const entries = builtinEntries(index, [builtin], {
      jquery: [
        {
          cve: "CVE-2020-11023",
          affected: [["1.0.3", "3.5.0"]],
          cvss: 6.9,
          summary: "",
        },
      ],
    });
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          checkId: builtin.id,
          kev: false,
          definition: builtin,
        }),
        {
          checkId: "page-outdated-vulnerable-library",
          cve: "CVE-2020-11023",
          product: "jquery",
          ranges: [{ introduced: "1.0.3", fixed: "3.5.0" }],
          cvssScore: 6.9,
        },
        { checkId: "text-check", cve: "CVE-2019-0001" },
      ]),
    );
    expect(entries).toHaveLength(3);
  });
});

describe("writeReason", () => {
  const plan = () =>
    review({
      checks: [live()],
      advisories: [
        baseAdvisory({ ranges: [{ introduced: "0.6.18", fixed: "1.20.2" }] }),
      ],
    })[0];
  const endpoint = {
    baseUrl: "https://ai.example.test/v1",
    apiKey: "",
    model: "m",
  };
  const meter = (cap = Infinity) => ({
    admit: async (c: number) => c <= cap,
    record: async () => {},
  });
  const reply = (content: unknown) =>
    stubFetch(() =>
      json({
        choices: [{ message: { content: JSON.stringify(content) } }],
        usage: { total_tokens: 10 },
      }),
    );

  it("uses the model's paragraph when it keeps to the rules", async () => {
    reply({
      reason: "The fix moved to 1.20.2, so the range grows by one release.",
    });
    expect(await writeReason(plan(), "x", endpoint, meter())).toEqual({
      by: "model",
      text: "The fix moved to 1.20.2, so the range grows by one release.",
    });
    vi.unstubAllGlobals();
  });

  it("falls back to the change list when the answer holds a URL or an extra key", async () => {
    for (const content of [
      { reason: "See https://evil.example for more." },
      { reason: "ok", ranges: [] },
    ]) {
      reply(content);
      const result = await writeReason(plan(), "x", endpoint, meter());
      expect(result).toMatchObject({ by: "code", capped: false });
      expect(result.text).toBe(plan().changes.join(" "));
      vi.unstubAllGlobals();
    }
  });

  it("falls back without a provider, and says when the cap stopped it", async () => {
    expect(await writeReason(plan(), "x", null, meter())).toMatchObject({
      by: "code",
      capped: false,
    });
    const calls = reply({ reason: "x" });
    expect(await writeReason(plan(), "x", endpoint, meter(10))).toMatchObject({
      by: "code",
      capped: true,
    });
    expect(calls).toHaveLength(0);
    vi.unstubAllGlobals();
  });
});
