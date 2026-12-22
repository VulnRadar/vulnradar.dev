import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, routeFile } from "../../_helpers/api-routes";
import {
  STAFF_PERMISSIONS,
  hasStaffPermission,
  canAccessAdmin,
  canAccessStaffPage,
  canManageRole,
  getRoleLevel,
  isStaffRole,
  publicRole,
  getStaffPermissions,
  canPerformAction,
  ADMIN_ACTIONS,
  hasGodMode,
  canActOnTarget,
  targetRefusal,
  SELF_BLOCKED_ACTIONS,
  TARGET_REFUSAL,
  adminNoteRefusal,
  canEditAdminNote,
  NOTE_REFUSAL,
} from "@/lib/auth/permissions-client";
import { STAFF_ROLES } from "@/lib/config/client-constants";

/**
 * This file's ROLE_PERMISSION_MAP is what components/providers/auth-
 * provider.tsx uses to decide canAccessAdmin / hasPermission for the
 * logged-in caller across the whole admin UI (see
 * components/admin/hooks/use-admin-permissions.ts). Before adding a
 * super_admin entry here, a super_admin's role string matched no key in
 * this map, so every hasStaffPermission() call for that account silently
 * returned false, the account meant to have every permission would have
 * been locked out of the admin panel UI entirely, even though the
 * server-side hierarchy checks (STAFF_ROLE_HIERARCHY) already let it
 * through. These tests pin "super_admin passes everything admin passes."
 */
describe("permissions-client: super_admin parity with admin", () => {
  it("has every permission admin has", () => {
    const adminPerms = getStaffPermissions(STAFF_ROLES.ADMIN);
    const superAdminPerms = getStaffPermissions(STAFF_ROLES.SUPER_ADMIN);
    for (const perm of adminPerms) {
      expect(superAdminPerms).toContain(perm);
    }
  });

  it.each(Object.values(STAFF_PERMISSIONS))(
    "hasStaffPermission(super_admin, %s) is true",
    (permission) => {
      expect(hasStaffPermission(STAFF_ROLES.SUPER_ADMIN, permission)).toBe(
        true,
      );
    },
  );

  it("can access the admin panel", () => {
    expect(canAccessAdmin(STAFF_ROLES.SUPER_ADMIN)).toBe(true);
  });

  it("can access the staff page", () => {
    expect(canAccessStaffPage(STAFF_ROLES.SUPER_ADMIN)).toBe(true);
  });

  it("is considered a staff role", () => {
    expect(isStaffRole(STAFF_ROLES.SUPER_ADMIN)).toBe(true);
  });

  it("has a hierarchy level above admin", () => {
    expect(getRoleLevel(STAFF_ROLES.SUPER_ADMIN)).toBeGreaterThan(
      getRoleLevel(STAFF_ROLES.ADMIN),
    );
  });

  it("can manage every other role, including admin", () => {
    expect(canManageRole(STAFF_ROLES.SUPER_ADMIN, STAFF_ROLES.ADMIN)).toBe(
      true,
    );
    expect(canManageRole(STAFF_ROLES.SUPER_ADMIN, STAFF_ROLES.MODERATOR)).toBe(
      true,
    );
  });

  it("cannot be managed by admin (or anyone else)", () => {
    expect(canManageRole(STAFF_ROLES.ADMIN, STAFF_ROLES.SUPER_ADMIN)).toBe(
      false,
    );
  });
});

