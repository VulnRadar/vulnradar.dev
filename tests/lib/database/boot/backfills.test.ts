import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Pool } from "pg";

/**
 * runBootBackfills' order, with every phase stubbed (tests-7).
 *
 * The order is load-bearing: the super_admin bootstrap has to run before the
 * staff-plan reconciliation (which grants the plan the new role carries), and
 * everything has to run after the schema. The helper-module phases are
 * mocked to record themselves; the phases that run their own SQL are
 * recognised by the statement they send, on the boot's own connection.
 */

const order: string[] = [];

// Its own query runs on the boot's pool; the module opens the app's.
vi.mock("@/lib/database/db", () => ({ default: {} }));
vi.mock("@/lib/auth/security-migration", () => ({
  migratePlaintextSecretsToEncrypted: async () => {
    order.push("encrypted-secrets");
  },
}));
vi.mock("@/lib/uploads/avatar-migration", () => ({
  migrateBase64AvatarsToDatabase: async () => {
    order.push("avatars-base64");
  },
  migrateAvatarFilesToDatabase: async () => {
    order.push("avatars-files");
  },
}));
vi.mock("@/lib/billing/staff-plan", () => ({
  syncPlanForRoleChange: async () => {
    order.push("sync-plan");
  },
  reconcileStaffPlans: async () => {
    order.push("reconcile-staff-plans");
    return 0;
  },
}));
vi.mock("@/lib/webhooks/secret", () => ({
  migratePlaintextWebhookSecrets: async () => {
    order.push("webhook-secrets");
    return { encrypted: 0, urlsEncrypted: 0 };
  },
}));

const mockRemap = vi.fn();
vi.mock("@/lib/scanner/finding-id-remap", () => ({
  remapLegacyFindingIds: (...args: unknown[]) => mockRemap(...args),
}));

const mockGetSetting = vi.fn();
const mockInvalidate = vi.fn();
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
  invalidateSettingsCache: () => mockInvalidate(),
}));

const {
  runBootBackfills,
  backfillAiFeedbackSource,
  carryOverLegacyTriage,
  sealSecretSettings,
  decideStaffTwoFactorDefault,
  STAFF_2FA_DEFAULT_DECIDED_KEY,
} = await import("@/lib/database/boot/backfills");
const { DEFAULT_BADGES_SQL } = await import("@/lib/database/schema/seeds.mjs");
const { AI_FEEDBACK_NOTE } = await import("@/lib/scanner/feedback-source");
const { SETTINGS_REGISTRY, isSecretSetting } =
  await import("@/lib/config/registry");
const { openSetting } = await import("@/lib/config/secret-settings");

const SQL_PHASES: Array<[string, (sql: string) => boolean]> = [
  ["plan-ids", (sql) => sql.startsWith("UPDATE users SET plan")],
  ["legacy-values", (sql) => sql.includes("UPDATE domains")],
  [
    "seal-secret-settings",
    (sql) => sql.includes("SELECT key, value FROM system_settings WHERE key"),
  ],
  ["staff-2fa-default", (sql) => sql.includes("totp_enabled IS NOT TRUE")],
  ["super-admin", (sql) => sql.includes("WHERE role = 'super_admin'")],
  ["badges", (sql) => sql === DEFAULT_BADGES_SQL],
  ["sub-daily-schedules", (sql) => sql.includes("FROM scheduled_scans")],
  // Before scan-urls, whose rule also matches scan_history_teams.
  ["former-members", (sql) => sql.includes("FROM team_members tm")],
  ["scan-urls", (sql) => sql.includes("FROM scan_history")],
  ["audit-redaction", (sql) => sql.includes("UPDATE admin_audit_log")],
  ["feedback-source", (sql) => sql.includes("UPDATE scan_finding_feedback")],
];

/**
 * The phases that run on a boot connection: the ones that walk whole tables,
 * and the super_admin bootstrap, whose promotion and audit row are one
 * transaction.
 */
const TABLE_PHASES = [
  "super-admin",
  "sub-daily-schedules",
  "scan-urls",
  "audit-redaction",
  "former-members",
  "feedback-source",
];

