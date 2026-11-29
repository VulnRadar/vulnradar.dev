import { describe, it, expect, vi } from "vitest";
import {
  parseArgs,
  reversalStatement,
  runPrivatizeExtensionScans,
  targetPredicate,
} from "../../../scripts/maintenance/privatize-extension-scans.mjs";

/**
 * The one-time cleanup for API-key scans published before the fix. Tested
 * against a fake pg pool, so this proves which statements run (and that a dry
 * run writes nothing), not what the SQL does: the integration tier runs it
 * against a real schema in tests/integration/privatize-extension-scans.test.ts.
 */

const BEFORE = new Date("2026-11-29T00:00:00.000Z");

function buildPool(counts = { scans: 3, accounts: 2, host_pages: 1 }) {
  const clientQuery = vi.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.startsWith("UPDATE")) {
      return { rows: [{ id: 11 }, { id: 12 }, { id: 13 }], rowCount: 3 };
    }
    if (sql.startsWith("DELETE")) return { rows: [], rowCount: 1 };
    return { rows: [] };
  });
  const release = vi.fn();
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("COUNT(*)")) return { rows: [counts] };
    if (sql.includes("ORDER BY sh.scanned_at DESC")) {
      return {
        rows: [
          {
            id: 11,
            user_id: 4,
            url: "https://example.com/",
            scanned_at: "2026-11-20T10:00:00.000Z",
          },
        ],
      };
    }
    throw new Error(`Unexpected query: ${sql}`);
  });
  const connect = vi.fn(async () => ({ query: clientQuery, release }));
  return { query, connect, clientQuery, release };
}

describe("privatize-extension-scans", () => {
  it("targets only public API-key scans made before the cutoff", () => {
    const { where, params } = targetPredicate({ before: BEFORE });
    expect(where).toContain("sh.is_public = true");
    expect(where).toContain("sh.source = 'api'");
    expect(where).toContain("sh.scanned_at < $1");
    expect(params).toEqual([BEFORE.toISOString()]);
  });

  it("narrows to the named accounts when --user is given", () => {
    const { where, params } = targetPredicate({
      before: BEFORE,
      userIds: [4, 9],
    });
    expect(where).toContain("sh.user_id = ANY($2::int[])");
    expect(params).toEqual([BEFORE.toISOString(), [4, 9]]);
  });

  it("dry run counts and lists, and writes nothing", async () => {
    const pool = buildPool();

    const result = await runPrivatizeExtensionScans(pool, { before: BEFORE });

    expect(result).toMatchObject({
      dryRun: true,
      scans: 3,
      accounts: 2,
      hostPages: 1,
      updated: 0,
      hostPagesCleared: 0,
    });
    expect(result.sample).toHaveLength(1);
    expect(pool.connect).not.toHaveBeenCalled();
    for (const [sql] of pool.query.mock.calls) {
      expect(String(sql).trim()).toMatch(/^SELECT/);
    }
  });

  it("applies in one transaction: makes the scans private, clears their host pages by id, saves the ids, then commits", async () => {
    const pool = buildPool();
    const saveIds = vi.fn(async (path: string) => `/abs/${path}`);

    const result = await runPrivatizeExtensionScans(pool, {
      apply: true,
      before: BEFORE,
      out: "ids.json",
      saveIds,
    });

    const statements = pool.clientQuery.mock.calls.map(
      ([sql]) => String(sql).trim().split(/\s+/)[0],
    );
    expect(statements).toEqual(["BEGIN", "UPDATE", "DELETE", "COMMIT"]);
    const [updateSql] = pool.clientQuery.mock.calls[1];
    expect(String(updateSql)).toContain("SET is_public = false");
    expect(String(updateSql)).toContain("RETURNING sh.id");
    const [deleteSql, deleteParams] = pool.clientQuery.mock.calls[2];
    expect(String(deleteSql)).toContain("source_scan_id = ANY($1::int[])");
    expect(deleteParams).toEqual([[11, 12, 13]]);
    expect(saveIds).toHaveBeenCalledWith("ids.json", {
      before: BEFORE.toISOString(),
      userIds: null,
      ids: [11, 12, 13],
    });
    // The id list is on disk before the transaction commits.
    expect(saveIds.mock.invocationCallOrder[0]).toBeLessThan(
      pool.clientQuery.mock.invocationCallOrder[3],
    );
    expect(result).toMatchObject({
      dryRun: false,
      updated: 3,
      hostPagesCleared: 1,
      ids: [11, 12, 13],
      idsFile: "/abs/ids.json",
      reversal: reversalStatement([11, 12, 13]),
    });
    expect(pool.release).toHaveBeenCalledTimes(1);
  });

  it("rolls back when the id list cannot be saved", async () => {
    const pool = buildPool();

    await expect(
      runPrivatizeExtensionScans(pool, {
        apply: true,
        before: BEFORE,
        saveIds: async () => {
          throw new Error("disk full");
        },
      }),
    ).rejects.toThrow("disk full");

    const statements = pool.clientQuery.mock.calls.map(
      ([sql]) => String(sql).trim().split(/\s+/)[0],
    );
    expect(statements).toEqual(["BEGIN", "UPDATE", "DELETE", "ROLLBACK"]);
    expect(pool.release).toHaveBeenCalledTimes(1);
  });

  it("prints a reversal that restores exactly the changed ids", () => {
    expect(reversalStatement([11, 12])).toBe(
      "UPDATE scan_history SET is_public = true WHERE id = ANY(ARRAY[11,12]::int[]);",
    );
  });

  it("does not open a transaction when nothing matches", async () => {
    const pool = buildPool({ scans: 0, accounts: 0, host_pages: 0 });

    await runPrivatizeExtensionScans(pool, { apply: true, before: BEFORE });

    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("is a dry run unless --apply is passed", () => {
    const now = new Date("2026-11-28T12:00:00.000Z");
    expect(parseArgs([], now)).toEqual({
      apply: false,
      before: now,
      userIds: null,
      out: "privatize-extension-scans-2026-11-28T12-00-00-000Z.json",
    });
    expect(
      parseArgs(
        [
          "--apply",
          "--before=2026-11-29T00:00:00Z",
          "--user=4,9",
          "--out=ids.json",
        ],
        now,
      ),
    ).toEqual({
      apply: true,
      before: BEFORE,
      userIds: [4, 9],
      out: "ids.json",
    });
  });

  it("refuses --apply without an explicit --before", () => {
    expect(() => parseArgs(["--apply"])).toThrow(/--before/);
    expect(() => parseArgs(["--apply", "--user=4"])).toThrow(/--before/);
  });

  it("refuses a cutoff or account list it cannot read", () => {
    expect(() => parseArgs(["--before=yesterday"])).toThrow(/--before/);
    expect(() => parseArgs(["--before="])).toThrow(/--before/);
    expect(() => parseArgs(["--user=alice"])).toThrow(/--user/);
  });
});
