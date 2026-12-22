/**
 * Tests for lib/billing/staff-plan.ts's syncPlanForRoleChange -- the real,
 * non-Stripe users.plan grant/revoke that now accompanies a staff role
 * transition (admin/moderator/support), distinct from (and layered on top
 * of) the dynamic-limits safety net in lib/rate-limiting/daily-limits.ts
 * and lib/billing/plan-limits.ts, which those files' own suites already
 * cover.
 *
 * Per this repo's mocking rule (mock at the network/DB boundary, not below
 * it — see tests/README.md), pool.query is mocked and the real
 * grant/revoke logic runs against it. STAFF_ROLES is imported for real
 * from lib/rate-limiting/daily-limits.ts (a plain array constant, nothing
 * to mock) so this suite can never silently drift from the actual staff
 * role set the route layer uses.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const {
  syncPlanForRoleChange,
  syncPreStaffPlanForManualPlanChange,
  reconcileStaffPlans,
  staffPlanFloor,
  STAFF_PLAN_FLOOR_ROLES,
} = await import("@/lib/billing/staff-plan");

beforeEach(() => {
  mockQuery.mockReset();
});

describe("syncPlanForRoleChange — no-ops when the staff/non-staff boundary is not crossed", () => {
  it("does nothing for a change between two non-staff-relevant states (user -> user)", async () => {
    await syncPlanForRoleChange(5, "user", "user");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does nothing for a change between two staff roles (admin -> moderator)", async () => {
    await syncPlanForRoleChange(5, "admin", "moderator");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does nothing for a change between two staff roles (moderator -> support)", async () => {
    await syncPlanForRoleChange(5, "moderator", "support");
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("syncPlanForRoleChange — promotion into staff (grant)", () => {
  it("bumps a free-plan user to pro and records the original plan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "free", pre_staff_plan: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "user", "admin");

    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(/UPDATE users SET plan = \$1, pre_staff_plan/);
    expect(updateParams).toEqual(["pro", "free", 5]);
  });

  it("leaves a business user's plan untouched -- Business is above the Pro floor", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "business", pre_staff_plan: null }],
    });

    await syncPlanForRoleChange(5, "user", "moderator");

    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("re-applies pro for an already-pro user (still eligible, still a grant)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "pro", pre_staff_plan: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "user", "support");

    const [, updateParams] = mockQuery.mock.calls[1];
    expect(updateParams).toEqual(["pro", "pro", 5]);
  });

  it("leaves a team user's plan untouched -- they keep what they have", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "team", pre_staff_plan: null }],
    });

    await syncPlanForRoleChange(5, "user", "admin");

    // Only the SELECT ran -- no UPDATE, since nothing above Pro gets touched.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("never overwrites an already-recorded pre_staff_plan on a repeated promote/demote cycle", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "pro", pre_staff_plan: "free" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "user", "admin");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    // Only plan is set -- pre_staff_plan is not part of this statement at all.
    expect(updateSql).not.toContain("pre_staff_plan");
    expect(updateParams).toEqual(["pro", 5]);
  });

  it("does nothing further when the target user row does not exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(999, "user", "admin");

    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe("syncPlanForRoleChange — demotion out of staff (revoke)", () => {
  it("instantly restores the original plan and clears pre_staff_plan when the subscription behind it is still live", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          plan: "pro",
          pre_staff_plan: "pro",
          stripe_subscription_id: "sub_core",
          subscription_status: "active",
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "admin", "user");

    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(
      /UPDATE users SET plan = \$1, pre_staff_plan = NULL/,
    );
    expect(updateParams).toEqual(["pro", 5]);
  });

  it("keeps a real purchase made while staff instead of reverting past it (upgraded to team)", async () => {
    // Granted pro, but then bought team for real
    // (e.g. via checkout) while still staff -- plan now ranks above the
    // grant itself, not just above pre_staff_plan.
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "team", pre_staff_plan: "free" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "admin", "user");

    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    // Only pre_staff_plan is cleared -- plan itself is untouched, still
    // team.
    expect(updateSql).toMatch(
      /UPDATE users SET pre_staff_plan = NULL, updated_at = NOW\(\) WHERE id = \$1/,
    );
    expect(updateSql).not.toMatch(/SET plan = /);
    expect(updateParams).toEqual([5]);
  });

  it("still restores pre_staff_plan when current plan exactly equals the granted floor (the ordinary case)", async () => {
    // pro (the grant) ranks above pre_staff_plan="free" -- this
    // must NOT be mistaken for an upgrade past the grant itself.
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "pro", pre_staff_plan: "free" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "support", "user");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(
      /UPDATE users SET plan = \$1, pre_staff_plan = NULL/,
    );
    expect(updateParams).toEqual(["free", 5]);
  });

  it("demotes to free when the subscription behind the saved plan was cancelled while they were staff", async () => {
    // Promoted while paying for Core, cancelled the subscription while staff
    // (the cancel landed them on the staff floor, so nothing looked wrong),
    // then demoted. pre_staff_plan still said pro and was restored,
    // so a former staff member kept a paid tier with nothing paying for it.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          plan: "pro",
          pre_staff_plan: "pro",
          stripe_subscription_id: null,
          subscription_status: "canceled",
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "admin", "user");

    const [selectSql] = mockQuery.mock.calls[0];
    expect(selectSql).toContain("stripe_subscription_id");
    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(
      /UPDATE users SET plan = \$1, pre_staff_plan = NULL/,
    );
    expect(updateParams).toEqual(["free", 5]);
  });

  it("demotes to free when the row still names a subscription that is no longer live", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          plan: "pro",
          pre_staff_plan: "pro",
          stripe_subscription_id: "sub_expired",
          subscription_status: "incomplete_expired",
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "moderator", "user");

    expect(mockQuery.mock.calls[1][1]).toEqual(["free", 5]);
  });

  it("writes free under an active gift too, so the saved plan cannot outlast the gift", async () => {
    // A gift is never written to users.plan: plan reads take the higher of
    // the column and the live gift. Writing pro here kept it on the
    // row after the gift expired, a paid tier with nothing paying for it.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          plan: "pro",
          pre_staff_plan: "pro",
          stripe_subscription_id: null,
          subscription_status: null,
          // What a query that also read the live gift would hand back.
          gift_plan: "pro",
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "admin", "user");

    expect(mockQuery.mock.calls[1][1]).toEqual(["free", 5]);
  });

  it("does nothing to plan when pre_staff_plan is NULL (was already team when promoted)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "team", pre_staff_plan: null }],
    });

    await syncPlanForRoleChange(5, "moderator", "user");

    // Only the SELECT ran -- no restore UPDATE, since nothing was ever granted.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the target user row does not exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(999, "support", "user");

    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe("syncPlanForRoleChange — super_admin grants business, not pro", () => {
  it("bumps a free-plan user straight to business on promotion to super_admin", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "free", pre_staff_plan: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "user", "super_admin");

    const [, updateParams] = mockQuery.mock.calls[1];
    expect(updateParams).toEqual(["business", "free", 5]);
  });

  it("keeps a business subscriber on business when promoted to super_admin, saving business to restore", async () => {
    // Business IS the super_admin grant, so like a Pro subscriber promoted
    // to admin it is recorded: a demotion restores it only while the
    // subscription behind it is live.
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "business", pre_staff_plan: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "user", "super_admin");

    const [, updateParams] = mockQuery.mock.calls[1];
    expect(updateParams).toEqual(["business", "business", 5]);
  });

  it("raises a team user promoted to super_admin to business and saves team as the plan to restore", async () => {
    // Team sits between Pro and Business, so it is eligible for the
    // super_admin grant even though it is above every other staff grant.
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "team", pre_staff_plan: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "user", "super_admin");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(
      /UPDATE users SET plan = \$1, pre_staff_plan = \$2/,
    );
    expect(updateParams).toEqual(["business", "team", 5]);
  });

  it("still leaves a team user untouched on promotion to admin, whose grant is pro", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "team", pre_staff_plan: null }],
    });

    await syncPlanForRoleChange(5, "user", "admin");

    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("restores the original plan on demotion from super_admin back to a regular user", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "business", pre_staff_plan: "free" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "super_admin", "user");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(
      /UPDATE users SET plan = \$1, pre_staff_plan = NULL/,
    );
    expect(updateParams).toEqual(["free", 5]);
  });

  it("compares against business (super_admin's own grant), not pro, when deciding whether a demotion outranks the grant", async () => {
    // current plan (business) exactly equals super_admin's granted
    // tier -- NOT above it -- so this must take the ordinary restore path.
    // Using the wrong (pro) baseline here would incorrectly
    // treat this as "a real purchase past the grant" and skip the restore.
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "business", pre_staff_plan: "free" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "super_admin", "user");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(
      /UPDATE users SET plan = \$1, pre_staff_plan = NULL/,
    );
    expect(updateParams).toEqual(["free", 5]);
  });

  it("steps a user UP from pro to business when admin is promoted to super_admin (staff-to-staff tier change)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "pro", pre_staff_plan: "free" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "admin", "super_admin");

    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    // Re-grant path: pre_staff_plan (the true original) is left alone,
    // only plan itself steps up to the new tier.
    expect(updateSql).not.toContain("pre_staff_plan");
    expect(updateParams).toEqual(["business", 5]);
  });

  it("steps a user DOWN from business to pro when super_admin is demoted to admin (still staff)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ plan: "business", pre_staff_plan: "free" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPlanForRoleChange(5, "super_admin", "admin");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).not.toContain("pre_staff_plan");
    expect(updateParams).toEqual(["pro", 5]);
  });
});

describe("syncPreStaffPlanForManualPlanChange — admin's manual update_plan action on a staff target", () => {
  it("does nothing for a non-staff target", async () => {
    await syncPreStaffPlanForManualPlanChange(5, "user", "team");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does nothing when pre_staff_plan is NULL (nothing was ever granted)", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ pre_staff_plan: null }] });

    await syncPreStaffPlanForManualPlanChange(5, "admin", "free");

    expect(mockQuery).toHaveBeenCalledTimes(1); // only the SELECT
  });

  it("clears pre_staff_plan when the admin bumps a staff member above the grant, instead of leaving the real original plan to be permanently discarded later", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ pre_staff_plan: "free" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPreStaffPlanForManualPlanChange(5, "admin", "team");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(/UPDATE users SET pre_staff_plan = NULL/);
    expect(updateParams).toEqual([5]);
  });

  it("updates pre_staff_plan to the admin's new choice when it's at/below the grant, instead of leaving the old value to silently overwrite the correction later", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ pre_staff_plan: "pro" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPreStaffPlanForManualPlanChange(5, "moderator", "free");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(/UPDATE users SET pre_staff_plan = \$1/);
    expect(updateParams).toEqual(["free", 5]);
  });

  it("treats a bump to exactly pro (the grant itself) as at-or-below, not above", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ pre_staff_plan: "free" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await syncPreStaffPlanForManualPlanChange(5, "support", "pro");

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(/UPDATE users SET pre_staff_plan = \$1/);
    expect(updateParams).toEqual(["pro", 5]);
  });
});

describe("reconcileStaffPlans — self-heals a staff role set directly via SQL", () => {
  const STAFF_AND_SUPER = [
    "admin",
    "moderator",
    "support",
    "billing",
    "security_analyst",
    "content_manager",
    "ops",
    "super_admin",
  ];
  let logSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    logSpy.mockRestore();
  });

  it("grants business to a super_admin row that was never grant-managed, saving the prior plan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 5, role: "super_admin", plan: "free", pre_staff_plan: null },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const count = await reconcileStaffPlans("VulnRadar");

    expect(count).toBe(1);
    const [selectSql, selectParams] = mockQuery.mock.calls[0];
    expect(selectSql).toMatch(/WHERE role = ANY\(\$1::text\[\]\)/);
    expect(selectParams).toEqual([STAFF_AND_SUPER]);
    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toMatch(
      /SET plan = \$1, pre_staff_plan = COALESCE\(pre_staff_plan, \$2\)/,
    );
    expect(updateParams).toEqual([
      "business",
      "free",
      5,
      "super_admin",
      "free",
      null,
    ]);
  });

  it("raises a grant-managed super_admin left on team (the 4.0 Elite mapping) to business, leaving pre_staff_plan alone", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 1, role: "super_admin", plan: "team", pre_staff_plan: "team" },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const count = await reconcileStaffPlans("VulnRadar");

    expect(count).toBe(1);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    // COALESCE keeps the saved original; the guard matches the row as read.
    expect(updateSql).toMatch(/COALESCE\(pre_staff_plan, \$2\)/);
    expect(updateSql).toMatch(/AND plan IS NOT DISTINCT FROM \$5/);
    expect(updateSql).toMatch(/AND pre_staff_plan IS NOT DISTINCT FROM \$6/);
    expect(updateParams).toEqual([
      "business",
      "team",
      1,
      "super_admin",
      "team",
      "team",
    ]);
  });

  it("logs one line per account it changes: id, role, old and new plan, nothing else", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 1, role: "super_admin", plan: "team", pre_staff_plan: "team" },
        { id: 7, role: "admin", plan: "free", pre_staff_plan: null },
        { id: 8, role: "admin", plan: "team", pre_staff_plan: null },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    await reconcileStaffPlans("VulnRadar");

    expect(logSpy.mock.calls).toEqual([
      ["[VulnRadar] Staff plan floor: user 1 (super_admin) team -> business"],
      ["[VulnRadar] Staff plan floor: user 7 (admin) free -> pro"],
    ]);
  });

  it("does not count or log a row the guarded UPDATE no longer matched (changed in between)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 1, role: "super_admin", plan: "team", pre_staff_plan: "team" },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const count = await reconcileStaffPlans("VulnRadar");

    expect(count).toBe(0);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it("skips a row whose plan is already above its grant (a real purchase, nothing to grant)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 5, role: "admin", plan: "team", pre_staff_plan: null },
        { id: 6, role: "admin", plan: "business", pre_staff_plan: null },
      ],
    });

    const count = await reconcileStaffPlans("VulnRadar");

    expect(count).toBe(0);
    expect(mockQuery).toHaveBeenCalledTimes(1); // only the SELECT
  });

  it("never lowers a plan: staff at or above their grant, grant-managed or not, are left alone", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 1,
          role: "super_admin",
          plan: "business",
          pre_staff_plan: "team",
        },
        { id: 2, role: "admin", plan: "business", pre_staff_plan: "free" },
        { id: 3, role: "admin", plan: "team", pre_staff_plan: "free" },
        { id: 4, role: "moderator", plan: "pro", pre_staff_plan: "free" },
        { id: 5, role: "ops", plan: "team", pre_staff_plan: null },
      ],
    });

    const count = await reconcileStaffPlans("VulnRadar");

    expect(count).toBe(0);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it("reconciles multiple rows independently and returns the total count", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { id: 5, role: "admin", plan: "free", pre_staff_plan: null },
        { id: 6, role: "moderator", plan: "pro", pre_staff_plan: null },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const count = await reconcileStaffPlans("VulnRadar");

    expect(count).toBe(2);
  });

  it("returns 0 and issues only the SELECT when nothing needs reconciling", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const count = await reconcileStaffPlans("VulnRadar");

    expect(count).toBe(0);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe("staffPlanFloor", () => {
  it("gives every plain staff role the pro floor", () => {
    expect(STAFF_PLAN_FLOOR_ROLES.length).toBeGreaterThan(0);
    for (const role of STAFF_PLAN_FLOOR_ROLES) {
      expect(staffPlanFloor(role)).toBe("pro");
    }
  });

  it("gives super_admin the top plan, above the rest of staff", () => {
    expect(staffPlanFloor("super_admin")).toBe("business");
  });

  it.each([["user"], [null], [undefined], ["no_such_role"]])(
    "gives %s no floor",
    (role) => {
      expect(staffPlanFloor(role)).toBe("free");
    },
  );
});