describe("GOD_MODE: exclusive to super_admin", () => {
  it("hasGodMode is true only for super_admin", () => {
    expect(hasGodMode(STAFF_ROLES.SUPER_ADMIN)).toBe(true);
    expect(hasGodMode(STAFF_ROLES.ADMIN)).toBe(false);
    expect(hasGodMode(STAFF_ROLES.MODERATOR)).toBe(false);
    expect(hasGodMode(STAFF_ROLES.SUPPORT)).toBe(false);
    expect(hasGodMode(STAFF_ROLES.USER)).toBe(false);
    expect(hasGodMode(null)).toBe(false);
    expect(hasGodMode(undefined)).toBe(false);
  });

  it("is the one permission admin does NOT have parity with super_admin on", () => {
    const adminPerms = getStaffPermissions(STAFF_ROLES.ADMIN);
    const superAdminPerms = getStaffPermissions(STAFF_ROLES.SUPER_ADMIN);
    expect(adminPerms).not.toContain(STAFF_PERMISSIONS.GOD_MODE);
    expect(superAdminPerms).toContain(STAFF_PERMISSIONS.GOD_MODE);
    // Confirms this is the ONLY gap, not a sign the two lists have drifted
    // apart for some other, unintended reason.
    const superAdminMinusGodMode = superAdminPerms.filter(
      (p) => p !== STAFF_PERMISSIONS.GOD_MODE,
    );
    expect([...adminPerms].sort()).toEqual([...superAdminMinusGodMode].sort());
  });

  it("hasStaffPermission agrees with hasGodMode", () => {
    expect(
      hasStaffPermission(STAFF_ROLES.SUPER_ADMIN, STAFF_PERMISSIONS.GOD_MODE),
    ).toBe(true);
    expect(
      hasStaffPermission(STAFF_ROLES.ADMIN, STAFF_PERMISSIONS.GOD_MODE),
    ).toBe(false);
  });
});

/**
 * ADMIN_ACTIONS drift regression guard.
 *
 * This module's ADMIN_ACTIONS/canPerformAction/getAvailableActions are
 * consumed client-side only: components/admin/hooks/use-admin-permissions.ts
 * exposes getAvailableActions() via the perms object, but nothing in the
 * app actually calls it -- every real permission flag components check
 * (perms.canDeleteUsers, etc.) is computed directly from
 * hasStaffPermission(role, SOME_SPECIFIC_PERMISSION), bypassing this array
 * entirely. app/api/v3/admin/route.ts's PATCH handler, the thing that
 * actually gates every admin action server-side, has its OWN, separate,
 * locally-defined canPerformAction() (route.ts's own file, not this
 * module) that short-circuits true for admin/super_admin regardless of
 * the action string -- so this array being wrong never actually 403'd
 * anyone for those roles in practice. (The real "Delete Account does
 * nothing" bug was a foreign-key violation elsewhere in the delete case
 * itself -- see that case's own comment in route.ts.)
 *
 * ADMIN_ACTIONS had still drifted badly out of sync with the route's
 * actual switch statement and what the UI actually sends: at the time
 * this test was added, 20 of the 34 real actions (delete, make_admin,
 * remove_admin, update_password, revoke_all_sessions, delete_badge,
 * gift_subscription, revoke_gift, clear_rate_limits, toggle_ai_ban,
 * send_notification, verify_email, unverify_email, delete_webhooks,
 * delete_schedules, force_logout_all, set_scan_limit, add_note, edit_note,
 * delete_note, clear_avatar) either had no ADMIN_ACTIONS entry at all or
 * were registered under a different, stale id (e.g. "delete_user" instead
 * of "delete", "grant_premium" instead of "gift_subscription"). Harmless
 * today given the above, but real drift, and a landmine for MODERATOR-
 * level UI or any future code path that starts relying on
 * getAvailableActions() for real gating instead of just display metadata.
 *
 * This test reads app/api/v3/admin/route.ts's own source and extracts
 * every `case "...":` id directly, so it fails the moment a new action is
 * added to the route without a matching ADMIN_ACTIONS registration --
 * exactly the class of change that caused the original bug -- rather than
 * only pinning today's fixed list.
 */
/**
 * Specialist staff roles (billing/security_analyst/content_manager/ops):
 * lateral, single-purpose roles sitting at the same hierarchy tier between
 * SUPPORT and MODERATOR, each scoped to one admin-panel nav section. See
 * app/admin/page.tsx's NAV_GROUPS for the tab <-> permission mapping these
 * back, and lib/auth/authorization.ts's requirePermission() for how the
 * underlying routes enforce it server-side.
 */