function bootPool() {
  const release = vi.fn();
  const onClient: string[] = [];
  const record = (text: string, where: "pool" | "client") => {
    const phase = SQL_PHASES.find(([, test]) => test(text));
    if (phase && order.at(-1) !== phase[0]) order.push(phase[0]);
    if (phase && where === "client" && onClient.at(-1) !== phase[0]) {
      onClient.push(phase[0]);
    }
    return { rows: [], rowCount: 0 };
  };
  const clientQuery = vi.fn(async (config: { text: string }) =>
    record(config.text, "client"),
  );
  const pool = {
    query: vi.fn(async (text: string) => record(text, "pool")),
    connect: vi.fn(async () => ({ query: clientQuery, release })),
  } as unknown as Pool;
  return { pool, release, onClient };
}

/** 32 bytes of 0x5a: a test key, never a deployment's. */
const TEST_KEY = "5a".repeat(32);
const savedKey = process.env.API_KEY_ENCRYPTION_KEY;

beforeEach(() => {
  order.length = 0;
  mockGetSetting.mockReset();
  mockInvalidate.mockReset();
  process.env.API_KEY_ENCRYPTION_KEY = TEST_KEY;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedKey === undefined) delete process.env.API_KEY_ENCRYPTION_KEY;
  else process.env.API_KEY_ENCRYPTION_KEY = savedKey;
});

describe("runBootBackfills", () => {
  it("runs every phase once, in order, and the table walks on the boot connection", async () => {
    const { pool, release, onClient } = bootPool();
    await runBootBackfills(pool, "App");
    expect(order).toEqual([
      // Before anything that writes a users row: the 4.0 CHECKs refuse an
      // UPDATE to a row still holding a pre-4.0 value.
      "plan-ids",
      "legacy-values",
      "encrypted-secrets",
      "seal-secret-settings",
      "avatars-base64",
      "avatars-files",
      "staff-2fa-default",
      "super-admin",
      "reconcile-staff-plans",
      "badges",
      "webhook-secrets",
      "sub-daily-schedules",
      "scan-urls",
      "audit-redaction",
      "former-members",
      "feedback-source",
    ]);
    expect(onClient).toEqual(TABLE_PHASES);
    expect(release).toHaveBeenCalledWith(true);
    // The finding id remap is not part of the awaited boot any more: it runs
    // once, in the background (carryOverLegacyTriage below).
    expect(mockRemap).not.toHaveBeenCalled();
  });

  it("keeps going when a phase fails", async () => {
    const { pool } = bootPool();
    (pool.query as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (text: string) => {
        if (text === DEFAULT_BADGES_SQL) throw new Error("badges broke");
        return { rows: [], rowCount: 0 };
      },
    );
    await expect(runBootBackfills(pool, "App")).resolves.toBeUndefined();
    expect(order).toContain("feedback-source");
  });

  it("finishes the boot when the boot connection cannot be opened", async () => {
    const { pool } = bootPool();
    (pool.connect as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("timeout exceeded when trying to connect"),
    );
    await expect(runBootBackfills(pool, "App")).resolves.toBeUndefined();
    expect(order).toContain("webhook-secrets");
    expect(order).not.toContain("scan-urls");
  });
});

describe("backfillAiFeedbackSource", () => {
  it("marks only rows carrying the verifier's exact note, and only once", async () => {
    const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({
      rows: [],
      rowCount: 0,
    }));
    await backfillAiFeedbackSource({ query } as unknown as Pool);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("SET source = 'ai'");
    expect(sql).toContain("WHERE notes = $1");
    // A boot with nothing to fix rewrites no row.
    expect(sql).toContain("source IS DISTINCT FROM 'ai'");
    // Only rows from before 4.0.0: once the carry-over has finished, source
    // is written by the verifier and by the person, and the note is text.
    expect(sql).toContain("legacy_triage_done_at IS NULL");
    expect(params).toEqual([AI_FEEDBACK_NOTE]);
    expect(AI_FEEDBACK_NOTE).toBe(
      "Set automatically from an AI verify verdict.",
    );
  });

  it("does not throw when the column is not there yet, so a boot is never stopped", async () => {
    const query = vi.fn(async () => {
      throw new Error('column "source" does not exist');
    });
    await expect(
      backfillAiFeedbackSource({ query } as unknown as Pool),
    ).resolves.toBeUndefined();
  });
});

