import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";

/**
 * The audit writer, at the pool boundary. What it promises: it never throws
 * into the route or worker that called it, a staff row is one awaited INSERT
 * whose first five parameters are the ones every version wrote, system rows
 * are batched, and a database that cannot hold a row gets the form it can
 * take or nothing, never an error.
 */
type Row = Record<string, unknown>;
interface Query {
  sql: string;
  params: unknown[];
}

const h = vi.hoisted(() => ({
  queries: [] as { sql: string; params: unknown[] }[],
  impl: null as
    null | ((sql: string, params: unknown[]) => Promise<{ rows: Row[] }>),
  serverless: false,
}));

vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      h.queries.push({ sql, params });
      return h.impl!(sql, params);
    }),
  },
}));
vi.mock("@/lib/admin/worker-registry", () => ({
  hostRunsWorkers: () => !h.serverless,
}));

const {
  _resetAuditWriterForTests,
  emitAuditEvent,
  flushAuditEvents,
  getAuditWriterStats,
  recordAuditEvent,
} = await import("@/lib/audit/record");
const { _resetAuditQueueForTests, QUEUE_MAX } =
  await import("@/lib/audit/queue");
const { runWithRequestId } = await import("@/lib/database/request-context");

const NEW_SCHEMA = [
  { column_name: "admin_id", is_nullable: "YES" },
  { column_name: "actor_kind", is_nullable: "NO" },
  { column_name: "metadata", is_nullable: "YES" },
];
const TODAY_SCHEMA = [
  { column_name: "admin_id", is_nullable: "NO" },
  { column_name: "actor_kind", is_nullable: "NO" },
  { column_name: "metadata", is_nullable: "YES" },
];
const OLD_SCHEMA = [{ column_name: "admin_id", is_nullable: "NO" }];

let schema: Row[];
let insertImpl: (sql: string, params: unknown[]) => Promise<{ rows: Row[] }>;

const inserts = (): Query[] =>
  h.queries.filter((q) => q.sql.startsWith("INSERT INTO admin_audit_log"));
