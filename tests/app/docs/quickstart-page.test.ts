import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DOCS_NAV, DOCS_PAGES } from "@/components/docs/docs-nav";
import { PLANS } from "@/lib/billing/catalog";

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/quickstart/page.tsx");
const flat = page.replace(/\s+/g, " ");

/** Where the sample responses sit in the source, between two markers. */
function between(from: string, to: string): string {
  return page.slice(page.indexOf(from), page.indexOf(to));
}

describe("/docs/quickstart", () => {
  const entry = DOCS_PAGES.find((item) => item.href === "/docs/quickstart");

  it("is in the Start here group, as a quickstart, right after the home", () => {
    const section = DOCS_NAV.find((s) => s.id === "start-here");
    expect(section?.items.map((i) => i.href).slice(0, 2)).toEqual([
      "/docs",
      "/docs/quickstart",
    ]);
    expect(entry?.template).toBe("quickstart");
    expect(entry?.label).toBe("Run your first scan");
    expect(flat).toContain('title="Run your first scan"');
  });

  it("has the six sections of the quickstart template", () => {
    expect(entry?.toc.map((item) => item.id)).toEqual([
      "before",
      "steps",
      "check",
      "problems",
      "what-you-see",
      "next",
    ]);
    for (const item of entry!.toc) expect(flat).toContain(`id="${item.id}"`);
  });

  it("puts the privacy callout above the steps, because it is decided at step one", () => {
    expect(page.indexOf("<DocsPublicByDefault />")).toBeGreaterThan(-1);
    expect(page.indexOf("<DocsPublicByDefault />")).toBeLessThan(
      page.indexOf('id="steps"'),
    );
  });

  it("tells a 429 on the demo page apart from the account's daily reset", () => {
    expect(flat).toContain("CONFIG_DEMO_WINDOW_HOURS} hours per connection");
    expect(flat).toContain("which reset at 00:00 UTC");
    expect(flat).toContain("the message says when to try again");
  });

  it("offers the two ways in as server-rendered tabs", () => {
    expect(flat).toContain('label: "In the app"');
    expect(flat).toContain('label: "With the API"');
    expect(flat).toContain("<DocsPrerequisites");
  });

  it("names the key page through DocsUiPath rather than typing the path", () => {
    expect(flat).toContain('<DocsUiPath to="profile.developer.apiKeys" />');
    expect(page).not.toMatch(/Profile\s*(&gt;|>)\s*[A-Z]/);
  });
});

describe("the API tab shows the real v4 create and poll", () => {
  const start = between("const START_RESPONSE", "const POLL_CURL");

  it("answers with a 32 character id and pending, never a number", () => {
    expect(start).toContain('"status": "pending"');
    expect(start).toContain('"quota"');
    expect(start).not.toMatch(/scanId|"id":\s*\d/);
    const id = page.match(/const SCAN_ID = "([0-9a-f]+)"/)?.[1];
    expect(id).toHaveLength(32);
  });

  it("takes the quota figures from the Free plan, not from literals", () => {
    const free = PLANS.find((plan) => plan.id === "free");
    expect(free).toBeDefined();
    expect(start).toContain("${FREE.dailyScans}");
    expect(start).toContain("${FREE.apiRequestsPerDay}");
  });

  it("polls every 2 to 5 seconds, at no quota cost, and reads one finding", () => {
    expect(flat).toContain("every 2 to 5 seconds");
    expect(flat).toContain("costs nothing from your daily scans");
    expect(between("const COMPLETED_RESPONSE", "const InApp")).toContain(
      '"status": "completed"',
    );
  });

  it("builds every path from apiPath, so it follows the advertised version", () => {
    expect(page).not.toMatch(/\/api\/v\d/);
    expect(page).toContain('apiPath("/scan")');
  });
});

describe("the problems and what-you-see links land somewhere", () => {
  const troubleshooting = read("app/docs/troubleshooting/page.tsx");
  const results = read("app/docs/results/page.tsx");

  it.each(["blocked", "quota", "zero-findings", "incomplete"])(
    "troubleshooting has #%s",
    (id) => {
      expect(flat).toContain(`/docs/troubleshooting#${id}`);
      expect(troubleshooting).toContain(`id="${id}"`);
    },
  );

  it.each(["severity", "verdict", "danger-score"])("results has #%s", (id) => {
    expect(flat).toContain(`/docs/results#${id}`);
    expect(results).toContain(`id="${id}"`);
  });

  it("sends the reader to results first", () => {
    const next = page.slice(page.indexOf('id="next"'));
    expect(next.indexOf("/docs/results")).toBeGreaterThan(-1);
    expect(next.indexOf("/docs/results")).toBeLessThan(
      next.indexOf("/docs/scanning"),
    );
  });
});