describe("specialist staff roles: billing/security_analyst/content_manager/ops", () => {
  const SPECIALIST_ROLES = [
    STAFF_ROLES.BILLING,
    STAFF_ROLES.SECURITY_ANALYST,
    STAFF_ROLES.CONTENT_MANAGER,
    STAFF_ROLES.OPS,
  ];

  it.each(SPECIALIST_ROLES)("%s sits at the same hierarchy tier", (role) => {
    expect(getRoleLevel(role)).toBe(getRoleLevel(STAFF_ROLES.BILLING));
    expect(getRoleLevel(role)).toBeGreaterThan(
      getRoleLevel(STAFF_ROLES.SUPPORT),
    );
    expect(getRoleLevel(role)).toBeLessThan(
      getRoleLevel(STAFF_ROLES.MODERATOR),
    );
  });

  it.each(SPECIALIST_ROLES)(
    "%s can access the admin panel and staff page",
    (role) => {
      expect(canAccessAdmin(role)).toBe(true);
      expect(canAccessStaffPage(role)).toBe(true);
      expect(isStaffRole(role)).toBe(true);
    },
  );

  it.each(SPECIALIST_ROLES)(
    "none of the 4 can manage another (lateral, not a ladder): %s",
    (role) => {
      for (const other of SPECIALIST_ROLES) {
        if (other === role) continue;
        expect(canManageRole(role, other)).toBe(false);
      }
    },
  );

  // Each specialist role must NOT hold the dangerous, cross-cutting
  // permissions reserved for moderator+/admin -- this is the whole point
  // of splitting them out instead of just handing everyone MODERATOR.
  const DANGEROUS_FOR_SPECIALISTS = [
    STAFF_PERMISSIONS.EDIT_USER_ROLE,
    STAFF_PERMISSIONS.DELETE_USER,
    STAFF_PERMISSIONS.IMPERSONATE_USER,
    STAFF_PERMISSIONS.RESET_USER_PASSWORD,
    STAFF_PERMISSIONS.GOD_MODE,
  ];
  it.each(SPECIALIST_ROLES)(
    "%s has none of the dangerous cross-cutting permissions",
    (role) => {
      for (const perm of DANGEROUS_FOR_SPECIALISTS) {
        expect(hasStaffPermission(role, perm)).toBe(false);
      }
    },
  );

  it("billing can manage subscriptions but not users' roles or accounts", () => {
    expect(
      hasStaffPermission(STAFF_ROLES.BILLING, STAFF_PERMISSIONS.GRANT_PREMIUM),
    ).toBe(true);
    expect(
      hasStaffPermission(
        STAFF_ROLES.BILLING,
        STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW,
      ),
    ).toBe(true);
    expect(
      hasStaffPermission(STAFF_ROLES.BILLING, STAFF_PERMISSIONS.DISABLE_USER),
    ).toBe(false);
  });

  it("security_analyst can view the audit log and manage sessions/2FA for incident response", () => {
    expect(
      hasStaffPermission(
        STAFF_ROLES.SECURITY_ANALYST,
        STAFF_PERMISSIONS.VIEW_AUDIT_LOG,
      ),
    ).toBe(true);
    expect(
      hasStaffPermission(
        STAFF_ROLES.SECURITY_ANALYST,
        STAFF_PERMISSIONS.REVOKE_USER_SESSIONS,
      ),
    ).toBe(true);
    expect(
      hasStaffPermission(
        STAFF_ROLES.SECURITY_ANALYST,
        STAFF_PERMISSIONS.AWARD_BADGE,
      ),
    ).toBe(false);
  });

  // Removing credit is the correction for a wrong grant. A role trusted to
  // hand out balance is the one trusted to take it back, so both ride on
  // GRANT_CREDITS.
  it("adjust_credits is held by exactly the roles that hold grant_credits", () => {
    for (const role of Object.values(STAFF_ROLES)) {
      expect(canPerformAction(role, "adjust_credits"), role).toBe(
        canPerformAction(role, "grant_credits"),
      );
    }
    expect(canPerformAction(STAFF_ROLES.BILLING, "adjust_credits")).toBe(true);
    expect(canPerformAction(STAFF_ROLES.SUPPORT, "adjust_credits")).toBe(false);
    expect(canPerformAction(STAFF_ROLES.MODERATOR, "adjust_credits")).toBe(
      false,
    );
  });

  // Reading the audit log and taking the whole of it out as a file are
  // different exposures, and the panel's Export menu and the export route both
  // check this one permission so the button is never drawn for a role the
  // server then refuses.
  it("only admin and super_admin can export the audit log, though two other roles can read it", () => {
    for (const role of [STAFF_ROLES.ADMIN, STAFF_ROLES.SUPER_ADMIN]) {
      expect(
        hasStaffPermission(role, STAFF_PERMISSIONS.EXPORT_AUDIT_LOG),
        role,
      ).toBe(true);
    }
    for (const role of [
      STAFF_ROLES.SECURITY_ANALYST,
      STAFF_ROLES.MODERATOR,
      STAFF_ROLES.SUPPORT,
      STAFF_ROLES.BILLING,
      STAFF_ROLES.CONTENT_MANAGER,
      STAFF_ROLES.OPS,
    ]) {
      expect(
        hasStaffPermission(role, STAFF_PERMISSIONS.EXPORT_AUDIT_LOG),
        role,
      ).toBe(false);
    }
    expect(
      hasStaffPermission(
        STAFF_ROLES.SECURITY_ANALYST,
        STAFF_PERMISSIONS.VIEW_AUDIT_LOG,
      ),
    ).toBe(true);
  });

  // Owner decision D4. The audit routes gate on VIEW_SYSTEM_EVENTS and narrow
  // to system events without VIEW_AUDIT_LOG, so a role that reads the whole
  // log must hold both or it would be locked out of the log it may read.
  it("gives ops the system events and not the account actions, and every whole-log role both", () => {
    const ops = STAFF_ROLES.OPS;
    expect(hasStaffPermission(ops, STAFF_PERMISSIONS.VIEW_SYSTEM_EVENTS)).toBe(
      true,
    );
    expect(hasStaffPermission(ops, STAFF_PERMISSIONS.VIEW_AUDIT_LOG)).toBe(
      false,
    );
    expect(hasStaffPermission(ops, STAFF_PERMISSIONS.EXPORT_AUDIT_LOG)).toBe(
      false,
    );
    for (const role of Object.values(STAFF_ROLES)) {
      if (hasStaffPermission(role, STAFF_PERMISSIONS.VIEW_AUDIT_LOG)) {
        expect(
          hasStaffPermission(role, STAFF_PERMISSIONS.VIEW_SYSTEM_EVENTS),
          role,
        ).toBe(true);
      }
    }
    for (const role of [
      STAFF_ROLES.SUPPORT,
      STAFF_ROLES.BILLING,
      STAFF_ROLES.CONTENT_MANAGER,
      STAFF_ROLES.USER,
    ]) {
      expect(
        hasStaffPermission(role, STAFF_PERMISSIONS.VIEW_SYSTEM_EVENTS),
        role,
      ).toBe(false);
    }
  });

  it("content_manager can moderate content and send announcements but not view audit logs", () => {
    expect(
      hasStaffPermission(
        STAFF_ROLES.CONTENT_MANAGER,
        STAFF_PERMISSIONS.MODERATE_CONTENT,
      ),
    ).toBe(true);
    expect(
      hasStaffPermission(
        STAFF_ROLES.CONTENT_MANAGER,
        STAFF_PERMISSIONS.SEND_ANNOUNCEMENTS,
      ),
    ).toBe(true);
    expect(
      hasStaffPermission(
        STAFF_ROLES.CONTENT_MANAGER,
        STAFF_PERMISSIONS.VIEW_AUDIT_LOG,
      ),
    ).toBe(false);
  });

  it("ops can manage engine feedback and view system stats but not user data", () => {
    expect(
      hasStaffPermission(
        STAFF_ROLES.OPS,
        STAFF_PERMISSIONS.MANAGE_ENGINE_FEEDBACK,
      ),
    ).toBe(true);
    expect(
      hasStaffPermission(STAFF_ROLES.OPS, STAFF_PERMISSIONS.VIEW_SYSTEM_STATS),
    ).toBe(true);
    expect(
      hasStaffPermission(STAFF_ROLES.OPS, STAFF_PERMISSIONS.VIEW_USERS),
    ).toBe(false);
  });
});

