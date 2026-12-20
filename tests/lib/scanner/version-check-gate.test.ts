import { describe, expect, it } from "vitest";
import { buildCveIndex } from "@/lib/scanner/builtin-cve-index";
import { LOOKUP_MIN_CONFIDENCE } from "@/lib/scanner/inventory/engine";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";
import {
  canFire,
  gateCases,
  gateCorpusFiles,
  runGate,
} from "@/lib/scanner/version-check-gate";
import { nginxCheck } from "./_version-check-sample";

const emptyIndex = buildCveIndex({
  defs: [],
  advisories: {},
  advisoryCheckId: "page-outdated-vulnerable-library",
  versionChecks: [],
});

const instance = (change: Partial<VersionPackCheck> = {}) =>
  nginxCheck({ id: "instance-nginx", ...change });

const summary = (def: VersionPackCheck) =>
  Object.fromEntries(gateCases(def).map((c) => [c.name, c.expected]));

describe("canFire", () => {
  it("agrees with gateCases about which ranges can fire", () => {
    const every = [{ introduced: "0" }];
    expect(canFire(every)).toBe(false);
    expect(gateCases(instance({ ranges: every }))).toEqual([]);
    expect(canFire(every, ["1.2.3"])).toBe(true);
    expect(canFire([{ introduced: "1.0.0" }])).toBe(true);
    expect(canFire([{ introduced: "0", lastAffected: "2.1.0" }])).toBe(true);
    expect(canFire([{ introduced: "0", fixed: "2.0.0" }])).toBe(false);
    expect(canFire([{ introduced: "0", fixed: "2.0.1" }])).toBe(true);
    expect(canFire([{ introduced: "1.*" }])).toBe(false);
  });
});

describe("gateCases", () => {
  it("writes every boundary and look-alike from the ranges", () => {
    expect(summary(instance())).toEqual({
      "introduced 0.6.18": true,
      "below introduced 0.6.17": false,
      "fixed 1.20.1": false,
      "below fixed 1.20.0": true,
      "0.6.18 read as a major version": false,
      "0.6.18 read as a partial version": false,
      "0.6.18 read as a prerelease": false,
      "0.6.18 from an Ubuntu build": false,
      [`0.6.18 at confidence ${LOOKUP_MIN_CONFIDENCE - 1}`]: false,
      "0.6.18 on another product": false,
    });
  });

  it("adds lastAffected and listed versions, and leaves out what it cannot derive", () => {
    const cases = summary(
      instance({
        ranges: [
          { introduced: "0", fixed: "2.0.0" },
          { introduced: "3.0.0", lastAffected: "3.1.3" },
        ],
        versions: ["3.1.0"],
      }),
    );
    expect(cases["last affected 3.1.3"]).toBe(true);
    expect(cases["listed 3.1.0"]).toBe(true);
    expect(cases["fixed 2.0.0"]).toBe(false);
    // Neither "0" nor 2.0.0 and 3.0.0 have a predecessor the number names.
    expect(Object.keys(cases).some((n) => n.startsWith("below"))).toBe(false);
  });

  it("drops a quiet boundary another range of the check covers", () => {
    const cases = summary(
      instance({
        ranges: [
          { introduced: "0", fixed: "1.5.0" },
          { introduced: "1.5.0", fixed: "2.0.1" },
        ],
      }),
    );
    expect(cases).not.toHaveProperty("fixed 1.5.0");
    expect(cases["fixed 2.0.1"]).toBe(false);
  });
});

describe("runGate", () => {
  it("passes a check that fires on every affected case and on no look-alike", () => {
    const result = runGate(instance(), emptyIndex);
    expect(result.refusals).toEqual([]);
    expect(result.cases.every((c) => c.fired === c.expected)).toBe(true);
    expect(result.passed).toBe(true);
  });

  it("fails a listed version the ranges do not hold", () => {
    const result = runGate(instance({ versions: ["1.21.0"] }), emptyIndex);
    expect(result.passed).toBe(false);
    expect(result.cases.find((c) => c.name === "listed 1.21.0")).toMatchObject({
      expected: true,
      fired: false,
    });
  });

  it("refuses a CVE a built-in already covers", () => {
    const index = buildCveIndex({
      defs: [],
      advisories: {},
      advisoryCheckId: "page-outdated-vulnerable-library",
      versionChecks: [nginxCheck()],
    });
    const result = runGate(instance(), index);
    expect(result.passed).toBe(false);
    expect(result.refusals).toEqual([
      "CVE-2021-23017 is already covered by the built-in check nginx-resolver-off-by-one.",
    ]);
  });

  it("refuses a range the comparator cannot parse", () => {
    const result = runGate(
      instance({ ranges: [{ introduced: "2.4.x", fixed: "2.4.50" }] }),
      emptyIndex,
    );
    expect(result.passed).toBe(false);
    expect(result.refusals[0]).toMatch(/comparator cannot read/);
  });

  it("refuses a definition no case can fire", () => {
    const result = runGate(
      instance({ ranges: [{ introduced: "0", fixed: "2.0.0" }] }),
      emptyIndex,
    );
    expect(result.cases).toEqual([]);
    expect(result.refusals).toEqual([
      "No version the ranges name can make this check fire.",
    ]);
  });

  it("refuses a key the strict schema does not know", () => {
    const smuggled = { ...instance(), pattern: "(a+)+$" } as VersionPackCheck;
    const result = runGate(smuggled, emptyIndex);
    expect(result.passed).toBe(false);
    expect(result.refusals[0]).toMatch(/^The definition is refused/);
  });
});

describe("gateCorpusFiles", () => {
  it("writes each case as a corpus directory under advisories/", () => {
    const files = gateCorpusFiles(instance());
    expect(files).toHaveLength(gateCases(instance()).length);
    const tp = files.find(
      (f) => f.dir === "advisories/instance-nginx-introduced-0-6-18",
    )!;
    expect(JSON.parse(tp.files["expect.json"])).toMatchObject({
      kind: "true-positive",
      mustFire: ["instance-nginx"],
    });
    expect(JSON.parse(tp.files["detections.json"])[0]).toMatchObject({
      name: "nginx",
      version: "0.6.18",
      versionKind: "exact",
    });
    const look = files.find(
      (f) => f.dir === "advisories/instance-nginx-0-6-18-from-an-ubuntu-build",
    )!;
    expect(JSON.parse(look.files["expect.json"])).toMatchObject({
      kind: "look-alike",
      mustNotFire: ["instance-nginx"],
    });
  });
});
