import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEFINITION_VERSION,
  UPGRADERS,
  hashDefinition,
  parseStored,
  upgradeDefinition,
} from "@/lib/check-research/definition";

const V1_ROW = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/check-research/definition-v1.json"),
    "utf8",
  ),
) as {
  check_id: string;
  definition_version: number;
  definition: Record<string, unknown>;
};

const row = (patch: Partial<typeof V1_ROW> = {}) => ({
  ...V1_ROW,
  definition: { ...V1_ROW.definition },
  ...patch,
});

describe("the upgrader chain", () => {
  it("has an upgrader for every version below the current one, and none at or above it", () => {
    // Bumping DEFINITION_VERSION without adding UPGRADERS[old] fails here:
    // every row already stored would otherwise stop running at the next boot.
    for (let v = 1; v < DEFINITION_VERSION; v++) {
      expect(typeof UPGRADERS[v], `UPGRADERS[${v}]`).toBe("function");
    }
    for (const key of Object.keys(UPGRADERS).map(Number)) {
      expect(key).toBeLessThan(DEFINITION_VERSION);
    }
  });

  it("carries the stored version 1 row to the current version", () => {
    const parsed = parseStored(row());
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
    if (parsed.ok) {
      expect(parsed.definition.id).toBe(V1_ROW.check_id);
      expect(parsed.upgraded).toBe(DEFINITION_VERSION > 1);
    }
  });

  it("reports an upgrader that refuses, by its message", () => {
    const refusing = upgradeDefinition({}, 0);
    expect(refusing).toEqual({
      ok: false,
      reason: "no upgrader from definition version 0",
    });
  });
});

describe("parseStored", () => {
  it("never runs a row written by a newer release", () => {
    const parsed = parseStored(
      row({ definition_version: DEFINITION_VERSION + 1 }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toMatch(/newer release/);
  });

  it("refuses a version that is not a positive integer", () => {
    expect(parseStored(row({ definition_version: 0 })).ok).toBe(false);
    expect(parseStored(row({ definition_version: 1.5 })).ok).toBe(false);
  });

  it("refuses a key the schema does not know, so no pattern or code can be stored", () => {
    const parsed = parseStored(
      row({ definition: { ...V1_ROW.definition, pattern: "(a+)+$" } }),
    );
    expect(parsed.ok).toBe(false);
  });

  it("refuses an id without the instance prefix", () => {
    const parsed = parseStored(
      row({
        check_id: "nginx-cve-2021-23017",
        definition: { ...V1_ROW.definition, id: "nginx-cve-2021-23017" },
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toMatch(/^id:/);
  });

  it("refuses a definition whose id is not the row's", () => {
    const parsed = parseStored(row({ check_id: "instance-other" }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toMatch(/not the row's/);
  });
});

describe("hashDefinition", () => {
  it("does not depend on key order, so a jsonb round trip hashes the same", () => {
    const reordered = Object.fromEntries(
      Object.entries(V1_ROW.definition).reverse(),
    );
    expect(hashDefinition(reordered)).toBe(hashDefinition(V1_ROW.definition));
  });

  it("changes with any field", () => {
    expect(
      hashDefinition({ ...V1_ROW.definition, severity: "critical" }),
    ).not.toBe(hashDefinition(V1_ROW.definition));
  });
});