/**
 * The carry-over of triage to the new finding ids runs once per database.
 * Run at every boot it undid people's triage: reopening a finding deletes its
 * row under the new key, and the next boot copied the legacy accepted_risk
 * row back over it.
 */
describe("carryOverLegacyTriage", () => {
  function carryPool(
    opts: { locked?: boolean; doneAt?: Date | null; metaRow?: boolean } = {},
  ) {
    const sent: string[] = [];
    const release = vi.fn();
    const clientQuery = vi.fn(async (config: { text: string }) => {
      sent.push(config.text);
      if (config.text.includes("pg_try_advisory_lock")) {
        return { rows: [{ locked: opts.locked ?? true }] };
      }
      if (config.text.includes("SELECT legacy_triage_done_at")) {
        return {
          rows:
            opts.metaRow === false ? [] : [{ done_at: opts.doneAt ?? null }],
        };
      }
      return { rows: [], rowCount: 1 };
    });
    const pool = {
      query: vi.fn(),
      connect: vi.fn(async () => ({ query: clientQuery, release })),
    } as unknown as Pool;
    const recorded = () =>
      sent.some((sql) => sql.includes("SET legacy_triage_done_at = NOW()"));
    return { pool, sent, release, recorded };
  }

  beforeEach(() => {
    mockRemap.mockReset();
    mockRemap.mockResolvedValue({
      feedback: 2,
      remediation: 1,
      complete: true,
    });
  });

  it("runs the remap and records that it finished", async () => {
    const { pool, recorded, release } = carryPool();
    await carryOverLegacyTriage(pool, "App");
    expect(mockRemap).toHaveBeenCalledTimes(1);
    expect(recorded()).toBe(true);
    // Its own connection, destroyed afterwards, which also ends the lock.
    expect(release).toHaveBeenCalledWith(true);
  });

  it("does nothing on a database where it has already finished", async () => {
    const { pool, recorded } = carryPool({ doneAt: new Date("2026-11-01") });
    await carryOverLegacyTriage(pool, "App");
    expect(mockRemap).not.toHaveBeenCalled();
    expect(recorded()).toBe(false);
  });

  it("leaves it to the process that holds the lock", async () => {
    const { pool, sent } = carryPool({ locked: false });
    await carryOverLegacyTriage(pool, "App");
    expect(mockRemap).not.toHaveBeenCalled();
    expect(sent.some((sql) => sql.includes("legacy_triage_done_at"))).toBe(
      false,
    );
  });

  it("does not record a pass that stopped partway, so the next boot runs it again", async () => {
    mockRemap.mockResolvedValue({
      feedback: 1,
      remediation: 0,
      complete: false,
    });
    const { pool, recorded } = carryPool();
    await carryOverLegacyTriage(pool, "App");
    expect(mockRemap).toHaveBeenCalledTimes(1);
    expect(recorded()).toBe(false);
  });

  it("does not run where there is no meta row to record it in", async () => {
    const { pool } = carryPool({ metaRow: false });
    await carryOverLegacyTriage(pool, "App");
    expect(mockRemap).not.toHaveBeenCalled();
  });

  it("never throws, so a boot is never stopped by it", async () => {
    const pool = {
      query: vi.fn(),
      connect: vi.fn(async () => {
        throw new Error("timeout exceeded when trying to connect");
      }),
    } as unknown as Pool;
    await expect(
      carryOverLegacyTriage(pool, "App", [0, 0]),
    ).resolves.toBeUndefined();
    // The first try and one per retry delay, then it gives up.
    expect(pool.connect).toHaveBeenCalledTimes(3);
  });

  it("tries again when the first boot has no connection free, and finishes", async () => {
    const { pool, recorded } = carryPool();
    const connect = pool.connect as unknown as ReturnType<typeof vi.fn>;
    const real = connect.getMockImplementation()!;
    connect
      .mockImplementationOnce(async () => {
        throw new Error("Connection terminated due to connection timeout");
      })
      .mockImplementation(real);
    await carryOverLegacyTriage(pool, "App", [0]);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(mockRemap).toHaveBeenCalledTimes(1);
    expect(recorded()).toBe(true);
  });
});

