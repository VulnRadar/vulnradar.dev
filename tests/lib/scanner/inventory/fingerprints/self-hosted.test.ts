import { describe, expect, it } from "vitest";
import { detect, validateTable } from "@/lib/scanner/inventory/engine";
import { buildInventoryInput } from "@/lib/scanner/inventory/input";
import { selfHostedFingerprints } from "@/lib/scanner/inventory/fingerprints/self-hosted";
import {
  listFixtures,
  loadFixture,
  runModuleFixtures,
} from "../_fixture-harness";
import { assertTableLinear, detectHeaders } from "./_headers";

const NAMES = selfHostedFingerprints.map((f) => f.name);

const names = (body: string, headers: Record<string, string> = {}) =>
  detect(
    buildInventoryInput(new Headers(headers), body, "https://example.test/"),
    selfHostedFingerprints,
  ).map((d) => d.name);

describe("self-hosted applications table", () => {
  it("is sound", () => {
    expect(validateTable(selfHostedFingerprints)).toEqual([]);
  });

  it("holds only linear patterns", () => {
    assertTableLinear(selfHostedFingerprints);
  });

  it("has a fixture with an exact version for every product", () => {
    const covered = new Set(
      listFixtures().flatMap((slug) =>
        loadFixture(slug)
          .expect.must.filter((m) => m.versionKind === "exact")
          .map((m) => m.name),
      ),
    );
    expect(NAMES.filter((name) => !covered.has(name))).toEqual([]);
  });

  // Each of these is a version another product could print.
  it.each([
    ["a tag in someone else's JSON", '{"version":{"tag":"v0.46.6"}}'],
    ["a build info block", '{"buildInfo":{"env":"x","version":"8.0.0"}}'],
    ["a version_string key", "&#34;version_string&#34;: &#34;1.4.0&#34;"],
    ["a versioned common.js", '<script src="/js/common.js?v=9.4.5"></script>'],
  ])("names nothing from %s alone", (_what, body) => {
    expect(names(body)).toEqual([]);
  });

  it("names Liferay DXP without a version, which has its own numbering", () => {
    const [found] = detectHeaders(selfHostedFingerprints, {
      "Liferay-Portal": "Liferay Digital Experience Platform 7.2.10 GA1",
    });
    expect(found).toMatchObject({ name: "Liferay" });
    expect(found.version).toBeUndefined();
  });
});

runModuleFixtures(selfHostedFingerprints, NAMES);
