import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckPack } from "@/lib/scanner/packs/types";
import { samplePack } from "./_sample-pack";

/**
 * What a pack may not do, refused when the module loads: each test loads the
 * packs afresh with one pack file replaced.
 */

const EMPTY: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};

function replacePack(file: string, pack: CheckPack) {
  vi.doMock(`@/lib/scanner/packs/${file}`, () => ({ pack }));
}

const [sampleTls] = samplePack.tlsChecks;
const withTlsId = (id: string): CheckPack => ({
  ...EMPTY,
  tlsChecks: [{ ...sampleTls, id }],
});

afterEach(() => {
  vi.doUnmock("@/lib/scanner/packs/csp-depth");
  vi.doUnmock("@/lib/scanner/packs/tls-depth");
  vi.resetModules();
});

describe("loading the packs", () => {
  it("fails on an id two packs share", async () => {
    vi.resetModules();
    replacePack("csp-depth", samplePack);
    replacePack("tls-depth", withTlsId(samplePack.pageChecks[0].id));
    await expect(import("@/lib/scanner/packs")).rejects.toThrow(
      "Duplicate check pack id: sample-pack-page-marker",
    );
  });

  it("fails on an id a checks-data entry already has", async () => {
    vi.resetModules();
    replacePack("csp-depth", withTlsId("csp-missing"));
    await expect(import("@/lib/scanner/registry")).rejects.toThrow(
      "Check pack id csp-missing is already a check",
    );
  });

  it("fails on an id a page check already has", async () => {
    vi.resetModules();
    const { pageChecks } = await import("@/lib/scanner/checks/page-checks");
    const taken = pageChecks[0].id;
    vi.resetModules();
    replacePack("csp-depth", withTlsId(taken));
    await expect(import("@/lib/scanner/registry")).rejects.toThrow(
      `Check pack id ${taken} is already a check`,
    );
  });

  it("fails on a pack page check with a page check's id", async () => {
    vi.resetModules();
    const { pageChecks } = await import("@/lib/scanner/checks/page-checks");
    const taken = pageChecks[0].id;
    vi.resetModules();
    replacePack("csp-depth", {
      ...EMPTY,
      pageChecks: [{ ...samplePack.pageChecks[0], id: taken }],
    });
    await expect(import("@/lib/scanner/checks/page-checks")).rejects.toThrow(
      `Duplicate PageCheck id: ${taken}`,
    );
  });
});

describe("a declared tier", () => {
  it("loses to the id's own entry in finding-tier.ts", async () => {
    vi.resetModules();
    // server-header-disclosure is listed as informational.
    replacePack("csp-depth", {
      ...EMPTY,
      tlsChecks: [
        { ...sampleTls, id: "server-header-disclosure", tier: "exploitable" },
      ],
    });
    const { tierOf } = await import("@/lib/scanner/finding-tier");
    expect(tierOf({ id: "server-header-disclosure", severity: "high" })).toBe(
      "informational",
    );
  });
});
