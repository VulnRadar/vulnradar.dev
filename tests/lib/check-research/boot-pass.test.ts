import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CveIndex } from "@/lib/scanner/builtin-cve-index";
import type { BootPassOptions } from "@/lib/check-research/boot-pass";

const audit = vi.hoisted(() => ({ recordAuditEvent: vi.fn(async () => {}) }));
vi.mock("@/lib/audit/record", () => audit);
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const defs = vi.hoisted(() => ({
  version: 1,
  parse: null as null | ((row: unknown) => unknown),
}));
vi.mock("@/lib/check-research/definition", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/lib/check-research/definition")>();
  return {
    ...real,
    get DEFINITION_VERSION() {
      return defs.version;
    },
    parseStored: (row: Parameters<typeof real.parseStored>[0]) =>
      defs.parse ? defs.parse(row) : real.parseStored(row),
  };
});

const { runInstanceCheckBootPass } =
  await import("@/lib/check-research/boot-pass");

const V1 = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/check-research/definition-v1.json"),
    "utf8",
  ),
);

type Query = { sql: string; params: unknown[] };

function fakeDb(rows: Record<string, unknown>[], locked = true) {
  const queries: Query[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (/pg_try_advisory_lock/.test(sql)) return { rows: [{ locked }] };
      if (/FROM instance_checks\s+WHERE status IN/.test(sql)) return { rows };
      if (/WITH cur AS/.test(sql)) {
        return { rows: [{ before: { id: 1 }, after: { id: 1 } }] };
      }
      return { rows: [], rowCount: 1 };
    }),
    release: vi.fn(),
  };
  return {
    db: {
      connect: vi.fn(async () => client),
    } as unknown as BootPassOptions["db"],
    client,
    queries,
    ran: (pattern: RegExp) => queries.filter((q) => pattern.test(q.sql)),
  };
}

function storedRow(patch: Record<string, unknown> = {}) {
  return {
    id: "1",
    check_id: V1.check_id,
    status: "enabled",
    cve_ids: ["CVE-2021-23017"],
    definition: V1.definition,
    definition_version: 1,
    definition_hash: "h",
    notice: null,
    ...patch,
  };
}

const indexOf =
  (
    entries: [
      string,
      CveIndex extends ReadonlyMap<string, infer V> ? V : never,
    ][],
  ) =>
  (): CveIndex =>
    new Map(entries);

const covering = indexOf([
  ["CVE-2021-23017", [{ checkId: "nginx-cve-2021-23017" }]],
]);
const empty = indexOf([]);

