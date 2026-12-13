/**
 * The Admin > Backup target routes: who may do what (owner decision B3), the
 * impersonation refusal, that no answer or audit row carries a secret, and
 * that the fetch and download routes only accept this target's own backups.
 * The store is mocked here (its rules are tests/lib/backup/targets/store.test.ts
 * and the integration test); requireAdmin runs for real against a faked
 * role lookup, as in the backup route's own test.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/authorization")>();
  return {
    ...actual,
    logAuditAction: (...args: unknown[]) => mockLogAction(...args),
    logAction: (...args: unknown[]) => mockLogAction(...args),
  };
});
vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

const store = vi.hoisted(() => ({
  listTargets: vi.fn(),
  getTarget: vi.fn(),
  createTarget: vi.fn(),
  updateTarget: vi.fn(),
  deleteTarget: vi.fn(),
  listEnabledTargets: vi.fn(),
}));
vi.mock("@/lib/backup/targets/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/backup/targets/store")>()),
  ...store,
}));

const probe = vi.hoisted(() => ({ probeTarget: vi.fn() }));
vi.mock("@/lib/backup/targets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/backup/targets")>()),
  probeTarget: (...args: unknown[]) => probe.probeTarget(...args),
}));

const offsite = vi.hoisted(() => ({
  uploadNewestBackup: vi.fn(async () => ({ attempted: 1, failed: 0 })),
}));
vi.mock("@/lib/backup/targets/upload-after-backup", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/backup/targets/upload-after-backup")
  >()),
  uploadNewestBackup: offsite.uploadNewestBackup,
}));

const collection =
  await import("@/app/api/internal/admin/backup/targets/route");
const one = await import("@/app/api/internal/admin/backup/targets/[id]/route");
const testRoute =
  await import("@/app/api/internal/admin/backup/targets/test/route");
const syncRoute =
  await import("@/app/api/internal/admin/backup/targets/sync/route");
const objectsRoute =
  await import("@/app/api/internal/admin/backup/targets/[id]/objects/route");
const fetchRoute =
  await import("@/app/api/internal/admin/backup/targets/[id]/objects/fetch/route");
const downloadRoute =
  await import("@/app/api/internal/admin/backup/targets/[id]/objects/download/route");
const { __resetForTests, getActiveJobId } =
  await import("@/lib/backup/job-store");

const SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

function signedIn(role: string, impersonatedBy?: number) {
  mockGetSession.mockResolvedValue({ userId: 7, impersonatedBy });
  mockQuery.mockResolvedValue({ rows: [{ id: 7, role, totp_enabled: true }] });
}

function json(body: unknown, method = "POST", url = "http://x/api") {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

const publicTarget = {
  id: 1,
  provider: "s3",
  preset: "aws",
  name: "AWS",
  config: {
    preset: "aws",
    region: "eu-west-1",
    bucket: "bkt",
    accessKeyId: "AKIA",
  },
  secret_last4: "EKEY",
  secret_state: "ok",
  enabled: false,
  allow_private_network: false,
  retention_keep_last: null,
  retention_days: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  __resetForTests();
  vi.stubEnv("BACKUP_ENCRYPTION_KEY", "a".repeat(64));
});

describe("permissions", () => {
  it("refuses a non-admin everything", async () => {
    signedIn("moderator");
    expect((await collection.GET()).status).toBe(403);
    expect((await syncRoute.POST()).status).toBe(403);
  });

  it("refuses an impersonation session, even of an admin", async () => {
    signedIn("super_admin", 99);
    const res = await collection.GET();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ impersonationBlocked: true });
  });

  it("lets an admin list, but only the super admin create, edit, delete and download", async () => {
    signedIn("admin");
    store.listTargets.mockResolvedValue([publicTarget]);
    expect((await collection.GET()).status).toBe(200);
    expect((await collection.POST(json({ provider: "s3" }))).status).toBe(403);
    expect(
      (await one.PATCH(json({ name: "x" }, "PATCH"), params("1"))).status,
    ).toBe(403);
    expect(
      (await one.DELETE(new Request("http://x"), params("1"))).status,
    ).toBe(403);
    expect(
      (await downloadRoute.GET(new Request("http://x/?key=a"), params("1")))
        .status,
    ).toBe(403);
    expect(store.createTarget).not.toHaveBeenCalled();
    expect(store.deleteTarget).not.toHaveBeenCalled();
  });
});

describe("GET /admin/backup/targets", () => {
  it("answers the targets, the provider forms and whether backups are encrypted", async () => {
    signedIn("admin");
    store.listTargets.mockResolvedValue([publicTarget]);
    const body = await (await collection.GET()).json();
    expect(body.targets).toEqual([publicTarget]);
    expect(body.providers.map((p: { id: string }) => p.id).sort()).toEqual([
      "azure_blob",
      "s3",
      "sftp",
      "webdav",
    ]);
    expect(body.maxEnabled).toBe(3);
    expect(body.encrypted).toBe(true);
    expect(body.fallbackKey).toBe(false);
    expect(body.s3Presets.length).toBeGreaterThan(10);
  });

  it("says when backups are encrypted with the API_KEY_ENCRYPTION_KEY fallback", async () => {
    signedIn("admin");
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "b".repeat(64));
    store.listTargets.mockResolvedValue([]);
    const body = await (await collection.GET()).json();
    expect(body.encrypted).toBe(true);
    expect(body.fallbackKey).toBe(true);
  });
});

describe("POST /admin/backup/targets", () => {
  it("creates a target and audits its name and provider, never the secret", async () => {
    signedIn("super_admin");
    store.createTarget.mockResolvedValue({
      ok: true,
      target: publicTarget,
      before: null,
    });
    const res = await collection.POST(
      json({
        provider: "s3",
        name: "AWS",
        config: {
          preset: "aws",
          region: "eu-west-1",
          bucket: "bkt",
          accessKeyId: "AKIA",
        },
        secrets: { secretAccessKey: SECRET },
      }),
    );
    expect(res.status).toBe(201);
    expect(JSON.stringify(await res.json())).not.toContain(SECRET);
    const [, input, createdBy] = store.createTarget.mock.calls[0];
    expect(input.secrets).toEqual({ secretAccessKey: SECRET });
    expect(input.config).not.toHaveProperty("secretAccessKey");
    expect(createdBy).toBe(7);
    expect(mockLogAction).toHaveBeenCalledWith(
      7,
      null,
      "backup_target_created",
      expect.stringContaining('"AWS" (S3-compatible storage)'),
      "127.0.0.1",
    );
    expect(JSON.stringify(mockLogAction.mock.calls)).not.toContain(SECRET);
  });

  it("refuses an unknown provider and a config that does not validate", async () => {
    signedIn("super_admin");
    expect((await collection.POST(json({ provider: "gcs" }))).status).toBe(400);
    const res = await collection.POST(
      json({
        provider: "s3",
        name: "x",
        config: { preset: "aws", bucket: "bkt" },
      }),
    );
    expect(res.status).toBe(400);
    expect(store.createTarget).not.toHaveBeenCalled();
  });

  it("passes the store's refusal on, the cap as a 409", async () => {
    signedIn("super_admin");
    store.createTarget.mockResolvedValue({
      ok: false,
      status: 409,
      error: "Up to 3",
    });
    const res = await collection.POST(
      json({
        provider: "s3",
        name: "x",
        config: {
          preset: "aws",
          region: "eu-west-1",
          bucket: "bkt",
          accessKeyId: "A",
        },
        enabled: true,
      }),
    );
    expect(res.status).toBe(409);
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});

describe("PATCH and DELETE /admin/backup/targets/[id]", () => {
  it("audits the private-network allowance by name", async () => {
    signedIn("super_admin");
    store.getTarget.mockResolvedValue({
      ...publicTarget,
      secret_sealed: "sealed",
    });
    store.updateTarget.mockResolvedValue({
      ok: true,
      before: publicTarget,
      target: { ...publicTarget, allow_private_network: true, enabled: true },
    });
    const res = await one.PATCH(
      json(
        {
          allowPrivateNetwork: true,
          enabled: true,
          secrets: { secretAccessKey: "" },
        },
        "PATCH",
      ),
      params("1"),
    );
    expect(res.status).toBe(200);
    // The empty secret field reached the store as "nothing typed".
    expect(store.updateTarget.mock.calls[0][1].secrets).toEqual({});
    expect(mockLogAction.mock.calls[0][2]).toBe("backup_target_updated");
    expect(mockLogAction.mock.calls[0][3]).toMatch(
      /enabled, private network addresses allowed/,
    );
  });

  it("deletes the row only and says the remote backups stay", async () => {
    signedIn("super_admin");
    store.deleteTarget.mockResolvedValue(publicTarget);
    const res = await one.DELETE(new Request("http://x"), params("1"));
    expect(res.status).toBe(200);
    expect(mockLogAction.mock.calls[0][2]).toBe("backup_target_deleted");
    expect(mockLogAction.mock.calls[0][3]).toMatch(/left in place/);
  });

  it("answers 400 for a malformed id and 404 for a missing target", async () => {
    signedIn("super_admin");
    expect(
      (await one.DELETE(new Request("http://x"), params("1;drop"))).status,
    ).toBe(400);
    store.deleteTarget.mockResolvedValue(null);
    expect(
      (await one.DELETE(new Request("http://x"), params("5"))).status,
    ).toBe(404);
  });
});

describe("POST /admin/backup/targets/test", () => {
  const draft = {
    provider: "webdav",
    config: {
      preset: "nextcloud",
      baseUrl: "https://cloud.example.com",
      username: "u",
    },
    secrets: { password: "app-password" },
  };

  it("tests a draft for an admin and answers a failure as ok: false", async () => {
    signedIn("admin");
    probe.probeTarget.mockResolvedValueOnce(undefined);
    expect(await (await testRoute.POST(json(draft))).json()).toEqual({
      ok: true,
    });
    probe.probeTarget.mockRejectedValueOnce(new Error("socket hang up"));
    expect(await (await testRoute.POST(json(draft))).json()).toEqual({
      ok: false,
      error: "Could not reach the target.",
    });
  });

  it("lets only the super admin test with private network addresses allowed", async () => {
    signedIn("admin");
    const res = await testRoute.POST(
      json({ ...draft, allowPrivateNetwork: true }),
    );
    expect(res.status).toBe(403);
    expect(probe.probeTarget).not.toHaveBeenCalled();
  });

  it("lets only the super admin test a saved target with edits, which would send its stored secret elsewhere", async () => {
    signedIn("admin");
    const elsewhere = {
      id: 1,
      config: { ...draft.config, baseUrl: "https://attacker.example" },
    };
    const refused = await testRoute.POST(json(elsewhere));
    expect(refused.status).toBe(403);
    expect(store.getTarget).not.toHaveBeenCalled();
    expect(probe.probeTarget).not.toHaveBeenCalled();

    store.getTarget.mockResolvedValue({
      ...publicTarget,
      provider: "webdav",
      config: draft.config,
      secret_sealed: null,
    });
    probe.probeTarget.mockResolvedValue(undefined);
    signedIn("super_admin");
    const allowed = await testRoute.POST(
      json({ ...elsewhere, secrets: { password: "typed" } }),
    );
    expect(await allowed.json()).toEqual({ ok: true });
  });

  it("asks for the secret instead of testing without it", async () => {
    signedIn("admin");
    const body = await (
      await testRoute.POST(json({ ...draft, secrets: {} }))
    ).json();
    expect(body).toEqual({
      ok: false,
      error: "Enter the target's secret to test it.",
    });
  });
});

describe("POST /admin/backup/targets/sync", () => {
  it("runs as a backup job, holding the single-flight slot", async () => {
    signedIn("admin");
    store.listEnabledTargets.mockResolvedValue([{ id: 1 }]);
    let release!: () => void;
    offsite.uploadNewestBackup.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ attempted: 1, failed: 0 });
        }),
    );
    const res = await syncRoute.POST();
    expect(res.status).toBe(202);
    expect(getActiveJobId()).toBe((await res.json()).jobId);
    expect((await syncRoute.POST()).status).toBe(409);
    release();
    await vi.waitFor(() => expect(getActiveJobId()).toBeNull());
  });

  it("refuses when no target is enabled", async () => {
    signedIn("admin");
    store.listEnabledTargets.mockResolvedValue([]);
    expect((await syncRoute.POST()).status).toBe(400);
  });
});

describe("objects, fetch and download", () => {
  const row = {
    ...publicTarget,
    config: { ...publicTarget.config, prefix: "vr" },
    secret_sealed: null,
  };

  it("refuses a target with no secret before contacting it", async () => {
    signedIn("admin");
    store.getTarget.mockResolvedValue(row);
    const res = await objectsRoute.GET(new Request("http://x"), params("1"));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/no secret/);
  });

  it("fetches and downloads only this target's own backups", async () => {
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "b".repeat(64));
    const { encryptApiKey } = await import("@/lib/auth/crypto");
    store.getTarget.mockResolvedValue({
      ...row,
      secret_sealed: encryptApiKey(JSON.stringify({ secretAccessKey: SECRET })),
    });
    for (const key of [
      "vr/../etc/passwd",
      "other/vulnradar-backup-2026-12-01T00-00-00-000Z.sql.gz.enc",
      "vr/notes.txt",
    ]) {
      signedIn("admin");
      const fetched = await fetchRoute.POST(json({ key }), params("1"));
      expect(fetched.status, key).toBe(400);
      signedIn("super_admin");
      const downloaded = await downloadRoute.GET(
        new Request(`http://x/?key=${encodeURIComponent(key)}`),
        params("1"),
      );
      expect(downloaded.status, key).toBe(400);
    }
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("refuses to fetch while backups are not encrypted", async () => {
    signedIn("admin");
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "");
    store.getTarget.mockResolvedValue(row);
    const res = await fetchRoute.POST(json({ key: "x" }), params("1"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not encrypted/);
  });
});
