/**
 * The admin layout: the sidebar and the content scroll on their own, every
 * tab is reachable on a phone, and the tables keep a pinned header.
 *
 * The page is a client component that fetches from effects, so most of this
 * reads source for the structure that matters. The measured version of the
 * scroll rule (a real viewport, a real long page) is the wave 8g QA gate's.
 */
import { describe, it, expect, vi } from "vitest";
import adminShell from "@/lib/i18n/messages/en/adminShell.json";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ADMIN_NAV_GROUPS, ALL_ADMIN_NAV_ITEMS } from "@/components/admin/nav";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const ROOT = join(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const PAGE = read("app/admin/page.tsx");

/** The opening tag of the desktop nav in the admin page. */
function desktopNavTag(): string {
  const start = PAGE.indexOf("<nav\n                ref={adminNavRef}");
  expect(start, "desktop <nav> with the scroll ref not found").toBeGreaterThan(
    -1,
  );
  return PAGE.slice(start, PAGE.indexOf("\n              >", start));
}

describe("sidebar and content scroll independently", () => {
  it("sticks the desktop sidebar under the header and banners", () => {
    const tag = desktopNavTag();
    expect(tag).toContain("sticky");
    expect(tag).toContain("self-start");
    expect(tag).toContain("top-[calc(5rem+var(--vr-banner-h,0px)");
    expect(tag).toContain("var(--vr-imp-banner-h,0px)");
  });

  it("gives the sidebar the viewport height and its own scroll bar", () => {
    const tag = desktopNavTag();
    expect(tag).toMatch(/max-h-\[calc\(100dvh-/);
    expect(tag).toContain("overflow-y-auto");
    // Wheel scrolling at the end of the sidebar must not chain to the page.
    expect(tag).toContain("overscroll-contain");
  });

  it("leaves the content column without a height cap, so the window scrolls it", () => {
    const start = PAGE.indexOf('data-skeleton-section="content"');
    expect(start).toBeGreaterThan(-1);
    const tag = PAGE.slice(start, PAGE.indexOf(">", start));
    expect(tag).not.toMatch(/overflow-|max-h-|h-dvh|h-screen/);
  });

  it("keeps the active item in view inside the sidebar and each tab's scroll position", () => {
    const hook = read("components/admin/hooks/use-admin-scroll.ts");
    expect(hook).toContain('[aria-current="page"]');
    expect(hook).toContain('block: "nearest"');
    expect(hook).toContain("jumpTo(positions.current[activeTab] ?? 0)");
    expect(PAGE).toContain("useAdminScroll(activeTab, adminNavRef");
  });

  it("calls the scroll hook before the page's early returns", () => {
    const hookCall = PAGE.indexOf("useAdminScroll(activeTab, adminNavRef");
    const firstEarlyReturn = PAGE.indexOf('if (gate === "deny")');
    expect(hookCall).toBeGreaterThan(-1);
    expect(hookCall).toBeLessThan(firstEarlyReturn);
  });

  it("marks the loaded sidebar and content with the names the skeleton uses", () => {
    const skeleton = read("components/admin/admin-skeleton.tsx");
    const names = (src: string) =>
      [...src.matchAll(/data-skeleton-section="([^"]+)"/g)].map((m) => m[1]);
    expect(names(skeleton)).toEqual(["sidebar", "content"]);
    expect(names(PAGE)).toEqual(["sidebar", "content"]);
  });
});

describe("phone navigation", () => {
  it("builds the phone section list from the same filtered groups as the sidebar", () => {
    expect(PAGE).toContain("mobileSectionItems");
    expect(PAGE).toMatch(/NAV_GROUPS\.reduce<AdminTocItem\[\]>/);
    expect(PAGE).toContain("onSelect: () => handleTabChange(tab.key)");
    // The desktop nav and the phone list read one array, so a tab cannot be
    // on one and missing from the other.
    expect(PAGE).toContain("{NAV_GROUPS.map((group) => (");
  });

  it("names the open tab's group on the phone picker", async () => {
    const { AdminMobileSectionTrigger } =
      await import("@/components/admin/shared/admin-mobile-toc");
    const html = renderToStaticMarkup(
      createElement(AdminMobileSectionTrigger, {
        icon: ALL_ADMIN_NAV_ITEMS[0].icon,
        label: "Users",
        group: "People",
        isOpen: false,
        onToggle: () => {},
      }),
    );
    expect(html).toContain("People /");
    expect(html).toContain("Users");
  });

  it("lists every nav.ts tab in the phone drawer, grouped", async () => {
    const { AdminMobileToc } =
      await import("@/components/admin/shared/admin-mobile-toc");
    const items = ADMIN_NAV_GROUPS.flatMap((group) =>
      group.items.map((tab) => ({
        id: tab.key,
        label: tab.label,
        group: group.label,
      })),
    );
    const html = renderToStaticMarkup(
      createElement(AdminMobileToc, {
        id: "admin-section-nav",
        eyebrow: "Navigate to",
        title: "Admin Panel",
        items,
        isOpen: true,
        onClose: () => {},
      }),
    );
    for (const tab of ALL_ADMIN_NAV_ITEMS) {
      expect(html, `${tab.key} missing from the phone drawer`).toContain(
        `>${tab.label.replace("&", "&amp;")}<`,
      );
    }
  });
});

describe("tables", () => {
  const MAIN_TABLES = [
    "components/admin/users/users-tab.tsx",
    "components/admin/staff/staff-list.tsx",
    "components/admin/teams/teams-list.tsx",
    "components/admin/audit/audit-log.tsx",
    "components/admin/features/ip-rules-manager.tsx",
    "components/admin/features/blocked-data-manager.tsx",
    "components/admin/features/ai-chats-manager.tsx",
    "components/admin/features/engine-feedback-manager.tsx",
    "components/admin/features/content-manager.tsx",
  ];

  it.each(MAIN_TABLES)("%s pins its header inside a scroll area", (file) => {
    const src = read(file);
    expect(src).toContain("<TableScrollArea");
    expect(src).toMatch(/<TableHeader[^>]*className="[^"]*sticky top-0/);
  });

  it("only drops a column below lg when its header and cells agree", () => {
    const users = read("components/admin/users/users-tab.tsx");
    // The import, the header cell and the body cell.
    expect(users.match(/LOW_PRIORITY_COLUMN/g)?.length).toBe(3);
    // Never a sortable column: the sort control would disappear with it.
    expect(users).not.toMatch(/SortableHeader[^]{0,400}LOW_PRIORITY_COLUMN/);
  });

  it("right-aligns the Members count in the teams table, header and cells", () => {
    const teams = read("components/admin/teams/teams-list.tsx");
    expect(teams).toContain('align="right"');
    expect(teams).not.toMatch(/text-center">\s*<Badge/);
    expect(teams).toMatch(
      /<TableCell className="px-4 py-4 text-right">\s*<Badge/,
    );
  });

  it("right-aligns the Actions column of the user table", () => {
    expect(read("components/admin/users/users-tab.tsx")).toMatch(
      /text-right[^>]*>\s*\{tCommon\("actions"\)\}/,
    );
    expect(adminShell.common.actions).toBe("Actions");
  });
});

describe("no hard-coded text under 11px", () => {
  it("is also true of the layout files this cluster adds", () => {
    for (const file of [
      "components/admin/hooks/use-admin-scroll.ts",
      "components/admin/admin-skeleton.tsx",
      "app/admin/page.tsx",
    ]) {
      const small = [...read(file).matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)]
        .map((m) => Number(m[1]))
        .filter((px) => px < 11);
      expect(small, file).toEqual([]);
    }
  });
});
