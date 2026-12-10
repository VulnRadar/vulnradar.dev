import { createElement } from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import fs from "node:fs";
import path from "node:path";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import {
  ACCOUNT_DESTINATIONS,
  ADMIN_DESTINATION,
  DESKTOP_NAV,
  MORE_DESTINATIONS,
  TAB_BAR,
  TAB_BAR_CLEARANCE,
  isNavActive,
} from "@/components/shared/app-nav";
import { TAB_BAR_HEIGHT } from "@/lib/ui/overlay-offsets";
import { ROUTES } from "@/lib/config/client-constants";
import { chatHiddenOn } from "@/components/ai-chat/chat-visibility";

let pathname = "/history";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const { MobileTabBar } = await import("@/components/shared/mobile-tab-bar");

/**
 * The signed-in shell on a phone: a bottom tab bar (Scan, History, Teams,
 * More) and a More sheet that reaches everything else, the app footer, and the
 * tab strips that say they scroll.
 *
 * Source-text and data assertions plus one static render: vitest runs `node`
 * with no layout engine, so what is worth pinning is the class contract and
 * the lists, as in tests/components/shared/mobile-layout-invariants.test.ts.
 */

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

function renderBar(at: string): string {
  pathname = at;
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      // The provider's props type wants children in the props object; the
      // third argument is how createElement passes them.
      { locale: "en", messages: CATALOG.en, timeZone: "UTC" } as never,
      createElement(MobileTabBar, { moreOpen: false, onMore: () => {} }),
    ),
  );
}

describe("the tab bar", () => {
  const html = renderBar("/history");

  it("has Scan, History, Teams and More, in that order", () => {
    const labels = [...html.matchAll(/<\/svg>([^<]+)<\/(?:a|button)>/g)].map(
      (m) => m[1],
    );
    expect(labels).toEqual(["Scan", "History", "Teams", "More"]);
    expect(TAB_BAR.map((t) => t.label)).toEqual([
      "scanner",
      "history",
      "teams",
    ]);
  });

  it("marks the current page and nothing else", () => {
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a aria-current="page"[^>]*href="\/history"/);
  });

  it("lights More on a page that lives behind it", () => {
    const html = renderBar(ROUTES.BADGE);
    expect(html).not.toContain("aria-current");
    expect(html).toMatch(/<button[^>]*text-primary/);
  });

  it("lights More on the admin pages, which only More reaches", () => {
    const html = renderBar(ROUTES.ADMIN);
    expect(html).not.toContain("aria-current");
    expect(html).toMatch(/<button[^>]*text-primary/);
  });

  it("has 44px targets and clears the home indicator", () => {
    const src = code("components/shared/mobile-tab-bar.tsx");
    expect(src).toContain("min-h-11");
    expect(src).toContain("h-16");
    expect(src).toContain("pb-[env(safe-area-inset-bottom)]");
    expect(html).toContain("min-h-11");
  });

  it("is a phone control: fixed, hidden from sm", () => {
    expect(html).toMatch(/class="fixed inset-x-0 bottom-0[^"]*sm:hidden"/);
  });

  it("names its landmark in the page language", () => {
    expect(html).toContain(`aria-label="${CATALOG.en.nav.mobile}"`);
  });
});

describe("where it is mounted", () => {
  it("is mounted by the signed-in header and by nothing public", () => {
    expect(code("components/scanner/header.tsx")).toContain("<MobileTabBar");
    for (const file of [
      "components/shared/public-page-shell.tsx",
      "components/landing/landing-nav.tsx",
      "components/docs/docs-shell.tsx",
    ]) {
      expect(read(file), file).not.toMatch(/MobileTabBar|more-sheet/);
    }
  });

  it("leaves the page column room so the footer ends above it", () => {
    expect(TAB_BAR_CLEARANCE).toContain("env(safe-area-inset-bottom)");
    expect(TAB_BAR_CLEARANCE).toContain("sm:pb-0");
    expect(code("components/shared/app-page-shell.tsx")).toContain(
      "TAB_BAR_CLEARANCE",
    );
  });
});

