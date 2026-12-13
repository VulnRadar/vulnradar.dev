import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CHANGELOG } from "@/lib/changelog/data";
import {
  CONFIG_APP_NAME,
  CONFIG_SEO_ORG_FOUNDING_YEAR,
  CONFIG_SEO_OG_IMAGE_ALT,
} from "@/lib/config/config-values";
import { SEO_OG_IMAGE_ALT } from "@/lib/config/constants";

describe("CONFIG_SEO_ORG_FOUNDING_YEAR", () => {
  it("is the year of the oldest changelog entry", () => {
    // The first commit is dated 2026-02-08 and release 1.0.0 is February 9,
    // 2026. A year earlier than the first release has nothing in the repository
    // behind it, and it is published as foundingDate in the structured data.
    // Some dates are not parseable (an unreleased entry), so read the year.
    const years = CHANGELOG.map((release) => /\b(20\d\d)\b/.exec(release.date))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => Number(match[1]));
    expect(String(Math.min(...years))).toBe(CONFIG_SEO_ORG_FOUNDING_YEAR);
    expect(CONFIG_SEO_ORG_FOUNDING_YEAR).toBe("2026");
  });
});

describe("CONFIG_SEO_OG_IMAGE_ALT", () => {
  const svg = readFileSync(
    join(process.cwd(), "public", "og-image.svg"),
    "utf8",
  );

  it("is exported as SEO_OG_IMAGE_ALT", () => {
    expect(SEO_OG_IMAGE_ALT).toBe(CONFIG_SEO_OG_IMAGE_ALT);
  });

  it("names the app, the report and its risk score out of 10", () => {
    expect(CONFIG_SEO_OG_IMAGE_ALT).toContain(CONFIG_APP_NAME);
    expect(CONFIG_SEO_OG_IMAGE_ALT).toMatch(/scan report/);
    expect(CONFIG_SEO_OG_IMAGE_ALT).toMatch(/risk score of 2 out of 10/);
    expect(svg).toMatch(/>2<tspan[^>]*> \/ 10<\/tspan>/);
  });

  it("names only findings the picture draws as text", () => {
    const listed = CONFIG_SEO_OG_IMAGE_ALT.split("the top findings ")[1]
      ?.replace(/\.$/, "")
      .split(/, | and /);
    expect(listed?.length).toBeGreaterThan(1);
    for (const finding of listed ?? []) {
      expect(svg, finding).toContain(`>${finding}</text>`);
    }
  });

  it("stays under 420 characters with no em dash, en dash or middle dot", () => {
    expect(CONFIG_SEO_OG_IMAGE_ALT.length).toBeLessThan(420);
    expect(CONFIG_SEO_OG_IMAGE_ALT).not.toMatch(/[—–·]/);
  });
});