describe("MANAGE_CHECK_OVERRIDES", () => {
  it("is held by admin and super admin only, not by the ops role that triages feedback", () => {
    const p = STAFF_PERMISSIONS.MANAGE_CHECK_OVERRIDES;
    expect(hasStaffPermission(STAFF_ROLES.ADMIN, p)).toBe(true);
    expect(hasStaffPermission(STAFF_ROLES.SUPER_ADMIN, p)).toBe(true);
    for (const role of [
      STAFF_ROLES.OPS,
      STAFF_ROLES.MODERATOR,
      STAFF_ROLES.SUPPORT,
      STAFF_ROLES.BILLING,
      STAFF_ROLES.SECURITY_ANALYST,
      STAFF_ROLES.CONTENT_MANAGER,
      STAFF_ROLES.USER,
    ]) {
      expect(hasStaffPermission(role, p)).toBe(false);
    }
  });
});

describe("MANAGE_CHECK_RESEARCH", () => {
  it("is held by admin and super admin only, since an enabled instance check changes every scan", () => {
    const p = STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH;
    expect(hasStaffPermission(STAFF_ROLES.ADMIN, p)).toBe(true);
    expect(hasStaffPermission(STAFF_ROLES.SUPER_ADMIN, p)).toBe(true);
    for (const role of [
      STAFF_ROLES.OPS,
      STAFF_ROLES.MODERATOR,
      STAFF_ROLES.SUPPORT,
      STAFF_ROLES.BILLING,
      STAFF_ROLES.SECURITY_ANALYST,
      STAFF_ROLES.CONTENT_MANAGER,
      STAFF_ROLES.USER,
    ]) {
      expect(hasStaffPermission(role, p)).toBe(false);
    }
  });
});