/**
 * A system_settings table and a staff count for the two settings backfills.
 * It answers the statements they send by shape, so what it proves is the
 * decisions taken in TypeScript; the SQL itself is proved in
 * tests/integration/secret-settings-seal.test.ts and staff-2fa-default.test.ts.
 */
function settingsTable(
  initial: Record<string, string>,
  opts: { staffWithoutTwoFactor?: number } = {},
) {
  const table = new Map(Object.entries(initial));
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("totp_enabled IS NOT TRUE")) {
      return { rows: [{ n: opts.staffWithoutTwoFactor ?? 0 }], rowCount: 1 };
    }
    if (
      sql.includes("SELECT key, value FROM system_settings WHERE key = ANY")
    ) {
      const keys = params[0] as string[];
      const rows = [...table]
        .filter(([key]) => keys.includes(key))
        .map(([key, value]) => ({ key, value }));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes("UPDATE system_settings SET value = $2")) {
      const [key, value, expected] = params as string[];
      if (table.get(key) !== expected) return { rows: [], rowCount: 0 };
      table.set(key, value);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SELECT 1 FROM system_settings WHERE key = $1")) {
      const found = table.has(params[0] as string);
      return { rows: found ? [{}] : [], rowCount: found ? 1 : 0 };
    }
    if (sql.includes("VALUES ('ENFORCE_STAFF_2FA', 'false', $1)")) {
      if (table.has("ENFORCE_STAFF_2FA")) return { rows: [], rowCount: 0 };
      table.set("ENFORCE_STAFF_2FA", "false");
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO system_settings")) {
      const [key, value] = params as string[];
      if (table.has(key)) return { rows: [], rowCount: 0 };
      table.set(key, value);
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`unexpected statement: ${sql}`);
  });
  return { table, pool: { query } as unknown as Pool, query };
}

const SECRET_KEYS = Object.keys(SETTINGS_REGISTRY).filter(isSecretSetting);
const SLACK = "https://hooks.slack.test/services/T000/B000/legacytoken"; // not a real hook

