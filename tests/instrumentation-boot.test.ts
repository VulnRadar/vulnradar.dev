import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The order register() runs its phases in, which is the only thing
 * instrumentation.ts still owns. Every phase is a mock that records itself.
 */

const h = vi.hoisted(() => {
  const order: string[] = [];
  const step =
    (name: string, value?: unknown) =>
    async (..._args: unknown[]) => {
      order.push(name);
      return value;
    };
  return {
    order,
    step,
    poolEnd: vi.fn(async () => {
      order.push("pool.end");
    }),
    createGracefulShutdown: vi.fn(),
  };
});

vi.mock("@/lib/config/env", () => ({ validateEnv: vi.fn() }));
vi.mock("@/lib/database/db", () => ({
  default: { end: h.poolEnd, query: vi.fn(async () => ({ rows: [{ n: 0 }] })) },
}));
vi.mock("@/lib/database/error-log-capture", () => ({
  installErrorLogCapture: vi.fn(),
}));
vi.mock("@/lib/database/boot/schema-version", () => ({
  ensureSchemaVersion: h.step("ensureSchemaVersion"),
}));
vi.mock("@/lib/database/boot/release-check", () => ({
  reportRunningVersion: h.step("reportRunningVersion"),
}));
vi.mock("@/lib/database/boot/schema-lock", () => ({
  acquireBootSchemaLock: h.step("acquireLock", { fake: "lock" }),
  releaseBootSchemaLock: h.step("releaseLock"),
}));
vi.mock("@/lib/database/boot/apply-boot-schema", () => ({
  applyBootSchema: h.step("applyBootSchema"),
}));
vi.mock("@/lib/database/boot/backfills", () => ({
  runBootBackfills: h.step("runBootBackfills"),
  carryOverLegacyTriage: vi.fn(() => {
    h.order.push("carryOverLegacyTriage");
    // Never settles: register() must not be waiting on it.
    return new Promise(() => {});
  }),
}));
vi.mock("@/lib/database/boot/workers", () => ({
  runInitialCleanup: h.step("runInitialCleanup"),
  startBackgroundWorkers: h.step("startBackgroundWorkers"),
  stopBackgroundWorkers: h.step("stopBackgroundWorkers"),
}));
vi.mock("@/lib/database/boot/safety-nets", () => ({
  runBootSafetyNets: vi.fn(h.step("runBootSafetyNets")),
}));
const announceRelease = vi.hoisted(() => vi.fn());
vi.mock("@/lib/changelog/announce", () => ({ announceRelease }));
vi.mock("@/lib/scanner/scan-jobs", () => ({
  staleScanGraceSeconds: vi.fn(async () => 1800),
}));
vi.mock("@/lib/admin/alert-webhook", () => ({ sendAdminAlert: vi.fn() }));
vi.mock("@/lib/audit/record", () => ({
  flushAuditEvents: vi.fn(async (timeoutMs?: number) => {
    h.order.push(`flushAuditEvents(${timeoutMs})`);
  }),
}));

const { register } = await import("@/instrumentation");

const ENV_KEYS = [
  "NEXT_RUNTIME",
  "DATABASE_URL",
  "NEXT_MANUAL_SIG_HANDLE",
  "HOST_BIND",
  "ALLOW_INSECURE_HTTP",
  "TRUSTED_PROXY_CIDR",
] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

let added: Array<[string | symbol, (...args: unknown[]) => void]>;

