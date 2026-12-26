import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { resolveMovedAnchor } from "@/lib/docs/moved-anchors";
import { DEFAULT_SCAN_OPTIONS } from "@/components/profile/tabs/developer/schedule-form-utils";
import { FREQUENCIES } from "@/lib/scanner/schedule-timing";

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/scheduled-scans/page.tsx");
const flat = page.replace(/\s+/g, " ");
// The labels live in the English catalog now, not in the component.
const ui =
  read("components/profile/tabs/developer/schedules-section.tsx") +
  read("lib/i18n/messages/en/profileDeveloper.json");
const toc = DOCS_PAGES.find(
  (item) => item.href === "/docs/scheduled-scans",
)!.toc;

describe("/docs/scheduled-scans as a guide", () => {
  it("starts with the UI steps, through the Scheduled Scans deep link", () => {
    expect(toc[0].id).toBe("create");
    const create = page.slice(
      page.indexOf('id="create"'),
      page.indexOf('id="frequencies"'),
    );
    expect(create).toContain('<DocsUiPath to="profile.developer.schedules" />');
    expect(create.match(/<DocsStep\b/g)).toHaveLength(4);
  });

  it("names form controls the schedules section really draws", () => {
    for (const label of [
      "Who can see the results",
      "How much of the site",
      "Start page only",
      "Crawl the site",
    ]) {
      expect(ui).toContain(label);
      expect(flat).toContain(label);
    }
  });

  it("says a scheduled run is private unless the schedule is public", () => {
    expect(DEFAULT_SCAN_OPTIONS.isPublic).toBe(false);
    expect(read("lib/scanner/scheduled-scans-worker.ts")).toContain(
      "privateUnlessAsked: true",
    );
    expect(flat).toContain(
      "it is private unless you set Who can see the results",
    );
    expect(flat).not.toContain("follows your account");
  });

  it("keeps the quota callout, and says what a skip does now", () => {
    expect(flat).toContain('title="Schedules share your quota"');
    expect(flat).toContain("that run is skipped");
    expect(flat).toContain("the first skip in a row is emailed to you");
    expect(flat).not.toContain("nothing is emailed");
  });

  it("names the public API's scopes, which 4.1 opened, and links the reference", () => {
    const at = page.indexOf('id="api"');
    const section = page.slice(at, page.indexOf("</DocsSection>", at));
    expect(section).not.toContain("InternalOnlyNote");
    expect(section).toContain("schedule:read");
    expect(section).toContain("schedule:write");
    expect(section).toContain("/docs/api#get-schedules");
    expect(page).not.toContain("internalPath");
  });

  it("ends with how runs are triggered, and keeps the team picker sentence", () => {
    const ids = toc.map((item) => item.id);
    expect(ids.indexOf("worker")).toBe(ids.length - 2);
    expect(ids.at(-1)).toBe("next");
    expect(flat).toContain("carries the same picker");
  });

  it("moved bulk to the scanning guide and forwards the old anchor", () => {
    expect(ids(toc)).not.toContain("bulk");
    expect(page).not.toContain('id="bulk"');
    expect(resolveMovedAnchor("/docs/scheduled-scans", "#bulk")).toBe(
      "/docs/scanning#bulk",
    );
    expect(read("app/docs/scanning/page.tsx")).toContain('id="bulk"');
  });

  it("renders the cadences and their plans from the schedule table", () => {
    expect(page).toContain("FREQUENCIES");
    expect(page).not.toContain('value: "6hourly"');
    expect(FREQUENCIES.hourly.hours).toBe(1);
    expect(page).toContain("scheduleMinIntervalHours");
    expect(page).not.toContain("].minPlan");
    expect(page).toContain("scheduledScans");
  });
});

function ids(list: { id: string }[]): string[] {
  return list.map((item) => item.id);
}
