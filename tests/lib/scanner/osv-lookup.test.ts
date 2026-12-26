import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockGetSetting = vi.fn();
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
}));

import {
  __resetOsvAnswersForTests,
  fixedVersionFor,
  queryOsv,
} from "@/lib/scanner/osv-lookup";

beforeEach(() => {
  __resetOsvAnswersForTests();
  vi.stubGlobal("fetch", vi.fn());
  mockGetSetting.mockReset();
  mockGetSetting.mockResolvedValue(5000);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("queryOsv", () => {
  it("asks once for the same version, and asks again after a failure", async () => {
    const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockResolvedValueOnce({ ok: false });
    expect(await queryOsv("npm", "jquery", "1.8.2")).toBeNull();

    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    await Promise.all([
      queryOsv("npm", "jquery", "1.8.2"),
      queryOsv("npm", "jquery", "1.8.2"),
    ]);
    expect(await queryOsv("npm", "jquery", "1.8.2")).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await queryOsv("npm", "jquery", "1.8.3");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("names the scanner in its User-Agent", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ vulns: [] }),
    });

    await queryOsv("npm", "jquery", "1.8.2");

    expect(fetch).toHaveBeenCalledWith(
      "https://api.osv.dev/v1/query",
      expect.objectContaining({
        headers: expect.objectContaining({
          "User-Agent": "VulnRadar/1.0 (Dependency Vulnerability Lookup)",
        }),
      }),
    );
  });

  it("posts the package + version to OSV.dev's query endpoint", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ vulns: [] }),
    });

    await queryOsv("npm", "jquery", "1.8.2");

    expect(fetch).toHaveBeenCalledWith(
      "https://api.osv.dev/v1/query",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          version: "1.8.2",
          package: { name: "jquery", ecosystem: "npm" },
        }),
      }),
    );
  });

  it("reads the advisory database's own severity rating", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          vulns: [
            {
              id: "GHSA-a",
              database_specific: { severity: "MODERATE" },
            },
            { id: "GHSA-b", database_specific: { severity: "unheard-of" } },
            { id: "GHSA-c" },
          ],
        }),
    });
    const vulns = (await queryOsv("npm", "jquery", "1.8.2"))!;
    expect(vulns.map((v) => v.databaseSeverity)).toEqual([
      "medium",
      undefined,
      undefined,
    ]);
  });

  it("parses vulns with aliases and CVSS severity from a real-shaped response", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          vulns: [
            {
              id: "GHSA-gxr4-xjj5-5px2",
              aliases: ["CVE-2020-11022"],
              summary: "jQuery XSS via .html()",
              details: "Full details here.",
              severity: [
                {
                  type: "CVSS_V3",
                  score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N",
                },
              ],
            },
          ],
        }),
    });

    const vulns = (await queryOsv("npm", "jquery", "1.8.2"))!;
    expect(vulns).toHaveLength(1);
    expect(vulns[0].id).toBe("GHSA-gxr4-xjj5-5px2");
    expect(vulns[0].aliases).toEqual(["CVE-2020-11022"]);
    expect(vulns[0].summary).toBe("jQuery XSS via .html()");
    expect(vulns[0].severity).toEqual([
      {
        type: "CVSS_V3",
        score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:L/I:L/A:N",
      },
    ]);
  });

  it("returns [] when OSV.dev finds nothing for this version", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({}),
    });
    const vulns = await queryOsv("npm", "jquery", "3.7.1");
    expect(vulns).toEqual([]);
  });

  // A failed lookup is null, not []: [] is "OSV.dev has nothing for this
  // version", and reading an outage that way reported unchecked libraries as
  // checked and clean.
  it("returns null on a non-ok response", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({}),
    });
    const vulns = await queryOsv("npm", "jquery", "1.8.2");
    expect(vulns).toBeNull();
  });

  it("returns null, without throwing, when the request throws", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("network error"),
    );
    const vulns = await queryOsv("npm", "jquery", "1.8.2");
    expect(vulns).toBeNull();
  });

  it("returns null when the response body is malformed (vulns is not an array)", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ vulns: "not-an-array" }),
    });
    const vulns = await queryOsv("npm", "jquery", "1.8.2");
    expect(vulns).toBeNull();
  });

  it("skips a vuln entry with no id rather than throwing", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          vulns: [{ summary: "no id here" }, { id: "GHSA-1" }],
        }),
    });
    const vulns = await queryOsv("npm", "jquery", "1.8.2");
    expect(vulns).toEqual([
      { id: "GHSA-1", aliases: [], severity: [], affected: [] },
    ]);
  });
});

