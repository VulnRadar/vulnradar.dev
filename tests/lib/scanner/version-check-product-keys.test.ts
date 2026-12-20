import { describe, expect, it, vi } from "vitest";
import { buildCveIndex } from "@/lib/scanner/builtin-cve-index";
import { listProducts } from "@/lib/check-research/products";
import { runGate } from "@/lib/scanner/version-check-gate";
import { runVersionChecks } from "@/lib/scanner/version-checks";
import { nginxCheck } from "./_version-check-sample";

// fingerprintSoftware reaches a pool through the inventory's import chain and
// never queries it, so it is faked, as inventory-perf.test.ts does.
vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) },
}));

const { fingerprintSoftware } =
  await import("@/lib/scanner/software-inventory");

const URL_ = "https://www.example.test/";
const index = buildCveIndex({
  defs: [],
  advisories: {},
  advisoryCheckId: "page-outdated-vulnerable-library",
  versionChecks: [],
});

/** What versionCheckFindings hands the evaluator for an inventory row. */
const detections = (items: ReturnType<typeof fingerprintSoftware>) =>
  items.map((i) => ({
    ...i,
    confidence: i.confidence ?? 0,
    evidence: i.evidence ?? [],
  }));

const checkOn = (product: string) =>
  nginxCheck({
    id: "instance-product-key",
    product,
    cves: ["CVE-2099-0001"],
    ranges: [{ introduced: "4.0.0", fixed: "5.0.0" }],
  });

const scriptPage = (npmPackage: string) =>
  `<script src="https://cdn.jsdelivr.net/npm/${npmPackage}@4.22.1/${npmPackage}.min.js"></script>`;

describe("a version check's product key", () => {
  const { researchable } = listProducts();
  const libraries = researchable.filter((p) => p.kind === "library");

  it("is the key research lists, so a drafted check passes the gate", () => {
    for (const { key } of researchable)
      expect(runGate(checkOn(key), index).passed, key).toBe(true);
  });

  it("fires on the row fingerprintSoftware builds for every researchable library", () => {
    expect(libraries.length).toBeGreaterThan(20);
    for (const { key, osv } of libraries) {
      const items = fingerprintSoftware(
        new Headers(),
        scriptPage(osv!.package),
        URL_,
      );
      const fired = runVersionChecks(
        [checkOn(key)],
        detections(items),
        [],
        URL_,
        index,
      );
      expect(fired, key).toHaveLength(1);
    }
  });

  it("reads a library by its npm package, not its display name", () => {
    const items = fingerprintSoftware(
      new Headers(),
      scriptPage("moment"),
      URL_,
    );
    expect(items.find((i) => i.name === "Moment.js")).toBeDefined();
    expect(
      runVersionChecks(
        [checkOn("moment.js")],
        detections(items),
        [],
        URL_,
        index,
      ),
    ).toEqual([]);
  });
});
