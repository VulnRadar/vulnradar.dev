import { describe, expect, it } from "vitest";
import {
  PLAN_BUCKET_COLUMNS,
  PLAN_ID_COLUMNS,
  PLAN_ID_MAP,
  PLAN_ID_MIGRATION_STATEMENTS,
  remapPlanIdsInRow,
} from "@/lib/database/schema/plan-id-migration.mjs";
import {
  LEGACY_VALUE_MIGRATION_STATEMENTS,
  remapLegacyValuesInRow,
} from "@/lib/database/schema/legacy-value-migration.mjs";

/**
 * The row transform db:create applies before inserting into a 4.0 schema. It
 * is derived from the same data as the migration's SQL, so a 3.9 database
 * cloned for 4.0 gets the values migrating it in place would. The SQL itself
 * is proven against Postgres by tests/integration/plan-id-migration.test.ts
 * and legacy-value-migration.test.ts.
 */

describe("remapPlanIdsInRow", () => {
  it.each(PLAN_ID_COLUMNS.map(({ table, column }) => [table, column]))(
    "%s.%s moves every old id to the plan that replaced it",
    (table, column) => {
      for (const [from, to] of Object.entries(PLAN_ID_MAP)) {
        const row: Record<string, unknown> = { id: 1, [column]: from };
        expect(remapPlanIdsInRow(table, row)).toEqual([column]);
        expect(row[column]).toBe(to);
      }
    },
  );

  it("maps core and pro supporter to pro and elite to team", () => {
    expect(PLAN_ID_MAP).toEqual({
      core_supporter: "pro",
      pro_supporter: "pro",
      elite_supporter: "team",
    });
  });

  it("moves a staff account's plan and pre_staff_plan together", () => {
    const row = {
      id: 1,
      role: "super_admin",
      plan: "elite_supporter",
      pre_staff_plan: "pro_supporter",
    };
    expect(remapPlanIdsInRow("users", row)).toEqual(["plan", "pre_staff_plan"]);
    expect(row).toMatchObject({ plan: "team", pre_staff_plan: "pro" });
  });

  it("leaves a free row, a 4.0 id and a NULL alone", () => {
    const row = { id: 2, plan: "free", pre_staff_plan: null };
    expect(remapPlanIdsInRow("users", row)).toEqual([]);
    expect(row).toEqual({ id: 2, plan: "free", pre_staff_plan: null });
    const pro = { plan: "business" };
    expect(remapPlanIdsInRow("gifted_subscriptions", pro)).toEqual([]);
    expect(pro.plan).toBe("business");
  });

  it("does not touch a column called plan in a table that is not listed", () => {
    const row = { plan: "pro_supporter" };
    expect(remapPlanIdsInRow("scan_history", row)).toEqual([]);
    expect(row.plan).toBe("pro_supporter");
  });

  it("does not treat an inherited property name as a plan id", () => {
    const row = { plan: "toString" };
    expect(remapPlanIdsInRow("users", row)).toEqual([]);
    expect(row.plan).toBe("toString");
  });

  describe("mrr_snapshots.by_plan", () => {
    it("sums two old ids that now share a plan, from the text Postgres stored", () => {
      const row: Record<string, unknown> = {
        by_plan: JSON.stringify({
          core_supporter: { subscribers: 1, mrrCents: 500 },
          pro_supporter: { subscribers: 2, mrrCents: 2000 },
          elite_supporter: { subscribers: 1, mrrCents: 2000 },
          free: { subscribers: 0, mrrCents: 0 },
        }),
      };
      expect(remapPlanIdsInRow("mrr_snapshots", row)).toEqual(["by_plan"]);
      expect(JSON.parse(row.by_plan as string)).toEqual({
        pro: { subscribers: 3, mrrCents: 2500 },
        team: { subscribers: 1, mrrCents: 2000 },
        free: { subscribers: 0, mrrCents: 0 },
      });
    });

    it("merges into a 4.0 bucket already there and reads a missing count as 0", () => {
      const row: Record<string, unknown> = {
        by_plan: {
          pro: { subscribers: 4, mrrCents: 4000 },
          pro_supporter: { subscribers: 1 },
        },
      };
      remapPlanIdsInRow("mrr_snapshots", row);
      expect(JSON.parse(row.by_plan as string)).toEqual({
        pro: { subscribers: 5, mrrCents: 4000 },
      });
    });

    it("leaves a snapshot with no old id exactly as stored", () => {
      const stored = '{"pro": {"mrrCents": 900, "subscribers": 1}}';
      const row = { by_plan: stored };
      expect(remapPlanIdsInRow("mrr_snapshots", row)).toEqual([]);
      expect(row.by_plan).toBe(stored);
      const empty = { by_plan: null };
      expect(remapPlanIdsInRow("mrr_snapshots", empty)).toEqual([]);
    });
  });

  it("derives one SQL statement per listed column, in the order the migration runs them", () => {
    const targets = PLAN_ID_MIGRATION_STATEMENTS.map((sql) =>
      /^UPDATE (\w+)(?: s)? SET (\w+)/.exec(sql)?.slice(1),
    );
    expect(targets).toEqual(
      [...PLAN_ID_COLUMNS, ...PLAN_BUCKET_COLUMNS].map((c) => [
        c.table,
        c.column,
      ]),
    );
  });
});

describe("remapLegacyValuesInRow", () => {
  it("moves a 'failed' domain that was never verified to pending", () => {
    const row = { id: 1, status: "failed", verified_at: null };
    expect(remapLegacyValuesInRow("domains", row)).toEqual(["status"]);
    expect(row.status).toBe("pending");
  });

  it("moves a 'failed' domain that was verified before to reverify_failed", () => {
    const row = {
      id: 2,
      status: "failed",
      verified_at: new Date("2026-08-01T00:00:00Z"),
    };
    expect(remapLegacyValuesInRow("domains", row)).toEqual(["status"]);
    expect(row.status).toBe("reverify_failed");
  });

  it("leaves every other status, and other tables, alone", () => {
    for (const status of ["pending", "verified", "reverify_failed"]) {
      const row = { status, verified_at: null };
      expect(remapLegacyValuesInRow("domains", row)).toEqual([]);
      expect(row.status).toBe(status);
    }
    const scan = { status: "failed", verified_at: null };
    expect(remapLegacyValuesInRow("scan_history", scan)).toEqual([]);
    expect(scan.status).toBe("failed");
  });

  it("derives the SQL the migration runs from the same rule", () => {
    expect(LEGACY_VALUE_MIGRATION_STATEMENTS).toHaveLength(1);
    expect(LEGACY_VALUE_MIGRATION_STATEMENTS[0].replace(/\s+/g, " ")).toBe(
      "UPDATE domains SET status = CASE WHEN verified_at IS NULL THEN 'pending' ELSE 'reverify_failed' END WHERE status = 'failed'",
    );
  });
});
