import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockLookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup: mockLookup }));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const enabled = vi.hoisted(() => ({ rows: [] as unknown[] }));
const recordUploadResult = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/backup/targets/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/backup/targets/store")>()),
  listEnabledTargets: vi.fn(async () => enabled.rows),
  recordUploadResult,
}));

const { encryptApiKey } = await import("@/lib/auth/crypto");
const { NOT_ENCRYPTED_MESSAGE } = await import("@/lib/backup/targets/store");
const { backupOpensWithKey, newestLocalBackup, uploadNewestBackup } =
  await import("@/lib/backup/targets/upload-after-backup");

const KEY = "c".repeat(64);
const FALLBACK = "d".repeat(64);
const NAME_OLD = "vulnradar-backup-2026-12-01T00-00-00-000Z.sql.gz.enc";
const NAME_NEW = "vulnradar-backup-2026-12-08T00-00-00-000Z.sql.gz.enc";

function encryptedBackup(plain: Buffer, keyHex = KEY): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([
    Buffer.from("VRBKENC1", "latin1"),
    iv,
    cipher.getAuthTag(),
    body,
  ]);
}

function s3Row(
  id: number,
  bucket: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    provider: "s3",
    preset: "custom",
    name: `Target ${id}`,
    config: {
      preset: "custom",
      endpoint: "https://s3.example.com",
      bucket,
      prefix: "vr",
      accessKeyId: "AKIA",
      pathStyle: true,
    },
    secret_sealed: encryptApiKey(
      JSON.stringify({ secretAccessKey: "s3cr3t-value-abcd" }),
    ),
    secret_last4: "abcd",
    enabled: true,
    allow_private_network: false,
    retention_keep_last: null,
    retention_days: null,
    ...extra,
  };
}

/** Path-style fake S3 keyed by "bucket/key"; the bucket "broken" always fails. */
const stored = new Map<string, number>();
async function fakeS3(input: string, init: RequestInit): Promise<Response> {
  const url = new URL(input);
  const method = init.method ?? "GET";
  const [, bucket, ...rest] = url.pathname.split("/");
  if (bucket === "broken")
    return new Response("<Error><Code>AccessDenied</Code></Error>", {
      status: 403,
    });
  const key = `${bucket}/${decodeURIComponent(rest.join("/"))}`;
  if (method === "PUT") {
    stored.set(key, (await new Response(init.body).arrayBuffer()).byteLength);
    return new Response(null, { status: 200 });
  }
  if (method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers: { "content-length": String(stored.get(key)) },
    });
  }
  if (method === "DELETE") {
    stored.delete(key);
    return new Response(null, { status: 204 });
  }
  const prefix = `${bucket}/${url.searchParams.get("prefix") ?? ""}`;
  const xml = [...stored.keys()]
    .filter((k) => k.startsWith(prefix))
    .map(
      (k) =>
        `<Contents><Key>${k.slice(bucket.length + 1)}</Key><Size>${stored.get(k)}</Size></Contents>`,
    )
    .join("");
  return new Response(
    `<ListBucketResult>${xml}<IsTruncated>false</IsTruncated></ListBucketResult>`,
  );
}

let dir: string;
const fetchMock = vi.fn(fakeS3);
const errors = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "vr-offsite-"));
  vi.stubEnv("BACKUP_DIR", dir);
  vi.stubEnv("API_KEY_ENCRYPTION_KEY", FALLBACK);
  vi.stubEnv("PREVIOUS_API_KEY_ENCRYPTION_KEY", "");
  vi.stubEnv("BACKUP_ENCRYPTION_KEY", KEY);
  mockLookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  recordUploadResult.mockClear();
  errors.mockClear();
  stored.clear();
  enabled.rows = [];
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