describe("ADMIN_ACTIONS stays in sync with app/api/internal/admin/route.ts", () => {
  const routeSource = readFileSync(join(REPO_ROOT, routeFile("admin")), "utf8");
  const caseIds = [
    ...new Set(
      // [a-z0-9_]+, not just [a-z_]+ -- "reset_2fa" has a digit in it.
      [...routeSource.matchAll(/case "([a-z0-9_]+)":/g)].map((m) => m[1]),
    ),
  ];
  // There are no alias cases left, and the exclusion list that used to sit
  // here is why: it recorded that "delete_user" and "delete_account" fell
  // through onto the delete handler, noted nothing sends them, and let them
  // stay. But PASSWORD_GATED_ACTIONS held only "delete", so an attacker with
  // a stolen admin session and no password sent one of the synonyms and
  // purged an account with the re-auth prompt never running. Every case
  // label the route answers to is now a real, registered action.
  const realActionIds = caseIds;

  it("found a non-trivial number of real action cases in the route (sanity check the extraction itself)", () => {
    expect(realActionIds.length).toBeGreaterThan(20);
  });

  it.each(realActionIds)(
    'admin can perform every real action the route implements: "%s"',
    (actionId) => {
      expect(canPerformAction(STAFF_ROLES.ADMIN, actionId)).toBe(true);
    },
  );

  it("every ADMIN_ACTIONS entry has a corresponding route case (no stale/renamed ids left behind)", () => {
    // send_email is a known, pre-existing exception: registered here and
    // referenced in an unreachable client-side whitelist, but the route
    // never implemented a "send_email" case (only "send_notification").
    // Not part of this fix -- flagged, not silently allowed to spread.
    const knownStaleIds = new Set(["send_email"]);
    const caseSet = new Set(caseIds);
    const staleIds = ADMIN_ACTIONS.map((a) => a.id).filter(
      (id) => !caseSet.has(id) && !knownStaleIds.has(id),
    );
    expect(staleIds).toEqual([]);
  });
});

/**
 * AUDIT-011#drift-18: fifteen constants were reported as gating nothing.
 * Five of them turned out to have call sites (ACCESS_ADMIN_PANEL and
 * ACCESS_STAFF_PAGE through their canAccessAdmin/canAccessStaffPage
 * wrappers, VIEW_USER_SESSIONS and VIEW_BADGES in the admin route,
 * SEND_USER_EMAILS through its ADMIN_ACTIONS entry). Two were wired to the
 * admin cards that had been rendering ungated. The remaining eight were
 * deleted. These tests pin both halves so neither drifts back.
 */
describe("permissions with no enforcement anywhere are not reintroduced", () => {
  it.each([
    "VIEW_SCAN_STATS",
    "VIEW_SUBSCRIPTIONS",
    "MANAGE_SUBSCRIPTIONS",
    "DELETE_ANY_TEAM",
    "VIEW_REPORTS",
    "RESOLVE_REPORTS",
    "VIEW_DEBUG_INFO",
    "CLEAR_CACHE",
    // Not in the audit's own list: it went dead later, when "set_scan_limit"
    // was deleted for writing a column nothing enforces.
    "MANAGE_SCAN_LIMIT",
  ])(
    "%s stays removed: an operator granting or withholding it changed nothing",
    (name) => {
      expect(STAFF_PERMISSIONS).not.toHaveProperty(name);
    },
  );

  it("no role list still references a permission that no longer exists", () => {
    const known = new Set<string>(Object.values(STAFF_PERMISSIONS));
    for (const role of Object.values(STAFF_ROLES)) {
      for (const perm of getStaffPermissions(role)) {
        expect(known.has(perm)).toBe(true);
      }
    }
  });
});