const rowsIn = (q: Query) => (q.sql.match(/\(\$/g) ?? []).length;

beforeEach(() => {
  h.queries.length = 0;
  h.serverless = false;
  schema = NEW_SCHEMA;
  insertImpl = async () => ({ rows: [] });
  h.impl = async (sql, params) =>
    sql.includes("information_schema.columns")
      ? { rows: schema }
      : insertImpl(sql, params);
  _resetAuditWriterForTests();
  _resetAuditQueueForTests();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("recordAuditEvent: a row with an acting account", () => {
  it("is one awaited INSERT, the five legacy columns first", async () => {
    await recordAuditEvent({
      event: "make_admin",
      adminId: 1,
      targetUserId: 2,
      details: "Granted admin to john@example.com",
      ip: "203.0.113.9",
    });
    const [insert] = inserts();
    expect(inserts()).toHaveLength(1);
    expect(insert.sql).toContain(
      "(admin_id, target_user_id, action, details, ip_address, actor_kind, subsystem, severity, actor_label, target_type, target_ref, request_id, metadata)",
    );
    expect(insert.params.slice(0, 5)).toEqual([
      1,
      2,
      "make_admin",
      "Granted admin to j**n@example.com",
      "203.0.113.9",
    ]);
    expect(insert.params.slice(5)).toEqual([
      "staff",
      "roles",
      "info",
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("files a user's own team action as the user's", async () => {
    await recordAuditEvent({ event: "team.renamed", adminId: 5 });
    expect(inserts()[0].params[5]).toBe("user");
  });

  it("captures the request id at call time", async () => {
    await runWithRequestId("req-123", () =>
      recordAuditEvent({ event: "export_data", adminId: 1 }),
    );
    expect(inserts()[0].params[11]).toBe("req-123");
  });

  it("never throws when the database refuses, and logs once a minute", async () => {
    insertImpl = async () => {
      throw new Error("connection terminated");
    };
    await expect(
      recordAuditEvent({ event: "export_data", adminId: 1 }),
    ).resolves.toBeUndefined();
    await recordAuditEvent({ event: "export_data", adminId: 1 });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(getAuditWriterStats()).toMatchObject({
      failed: 2,
      lastError: "connection terminated",
    });
  });

  it("never throws when the column probe itself fails, and writes the old form", async () => {
    h.impl = async (sql) => {
      if (sql.includes("information_schema")) throw new Error("down");
      return { rows: [] };
    };
    await recordAuditEvent({ event: "export_data", adminId: 1 });
    expect(inserts()[0].params).toHaveLength(5);
  });

  it("keeps the row when its target account is gone, as a reference", async () => {
    insertImpl = async (_sql, params) => {
      if (params[1] !== null) {
        throw Object.assign(new Error("fk"), {
          code: "23503",
          constraint: "fk_admin_audit_target_user",
        });
      }
      return { rows: [] };
    };
    await recordAuditEvent({
      event: "disable_user",
      adminId: 1,
      targetUserId: 77,
    });
    const [first, retry] = inserts();
    expect(first.params[1]).toBe(77);
    expect(retry.params[1]).toBeNull();
    expect(retry.params[9]).toBe("user");
    expect(retry.params[10]).toBe("user:77");
    expect(getAuditWriterStats().failed).toBe(0);
  });
});

describe("recordAuditEvent inside a caller's transaction", () => {
  function fakeClient(fail: boolean) {
    const calls: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        calls.push(sql.split(" (")[0]);
        if (fail && sql.startsWith("INSERT")) throw new Error("boom");
        return { rows: [] };
      }),
    };
    return { calls, client: client as unknown as PoolClient };
  }

  it("wraps the INSERT in a savepoint", async () => {
    const { calls, client } = fakeClient(false);
    await recordAuditEvent({ event: "export_data", adminId: 1 }, { client });
    expect(calls).toEqual([
      "SAVEPOINT audit_event",
      "INSERT INTO admin_audit_log",
      "RELEASE SAVEPOINT audit_event",
    ]);
  });

  it("rolls back to the savepoint on error, leaving the transaction usable", async () => {
    const { calls, client } = fakeClient(true);
    await expect(
      recordAuditEvent({ event: "export_data", adminId: 1 }, { client }),
    ).resolves.toBeUndefined();
    expect(calls).toEqual([
      "SAVEPOINT audit_event",
      "INSERT INTO admin_audit_log",
      "ROLLBACK TO SAVEPOINT audit_event",
    ]);
  });
});

describe("a database without the event columns", () => {
  it("gets the five-column INSERT for a staff row and nothing for a system row", async () => {
    schema = OLD_SCHEMA;
    await recordAuditEvent({
      event: "export_data",
      adminId: 1,
      ip: "10.0.0.1",
    });
    emitAuditEvent({ event: "backup.failed", metadata: { jobId: "j1" } });
    await flushAuditEvents();
    expect(inserts()).toHaveLength(1);
    expect(inserts()[0].sql).toBe(
      "INSERT INTO admin_audit_log (admin_id, target_user_id, action, details, ip_address) VALUES ($1, $2, $3, $4, $5)",
    );
    expect(getAuditWriterStats().skipped).toBe(1);
  });

  it("skips system rows while admin_id is still NOT NULL", async () => {
    schema = TODAY_SCHEMA;
    emitAuditEvent({ event: "backup.failed", metadata: { jobId: "j1" } });
    await flushAuditEvents();
    expect(inserts()).toHaveLength(0);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
});

describe("emitAuditEvent and the queue", () => {
  it("writes three events from one tick as one statement", async () => {
    vi.useFakeTimers();
    for (const jobId of ["a", "b", "c"]) {
      emitAuditEvent({ event: "backup.completed", metadata: { jobId } });
    }
    expect(inserts()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    await flushAuditEvents();
    expect(inserts()).toHaveLength(1);
    expect(rowsIn(inserts()[0])).toBe(3);
  });

  it("chunks a burst into statements of at most 100 rows", async () => {
    for (let i = 0; i < 250; i++) {
      emitAuditEvent({ event: "backup.failed", metadata: { jobId: `j${i}` } });
    }
    await flushAuditEvents();
    expect(inserts().map(rowsIn)).toEqual([100, 100, 50]);
  });

  it("builds a platform row from the registry", async () => {
    emitAuditEvent({
      event: "backup.failed",
      actorLabel: "worker.backup",
      targetRef: "job-9",
      metadata: { jobId: "job-9", trigger: "schedule", error: "disk full" },
    });
    await flushAuditEvents();
    const params = inserts()[0].params;
    expect(params.slice(0, 5)).toEqual([
      null,
      null,
      "backup.failed",
      "Backup job-9 failed",
      null,
    ]);
    expect(params.slice(5, 11)).toEqual([
      "system",
      "backups",
      "critical",
      "worker.backup",
      "job",
      "job-9",
    ]);
    expect(JSON.parse(params[12] as string)).toEqual({
      jobId: "job-9",
      trigger: "schedule",
      error: "disk full",
    });
  });

  it("drops the oldest info row on overflow, keeps critical ones, then says so", async () => {
    vi.useFakeTimers();
    // Info rows are capped per minute well below the queue size, so fill it
    // with warnings first and add the info row early.
    emitAuditEvent({
      event: "backup.completed",
      metadata: { jobId: "oldest-info" },
    });
    emitAuditEvent({ event: "backup.failed", metadata: { jobId: "keep" } });
    for (let i = 0; i < QUEUE_MAX - 2; i++) {
      emitAuditEvent({
        event: "worker.failing",
        metadata: { worker: `w${i}` },
      });
    }
    emitAuditEvent({ event: "backup.failed", metadata: { jobId: "late" } });
    await flushAuditEvents();
    const written = inserts().flatMap((q) =>
      q.params.filter((p) => typeof p === "string" && p.startsWith("{")),
    );
    const all = written.join("\n");
    expect(all).not.toContain("oldest-info");
    expect(all).toContain('"keep"');
    expect(all).toContain('"late"');
    const dropped = inserts().find((q) => q.params.includes("audit.dropped"));
    expect(dropped).toBeDefined();
    expect(JSON.parse(dropped!.params[12] as string)).toEqual({
      count: 1,
      reason: "queue_full",
    });
  });

  it("writes inline where a timer cannot be trusted", async () => {
    h.serverless = true;
    emitAuditEvent({ event: "backup.failed", metadata: { jobId: "x" } });
    await flushAuditEvents();
    expect(inserts()).toHaveLength(1);
    expect(getAuditWriterStats().queued).toBe(0);
  });

  it("stops waiting at the deadline when the database hangs", async () => {
    insertImpl = () => new Promise(() => {});
    emitAuditEvent({ event: "backup.failed", metadata: { jobId: "x" } });
    const started = Date.now();
    await flushAuditEvents(50);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("awaits the queue on flush", async () => {
    emitAuditEvent({ event: "backup.failed", metadata: { jobId: "x" } });
    expect(getAuditWriterStats().queued).toBe(1);
    await flushAuditEvents(2000);
    expect(getAuditWriterStats().queued).toBe(0);
    expect(inserts()).toHaveLength(1);
  });
});

describe("dedupe", () => {
  it("passes the first, holds the rest, and the next one after the window says how many", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    for (let i = 0; i < 4; i++) {
      emitAuditEvent({
        event: "ai.provider_failed",
        metadata: { feature: "chat", kind: "timeout" },
      });
    }
    // A different key is its own window.
    emitAuditEvent({
      event: "ai.provider_failed",
      metadata: { feature: "triage", kind: "timeout" },
    });
    await vi.advanceTimersByTimeAsync(1000);
    await flushAuditEvents();
    expect(rowsIn(inserts()[0])).toBe(2);

    vi.setSystemTime(new Date("2026-12-01T00:16:00Z"));
    emitAuditEvent({
      event: "ai.provider_failed",
      metadata: { feature: "chat", kind: "timeout" },
    });
    await vi.advanceTimersByTimeAsync(1000);
    await flushAuditEvents();
    const last = inserts().at(-1)!;
    expect(JSON.parse(last.params[12] as string)).toMatchObject({
      feature: "chat",
      suppressed: 3,
    });
  });
});

describe("caller bugs", () => {
  it("throws in tests for a metadata key the event does not declare", () => {
    expect(() =>
      emitAuditEvent({
        event: "backup.failed",
        metadata: { jobId: "x", body: "raw" } as never,
      }),
    ).toThrow(/not declared/);
  });

  it("drops an unregistered name instead of writing it", async () => {
    await recordAuditEvent({ event: "nope" as never, adminId: 1 });
    expect(inserts()).toHaveLength(0);
    expect(getAuditWriterStats().failed).toBe(1);
  });
});
