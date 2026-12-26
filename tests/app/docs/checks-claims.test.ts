import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  EXACT_CHECK_CATEGORY_COUNT,
  EXACT_CHECK_COUNT,
} from "@/lib/config/check-stats.generated";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { SEO_CATEGORIES } from "@/lib/seo/checks-content";
import { COMMON_PORT_COUNT } from "@/lib/scanner/port-scan";
import { categoryRows } from "@/app/docs/checks/checks-data";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/checks",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

const source = readFileSync("app/docs/checks/page.tsx", "utf8");

describe("/docs/checks", () => {
  it("lists exactly the categories the engine has", () => {
    const rows = categoryRows();
    expect(rows).toHaveLength(EXACT_CHECK_CATEGORY_COUNT);
    expect(rows.map((r) => r.id)).toEqual(Object.keys(CATEGORY_META));
  });

  it("links each category to a page that exists", () => {
    for (const row of categoryRows()) {
      expect(SEO_CATEGORIES, row.id).toContain(row.id);
    }
  });

  it("counts add up to the engine's total", () => {
    const sum = categoryRows().reduce((total, row) => total + row.count, 0);
    expect(sum).toBe(EXACT_CHECK_COUNT);
  });

  it("reads the four stats from their constants", () => {
    for (const name of [
      "TOTAL_CHECKS_LABEL",
      "EXACT_CHECK_CATEGORY_COUNT",
      "COMMON_PORT_COUNT",
      "API_CURRENT_VERSION",
    ]) {
      expect(source, name).toContain(name);
    }
  });

  it("puts Browse every check above the first section", () => {
    const link = source.indexOf("Browse every check");
    expect(link).toBeGreaterThan(0);
    expect(link).toBeLessThan(source.indexOf('id="categories"'));
    expect(source).toContain("ROUTES.CHECKS");
  });

  it("keeps the port sweep and inventory sections and links the scanner internals", () => {
    expect(source).toContain('id="port-sweep"');
    expect(source).toContain('id="software-inventory"');
    expect(source).toContain("/docs/architecture#scanner");
  });

  it("renders every category with its link and count", async () => {
    const mod = await import("@/app/docs/checks/page");
    const html = renderToStaticMarkup(createElement(mod.default));
    for (const row of categoryRows()) {
      expect(html).toContain(`/checks/category/${row.id}`);
      expect(html).toContain(CATEGORY_META[row.id].label);
    }
    expect(html).toContain(`${COMMON_PORT_COUNT}`);
    expect(html).not.toMatch(/[–—·]/);
  });
});
