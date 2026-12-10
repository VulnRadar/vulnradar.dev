import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Locale } from "@/lib/i18n/config";
import { DESKTOP_NAV, ADMIN_DESTINATION } from "@/components/shared/app-nav";

/**
 * The signed-in header's row: logo, the inline nav, then bell and avatar.
 *
 * No DOM and no layout engine here (vitest.config.ts runs `node`), so this
 * reads the class contract out of the source and checks it against Tailwind's
 * breakpoints. The old version of this file also ran widths measured in a
 * browser against the eight-link, five-control row. That row is gone: six
 * links and two controls fit at 640px in English and German and overflow only
 * in the longest Spanish, French and Portuguese label sets, and the nav now
 * scrolls (with an edge fade) rather than running under the controls, so there
 * is no width left for a model to guard.
 */

const ROOT = path.resolve(__dirname, "../../..");

function code(rel: string): string {
  return fs
    .readFileSync(path.join(ROOT, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const header = code("components/scanner/header.tsx");
const MAIN_NAV = header.match(
  /<nav\s+aria-label=\{t\("main"\)\}[\s\S]*?className=\{cn\(\s*"([^"]+)"/,
)?.[1];
const ROW = header.match(/<div className="([^"]*max-w-7xl[^"]*)">/)?.[1];
const RIGHT = header.match(/<div className="([^"]*ml-auto[^"]*)">/)?.[1];

describe("the inline nav starts at sm and is in the row's flow", () => {
  it("is hidden below sm and shown from it", () => {
    expect(MAIN_NAV).toBeDefined();
    const tokens = MAIN_NAV!.split(/\s+/);
    expect(tokens).toContain("hidden");
    expect(tokens).toContain("sm:block");
  });

  it("takes the width between the logo and the right-hand cluster", () => {
    const tokens = MAIN_NAV!.split(/\s+/);
    expect(tokens).toContain("flex-1");
    // Without min-w-0 a flex item will not shrink below its content, and the
    // nav would push the right-hand cluster out instead of giving way.
    expect(tokens).toContain("min-w-0");
  });

  it("scrolls with an edge fade instead of running under the controls", () => {
    const tokens = MAIN_NAV!.split(/\s+/);
    expect(tokens).toContain("overflow-x-auto");
    expect(header).toContain("SCROLL_FADE");
    expect(header).toMatch(/useScrollActiveIntoView\(navRef, pathname\)/);
    // auto margins, not justify-center on the scroller, which would cut the
    // first link off when the row overflows.
    expect(header).toMatch(/mx-auto flex w-max items-center/);
    expect(MAIN_NAV).not.toMatch(/justify-center/);
  });

  it("is not absolutely positioned or translated out of the flow", () => {
    expect(MAIN_NAV).not.toMatch(/\babsolute\b/);
    expect(MAIN_NAV).not.toMatch(/translate-x/);
    expect(ROW).not.toMatch(/\brelative\b/);
    expect(header).not.toMatch(/left-1\/2/);
    expect(RIGHT).not.toMatch(/\bz-\d+/);
  });

  it("keeps the right-hand cluster at its full width", () => {
    expect(RIGHT!.split(/\s+/)).toContain("shrink-0");
  });

  it("keeps each link on one line", () => {
    expect(header).toMatch(/whitespace-nowrap rounded-md px-2\.5 py-1\.5/);
  });

  it("hands over to the tab bar at the same width", () => {
    const tabBar = code("components/shared/mobile-tab-bar.tsx");
    expect(tabBar).toMatch(/className="fixed[^"]*\bsm:hidden"/);
    expect(MAIN_NAV).toContain("sm:block");
  });
});

describe("what the top bar carries", () => {
  it("is Scan, History, Compare, Repos, Teams and Badge, in that order", () => {
    expect(DESKTOP_NAV.map((d) => d.label)).toEqual([
      "scanner",
      "history",
      "compare",
      "repos",
      "teams",
      "badge",
    ]);
  });

  it("keeps Badge as a tab and has no Developer entry (standing owner rule)", () => {
    expect(DESKTOP_NAV.some((d) => d.label === "badge")).toBe(true);
    expect(header).not.toMatch(/developer/i);
  });

  it("puts Admin after a separator at the right end, for staff only", () => {
    const nav = header.slice(header.indexOf('aria-label={t("main")}'));
    const staff = nav.indexOf("{isStaff && (");
    expect(staff).toBeGreaterThan(nav.lastIndexOf("navLinks.map"));
    expect(nav.slice(staff)).toContain("ADMIN_DESTINATION.href");
    expect(nav.slice(staff)).toMatch(/w-px/);
    // Text only in the bar, and never a shield anywhere in the shell.
    expect(nav.slice(staff)).not.toMatch(/<[A-Z]\w*Icon|<Shield|<Icon/);
    for (const file of [
      "components/shared/app-nav.ts",
      "components/shared/more-sheet.tsx",
      "components/shared/mobile-tab-bar.tsx",
      "components/scanner/header.tsx",
    ]) {
      expect(code(file), file).not.toMatch(/Shield/);
    }
    expect(ADMIN_DESTINATION.href).toBe("/admin");
  });

  it("moved language, theme and log out into the account menu", () => {
    expect(header).not.toMatch(/LanguageMenu|ThemeToggle|handleLogout/);
    expect(header).toContain("<AccountMenu />");
  });

  it("no longer has the xl-only inline tour icon (P19)", () => {
    expect(header).not.toMatch(/TourThisPage/);
    expect(header).not.toMatch(/\b2xl:/);
    // The tour row is in the body both the popover and the More sheet render.
    expect(code("components/shared/more-sheet.tsx")).toMatch(
      /<TourThisPage variant="row"/,
    );
  });
});

describe("every label the shell prints exists in every language", () => {
  const LABELS = [
    ...new Set([
      ...DESKTOP_NAV.map((d) => d.label),
      "shared",
      "schedules",
      "alerts",
      "profile",
      "docs",
      "admin",
      "more",
      "accountMenu",
      "askAssistant",
      "theme",
      "logOut",
      "main",
      "mobile",
      "tourThisPage",
      "noTourHere",
    ]),
  ];

  it.each(Object.keys(CATALOG))("%s", (locale) => {
    const nav = CATALOG[locale as Locale].nav as Record<string, string>;
    expect(LABELS.filter((key) => !nav[key])).toEqual([]);
    expect(nav.askAssistant).toContain("{bot}");
  });
});