describe("uploadNewestBackup", () => {
  it("does nothing, and says nothing, with no enabled target", async () => {
    await writeFile(join(dir, NAME_NEW), encryptedBackup(Buffer.from("x")));
    const log = vi.fn();
    expect(await uploadNewestBackup(log)).toEqual({ attempted: 0, failed: 0 });
    expect(log).not.toHaveBeenCalled();
  });

  it("uploads with the API_KEY_ENCRYPTION_KEY fallback when BACKUP_ENCRYPTION_KEY is not set", async () => {
    // backup-db.mjs already encrypts with the fallback; the copy used to stay
    // on the server anyway (owner decision P17).
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    enabled.rows = [s3Row(1, "one")];
    await writeFile(
      join(dir, NAME_NEW),
      encryptedBackup(Buffer.from("x"), FALLBACK),
    );
    const result = await uploadNewestBackup(vi.fn());
    expect(result).toEqual({ attempted: 1, failed: 0 });
    expect([...stored.keys()]).toEqual([`one/vr/${NAME_NEW}`]);
  });

  it("never sends an unencrypted file under the fallback key either", async () => {
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    enabled.rows = [s3Row(1, "one")];
    await writeFile(join(dir, NAME_NEW), Buffer.from("plain gzip, no header"));
    const result = await uploadNewestBackup(vi.fn());
    expect(result.skipped).toMatch(/not an encrypted backup/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends nothing when neither key is set and records why", async () => {
    enabled.rows = [s3Row(1, "one")];
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "");
    await writeFile(join(dir, NAME_NEW), encryptedBackup(Buffer.from("x")));
    const log = vi.fn();
    const result = await uploadNewestBackup(log);
    expect(result.skipped).toBe(NOT_ENCRYPTED_MESSAGE);
    expect(log).toHaveBeenCalledWith(NOT_ENCRYPTED_MESSAGE);
    expect(NOT_ENCRYPTED_MESSAGE).toBe(
      "Off-site copy skipped: backups are not encrypted (set BACKUP_ENCRYPTION_KEY)",
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalled();
  });

  it("never sends a file that is not an encrypted backup", async () => {
    enabled.rows = [s3Row(1, "one")];
    await writeFile(join(dir, NAME_NEW), Buffer.from("plain gzip, no header"));
    const result = await uploadNewestBackup(vi.fn());
    expect(result.skipped).toMatch(/not an encrypted backup/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the newest backup to <prefix>/<file name> on every target, and one failing does not stop the rest", async () => {
    enabled.rows = [s3Row(1, "broken"), s3Row(2, "two")];
    await writeFile(join(dir, NAME_OLD), encryptedBackup(Buffer.from("old")));
    await writeFile(
      join(dir, NAME_NEW),
      encryptedBackup(Buffer.from("new backup")),
    );
    await writeFile(join(dir, `${NAME_NEW}.json`), "{}");
    const log = vi.fn();

    const result = await uploadNewestBackup(log);

    expect(result).toEqual({ attempted: 2, failed: 1 });
    expect([...stored.keys()]).toEqual([`two/vr/${NAME_NEW}`]);
    expect(recordUploadResult).toHaveBeenCalledWith(
      1,
      expect.stringMatching(/403 \(AccessDenied\)/),
    );
    expect(recordUploadResult).toHaveBeenCalledWith(2, null);
    expect(errors.mock.calls.flat().join(" ")).toMatch(/target 1 failed/);
    expect(log.mock.calls.flat().join("\n")).toMatch(/uploaded to "Target 2"/);
  });

  it("applies the target's retention after the upload", async () => {
    enabled.rows = [s3Row(2, "two", { retention_keep_last: 1 })];
    stored.set(`two/vr/${NAME_OLD}`, 5);
    stored.set("two/vr/notes.txt", 5);
    await writeFile(join(dir, NAME_NEW), encryptedBackup(Buffer.from("new")));
    await uploadNewestBackup(vi.fn());
    expect([...stored.keys()].sort()).toEqual(
      [`two/vr/${NAME_NEW}`, "two/vr/notes.txt"].sort(),
    );
  });

  it("skips a target whose secret no key opens, naming why", async () => {
    enabled.rows = [s3Row(1, "one")];
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "e".repeat(64));
    await writeFile(join(dir, NAME_NEW), encryptedBackup(Buffer.from("x")));
    const result = await uploadNewestBackup(vi.fn());
    expect(result.failed).toBe(1);
    expect(recordUploadResult).toHaveBeenCalledWith(
      1,
      expect.stringMatching(/Enter it again/),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("local files", () => {
  it("picks the newest backup by the time in its name, ignoring sidecars and other files", async () => {
    await writeFile(join(dir, NAME_OLD), "a");
    await writeFile(join(dir, NAME_NEW), "b");
    await writeFile(join(dir, `${NAME_NEW}.json`), "{}");
    await writeFile(join(dir, ".fetch-1.part"), "c");
    expect(await newestLocalBackup()).toBe(NAME_NEW);
  });

  it("opens a backup with BACKUP_ENCRYPTION_KEY only when untouched", async () => {
    const good = join(dir, "good");
    await writeFile(good, encryptedBackup(Buffer.from("x".repeat(100000))));
    expect(await backupOpensWithKey(good)).toBe(true);

    const other = join(dir, "other");
    await writeFile(other, encryptedBackup(Buffer.from("x"), "f".repeat(64)));
    expect(await backupOpensWithKey(other)).toBe(false);

    const tampered = encryptedBackup(Buffer.from("y".repeat(1000)));
    tampered[tampered.length - 1] ^= 1;
    const bad = join(dir, "bad");
    await writeFile(bad, tampered);
    expect(await backupOpensWithKey(bad)).toBe(false);
  });

  it("opens a backup made with the fallback key, whether or not a separate key was set since", async () => {
    const path = join(dir, "fallback");
    await writeFile(path, encryptedBackup(Buffer.from("x"), FALLBACK));
    expect(await backupOpensWithKey(path)).toBe(true);
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    expect(await backupOpensWithKey(path)).toBe(true);
  });

  it("opens nothing when neither key is set", async () => {
    const path = join(dir, "fallback");
    await writeFile(path, encryptedBackup(Buffer.from("x"), FALLBACK));
    vi.stubEnv("BACKUP_ENCRYPTION_KEY", "");
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "");
    vi.stubEnv("PREVIOUS_API_KEY_ENCRYPTION_KEY", FALLBACK);
    expect(await backupOpensWithKey(path)).toBe(false);
  });
});
