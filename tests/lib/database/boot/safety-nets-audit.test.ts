import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Pool } from "pg";
import { APP_VERSION, ENGINE_VERSION } from "@/lib/config/constants";

/**
 * The boot's audit rows, written by runBootSafetyNets once everything else
 * has run. The unit tier fakes the pool, so this pins which rows a boot
 * writes and from what; tests/integration/ops-observability.test.ts checks
 * the boot the integration tier ran left exactly one boot.started row.
 */
const audit = vi.hoisted(() => ({
  emitAuditEvent: vi.fn(),
  flushAuditEvents: vi.fn(async () => {}),
}));
vi.mock("@/lib/audit/record", () => audit);

const schemaReport = vi.hoisted(() => ({
  takeBootSchemaReport: vi.fn(() => ({
    changed: [] as string[],
    failed: [] as { step: string; message: string }[],
  })),
}));
vi.mock("@/lib/database/boot/apply-boot-schema", () => schemaReport);

const settings = vi.hoisted(() => ({
  values: {} as Record<string, boolean>,
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: async () => settings.values,
}));
vi.mock("@/lib/scanner/stale-scan-sweep", () => ({
  runStaleScanSweep: async () => {},
}));
vi.mock("@/lib/database/required-tables", () => ({ REQUIRED_TABLES: [] }));
vi.mock("@/lib/admin/alert-webhook", () => ({ sendAdminAlert: vi.fn() }));

const { runBootSafetyNets } = await import("@/lib/database/boot/safety-nets");

interface Answers {
  schemaVersion?: string;
  previousVersion?: string | null;
  existingInstall?: boolean;
  sequences?: { table: string; repaired: boolean }[];
}

function bootPool(answers: Answers = {}) {
  const query = vi.fn(async (text: string) => {
    if (text.includes("FROM vulnradar_schema_meta")) {
      return {
        rows: answers.schemaVersion
          ? [{ schema_version: answers.schemaVersion }]
          : [],
      };
    }
    if (text.includes("action = 'boot.started'")) {
      return {
        rows:
          answers.previousVersion === undefined
            ? []
            : [{ version: answers.previousVersion }],
      };
    }
    if (text.includes("EXISTS (SELECT 1 FROM users)")) {
      return { rows: [{ existing: answers.existingInstall === true }] };
    }
    if (text.includes("FROM pg_class s")) {
      return {
        rows: (answers.sequences ?? []).map((s) => ({
          seq_ref: `${s.table}_id_seq`,
          tbl_ident: s.table,
          col_ident: "id",
          tbl_name: s.table,
        })),
      };
    }
    if (text.includes("setval")) {
      const seq = (answers.sequences ?? []).shift();
      return {
        rows: seq?.repaired ? [{ prev_value: "1", new_value: "9" }] : [],
      };
    }
    return { rows: [] };
  });
  return { query } as unknown as Pool;
}

const events = () =>
  audit.emitAuditEvent.mock.calls.map(
    (call) => (call as unknown as [{ event: string }])[0].event,
  );

const eventNamed = (name: string) =>
  (
    audit.emitAuditEvent.mock.calls as unknown as [
      { event: string; metadata: Record<string, unknown> },
    ][]
  ).find(([input]) => input.event === name)?.[0];

beforeEach(() => {
  audit.emitAuditEvent.mockClear();
  audit.flushAuditEvents.mockClear();
  schemaReport.takeBootSchemaReport.mockReturnValue({
    changed: [],
    failed: [],
  });
  settings.values = {};
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("runBootSafetyNets: the boot's audit rows", () => {
  it("writes one boot.started with the versions it started on, and waits for it to be written", async () => {
    await runBootSafetyNets(
      bootPool({ schemaVersion: "3.0.0", previousVersion: APP_VERSION }),
      "App",
    );

    expect(events()).toEqual(["boot.started"]);
    expect(eventNamed("boot.started")?.metadata).toEqual({
      appVersion: APP_VERSION,
      engineVersion: ENGINE_VERSION,
      schemaVersion: "3.0.0",
      previousVersion: APP_VERSION,
      maintenanceEnv: false,
      pausedSwitches: [],
    });
    expect(audit.flushAuditEvents).toHaveBeenCalledTimes(1);
  });

  it("says the version changed when the last boot ran another one", async () => {
    const previous = await runBootSafetyNets(
      bootPool({ previousVersion: "3.9.0" }),
      "App",
    );

    // Handed back for the release note posted to Discord.
    expect(previous).toBe("3.9.0");
    expect(events()).toEqual(["boot.started", "boot.version_changed"]);
    expect(eventNamed("boot.version_changed")?.metadata).toEqual({
      from: "3.9.0",
      to: APP_VERSION,
    });
  });

  it("records a change from an unrecorded 3.x on the first boot of an existing install", async () => {
    await runBootSafetyNets(bootPool({ existingInstall: true }), "App");

    expect(events()).toEqual(["boot.started", "boot.version_changed"]);
    expect(eventNamed("boot.version_changed")?.metadata).toEqual({
      from: "3.x (unrecorded)",
      to: APP_VERSION,
    });
  });

  it("claims no change on the first boot the log has seen", async () => {
    await runBootSafetyNets(bootPool(), "App");

    expect(events()).toEqual(["boot.started"]);
    expect(eventNamed("boot.started")?.metadata).not.toHaveProperty(
      "previousVersion",
    );
  });

  it("names the paused switches and the environment's maintenance break-glass", async () => {
    vi.stubEnv("MAINTENANCE_MODE", "true");
    settings.values = {
      MAINTENANCE_MODE: false,
      PAUSE_SIGNUPS: true,
      PAUSE_LOGINS: false,
      PAUSE_SCANNING: true,
    };

    await runBootSafetyNets(bootPool(), "App");

    expect(eventNamed("boot.started")?.metadata).toMatchObject({
      maintenanceEnv: true,
      pausedSwitches: ["PAUSE_SIGNUPS", "PAUSE_SCANNING"],
    });
  });

  it("writes the schema run's migrations and failures, one row per failed step", async () => {
    schemaReport.takeBootSchemaReport.mockReturnValue({
      changed: ["fk-admin-audit-log-admin-id"],
      failed: [
        { step: "users-locale", message: "permission denied" },
        { step: "scan-index", message: "lock timeout" },
      ],
    });

    await runBootSafetyNets(bootPool(), "App");

    expect(events()).toEqual([
      "boot.started",
      "boot.schema_changed",
      "boot.schema_step_failed",
      "boot.schema_step_failed",
    ]);
    expect(eventNamed("boot.schema_changed")?.metadata).toEqual({
      steps: ["fk-admin-audit-log-admin-id"],
    });
    expect(eventNamed("boot.schema_step_failed")?.metadata).toEqual({
      step: "users-locale",
      message: "permission denied",
    });
  });

  it("names the tables whose sequence it moved, and only those", async () => {
    await runBootSafetyNets(
      bootPool({
        sequences: [
          { table: "users", repaired: true },
          { table: "teams", repaired: false },
        ],
      }),
      "App",
    );

    expect(eventNamed("boot.sequences_repaired")?.metadata).toEqual({
      tables: ["users"],
    });
  });

  it("does not fail the boot when the audit rows cannot be written", async () => {
    const failure = new Error("pool closed");
    audit.flushAuditEvents.mockRejectedValueOnce(failure);

    await expect(runBootSafetyNets(bootPool(), "App")).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to record the boot"),
      failure,
    );
  });
});
