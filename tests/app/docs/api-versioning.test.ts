import { describe, it, expect, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/api/versioning",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) =>
    createElement("a", { href }, children as never),
}));

import { DOCS_NAV, DOCS_PAGES } from "@/components/docs/docs-nav";
import {
  CONFIG_API_SUPPORTED_VERSIONS,
  CONFIG_API_V3_DEPRECATED_AT,
  CONFIG_API_V3_SUNSET,
} from "@/lib/config/config-values";
import { addCalendarMonths } from "@/lib/api/deprecation";
import { PERMALINKS } from "@/lib/api/route-registry";
import ApiVersioningPage from "@/app/docs/api/versioning/page";
import {
  EXAMPLE_SCHEDULE,
  PERMALINK_NOTES,
  SUCCESSOR_MIN_MONTHS,
  V3_SUPPORT_MONTHS,
  v3Window,
} from "@/app/docs/api/versioning/versioning-data";

const html = renderToStaticMarkup(createElement(ApiVersioningPage));
const text = html
  .replace(/<[^>]+>/g, "")
  .replace(/&quot;/g, '"')
  .replace(/&#x27;/g, "'")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&amp;/g, "&");

describe("/docs/api/versioning", () => {
  it("lists every permanent URL in the registry, and only those", () => {
    expect(Object.keys(PERMALINK_NOTES).sort()).toEqual(
      PERMALINKS.map((link) => link.template).sort(),
    );
    for (const link of PERMALINKS) {
      expect(text, link.template).toContain(link.template);
      expect(
        PERMALINK_NOTES[link.template].length,
        link.template,
      ).toBeGreaterThan(0);
    }
  });

  it("states the permalink count from the registry", () => {
    expect(text).toContain(`The ${PERMALINKS.length} URLs that never move`);
  });

  it("names the enforcement switch and says it is off by default", () => {
    expect(text).toContain("API_V3_SUNSET_ENFORCE");
    expect(text).toMatch(/off unless you set it to exactly true/);
    expect(text).toContain("API_VERSION_SUNSET");
  });

  it("states both windows from the constants in the file", () => {
    expect(text).toContain(`${V3_SUPPORT_MONTHS} months after v4 launches`);
    expect(text).toContain(`at least ${SUCCESSOR_MIN_MONTHS} months`);
  });

  it("lists the versions this server answers", () => {
    expect(text).toContain(CONFIG_API_SUPPORTED_VERSIONS.join(", "));
  });

  it("says finding-types retires with the rest of v3", () => {
    expect(text).toContain("retires with the rest of v3");
    expect(text).not.toContain("finding-types is permanent");
  });

  it("uses none of the dashes the copy rules forbid", () => {
    expect(text).not.toMatch(/[–—·]/);
  });
});

describe("the v3 window", () => {
  it("is not announced while the release has not set the dates", () => {
    const window = v3Window({ deprecatedAt: "", sunset: "", brownouts: [] });
    expect(window.announced).toBe(false);
    expect(window.deprecatedOn).toBeUndefined();
    expect(window.sunsetOn).toBeUndefined();
  });

  it("reports UTC calendar days once it is", () => {
    const window = v3Window({
      deprecatedAt: "2026-11-01T13:45:10.123Z",
      sunset: "2027-05-01T13:45:10.123Z",
      brownouts: [{ from: "2027-04-01T00:00:00Z", to: "2027-04-01T01:00:00Z" }],
    });
    expect(window).toMatchObject({
      announced: true,
      deprecatedOn: "2026-11-01",
      sunsetOn: "2027-05-01",
    });
    expect(window.brownouts).toHaveLength(1);
  });

  it("drops brownouts that belong to no announced window", () => {
    expect(
      v3Window({
        deprecatedAt: "",
        sunset: "",
        brownouts: [{ from: "a", to: "b" }],
      }).brownouts,
    ).toEqual([]);
  });

  it("keeps the example schedule six calendar months long", () => {
    expect(EXAMPLE_SCHEDULE.sunset).toBe("2027-05-01T00:00:00.000Z");
  });

  it("holds the real Sunset to the promise once the release sets it", () => {
    if (!CONFIG_API_V3_DEPRECATED_AT) return;
    expect(CONFIG_API_V3_SUNSET).toBe(
      addCalendarMonths(
        CONFIG_API_V3_DEPRECATED_AT,
        V3_SUPPORT_MONTHS,
      ).toISOString(),
    );
  });
});

describe("the nav entries for the versioning and migration pages", () => {
  const api = DOCS_NAV.find((section) => section.id === "build-reference")!;
  const hrefs = api.items.map((item) => item.href);

  it("sit in the Build reference group after the errors page", () => {
    expect(api.audience).toBe("build");
    expect(hrefs.indexOf("/docs/api/versioning")).toBe(
      hrefs.indexOf("/docs/api/errors") + 1,
    );
    expect(hrefs.indexOf("/docs/api/migrate-v4")).toBe(
      hrefs.indexOf("/docs/api/versioning") + 1,
    );
  });

  it.each([
    ["/docs/api/versioning", "reference", "API Versioning"],
    ["/docs/api/migrate-v4", "guide", "Migrating to API v4"],
  ])("%s carries the registry fields", (href, template, label) => {
    const page = DOCS_PAGES.find((entry) => entry.href === href)!;
    expect(page.template).toBe(template);
    expect(page.label).toBe(label);
    expect(page.source).toBe(`app${href}/page.tsx`);
    expect(existsSync(page.source)).toBe(true);
    expect(page.toc.length).toBeGreaterThan(0);
    expect(page.summary.length).toBeGreaterThan(0);
    const source = readFileSync(page.source, "utf8");
    expect(source).toContain(`title="${label}"`);
  });
});
