import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The docs shell stacks four things under the public nav: the drawer and the
 * sticky bar that opens it (below xl) and the two sticky rails (sidebar and
 * on-page contents, from lg and xl). They used to be positioned against the
 * top of the viewport,
 * and the nav above them is not: it is sticky at the banner offsets
 * (--vr-banner-h from the site notice, --vr-imp-banner-h from the staff
 * impersonation banner) and 56px tall.
 *
 * Source-text assertions on purpose, same reasoning as
 * tests/components/shared/mobile-layout-invariants.test.ts: the suite runs
 * under `node` with no DOM and no layout engine, so what can be pinned is the
 * class contract.
 */

const ROOT = path.resolve(__dirname, "../../..");

function code(rel: string): string {
  return fs
    .readFileSync(path.join(ROOT, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const BANNERS = "var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px)";
const BANNERS_SUBTRACTED = "var(--vr-banner-h,0px)-var(--vr-imp-banner-h,0px)";

describe("docs mobile drawer is a bottom sheet that leaves the public nav alone", () => {
  const src = code("components/docs/docs-mobile-nav.tsx");
  // The panel is the element that carries the drawer's id; the wrapper above
  // it in the file holds the scrim, so match on the id.
  const drawerClass =
    src.match(/id="docs-mobile-nav"[\s\S]*?className="([^"]*)"/)?.[1] ?? "";

  it("is gone from xl up, where the rails exist", () => {
    expect(src).toContain('className="xl:hidden fixed inset-0 z-40"');
  });

  it("is a bottom sheet no taller than 78% of the screen, rounded on top", () => {
    expect(drawerClass).toContain("bottom-0");
    expect(drawerClass).toContain("inset-x-0");
    expect(drawerClass).toContain("max-h-[78dvh]");
    expect(drawerClass).toContain("rounded-t-xl");
    // The scrim wrapper is the inset-0 one; the sheet itself is not.
    expect(drawerClass).not.toMatch(/\binset-0\b/);
  });

  it("stays under the nav in the stack", () => {
    // The nav is z-50. The drawer sitting at or above it would cover the nav's
    // own menu button, which is the other control a phone user needs.
    expect(drawerClass).toContain("z-40");
    expect(code("components/landing/landing-nav.tsx")).toContain("z-50");
  });

  it("cannot reach the nav, which is h-14 plus the banners", () => {
    // 78dvh leaves 22% of the screen, which is more than the nav's 3.5rem on
    // any phone. If the nav bar grows, this is the number to look at.
    expect(code("components/landing/landing-nav.tsx")).toContain("h-14");
  });

  it("puts search and the close button in one row, not over the tabs", () => {
    expect(src).toContain('aria-label={t("Close navigation")}');
    expect(src).toContain("Search docs");
    expect(src).not.toContain("modalCloseChip");
  });

  it("clears the cookie notice at the bottom of the list", () => {
    expect(src).toContain("pb-[calc(1.5rem+var(--vr-cookie-h,0px))]");
  });
});

describe("docs sticky bar", () => {
  const src = code("components/docs/docs-mobile-nav.tsx");
  const barClass = src.match(/"sticky top-\[calc\(3\.5rem[^"]*"/)?.[0] ?? "";

  it("is found", () => {
    expect(barClass).not.toBe("");
  });

  it("sticks under the nav and both banners, in flow", () => {
    expect(barClass).toContain(`top-[calc(3.5rem+${BANNERS})]`);
    expect(barClass).not.toMatch(/\bfixed\b/);
  });

  it("is 56px tall with a 44px picker and a 44px search button in it", () => {
    expect(barClass).toContain("h-14");
    expect(barClass).toContain("items-center");
    expect(src).toContain("min-h-11");
    expect(src).toContain("size-11");
  });

  it("sits under the drawer and the nav in the stack", () => {
    expect(barClass).toContain("z-30");
  });

  it("stands aside once the rail exists", () => {
    expect(src).toContain('tocItems.length > 0 ? "xl:hidden" : "lg:hidden"');
  });

  it("replaced the floating pill", () => {
    expect(src).not.toContain("DocsMobileNavTrigger");
    expect(src).not.toContain("bottom-[calc(5rem");
  });

  it("is why anchored headings land lower below xl", () => {
    // 3.5rem nav + 3.5rem bar = 112px; the root's scroll-padding is 64px, so
    // a heading needs 48px more to clear it, and scroll-mt-12 gives exactly 48.
    expect(code("components/docs/docs-prose.ts")).toContain(
      "scroll-mt-12 xl:scroll-mt-4",
    );
  });
});

describe.each([
  ["components/docs/docs-sidebar.tsx", "sidebar"],
  ["components/docs/docs-toc.tsx", "contents rail"],
])("%s (%s) sticks below the nav and the banners", (rel) => {
  const src = code(rel);

  it("adds both banner heights to its top", () => {
    expect(src).toContain(`top-[calc(4rem+${BANNERS})]`);
    expect(src).not.toMatch(/\bsticky top-16\b/);
  });

  it("takes both banner heights off its height, so the bottom stays in view", () => {
    expect(src).toContain(`max-h-[calc(100vh-4rem-${BANNERS_SUBTRACTED})]`);
    expect(src).not.toContain("h-[calc(100vh-4rem)]");
  });
});

describe("the nav the docs shell sits under reads the same two variables", () => {
  it("landing-nav.tsx offsets by both", () => {
    const src = code("components/landing/landing-nav.tsx");
    expect(src).toContain("--vr-banner-h");
    expect(src).toContain("--vr-imp-banner-h");
  });
});
