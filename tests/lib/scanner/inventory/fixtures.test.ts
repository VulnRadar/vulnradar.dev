import { describe, expect, it, vi } from "vitest";
import { FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints";
import {
  DATA_TABLES,
  listFixtures,
  loadFixture,
  type Fixture,
} from "./_fixture-harness";

// The correlation half of software-inventory reaches a pool through
// runtime-config. Nothing here touches it.
vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
}));

const { fingerprintSoftware } =
  await import("@/lib/scanner/software-inventory");

/**
 * Every fixture through the function the scan pipeline calls, on the wired
 * table. merged.test.ts runs the engine on the data tables directly; this one
 * also covers what the wiring adds on top (osv-check's libraries merged in,
 * the item cap), so a fixture that passes there and fails here is a wiring bug.
 */
function problems(fixture: Fixture): string[] {
  const items = new Map(
    fingerprintSoftware(fixture.headers, fixture.body, fixture.expect.url).map(
      (item) => [item.name, item],
    ),
  );
  const out: string[] = [];
  for (const must of fixture.expect.must) {
    const item = items.get(must.name);
    if (!item) {
      out.push(`expected ${must.name}, found nothing`);
      continue;
    }
    if (
      must.minConfidence !== undefined &&
      (item.confidence ?? 0) < must.minConfidence
    ) {
      out.push(`${must.name} confidence ${item.confidence ?? "none"}`);
    }
    if (must.version !== undefined && item.version !== must.version) {
      out.push(`${must.name} version ${item.version ?? "none"}`);
    }
    if (
      must.versionKind !== undefined &&
      item.versionKind !== must.versionKind
    ) {
      out.push(`${must.name} version kind ${item.versionKind ?? "none"}`);
    }
  }
  for (const name of fixture.expect.mustNot ?? []) {
    if (items.has(name)) out.push(`${name} must not be listed`);
  }
  return out;
}

describe("the wired fingerprint table", () => {
  it("holds every data module, each entry once", () => {
    const modules = DATA_TABLES.flat();
    expect(FINGERPRINTS).toHaveLength(modules.length);
    expect(new Set(FINGERPRINTS)).toEqual(new Set(modules));
  });

  for (const slug of listFixtures()) {
    it(`lists what the ${slug} fixture expects`, () => {
      expect(problems(loadFixture(slug))).toEqual([]);
    });
  }
});
