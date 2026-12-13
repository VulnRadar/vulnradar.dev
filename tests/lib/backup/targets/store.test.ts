/**
 * The store's rules against a faked pool: sealing, last4, keep-on-empty-edit,
 * the enable checks and the shape that leaves the module. The faked pool
 * proves nothing about the SQL itself; the cap under two real concurrent
 * transactions is tests/integration/backup-targets.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "a".repeat(64);
const OTHER_KEY = "b".repeat(64);

type Row = Record<string, unknown> & { id: number; enabled: boolean };
const db = vi.hoisted(() => ({ rows: [] as Row[], nextId: 1 }));

function clientQuery(sql: string, params: unknown[] = []) {
  const s = sql.replace(/\s+/g, " ").trim();
  if (
    /^(BEGIN|COMMIT|ROLLBACK)/.test(s) ||
    s.includes("pg_advisory_xact_lock")
  ) {
    return { rows: [] };
  }
  if (s.startsWith("SELECT COUNT(*)")) {
    return {
      rows: [
        { n: db.rows.filter((r) => r.enabled && r.id !== params[0]).length },
      ],
    };
  }
  if (s.startsWith("INSERT INTO backup_targets")) {
    const row: Row = {
      id: db.nextId++,
      provider: params[0],
      preset: params[1],
      name: params[2],
      config: JSON.parse(params[3] as string),
      secret_sealed: params[4],
      secret_last4: params[5],
      enabled: params[6] as boolean,
      allow_private_network: params[7],
      retention_keep_last: params[8],
      retention_days: params[9],
      last_upload_at: null,
      last_error: null,
      last_error_at: null,
      created_at: "t",
      updated_at: "t",
    };
    db.rows.push(row);
    return { rows: [{ ...row }] };
  }
  if (s.startsWith("SELECT") && s.endsWith("ORDER BY id")) {
    return {
      rows: db.rows
        .filter((r) => !s.includes("WHERE enabled") || r.enabled)
        .map((r) => ({ ...r })),
    };
  }
  if (s.startsWith("SELECT") && s.includes("WHERE id = $1")) {
    return {
      rows: db.rows.filter((r) => r.id === params[0]).map((r) => ({ ...r })),
    };
  }
  if (s.startsWith("UPDATE backup_targets SET name")) {
    const row = db.rows.find((r) => r.id === params[0])!;
    Object.assign(row, {
      name: params[1],
      preset: params[2],
      config: JSON.parse(params[3] as string),
      secret_sealed: params[4],
      secret_last4: params[5],
      enabled: params[6],
      allow_private_network: params[7],
      retention_keep_last: params[8],
      retention_days: params[9],
    });
    return { rows: [{ ...row }] };
  }
  throw new Error(`unexpected SQL: ${s}`);
}

vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string, params?: unknown[]) =>
      clientQuery(sql, params),
    ),
    connect: vi.fn(async () => ({
      query: vi.fn(async (sql: string, params?: unknown[]) =>
        clientQuery(sql, params),
      ),
      release: vi.fn(),
    })),
  },
}));

const store = await import("@/lib/backup/targets/store");
const { BACKUP_TARGET_PROVIDERS } = await import("@/lib/backup/targets");
const s3 = BACKUP_TARGET_PROVIDERS.s3;

const S3_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
const config = {
  preset: "aws",
  region: "eu-west-1",
  bucket: "bkt",
  accessKeyId: "AKIA",
};

beforeEach(() => {
  db.rows = [];
  db.nextId = 1;
  vi.stubEnv("API_KEY_ENCRYPTION_KEY", KEY);
  vi.stubEnv("PREVIOUS_API_KEY_ENCRYPTION_KEY", "");
  vi.stubEnv("BACKUP_ENCRYPTION_KEY", KEY);
});
afterEach(() => vi.unstubAllEnvs());

describe("sealing", () => {
  it("stores the secrets sealed, opens them again and shows only the last four", async () => {
    const r = await store.createTarget(
      s3,
      { name: "AWS", config, secrets: { secretAccessKey: S3_SECRET } },
      1,
    );
    expect(r.ok).toBe(true);
    const row = db.rows[0];
    expect(String(row.secret_sealed)).not.toContain(S3_SECRET);
    expect(JSON.stringify(row.config)).not.toContain(S3_SECRET);
    expect(row.secret_last4).toBe("EKEY");
    expect(store.openSecrets(row as never)).toEqual({
      ok: true,
      secrets: { secretAccessKey: S3_SECRET },
    });
    if (r.ok) {
      expect(JSON.stringify(r.target)).not.toContain(S3_SECRET);
      expect(r.target).not.toHaveProperty("secret_sealed");
      expect(r.target.secret_state).toBe("ok");
    }
  });

  it("shows nothing of a short secret", async () => {
    await store.createTarget(
      BACKUP_TARGET_PROVIDERS.webdav,
      {
        name: "Dav",
        config: {
          preset: "generic",
          baseUrl: "https://d.example.com",
          username: "u",
        },
        secrets: { password: "hunter2" },
      },
      1,
    );
    expect(db.rows[0].secret_last4).toBeNull();
  });

  it("reads a secret no key opens as needing it again", async () => {
    await store.createTarget(
      s3,
      { name: "AWS", config, secrets: { secretAccessKey: S3_SECRET } },
      1,
    );
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", OTHER_KEY);
    const [listed] = await store.listTargets();
    expect(listed.secret_state).toBe("unreadable");
    expect(store.openSecrets(db.rows[0] as never)).toEqual({
      ok: false,
      error: store.SECRET_UNREADABLE_MESSAGE,
    });
  });
});

describe("editing", () => {
  it("keeps the stored secret when the edit leaves it empty", async () => {
    await store.createTarget(
      s3,
      { name: "AWS", config, secrets: { secretAccessKey: S3_SECRET } },
      1,
    );
    const sealed = db.rows[0].secret_sealed;
    const r = await store.updateTarget(1, { name: "Renamed", secrets: {} });
    expect(r.ok).toBe(true);
    expect(db.rows[0].secret_sealed).toBe(sealed);
    expect(db.rows[0].name).toBe("Renamed");
  });

  it("replaces a secret that no key opens with the one typed", async () => {
    await store.createTarget(
      s3,
      { name: "AWS", config, secrets: { secretAccessKey: S3_SECRET } },
      1,
    );
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", OTHER_KEY);
    await store.updateTarget(1, {
      secrets: { secretAccessKey: "new-secret-value-1234" },
    });
    expect(store.openSecrets(db.rows[0] as never)).toEqual({
      ok: true,
      secrets: { secretAccessKey: "new-secret-value-1234" },
    });
    expect(db.rows[0].secret_last4).toBe("1234");
  });
});

describe("backupKeySource", () => {
  it("names the key backup-db.mjs encrypts with", () => {
    expect(store.backupKeySource()).toBe("backup");
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    expect(store.backupKeySource()).toBe("fallback");
    expect(store.backupsEncrypted()).toBe(true);
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "");
    expect(store.backupKeySource()).toBeNull();
    expect(store.backupsEncrypted()).toBe(false);
  });

  it("does not fall back past a BACKUP_ENCRYPTION_KEY the script would refuse", () => {
    // backup-db.mjs uses a set BACKUP_ENCRYPTION_KEY as is and fails on a
    // malformed one, so no backup is made under the fallback either.
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "not-hex");
    expect(store.backupKeySource()).toBeNull();
  });
});

describe("enabling", () => {
  it("allows a target under the API_KEY_ENCRYPTION_KEY fallback", async () => {
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    const r = await store.createTarget(
      s3,
      {
        name: "AWS",
        config,
        secrets: { secretAccessKey: S3_SECRET },
        enabled: true,
      },
      1,
    );
    expect(r).toMatchObject({ ok: true });
  });

  it("refuses while backups are not encrypted, with the sentence the run records", async () => {
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "");
    const r = await store.createTarget(
      s3,
      {
        name: "AWS",
        config,
        secrets: { secretAccessKey: S3_SECRET },
        enabled: true,
      },
      1,
    );
    expect(r).toEqual({
      ok: false,
      status: 400,
      error: store.NOT_ENCRYPTED_MESSAGE,
    });
    expect(db.rows).toHaveLength(0);
  });

  it("refuses without a secret, or with one no key opens", async () => {
    await store.createTarget(s3, { name: "AWS", config }, 1);
    expect(await store.updateTarget(1, { enabled: true })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/secret/),
    });
    await store.updateTarget(1, { secrets: { secretAccessKey: S3_SECRET } });
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", OTHER_KEY);
    expect(await store.updateTarget(1, { enabled: true })).toMatchObject({
      ok: false,
      error: store.SECRET_UNREADABLE_MESSAGE,
    });
  });

  it("stops at three enabled targets", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await store.createTarget(
        s3,
        {
          name: `T${i}`,
          config,
          secrets: { secretAccessKey: S3_SECRET },
          enabled: true,
        },
        1,
      );
      expect(r.ok).toBe(true);
    }
    const fourth = await store.createTarget(
      s3,
      {
        name: "T3",
        config,
        secrets: { secretAccessKey: S3_SECRET },
        enabled: true,
      },
      1,
    );
    expect(fourth).toMatchObject({ ok: false, status: 409 });
    // Editing one of the three enabled ones is not a fourth.
    expect(await store.updateTarget(1, { name: "Still on" })).toMatchObject({
      ok: true,
    });
  });
});
