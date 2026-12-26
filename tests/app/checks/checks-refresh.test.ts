/**
 * /checks as mocked (checks.html): a category browser beside the list, every
 * check by category in groups of full-width link rows, and nothing dropped from
 * the crawlable index. Source-level, like the rest of the page's tests: the
 * suite has no layout engine, so what can be pinned is the class contract.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CATALOG } from "@/lib/i18n/messages/catalog";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("/checks index", () => {
  const page = read("app/checks/page.tsx");
  const row = page.slice(
    page.indexOf("function CheckRow"),
    page.indexOf("export default"),
  );

  it("makes the whole row the link, 44px tall, so the target is the row", () => {
    expect(row).toMatch(/<Link\b/);
    expect(row).toContain("min-h-11");
    // The padding pattern of CLAUDE.md target size, on the title inside it.
    expect(row).toContain("py-1.5");
  });

  it("keeps the filter's haystack and severity on every row", () => {
    expect(row).toContain("data-check=");
    expect(row).toContain("data-severity=");
  });

  it("renders every check: the preview rows and the rest behind a disclosure", () => {
    expect(page).toContain("checks.slice(0, GROUP_PREVIEW_ROWS)");
    expect(page).toContain("checks.slice(GROUP_PREVIEW_ROWS)");
    expect(page).toContain("{rest.map((c) => (");
    expect(page).toContain('t("index.showMore", {');
    expect(page).toContain("count: rest.length,");
  });

  it("opens the first groups and tells the filter which they were", () => {
    expect(page).toContain("open={index < OPEN_GROUPS}");
    expect(page).toContain("data-default-open=");
    expect(read("app/checks/checks-filter.tsx")).toContain(
      'group.dataset.defaultOpen === "true"',
    );
  });

  it("shows the category browser as a rail from lg and as a tab row below", () => {
    expect(page).toContain('aria-label={t("index.browse")}');
    expect(page).toContain("hidden lg:block");
    expect(page).toContain("<CategoryTabs");
    expect(read("app/checks/category-tabs.tsx")).toContain("lg:hidden");
  });

  it("never states the blurb twice at once", () => {
    // In the closed row from sm up, under the open one everywhere.
    expect(page).toContain("group-open:sm:hidden");
    expect(page).toContain("group-open:block");
  });

  it("keeps the prose sections and the two closing links", () => {
    expect(page).toContain('{t("propose")}');
    expect(page).toContain('{t("howBuilt")}');
    expect(page).toContain('t("index.howTitle", { app: APP_NAME })');
    expect(page).toContain("<ScanCta");
    expect(CATALOG.en.checks.propose).toBe("Propose a check");
    expect(CATALOG.en.checks.howBuilt).toBe("How a check is built");
  });

  it("uses no tinted wash on the groups: the panel tone only", () => {
    expect(page).toContain("rounded-xl border border-border bg-card");
    expect(page).not.toMatch(/bg-card\/(30|40)/);
  });
});

describe("the filter's states", () => {
  const filter = read("app/checks/checks-filter.tsx");

  it("says how many of the catalogue match, and names a single category", () => {
    expect(CATALOG.en.checks.filter.someIn).toContain("all in {category}");
    expect(filter).toContain("data-label");
  });

  it("shows an empty panel with the way out when nothing matches", () => {
    expect(filter).toContain("emptyRef.current.hidden = total !== 0");
    expect(filter).toContain('t("filter.clearSearch")');
    expect(filter).toContain('t("propose")');
  });
});

describe("the category tab row", () => {
  const src = read("app/checks/category-tabs.tsx");

  it("has a 44px link per category with the count on it", () => {
    expect(src).toContain("min-h-11");
    expect(src).toContain("{tab.count}");
  });

  it("says it scrolls with the edge fade", () => {
    expect(src).toContain("SCROLL_FADE");
    expect(src).toContain("useScrollActiveIntoView");
  });
});