beforeEach(() => {
  h.order.length = 0;
  h.poolEnd.mockClear();
  added = [];
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.NEXT_RUNTIME = "nodejs";
  process.env.DATABASE_URL = "postgresql://u:p@localhost/db";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process, "on").mockImplementation(((
    event: string | symbol,
    listener: (...args: unknown[]) => void,
  ) => {
    added.push([event, listener]);
    return process;
  }) as typeof process.on);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("register()", () => {
  it("hands the version that ran before to the release note, and a first install has none", async () => {
    await register();
    expect(announceRelease).not.toHaveBeenCalled();
    const nets = await import("@/lib/database/boot/safety-nets");
    vi.mocked(nets.runBootSafetyNets).mockResolvedValueOnce("4.2.0");
    await register();
    expect(announceRelease).toHaveBeenCalledWith("4.2.0");
  });

  it("takes the boot lock before the version gate creates the meta table", async () => {
    // Two first boots on an empty database both ran CREATE TABLE IF NOT
    // EXISTS on the meta table outside the lock, and that statement is not
    // atomic, so one of them crashed on pg_type's unique index.
    await register();
    expect(h.order.indexOf("acquireLock")).toBeGreaterThanOrEqual(0);
    expect(h.order.indexOf("acquireLock")).toBeLessThan(
      h.order.indexOf("ensureSchemaVersion"),
    );
  });

  it("does not hold the lock across the release check's network call", async () => {
    await register();
    expect(h.order.indexOf("reportRunningVersion")).toBeLessThan(
      h.order.indexOf("acquireLock"),
    );
  });

  it("releases the lock after the last phase", async () => {
    await register();
    expect(h.order.at(-1)).toBe("releaseLock");
  });

  it("starts the legacy triage carry-over after the backfills without waiting on it", async () => {
    // It walks both triage tables, and Next serves nothing until register()
    // resolves. The mock never settles, so a register() that awaited it
    // would never get here.
    await register();
    expect(h.order.indexOf("runBootBackfills")).toBeLessThan(
      h.order.indexOf("carryOverLegacyTriage"),
    );
  });

  it("arms the workers before the first cleanup pass", async () => {
    await register();
    expect(h.order.indexOf("startBackgroundWorkers")).toBeLessThan(
      h.order.indexOf("runInitialCleanup"),
    );
  });

  describe("signal handling", () => {
    it("leaves signals to Next unless told otherwise, and never ends the pool early", async () => {
      // Without NEXT_MANUAL_SIG_HANDLE Next drains the server and exits by
      // itself. A handler here would close the pool underneath that drain.
      await register();
      expect(added.map(([event]) => event)).not.toContain("SIGTERM");
      expect(h.poolEnd).not.toHaveBeenCalled();
    });

    it("owns SIGTERM and SIGINT with NEXT_MANUAL_SIG_HANDLE=1", async () => {
      process.env.NEXT_MANUAL_SIG_HANDLE = "1";
      await register();
      const events = added.map(([event]) => event);
      expect(events).toContain("SIGTERM");
      expect(events).toContain("SIGINT");
    });

    it("stops the workers before it ends the pool", async () => {
      process.env.NEXT_MANUAL_SIG_HANDLE = "1";
      const exit = vi
        .spyOn(process, "exit")
        .mockImplementation(
          (() => undefined) as unknown as typeof process.exit,
        );
      await register();

      const handler = added.find(([event]) => event === "SIGTERM")![1];
      handler();
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));

      expect(h.order.indexOf("stopBackgroundWorkers")).toBeLessThan(
        h.order.indexOf("pool.end"),
      );
    });

    it("writes the queued audit rows before it ends the pool", async () => {
      process.env.NEXT_MANUAL_SIG_HANDLE = "1";
      const exit = vi
        .spyOn(process, "exit")
        .mockImplementation(
          (() => undefined) as unknown as typeof process.exit,
        );
      await register();

      const handler = added.find(([event]) => event === "SIGTERM")![1];
      handler();
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));

      const flushed = h.order.indexOf("flushAuditEvents(2000)");
      expect(flushed).toBeGreaterThanOrEqual(0);
      expect(flushed).toBeLessThan(h.order.indexOf("pool.end"));
    });
  });

  // server.mjs replaces a forged X-Forwarded-For before Next sees the
  // request. Started any other way in production, nothing does, and the
  // operator is told how to fix it.
  describe("the warning for a server started without server.mjs", () => {
    const SERVER_SLOT = Symbol.for("vulnradar.httpServer");
    const WARNED = Symbol.for("vulnradar.instrumentation.noFrontWarned");
    const slots = globalThis as Record<symbol, unknown>;
    const warnings = () =>
      vi
        .mocked(console.error)
        .mock.calls.filter((c) => /without server\.mjs/.test(String(c[0])));

    beforeEach(() => {
      delete slots[SERVER_SLOT];
      delete slots[WARNED];
      vi.stubEnv("NODE_ENV", "production");
    });
    afterEach(() => {
      delete slots[SERVER_SLOT];
      delete slots[WARNED];
      vi.unstubAllEnvs();
    });

    it("is logged once, naming the fix, when production runs without it", async () => {
      await register();
      await register();
      expect(warnings()).toHaveLength(1);
      expect(String(warnings()[0][0])).toMatch(/npm start.*node server\.mjs/);
    });

    it("is not logged when server.mjs is in front", async () => {
      slots[SERVER_SLOT] = { close: () => undefined };
      await register();
      expect(warnings()).toHaveLength(0);
    });

    it("is not logged under next dev", async () => {
      vi.stubEnv("NODE_ENV", "development");
      await register();
      expect(warnings()).toHaveLength(0);
    });

    it("is not logged during next build", async () => {
      vi.stubEnv("NEXT_PHASE", "phase-production-build");
      await register();
      expect(warnings()).toHaveLength(0);
    });
  });

  describe("the trusted-proxy warning", () => {
    const warned = () =>
      vi
        .mocked(console.error)
        .mock.calls.some((c) => /TRUSTED_PROXY_CIDR/.test(String(c[0])));

    it("is logged when the port is published with no proxy named", async () => {
      process.env.HOST_BIND = "0.0.0.0";
      await register();
      expect(warned()).toBe(true);
    });

    it("is logged for plain HTTP with no proxy named", async () => {
      process.env.ALLOW_INSECURE_HTTP = "1";
      await register();
      expect(warned()).toBe(true);
    });

    it("is not logged once a proxy is named", async () => {
      process.env.HOST_BIND = "0.0.0.0";
      process.env.TRUSTED_PROXY_CIDR = "10.0.0.0/8";
      await register();
      expect(warned()).toBe(false);
    });
  });
});
