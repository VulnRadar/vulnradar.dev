import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BACKUP_TARGET_PROVIDERS,
  BackupTargetError,
  cleanConfig,
  cleanSecrets,
  describeTargetError,
  getProvider,
  normalizePrefix,
  objectKey,
  secretsComplete,
  uploadBodyFromFile,
} from "@/lib/backup/targets";

describe("the registry", () => {
  it("has the three providers this cluster builds, each with config and secret fields", () => {
    expect(Object.keys(BACKUP_TARGET_PROVIDERS).sort()).toEqual([
      "azure_blob",
      "s3",
      "webdav",
    ]);
    for (const p of Object.values(BACKUP_TARGET_PROVIDERS)) {
      expect(p.configFields.length).toBeGreaterThan(0);
      expect(p.secretFields.length).toBeGreaterThan(0);
      expect(p.secretFields.every((f) => f.kind === "secret")).toBe(true);
      expect(p.configFields.some((f) => f.kind === "secret")).toBe(false);
    }
  });

  it("does not resolve inherited names", () => {
    expect(getProvider("toString")).toBeNull();
    expect(getProvider("ftp")).toBeNull();
  });
});

describe("folders and keys", () => {
  it("normalizes slashes and refuses a path that could climb out", () => {
    expect(normalizePrefix(" /backups//daily/ ")).toBe("backups/daily");
    expect(normalizePrefix(undefined)).toBe("");
    expect(normalizePrefix("")).toBe("");
    expect(normalizePrefix("a/../b")).toBeNull();
    expect(normalizePrefix("a\\b")).toBeNull();
    expect(normalizePrefix("a\nb")).toBeNull();
    expect(normalizePrefix(5)).toBeNull();
  });

  it("puts a backup at <prefix>/<file name>", () => {
    expect(objectKey("backups", "vulnradar-backup-x.enc")).toBe(
      "backups/vulnradar-backup-x.enc",
    );
    expect(objectKey("", "f")).toBe("f");
  });
});

describe("cleanConfig", () => {
  const s3 = BACKUP_TARGET_PROVIDERS.s3;

  it("keeps only the provider's own fields, trimmed", () => {
    const result = cleanConfig(s3, {
      preset: "aws",
      region: " eu-west-1 ",
      bucket: "my-backups",
      accessKeyId: "AKIA",
      prefix: "/vulnradar/",
      secretAccessKey: "must not land in config",
      extra: "dropped",
    });
    expect(result).toEqual({
      ok: true,
      config: {
        preset: "aws",
        region: "eu-west-1",
        bucket: "my-backups",
        accessKeyId: "AKIA",
        prefix: "vulnradar",
      },
    });
  });

  it("names a missing required field and a wrong type", () => {
    expect(cleanConfig(s3, { preset: "aws" })).toEqual({
      ok: false,
      error: "Bucket is required.",
    });
    expect(
      cleanConfig(s3, {
        preset: "custom",
        endpoint: "https://x.example.com",
        bucket: "bkt",
        accessKeyId: "a",
        pathStyle: "yes",
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/on or off/) });
    expect(
      cleanConfig(s3, { preset: "gcs", bucket: "bkt", accessKeyId: "a" }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/Choose/) });
  });

  it("runs the provider's own check", () => {
    expect(
      cleanConfig(s3, { preset: "aws", bucket: "bkt", accessKeyId: "a" }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/region/) });
  });
});

describe("secrets", () => {
  it("leaves out empty fields, so an edit can keep the stored value", () => {
    expect(
      cleanSecrets(BACKUP_TARGET_PROVIDERS.azure_blob, {
        accountKey: "",
        sasToken: "sv=1&sig=2",
        other: "dropped",
      }),
    ).toEqual({ ok: true, secrets: { sasToken: "sv=1&sig=2" } });
  });

  it("knows when a set is enough to connect", () => {
    expect(secretsComplete(BACKUP_TARGET_PROVIDERS.s3, {})).toBe(false);
    expect(
      secretsComplete(BACKUP_TARGET_PROVIDERS.s3, { secretAccessKey: "x" }),
    ).toBe(true);
  });
});

describe("uploadBodyFromFile", () => {
  it("takes the digests from the file and streams it again on every open", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vr-target-"));
    try {
      const path = join(dir, "f");
      const bytes = Buffer.from("backup bytes".repeat(1000));
      await writeFile(path, bytes);
      const body = await uploadBodyFromFile(path);
      expect(body.size).toBe(bytes.length);
      expect(body.sha256).toEqual(createHash("sha256").update(bytes).digest());
      expect(body.md5).toEqual(createHash("md5").update(bytes).digest());
      for (let i = 0; i < 2; i++) {
        const read = Buffer.from(await new Response(body.open()).arrayBuffer());
        expect(read).toEqual(bytes);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("describeTargetError", () => {
  it("passes a target error through and reduces anything else to its code", () => {
    expect(describeTargetError(new BackupTargetError("Nope."))).toBe("Nope.");
    expect(
      describeTargetError(
        new TypeError(
          "fetch failed https://acct.blob.core.windows.net/?sig=SECRET",
          {
            cause: { code: "ECONNREFUSED" },
          },
        ),
      ),
    ).toBe("Could not reach the target (ECONNREFUSED).");
    expect(
      describeTargetError(new DOMException("timed out", "TimeoutError")),
    ).toMatch(/in time/);
  });
});