describe("affected intervals", () => {
  // The shape api.osv.dev/v1/query returned for jquery@1.12.4 on
  // GHSA-rmxg-73gg-4p98 (CVE-2015-9251): two SEMVER ranges for jquery, plus
  // an entry for a different package that must not leak in.
  const RAW = {
    id: "GHSA-rmxg-73gg-4p98",
    aliases: ["CVE-2015-9251"],
    affected: [
      {
        package: { name: "jquery", ecosystem: "npm" },
        ranges: [
          {
            type: "SEMVER",
            events: [{ introduced: "0" }, { fixed: "1.12.2" }],
          },
          {
            type: "SEMVER",
            events: [{ introduced: "1.12.3" }, { fixed: "3.0.0" }],
          },
          { type: "GIT", events: [{ introduced: "abc123" }, { fixed: "def" }] },
        ],
      },
      {
        package: { name: "jquery-rails", ecosystem: "RubyGems" },
        ranges: [
          {
            type: "ECOSYSTEM",
            events: [{ introduced: "0" }, { fixed: "9.9.9" }],
          },
        ],
      },
    ],
  };

  async function parsed(raw: unknown, packageName = "jquery") {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ vulns: [raw] }),
    });
    const [vuln] = (await queryOsv("npm", packageName, "1.12.4"))!;
    return vuln;
  }

  it("reads an advisory that lists affected versions and no ranges as having no fix", async () => {
    // GHSA-q58r-hwc8-rm9j as OSV.dev publishes it: Bootstrap 3.4.1, no
    // patched release, so no range to express one.
    const vuln = await parsed(
      {
        id: "GHSA-q58r-hwc8-rm9j",
        aliases: ["CVE-2025-1647"],
        affected: [
          {
            package: { name: "bootstrap", ecosystem: "npm" },
            versions: ["3.4.1"],
          },
        ],
      },
      "bootstrap",
    );
    expect(vuln.affected).toEqual([
      { introduced: "3.4.1", lastAffected: "3.4.1" },
    ]);
    expect(fixedVersionFor(vuln, "3.4.1")).toBeNull();
    expect(fixedVersionFor(vuln, "3.4.2")).toBeUndefined();
  });

  it("uses the ranges, not the version list, when an entry has both", async () => {
    const vuln = await parsed({
      id: "GHSA-both",
      affected: [
        {
          package: { name: "jquery", ecosystem: "npm" },
          ranges: [
            {
              type: "SEMVER",
              events: [{ introduced: "0" }, { fixed: "3.5.0" }],
            },
          ],
          versions: ["1.12.4", "3.4.1"],
        },
      ],
    });
    expect(vuln.affected).toEqual([{ introduced: "0", fixed: "3.5.0" }]);
    expect(fixedVersionFor(vuln, "1.12.4")).toBe("3.5.0");
  });

  it("keeps only the queried package's version ranges", async () => {
    const vuln = await parsed(RAW);
    expect(vuln.affected).toEqual([
      { introduced: "0", fixed: "1.12.2" },
      { introduced: "1.12.3", fixed: "3.0.0" },
    ]);
  });

  it("finds the release that fixes the interval a version falls in", async () => {
    const vuln = await parsed(RAW);
    expect(fixedVersionFor(vuln, "1.12.4")).toBe("3.0.0");
    expect(fixedVersionFor(vuln, "1.9.1")).toBe("1.12.2");
    // 1.12.2 is the fix for the first interval and before the second.
    expect(fixedVersionFor(vuln, "1.12.2")).toBeUndefined();
  });

  it("reads last_affected as affected with no fixed release", async () => {
    const vuln = await parsed(
      {
        id: "GHSA-x",
        affected: [
          {
            package: { name: "tinymce", ecosystem: "npm" },
            ranges: [
              {
                type: "ECOSYSTEM",
                events: [{ introduced: "0" }, { last_affected: "5.10.9" }],
              },
            ],
          },
        ],
      },
      "tinymce",
    );
    expect(vuln.affected).toEqual([
      { introduced: "0", lastAffected: "5.10.9" },
    ]);
    expect(fixedVersionFor(vuln, "5.10.9")).toBeNull();
    expect(fixedVersionFor(vuln, "5.10.10")).toBeUndefined();
  });

  it("treats an interval that never closes as unfixed", async () => {
    const vuln = await parsed({
      id: "GHSA-open",
      affected: [
        {
          package: { name: "jquery", ecosystem: "npm" },
          ranges: [{ type: "SEMVER", events: [{ introduced: "1.0.0" }] }],
        },
      ],
    });
    expect(fixedVersionFor(vuln, "1.12.4")).toBeNull();
    expect(fixedVersionFor(vuln, "0.9.0")).toBeUndefined();
  });
});
