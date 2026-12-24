import { describe, it, expect } from "vitest";
import { STAFF_ROLE_HIERARCHY } from "@/lib/config/constants";
import {
  ADMIN_NAV_GROUPS,
  ALL_ADMIN_NAV_ITEMS,
  VALID_TABS,
  canSeeAdminNavItem,
  type AdminNavItem,
} from "@/components/admin/nav";
import {
  STAFF_PERMISSIONS,
  hasStaffPermission,
} from "@/lib/auth/permissions-client";

/**
 * The admin destination table used to be written out three times inside
 * app/admin/page.tsx (VALID_TABS, the ActiveTab union, NAV_GROUPS_RAW) with
 * nothing tying the three together, so a tab could be routable but absent from
 * the sidebar, or in the sidebar but rejected by the URL parser. The type
 * system now catches a nav entry naming a tab that does not exist
 * (AdminNavItem["key"] is AdminTabKey); these guard the other direction and
 * the invariants a type cannot express.
 */
describe("admin nav table", () => {
  it("puts every routable tab somewhere in the sidebar", () => {
    const navKeys = new Set(ALL_ADMIN_NAV_ITEMS.map((item) => item.key));
    const missing = VALID_TABS.filter((tab) => !navKeys.has(tab));
    expect(missing).toEqual([]);
  });

  it("lists each destination exactly once", () => {
    const keys = ALL_ADMIN_NAV_ITEMS.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("has no empty groups and no duplicate group labels", () => {
    const labels = ADMIN_NAV_GROUPS.map((group) => group.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const group of ADMIN_NAV_GROUPS) {
      expect(group.items.length).toBeGreaterThan(0);
    }
  });

  it("lands on Overview first, and gates nothing on it", () => {
    // The redirect in app/admin/page.tsx sends a role that cannot see its
    // current tab to ALL_ADMIN_TABS[0]. If the first item ever acquired a
    // permission gate, a specialist role could be redirected to a tab it is
    // then filtered out of, leaving the nav with nothing highlighted.
    const first = ADMIN_NAV_GROUPS[0].items[0];
    expect(first.key).toBe("overview");
    expect(first.permission).toBeUndefined();
    expect(first.minHierarchy).toBeUndefined();
  });

  it("gates API Versions on the grant its route checks, under Messaging", () => {
    // app/api/internal/admin/api-key-versions/route.ts lists every key
    // owner's address and mails them, behind TRIGGER_MAINTENANCE.
    const messaging = ADMIN_NAV_GROUPS.find((g) => g.label === "Messaging")!;
    const item = messaging.items.find((i) => i.key === "api-key-versions");
    expect(item?.permission).toBe(STAFF_PERMISSIONS.TRIGGER_MAINTENANCE);
    expect(canSeeAdminNavItem(item!, "admin", hasStaffPermission)).toBe(true);
    expect(canSeeAdminNavItem(item!, "moderator", hasStaffPermission)).toBe(
      false,
    );
  });

  it("lists Check Research under Configuration after Engine Feedback, on its own grant", () => {
    const configuration = ADMIN_NAV_GROUPS.find(
      (g) => g.label === "Configuration",
    )!;
    expect(configuration.items.map((i) => i.key)).toEqual([
      "settings",
      "engine-feedback",
      "check-research",
    ]);
    const item = configuration.items[2];
    expect(item.label).toBe("Check Research");
    expect(item.permission).toBe(STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH);
    for (const role of ["admin", "super_admin"]) {
      expect(canSeeAdminNavItem(item, role, hasStaffPermission), role).toBe(
        true,
      );
    }
    for (const role of ["ops", "moderator", "support", "billing"]) {
      expect(canSeeAdminNavItem(item, role, hasStaffPermission), role).toBe(
        false,
      );
    }
  });

  it("gives Check Research an icon no other tab uses", () => {
    const icons = ALL_ADMIN_NAV_ITEMS.map((i) => i.icon);
    const mine = ALL_ADMIN_NAV_ITEMS.find((i) => i.key === "check-research")!;
    expect(icons.filter((icon) => icon === mine.icon)).toHaveLength(1);
  });

  it("lists Referrals under Billing, after Revenue, on the Revenue grant", () => {
    // Read with VIEW_BILLING_OVERVIEW; its actions need GRANT_CREDITS, which
    // the route checks and the panel disables buttons for.
    const billing = ADMIN_NAV_GROUPS.find((g) => g.label === "Billing")!;
    expect(billing.items.map((i) => i.key)).toEqual([
      "billing-overview",
      "referrals",
    ]);
    const item = billing.items[1];
    expect(item.label).toBe("Referrals");
    expect(item.permission).toBe(STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW);
    expect(canSeeAdminNavItem(item, "billing", hasStaffPermission)).toBe(true);
    expect(canSeeAdminNavItem(item, "support", hasStaffPermission)).toBe(false);
  });

  it("shows the Audit Log to ops as well as to the roles that read the whole log", () => {
    // ops holds VIEW_SYSTEM_EVENTS only, and the audit routes narrow what it
    // gets to system events (owner decision D4).
    const item = ALL_ADMIN_NAV_ITEMS.find((i) => i.key === "audit")!;
    for (const role of ["ops", "security_analyst", "moderator", "admin"]) {
      expect(canSeeAdminNavItem(item, role, hasStaffPermission), role).toBe(
        true,
      );
    }
    for (const role of ["support", "billing", "content_manager"]) {
      expect(canSeeAdminNavItem(item, role, hasStaffPermission), role).toBe(
        false,
      );
    }
  });

  it("never carries both a permission gate and a hierarchy floor", () => {
    // Two gates on one item means two places to keep in sync with one route.
    const both = ALL_ADMIN_NAV_ITEMS.filter(
      (item) =>
        item.permission !== undefined && item.minHierarchy !== undefined,
    );
    expect(both).toEqual([]);
  });
});

describe("canSeeAdminNavItem", () => {
  const ungated: AdminNavItem = ALL_ADMIN_NAV_ITEMS.find(
    (item) => item.key === "overview",
  )!;
  const permissionGated: AdminNavItem = ALL_ADMIN_NAV_ITEMS.find(
    (item) => item.key === "users",
  )!;
  // Synthetic, not a real tab.
  //
  // This used to pick the Teams item, which was the only one gated on a rank.
  // Teams moved to a permission, because gating a tab on a rank while its
  // route gates on a grant is how moderators ended up opening a tab the API
  // refuses and being told the deployment had no teams. Nothing is gated on a
  // rank now, so the test builds its own item: it is here to prove the
  // mechanism works, not to record which tab happens to use it.
  const hierarchyGated: AdminNavItem = {
    key: "synthetic-hierarchy-gated" as AdminNavItem["key"],
    label: "Synthetic",
    icon: ALL_ADMIN_NAV_ITEMS[0].icon,
    minHierarchy: STAFF_ROLE_HIERARCHY.moderator,
  };

  it("shows an ungated item to every role that reached the panel", () => {
    expect(canSeeAdminNavItem(ungated, "support", hasStaffPermission)).toBe(
      true,
    );
    expect(canSeeAdminNavItem(ungated, "billing", hasStaffPermission)).toBe(
      true,
    );
  });

  it("hides a permission-gated item from a role without that grant", () => {
    expect(permissionGated.permission).toBe(STAFF_PERMISSIONS.VIEW_USERS);
    expect(
      canSeeAdminNavItem(permissionGated, "admin", hasStaffPermission),
    ).toBe(true);
    expect(
      canSeeAdminNavItem(permissionGated, "user", hasStaffPermission),
    ).toBe(false);
  });

  it("hides a hierarchy-gated item from a role below the floor", () => {
    expect(hierarchyGated.minHierarchy).toBeGreaterThan(0);
    expect(
      canSeeAdminNavItem(hierarchyGated, "admin", hasStaffPermission),
    ).toBe(true);
    expect(canSeeAdminNavItem(hierarchyGated, "user", hasStaffPermission)).toBe(
      false,
    );
  });

  it("leaves at least one destination visible for every staff role", () => {
    // A role whose every nav item is filtered out renders an empty sidebar and
    // a body with no active tab, which is how a specialist role ends up on a
    // blank panel rather than on the one screen it is allowed to read.
    for (const role of [
      "admin",
      "moderator",
      "support",
      "billing",
      "security_analyst",
      "content_manager",
      "ops",
    ]) {
      const visible = ALL_ADMIN_NAV_ITEMS.filter((item) =>
        canSeeAdminNavItem(item, role, hasStaffPermission),
      );
      expect(visible.length).toBeGreaterThan(0);
    }
  });
});