describe("sealSecretSettings", () => {
  it("seals every plaintext secret row and leaves other keys alone", async () => {
    const { table, pool } = settingsTable({
      ADMIN_ALERT_WEBHOOK_URL: SLACK,
      STAFF_OIDC_CLIENT_SECRET: "legacy-oidc-secret",
      STAFF_OIDC_CLIENT_ID: "client-id-stays-plain",
    });
    await sealSecretSettings(pool, "App");

    const url = table.get("ADMIN_ALERT_WEBHOOK_URL")!;
    expect(url.startsWith("enc:v1:")).toBe(true);
    expect(url).not.toContain("legacytoken");
    expect(openSetting(url)).toBe(SLACK);
    expect(openSetting(table.get("STAFF_OIDC_CLIENT_SECRET")!)).toBe(
      "legacy-oidc-secret",
    );
    expect(table.get("STAFF_OIDC_CLIENT_ID")).toBe("client-id-stays-plain");
  });

  it("asks for exactly the registry's secret keys", async () => {
    const { pool, query } = settingsTable({});
    await sealSecretSettings(pool, "App");
    expect(query.mock.calls[0][1]).toEqual([SECRET_KEYS]);
    expect(SECRET_KEYS).toEqual(
      expect.arrayContaining([
        "ADMIN_ALERT_WEBHOOK_URL",
        "ADMIN_ALERT_WEBHOOK_SECRET",
        "STAFF_OIDC_CLIENT_SECRET",
      ]),
    );
  });

  it("is a no-op the second time, and leaves a cleared secret as ''", async () => {
    const { table, pool, query } = settingsTable({
      ADMIN_ALERT_WEBHOOK_URL: SLACK,
      ADMIN_ALERT_WEBHOOK_SECRET: "",
    });
    await sealSecretSettings(pool, "App");
    const sealed = table.get("ADMIN_ALERT_WEBHOOK_URL");
    query.mockClear();
    await sealSecretSettings(pool, "App");
    expect(table.get("ADMIN_ALERT_WEBHOOK_URL")).toBe(sealed);
    expect(table.get("ADMIN_ALERT_WEBHOOK_SECRET")).toBe("");
    expect(
      query.mock.calls.some(([sql]) => String(sql).startsWith("UPDATE")),
    ).toBe(false);
  });

  it("leaves a sealed row that does not open under this key strictly alone", async () => {
    const foreign = "enc:v1:QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE=";
    const { table, pool } = settingsTable({
      STAFF_OIDC_CLIENT_SECRET: foreign,
    });
    await sealSecretSettings(pool, "App");
    expect(table.get("STAFF_OIDC_CLIENT_SECRET")).toBe(foreign);
  });

  it("does nothing without the encryption key", async () => {
    delete process.env.API_KEY_ENCRYPTION_KEY;
    const { table, pool, query } = settingsTable({
      ADMIN_ALERT_WEBHOOK_URL: SLACK,
    });
    await sealSecretSettings(pool, "App");
    expect(query).not.toHaveBeenCalled();
    expect(table.get("ADMIN_ALERT_WEBHOOK_URL")).toBe(SLACK);
  });

  it("never throws, so a boot is never stopped by it", async () => {
    const pool = {
      query: vi.fn(async () => {
        throw new Error('relation "system_settings" does not exist');
      }),
    } as unknown as Pool;
    await expect(sealSecretSettings(pool, "App")).resolves.toBeUndefined();
  });
});