describe("the admin panel's user-detail cards are gated on their permissions", () => {
  const routeSource = readFileSync(join(REPO_ROOT, routeFile("admin")), "utf8");
  const panelSource = readFileSync(
    join(
      __dirname,
      "..",
      "..",
      "..",
      "components",
      "admin",
      "users",
      "user-detail-panel.tsx",
    ),
    "utf8",
  );

  // The server gate is the one that matters (the panel only decides what to
  // draw), but a card drawn without a gate renders a confident empty state
  // against data the caller was never allowed to see, so both are pinned.
  it.each([
    "VIEW_ALL_SCANS",
    "VIEW_USER_API_KEYS",
    "VIEW_USER_SESSIONS",
  ] as const)("the route checks %s before querying for it", (name) => {
    expect(routeSource).toContain(`STAFF_PERMISSIONS.${name}`);
  });

  it.each([
    "VIEW_ALL_SCANS",
    "VIEW_USER_API_KEYS",
    "VIEW_USER_SESSIONS",
  ] as const)(
    "the panel hides the %s card when the grant is missing",
    (name) => {
      expect(panelSource).toContain(`STAFF_PERMISSIONS.${name}`);
    },
  );

  it("support, which holds neither key grant, cannot view or revoke API keys", () => {
    expect(
      hasStaffPermission(
        STAFF_ROLES.SUPPORT,
        STAFF_PERMISSIONS.VIEW_USER_API_KEYS,
      ),
    ).toBe(false);
    expect(
      hasStaffPermission(
        STAFF_ROLES.SUPPORT,
        STAFF_PERMISSIONS.REVOKE_USER_API_KEYS,
      ),
    ).toBe(false);
  });

  it("billing holds VIEW_USERS but none of the three narrower card grants", () => {
    expect(
      hasStaffPermission(STAFF_ROLES.BILLING, STAFF_PERMISSIONS.VIEW_USERS),
    ).toBe(true);
    for (const perm of [
      STAFF_PERMISSIONS.VIEW_ALL_SCANS,
      STAFF_PERMISSIONS.VIEW_USER_API_KEYS,
      STAFF_PERMISSIONS.VIEW_USER_SESSIONS,
    ]) {
      expect(hasStaffPermission(STAFF_ROLES.BILLING, perm)).toBe(false);
    }
  });
});

describe("publicRole", () => {
  it("never reveals which staff role an account holds", () => {
    for (const role of Object.values(STAFF_ROLES)) {
      expect(publicRole(role)).toBe(
        role === STAFF_ROLES.USER ? "user" : "staff",
      );
    }
  });

  it("treats a missing or unknown role as a user", () => {
    expect(publicRole(null)).toBe("user");
    expect(publicRole(undefined)).toBe("user");
    expect(publicRole("root")).toBe("user");
  });
});