describe("More reaches every keep-list destination", () => {
  const phoneHrefs = new Set([
    ...TAB_BAR.map((d) => d.href),
    ...MORE_DESTINATIONS.map((d) => d.href),
    ADMIN_DESTINATION.href,
  ]);

  it.each([
    ["Scanner", ROUTES.DASHBOARD],
    ["History", ROUTES.HISTORY],
    ["Repos", ROUTES.REPOS],
    ["Compare", ROUTES.COMPARE],
    ["Shared", ROUTES.SHARES],
    ["Teams", ROUTES.TEAMS],
    ["Badge", ROUTES.BADGE],
    ["Profile", ROUTES.PROFILE],
    ["Admin", ROUTES.ADMIN],
    ["Schedules", "/schedules"],
    ["Alerts", "/alerts"],
  ])("%s", (_name, href) => {
    expect(phoneHrefs.has(href)).toBe(true);
  });

  it("lists every desktop destination the tab bar does not", () => {
    for (const dest of DESKTOP_NAV) {
      const onPhone =
        TAB_BAR.some((t) => t.href === dest.href) ||
        MORE_DESTINATIONS.some((m) => m.href === dest.href);
      expect(onPhone, dest.label).toBe(true);
    }
    for (const dest of ACCOUNT_DESTINATIONS) {
      expect(
        MORE_DESTINATIONS.some((m) => m.href === dest.href),
        dest.label,
      ).toBe(true);
    }
  });

  it("publishes its height from the shared overlay number", () => {
    const bar = code("components/shared/mobile-tab-bar.tsx");
    expect(TAB_BAR_HEIGHT).toBe(64);
    // h-16 and the 4rem clearance are the same 64px as Tailwind literals.
    expect(bar).toContain("h-16");
    expect(TAB_BAR_CLEARANCE).toContain("4rem");
    expect(bar).toContain('"--vr-tab-bar-h", `${TAB_BAR_HEIGHT}px`');
  });

  it("carries the settings: language, theme, tour, assistant, log out", () => {
    const sheet = code("components/shared/more-sheet.tsx");
    expect(sheet).toContain("<LanguageSelect");
    expect(sheet).toContain("<ThemeToggle");
    expect(sheet).toContain("<TourThisPage onStarted");
    expect(sheet).toContain('t("askAssistant", { bot: AI_BOT_NAME })');
    // No launcher below sm: this item is the only way into the chat there.
    expect(sheet).toContain("openAiChat();");
    expect(sheet).toContain('t("logOut")');
    // One body in both containers: a destination cannot be in one only.
    expect(sheet).toContain('layout="grid"');
    expect(sheet).toContain('layout="list"');
  });

  it("keeps the notification bell on the phone top bar", () => {
    const header = code("components/scanner/header.tsx");
    expect(header).toMatch(/<NotificationBell \/>/);
    expect(header).not.toMatch(/<NotificationBell[^>]*hidden/);
  });

  it("shows Admin to staff only, in the sheet and in the menu", () => {
    const sheet = code("components/shared/more-sheet.tsx");
    expect(sheet).toMatch(
      /\{isStaff && \(\s*<Destination\s+dest=\{ADMIN_DESTINATION\}/,
    );
    // The destination lists themselves never carry it.
    expect(MORE_DESTINATIONS.some((d) => d.label === "admin")).toBe(false);
    expect(ACCOUNT_DESTINATIONS.some((d) => d.label === "admin")).toBe(false);
  });

  it("offers the assistant only where its launcher is (not /admin or /docs)", () => {
    expect(code("components/shared/more-sheet.tsx")).toContain(
      "chatHiddenOn(pathname)",
    );
    expect(chatHiddenOn("/admin")).toBe(true);
    expect(chatHiddenOn("/history")).toBe(false);
  });

  it("offers the assistant on the phone sheet only, where the launcher hides", () => {
    expect(code("components/shared/more-sheet.tsx")).toMatch(
      /layout === "grid" && !chatHiddenOn\(pathname\)/,
    );
  });

  it("uses the bottom sheet, with a 44px row at least", () => {
    const sheet = code("components/shared/more-sheet.tsx");
    // The shared BottomSheet is the one sheet in the app: side="bottom", the
    // safe area under the last row and the grab handle come from it.
    expect(sheet).toContain("<BottomSheet");
    expect(sheet).not.toContain("components/ui/sheet");
    expect(sheet).toContain("min-h-11");
    const shared = code("components/shared/bottom-sheet.tsx");
    expect(shared).toContain('side="bottom"');
    expect(shared).toContain("env(safe-area-inset-bottom)");
  });
});

describe("the active-section rule", () => {
  it("does not light /history for /historyfoo, and does for its tabs", () => {
    expect(isNavActive("/historyfoo", ROUTES.HISTORY)).toBe(false);
    expect(isNavActive("/history/42", ROUTES.HISTORY)).toBe(true);
    expect(isNavActive(ROUTES.PUBLIC_SCANS, ROUTES.HISTORY)).toBe(true);
    expect(isNavActive(ROUTES.ASSETS, ROUTES.HISTORY)).toBe(true);
    expect(isNavActive(ROUTES.ATTACK_SURFACE, ROUTES.HISTORY)).toBe(true);
  });
});

describe("the app footer", () => {
  const footer = code("components/scanner/footer.tsx");

  it("marks the public footer too, so the chat launcher stops above it", () => {
    const pub = footer.slice(
      footer.indexOf("export function Footer"),
      footer.indexOf("export function AppFooter"),
    );
    expect(pub).toMatch(/<footer\s+data-page-footer/);
  });

  const app = footer.slice(footer.indexOf("export function AppFooter"));

  it("is one line with legal, contact, the version and the credit", () => {
    expect(app).toContain("data-page-footer");
    expect(app).toContain("ROUTES.LEGAL_TERMS");
    expect(app).toContain("ROUTES.LEGAL_PRIVACY");
    expect(app).toContain("ROUTES.CONTACT");
    expect(app).toContain("v{APP_VERSION}");
    expect(app).toContain('t.rich("madeBy"');
    expect(app).toContain('t("madeByOnly")');
  });

  it("names the maker and the host in every language", () => {
    for (const locale of Object.keys(CATALOG) as (keyof typeof CATALOG)[]) {
      const f = CATALOG[locale].footer as Record<string, string>;
      expect(f.madeBy, locale).toContain("RejectModders");
      expect(f.madeBy, locale).toContain("<link>{provider}</link>");
      expect(f.madeByOnly, locale).toContain("RejectModders");
    }
  });

  it("replaces the full footer on app pages only", () => {
    expect(code("components/shared/app-page-shell.tsx")).toContain(
      "<AppFooter />",
    );
    expect(code("components/shared/app-page-shell.tsx")).not.toContain(
      "<Footer />",
    );
    // Marketing pages keep the full footer, unchanged.
    expect(code("components/shared/public-page-shell.tsx")).toContain(
      "<Footer />",
    );
    expect(footer).toContain('aria-label={t("navLabel")}');
  });
});

describe("tab strips show that they scroll", () => {
  it("fades the start edge as well as the end, and the history strip uses it", () => {
    const hook = read("lib/hooks/use-scroll-active-into-view.ts");
    expect(hook).toContain("strip.dataset.fadeStart");
    expect(hook).toContain("data-[fade-start=true]");
    expect(code("components/history/history-view-tabs.tsx")).toContain(
      "SCROLL_FADE",
    );
  });
});

describe("an icon beside a heading is centred on the heading's first line", () => {
  const icon = code("components/shared/leading-icon.tsx");

  it("is one line tall and items-center", () => {
    expect(icon).toContain('"icon-lead items-center"');
    for (const size of ["base", "lg", "xl", '"2xl"']) {
      expect(icon).toContain(size);
    }
  });

  it("has no icon-in-heading hand nudge in the shell's own surfaces", () => {
    for (const file of [
      "components/scanner/header.tsx",
      "components/scanner/footer.tsx",
      "components/shared/more-sheet.tsx",
      "components/shared/mobile-tab-bar.tsx",
    ]) {
      expect(code(file), file).not.toMatch(/\bmt-0\.5\b|\bmt-px\b/);
    }
  });
});

describe("a feature a deployment turned off is not listed", () => {
  const byLabel = (list: typeof ACCOUNT_DESTINATIONS, label: string) =>
    list.find((d) => d.label === label);

  it.each([
    ["schedules", "schedules"],
    ["alerts", "webhooks"],
  ])("%s depends on the %s feature", (label, feature) => {
    expect(byLabel(ACCOUNT_DESTINATIONS, label)?.feature).toBe(feature);
    expect(byLabel(MORE_DESTINATIONS, label)?.feature).toBe(feature);
  });

  it("filters the account menu and the More sheet through visibleSurfaces", () => {
    const sheet = code("components/shared/more-sheet.tsx");
    expect(sheet).toContain("useClientConfig()");
    expect(sheet).toMatch(
      /visibleSurfaces\(\s*layout === "grid" \? MORE_DESTINATIONS : ACCOUNT_DESTINATIONS,\s*flags,?\s*\)/,
    );
  });
});
