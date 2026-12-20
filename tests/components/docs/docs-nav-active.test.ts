import { describe, expect, it } from "vitest";
import { DOCS_PAGES, isNavItemActive } from "@/components/docs/docs-nav";

const lit = (pathname: string) =>
  DOCS_PAGES.filter((item) => isNavItemActive(item, pathname)).map(
    (item) => item.href,
  );

describe("isNavItemActive", () => {
  it("lights only API Playground on the playground, not API Reference above it", () => {
    expect(lit("/docs/api/playground")).toEqual(["/docs/api/playground"]);
  });

  it("still lights API Reference on its own page and on pages under it with no entry", () => {
    expect(lit("/docs/api")).toEqual(["/docs/api"]);
    expect(lit("/docs/api/some-unlisted-page")).toEqual(["/docs/api"]);
  });

  it("lights exactly one entry on every docs page", () => {
    for (const page of DOCS_PAGES) expect(lit(page.href)).toEqual([page.href]);
  });
});
