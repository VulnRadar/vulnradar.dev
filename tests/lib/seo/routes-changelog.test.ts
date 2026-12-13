import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The changelog pages carry the date of the newest release, because the
 * history is paginated newest first and a new release shifts every page. The
 * routes module reads @/lib/changelog/data at load, so each case mocks it and
 * loads a fresh copy.
 */

function release(version: string, date: string) {
  return { version, date, title: `v${version}`, summary: "s", changes: [] };
}

async function routesFor(releases: ReturnType<typeof release>[]) {
  vi.resetModules();
  vi.doMock("@/lib/changelog/data", () => ({ CHANGELOG: releases }));
  return await import("@/lib/seo/routes");
}

afterEach(() => {
  vi.doUnmock("@/lib/changelog/data");
  vi.unstubAllEnvs();
});

describe("changelog lastmod", () => {
  it("gives the index and every release its date, and the list pages the newest one", async () => {
    const { PUBLIC_ROUTES } = await routesFor([
      release("4.0.1", "March 3, 2027"),
      release("4.0.0", "February 9, 2027"),
    ]);
    const byPath = new Map(PUBLIC_ROUTES.map((r) => [r.path, r.lastModified]));
    expect(byPath.get("/changelog")).toBe("2027-03-03");
    expect(byPath.get("/changelog/4.0.1")).toBe("2027-03-03");
    expect(byPath.get("/changelog/4.0.0")).toBe("2027-02-09");
  });

  it("publishes no date for the list pages or an unreleased release while the newest is Unreleased", async () => {
    const { PUBLIC_ROUTES } = await routesFor([
      release("4.0.0", "Unreleased"),
      release("3.9.1", "September 8, 2026"),
    ]);
    const byPath = new Map(PUBLIC_ROUTES.map((r) => [r.path, r.lastModified]));
    // Never the older release's date, never the build time.
    expect(byPath.get("/changelog")).toBeUndefined();
    expect(byPath.get("/changelog/4.0.0")).toBeUndefined();
    expect(byPath.get("/changelog/3.9.1")).toBe("2026-09-08");
  });

  it("gives every numbered page the newest date", async () => {
    // 5 releases at 4 a page makes a second page.
    const { PUBLIC_ROUTES } = await routesFor(
      ["5", "4", "3", "2", "1"].map((v) => release(`1.0.${v}`, "June 1, 2026")),
    );
    const page2 = PUBLIC_ROUTES.find((r) => r.path === "/changelog/page/2");
    expect(page2?.lastModified).toBe("2026-06-01");
  });
});

describe("releaseIsoDate", () => {
  it("turns February 9, 2026 into 2026-02-09 in a time zone east of UTC", async () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    vi.resetModules();
    const { releaseIsoDate } =
      await import("@/components/changelog/release-meta");
    expect(releaseIsoDate("February 9, 2026")).toBe("2026-02-09");
    expect(releaseIsoDate("December 31, 2026")).toBe("2026-12-31");
  });

  it("gives nothing for a value that is not a date", async () => {
    const { releaseIsoDate } =
      await import("@/components/changelog/release-meta");
    for (const value of [
      "Unreleased",
      "",
      "Febuary 9, 2026",
      "February 40, 2026",
      "2026-02-09",
      "Dec 9, 2026",
    ]) {
      expect(releaseIsoDate(value), value).toBeUndefined();
    }
  });

  it("is the one parser: routes.ts does not define a second", () => {
    const routes = readFileSync("lib/seo/routes.ts", "utf8");
    expect(routes).not.toMatch(/changelogIsoDate|new Date\(/);
    expect(routes).toContain("@/components/changelog/release-meta");
  });
});