beforeEach(() => {
  defs.version = 1;
  defs.parse = null;
  audit.recordAuditEvent.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runInstanceCheckBootPass", () => {
  it("does nothing while another process holds the lock, and still releases its connection", async () => {
    const f = fakeDb([storedRow()], false);
    const counts = await runInstanceCheckBootPass({
      db: f.db,
      index: covering,
    });
    expect(counts.superseded).toBe(0);
    expect(f.ran(/FROM instance_checks/)).toHaveLength(0);
    expect(f.client.release).toHaveBeenCalledWith(true);
  });

  it("turns off a live copy a built-in now ships, with the notice and a platform audit row in the same transaction", async () => {
    const f = fakeDb([storedRow()]);
    const counts = await runInstanceCheckBootPass({
      db: f.db,
      index: covering,
      appVersion: "4.1.0",
    });

    expect(counts.superseded).toBe(1);
    const [move] = f.ran(/WITH cur AS/);
    expect(move.params.slice(0, 3)).toEqual([1, "enabled", "superseded"]);
    expect(move.params[5]).toBe(
      "VulnRadar 4.1.0 ships nginx-cve-2021-23017 for CVE-2021-23017; this copy was turned off so scans do not report it twice",
    );
    expect(move.params.slice(6)).toEqual(["nginx-cve-2021-23017", "4.1.0"]);

    const order = f.queries.map((q) => q.sql);
    expect(order.indexOf("BEGIN")).toBeLessThan(order.indexOf(move.sql));
    expect(order.indexOf("COMMIT")).toBeGreaterThan(order.indexOf(move.sql));

    expect(audit.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "check_research.superseded",
        actor: "system",
        metadata: expect.objectContaining({
          checkId: V1.check_id,
          cveIds: ["CVE-2021-23017"],
          builtInId: "nginx-cve-2021-23017",
          appVersion: "4.1.0",
        }),
      }),
      { client: f.client },
    );
  });

  it("leaves a draft alone: only approved, enabled and disabled copies are superseded", async () => {
    const f = fakeDb([storedRow({ status: "draft" })]);
    const counts = await runInstanceCheckBootPass({
      db: f.db,
      index: covering,
    });
    expect(counts.superseded).toBe(0);
    expect(f.ran(/WITH cur AS/)).toHaveLength(0);
  });

  it("writes only a notice for a built-in on the same product with an overlapping range and another CVE", async () => {
    const f = fakeDb([storedRow()]);
    const counts = await runInstanceCheckBootPass({
      db: f.db,
      appVersion: "4.1.0",
      index: indexOf([
        [
          "CVE-2020-9999",
          [
            {
              checkId: "nginx-other",
              product: "nginx",
              ranges: [{ introduced: "1.0.0", fixed: "1.19.0" }],
            },
          ],
        ],
      ]),
    });
    expect(counts).toMatchObject({ overlap: 1, superseded: 0 });
    expect(f.ran(/WITH cur AS/)).toHaveLength(0);
    const [notice] = f.ran(/SET notice = \$2/);
    expect(notice.params[1]).toMatch(
      /nginx-other.*different CVE.*both stay on/,
    );
    expect(audit.recordAuditEvent).not.toHaveBeenCalled();
  });

  it("leaves a row from a newer release untouched", async () => {
    const f = fakeDb([storedRow({ definition_version: 2 })]);
    const counts = await runInstanceCheckBootPass({
      db: f.db,
      index: covering,
    });
    expect(counts).toEqual({
      upgraded: 0,
      needsReview: 0,
      superseded: 0,
      overlap: 0,
    });
    expect(f.ran(/UPDATE/)).toHaveLength(0);
  });

  it("upgrades an older row in place, carrying a matching gate to the new hash", async () => {
    defs.version = 2;
    defs.parse = () => ({
      ok: true,
      definition: V1.definition,
      upgraded: true,
    });
    const f = fakeDb([storedRow()]);
    const counts = await runInstanceCheckBootPass({ db: f.db, index: empty });
    expect(counts.upgraded).toBe(1);
    const [update] = f.ran(/SET definition = \$2, definition_version = \$3/);
    expect(update.sql).toMatch(
      /gate_hash = CASE WHEN gate_hash = definition_hash THEN \$4/,
    );
    expect(update.params[2]).toBe(2);
    expect(update.params[4]).toBe(1);
  });

  it("turns off a row the upgrader refuses as needs_review, with the reason and a platform audit row", async () => {
    defs.version = 2;
    defs.parse = () => ({ ok: false, reason: "ranges moved to affected" });
    const f = fakeDb([storedRow()]);
    const counts = await runInstanceCheckBootPass({
      db: f.db,
      index: covering,
      appVersion: "4.1.0",
    });
    expect(counts).toMatchObject({ needsReview: 1, superseded: 0 });
    const [move] = f.ran(/WITH cur AS/);
    expect(move.params.slice(0, 3)).toEqual([1, "enabled", "needs_review"]);
    expect(move.params[5]).toBe(
      "Turned off for review: ranges moved to affected",
    );
    expect(audit.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "check_research.needs_review",
        metadata: expect.objectContaining({
          checkId: V1.check_id,
          reason: "ranges moved to affected",
        }),
      }),
      { client: f.client },
    );
  });

  it("turns off a current-version row this release's schema refuses, instead of letting it stop firing unseen", async () => {
    const f = fakeDb([
      storedRow({ definition: { ...V1.definition, pattern: "x" } }),
    ]);
    const counts = await runInstanceCheckBootPass({
      db: f.db,
      index: covering,
    });
    expect(counts).toMatchObject({ needsReview: 1, upgraded: 0 });
    const [move] = f.ran(/WITH cur AS/);
    expect(move.params.slice(0, 3)).toEqual([1, "enabled", "needs_review"]);
    expect(f.ran(/SET definition = \$2/)).toHaveLength(0);
  });

  it("leaves a current-version row that parses as it is", async () => {
    const f = fakeDb([storedRow()]);
    const counts = await runInstanceCheckBootPass({ db: f.db, index: empty });
    expect(counts).toEqual({
      upgraded: 0,
      needsReview: 0,
      superseded: 0,
      overlap: 0,
    });
    expect(f.ran(/UPDATE/)).toHaveLength(0);
  });

  it("never throws: a failed connection is a logged no-op", async () => {
    const db = {
      connect: vi.fn(async () => Promise.reject(new Error("down"))),
    };
    await expect(
      runInstanceCheckBootPass({ db, index: covering }),
    ).resolves.toMatchObject({ superseded: 0 });
  });
});