describe("canActOnTarget mirrors the admin route's target rules", () => {
  const moderator = { id: 20, role: STAFF_ROLES.MODERATOR };
  const admin = { id: 30, role: STAFF_ROLES.ADMIN };
  const superAdmin = { id: 1, role: STAFF_ROLES.SUPER_ADMIN };
  const user = { id: 99, role: STAFF_ROLES.USER };

  it("a moderator may act on a user but not on an admin", () => {
    expect(canActOnTarget(moderator, user)).toBe(true);
    expect(canActOnTarget(moderator, admin)).toBe(false);
    expect(targetRefusal(moderator, admin)).toBe(TARGET_REFUSAL.rank);
  });

  it("an admin may act on a moderator but not on a peer admin", () => {
    expect(canActOnTarget(admin, moderator)).toBe(true);
    expect(canActOnTarget(admin, { id: 31, role: STAFF_ROLES.ADMIN })).toBe(
      false,
    );
  });

  it("a peer at the same rung is refused for every specialist role too", () => {
    const ops = { id: 40, role: STAFF_ROLES.OPS };
    expect(canActOnTarget(ops, { id: 41, role: STAFF_ROLES.BILLING })).toBe(
      false,
    );
    expect(canActOnTarget(ops, user)).toBe(true);
  });

  it("the super admin may act on an admin, never on another god-mode account", () => {
    expect(canActOnTarget(superAdmin, admin)).toBe(true);
    expect(
      canActOnTarget(superAdmin, { id: 2, role: STAFF_ROLES.SUPER_ADMIN }),
    ).toBe(false);
  });

  it("nobody but the owner account may touch user 1", () => {
    const ownerAsUser = { id: 1, role: STAFF_ROLES.USER };
    expect(targetRefusal(admin, ownerAsUser)).toBe(TARGET_REFUSAL.protected);
    expect(
      targetRefusal(superAdmin, { id: 1, role: STAFF_ROLES.SUPER_ADMIN }),
    ).toBeNull();
  });

  it("a caller may edit their own account but not run the destructive actions on it", () => {
    expect(canActOnTarget(admin, admin)).toBe(true);
    for (const action of SELF_BLOCKED_ACTIONS) {
      expect(targetRefusal(admin, admin, action)).toBe(TARGET_REFUSAL.self);
    }
    expect(canActOnTarget(admin, admin, "add_note")).toBe(true);
  });

  it("an unknown caller id is never treated as the target", () => {
    expect(canActOnTarget({ id: null, role: STAFF_ROLES.ADMIN }, admin)).toBe(
      false,
    );
  });

  it("the self-blocked list is the one the route enforces", () => {
    const route = readFileSync(join(REPO_ROOT, routeFile("admin")), "utf8");
    const start = route.indexOf("// Prevent self-modification");
    const block = route.slice(
      start,
      route.indexOf("].includes(action)", start),
    );
    const inRoute = [...block.matchAll(/"([a-z_]+)",/g)].map((m) => m[1]);
    expect([...inRoute].sort()).toEqual([...SELF_BLOCKED_ACTIONS].sort());
  });
});

/**
 * Who may edit or delete an admin note: its author, or an admin or
 * super_admin acting on someone else's account. The route's loadEditableNote
 * and the Users panel both ask this, so the panel never offers a control the
 * route refuses.
 */
describe("adminNoteRefusal", () => {
  const viewer = (id: number | null, role: string) => ({ id, role });

  it("always lets the author change their own note", () => {
    for (const role of ["support", "moderator", "admin", "super_admin"]) {
      expect(
        adminNoteRefusal({
          noteAdminId: 5,
          targetUserId: 9,
          viewer: viewer(5, role),
        }),
      ).toBeNull();
    }
    // Even on a note about their own account.
    expect(
      canEditAdminNote({
        noteAdminId: 5,
        targetUserId: 5,
        viewer: viewer(5, "moderator"),
      }),
    ).toBe(true);
  });

  it("lets an admin or super_admin change another author's note on someone else's account", () => {
    for (const role of ["admin", "super_admin"]) {
      expect(
        adminNoteRefusal({
          noteAdminId: 5,
          targetUserId: 9,
          viewer: viewer(2, role),
        }),
      ).toBeNull();
      // A note whose author's account was deleted.
      expect(
        adminNoteRefusal({
          noteAdminId: null,
          targetUserId: 9,
          viewer: viewer(2, role),
        }),
      ).toBeNull();
    }
  });

  it("refuses everyone else another author's note", () => {
    for (const role of ["support", "moderator"]) {
      expect(
        adminNoteRefusal({
          noteAdminId: 5,
          targetUserId: 9,
          viewer: viewer(2, role),
        }),
      ).toBe(NOTE_REFUSAL.notAuthor);
    }
  });

  it("refuses even an admin another author's note about their own account", () => {
    expect(
      adminNoteRefusal({
        noteAdminId: 5,
        targetUserId: 2,
        viewer: viewer(2, "super_admin"),
      }),
    ).toBe(NOTE_REFUSAL.self);
  });

  it("never reads a viewer that has not loaded as the author of a deleted author's note", () => {
    expect(
      canEditAdminNote({
        noteAdminId: null,
        targetUserId: 9,
        viewer: viewer(null, "moderator"),
      }),
    ).toBe(false);
  });
});