describe("decideStaffTwoFactorDefault", () => {
  const savedEnv = process.env.ENFORCE_STAFF_2FA;
  beforeEach(() => {
    delete process.env.ENFORCE_STAFF_2FA;
  });
  afterEach(() => {
    if (savedEnv === undefined) delete process.env.ENFORCE_STAFF_2FA;
    else process.env.ENFORCE_STAFF_2FA = savedEnv;
  });

  function errorLines(): string[] {
    return (
      console.error as unknown as ReturnType<typeof vi.fn>
    ).mock.calls.map((args) => args.join(" "));
  }

  it("keeps the setting off on an upgrade with staff lacking two-factor, once, and logs the count", async () => {
    const { table, pool } = settingsTable({}, { staffWithoutTwoFactor: 3 });
    await decideStaffTwoFactorDefault(pool, "App");

    expect(table.get("ENFORCE_STAFF_2FA")).toBe("false");
    expect(table.has(STAFF_2FA_DEFAULT_DECIDED_KEY)).toBe(true);
    expect(mockInvalidate).toHaveBeenCalled();
    const lines = errorLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("3 staff account(s)");
    expect(lines[0]).toContain("Staff page");
  });

  it("writes no setting when every staff account has two-factor, so the default applies", async () => {
    const { table, pool } = settingsTable({}, { staffWithoutTwoFactor: 0 });
    await decideStaffTwoFactorDefault(pool, "App");
    expect(table.has("ENFORCE_STAFF_2FA")).toBe(false);
    expect(table.has(STAFF_2FA_DEFAULT_DECIDED_KEY)).toBe(true);
    expect(errorLines()).toEqual([]);
  });

  it("never overrides a row an admin saved", async () => {
    const { table, pool } = settingsTable(
      { ENFORCE_STAFF_2FA: "true" },
      { staffWithoutTwoFactor: 2 },
    );
    mockGetSetting.mockResolvedValue(true);
    await decideStaffTwoFactorDefault(pool, "App");
    expect(table.get("ENFORCE_STAFF_2FA")).toBe("true");
    expect(table.has(STAFF_2FA_DEFAULT_DECIDED_KEY)).toBe(true);
    expect(errorLines()).toEqual([]);
  });

  describe("with ENFORCE_STAFF_2FA set in the environment", () => {
    it("writes no row over an operator who pins it on, since a saved row beats the environment", async () => {
      process.env.ENFORCE_STAFF_2FA = "true";
      const { table, pool } = settingsTable({}, { staffWithoutTwoFactor: 2 });
      mockGetSetting.mockResolvedValue(true);
      await decideStaffTwoFactorDefault(pool, "App");
      expect(table.has("ENFORCE_STAFF_2FA")).toBe(false);
      expect(table.has(STAFF_2FA_DEFAULT_DECIDED_KEY)).toBe(true);
      expect(errorLines()).toEqual([]);
    });

    it("leaves a pin off to the environment too, and still says it is off", async () => {
      process.env.ENFORCE_STAFF_2FA = "false";
      const { table, pool } = settingsTable({}, { staffWithoutTwoFactor: 2 });
      mockGetSetting.mockResolvedValue(false);
      await decideStaffTwoFactorDefault(pool, "App");
      expect(table.has("ENFORCE_STAFF_2FA")).toBe(false);
      const lines = errorLines();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("2 staff account(s)");
    });

    it("ignores an empty or invalid value, as the resolver does", async () => {
      process.env.ENFORCE_STAFF_2FA = "maybe";
      const { table, pool } = settingsTable({}, { staffWithoutTwoFactor: 1 });
      await decideStaffTwoFactorDefault(pool, "App");
      expect(table.get("ENFORCE_STAFF_2FA")).toBe("false");
    });
  });

  it("decides only once: a reset to the default later is not turned back off", async () => {
    const { table, pool } = settingsTable(
      { [STAFF_2FA_DEFAULT_DECIDED_KEY]: "4.0.0" },
      { staffWithoutTwoFactor: 1 },
    );
    mockGetSetting.mockResolvedValue(true);
    await decideStaffTwoFactorDefault(pool, "App");
    expect(table.has("ENFORCE_STAFF_2FA")).toBe(false);
    expect(errorLines()).toEqual([]);
  });

  it("logs one line on a later boot while it is off and such an account exists", async () => {
    const { table, pool } = settingsTable(
      { [STAFF_2FA_DEFAULT_DECIDED_KEY]: "4.0.0", ENFORCE_STAFF_2FA: "false" },
      { staffWithoutTwoFactor: 2 },
    );
    mockGetSetting.mockResolvedValue(false);
    await decideStaffTwoFactorDefault(pool, "App");
    expect(table.get("ENFORCE_STAFF_2FA")).toBe("false");
    expect(mockGetSetting).toHaveBeenCalledWith("ENFORCE_STAFF_2FA");
    const lines = errorLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("2 staff account(s)");
  });

  it("logs nothing on a later boot once every staff account has two-factor", async () => {
    const { pool } = settingsTable(
      { [STAFF_2FA_DEFAULT_DECIDED_KEY]: "4.0.0", ENFORCE_STAFF_2FA: "false" },
      { staffWithoutTwoFactor: 0 },
    );
    await decideStaffTwoFactorDefault(pool, "App");
    expect(mockGetSetting).not.toHaveBeenCalled();
    expect(errorLines()).toEqual([]);
  });

  it("counts every role at support or above, and only active accounts", async () => {
    const { pool, query } = settingsTable({});
    await decideStaffTwoFactorDefault(pool, "App");
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("disabled_at IS NULL");
    const roles = (params as unknown[])[0] as string[];
    expect(roles).toEqual(
      expect.arrayContaining(["support", "admin", "super_admin", "billing"]),
    );
    expect(roles).not.toContain("user");
  });

  it("never throws, so a boot is never stopped by it", async () => {
    const pool = {
      query: vi.fn(async () => {
        throw new Error("connection terminated");
      }),
    } as unknown as Pool;
    await expect(
      decideStaffTwoFactorDefault(pool, "App"),
    ).resolves.toBeUndefined();
  });
});

it("does not bring back a Staff badge: the role shows its own tag", () => {
  expect(DEFAULT_BADGES_SQL).toContain("('founder',");
  expect(DEFAULT_BADGES_SQL).not.toContain("('staff',");
});
