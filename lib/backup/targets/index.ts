/**
 * The registry of off-site backup providers, and what every provider shares:
 * checking a submitted config against the provider's fields, the object key a
 * backup is stored under, the body an upload sends, and the probe that tests
 * a target.
 */

import { randomBytes, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { azureBlobProvider } from "./azure-blob";
import { s3Provider } from "./s3";
import { sftpProvider } from "./sftp";
import { webdavProvider } from "./webdav";
import {
  BackupTargetError,
  type BackupTargetProvider,
  type BackupTargetProviderId,
  type TargetClient,
  type UploadBody,
} from "./types";

export const BACKUP_TARGET_PROVIDERS: Readonly<
  Record<BackupTargetProviderId, BackupTargetProvider>
> = {
  s3: s3Provider,
  azure_blob: azureBlobProvider,
  sftp: sftpProvider,
  webdav: webdavProvider,
};

export function getProvider(id: unknown): BackupTargetProvider | null {
  return typeof id === "string" &&
    Object.prototype.hasOwnProperty.call(BACKUP_TARGET_PROVIDERS, id)
    ? BACKUP_TARGET_PROVIDERS[id as BackupTargetProviderId]
    : null;
}

/** Up to 3 enabled at once (owner decision B2): two providers is the point. */
export const MAX_ENABLED_TARGETS = 3;

const MAX_FIELD_LENGTH = 500;
const MAX_SECRET_LENGTH = 4096;

/**
 * A folder prefix with no leading, trailing or doubled slashes. Null when it
 * could climb out of where it points ("..") or is not a plain path.
 */
export function normalizePrefix(value: unknown): string | null {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const parts = value.trim().split("/").filter(Boolean);
  const unsafe = (p: string) =>
    p === "." ||
    p === ".." ||
    p.includes("\\") ||
    Array.from(p).some((c) => c.charCodeAt(0) < 0x20 || c === "\x7f");
  if (parts.some(unsafe)) {
    return null;
  }
  return parts.join("/");
}

/** Where a backup file goes: <prefix>/<file name>. */
export function objectKey(prefix: string, fileName: string): string {
  return prefix ? `${prefix}/${fileName}` : fileName;
}

/**
 * The submitted config reduced to the provider's own fields, each of the
 * field's kind, or the message saying what is wrong. Unknown keys are dropped,
 * so nothing outside the form is ever stored.
 */
export function cleanConfig(
  provider: BackupTargetProvider,
  input: unknown,
):
  { ok: true; config: Record<string, unknown> } | { ok: false; error: string } {
  const raw =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  const config: Record<string, unknown> = {};
  for (const field of provider.configFields) {
    const value = raw[field.name];
    if (value === undefined || value === null || value === "") {
      if (field.required) {
        return { ok: false, error: `${field.label} is required.` };
      }
      continue;
    }
    if (field.kind === "boolean") {
      if (typeof value !== "boolean") {
        return { ok: false, error: `${field.label} must be on or off.` };
      }
      config[field.name] = value;
    } else if (field.kind === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return { ok: false, error: `${field.label} must be a number.` };
      }
      config[field.name] = value;
    } else {
      if (typeof value !== "string" || value.length > MAX_FIELD_LENGTH) {
        return { ok: false, error: `${field.label} is not valid.` };
      }
      if (
        field.kind === "select" &&
        !field.options?.some((o) => o.value === value)
      ) {
        return { ok: false, error: `Choose a value for ${field.label}.` };
      }
      config[field.name] = value.trim();
    }
  }
  const prefix = normalizePrefix(config.prefix);
  if (prefix === null) {
    return { ok: false, error: "The folder is not a valid path." };
  }
  if (prefix) config.prefix = prefix;
  else delete config.prefix;
  const problem = provider.validate?.(config) ?? null;
  return problem ? { ok: false, error: problem } : { ok: true, config };
}

/**
 * The submitted secrets reduced to the provider's secret fields. An empty
 * field is left out, which is what lets an edit keep the stored value.
 */
export function cleanSecrets(
  provider: BackupTargetProvider,
  input: unknown,
):
  { ok: true; secrets: Record<string, string> } | { ok: false; error: string } {
  const raw =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  const secrets: Record<string, string> = {};
  for (const field of provider.secretFields) {
    const value = raw[field.name];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || value.length > MAX_SECRET_LENGTH) {
      return { ok: false, error: `${field.label} is not valid.` };
    }
    secrets[field.name] = value.trim();
  }
  return { ok: true, secrets };
}

/** Whether a set of secrets is enough to connect with. */
export function secretsComplete(
  provider: BackupTargetProvider,
  secrets: Record<string, string>,
): boolean {
  if (provider.secretsComplete) return provider.secretsComplete(secrets);
  return provider.secretFields.every((f) => !f.required || !!secrets[f.name]);
}

async function digests(
  open: () => NodeJS.ReadableStream,
): Promise<{ sha256: Buffer; md5: Buffer }> {
  const sha = createHash("sha256");
  const md5 = createHash("md5");
  for await (const chunk of open()) {
    sha.update(chunk as Buffer);
    md5.update(chunk as Buffer);
  }
  return { sha256: sha.digest(), md5: md5.digest() };
}

/**
 * An upload body for a file on disk. The file is read once for its digests
 * and again for each upload, so a multi-gigabyte backup is never held in memory.
 */
export async function uploadBodyFromFile(path: string): Promise<UploadBody> {
  const { size } = await stat(path);
  const open = () => createReadStream(path);
  return {
    size,
    ...(await digests(open)),
    open: () => Readable.toWeb(open()) as ReadableStream<Uint8Array>,
  };
}

export function uploadBodyFromBuffer(bytes: Buffer): UploadBody {
  return {
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest(),
    md5: createHash("md5").update(bytes).digest(),
    open: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(bytes));
          controller.close();
        },
      }),
  };
}

/**
 * The test every provider gets: write a small probe object under the target's
 * folder, read its size back from a listing, delete it. Proves the address,
 * the credentials and the write, list and delete permissions retention needs.
 */
export async function probeTarget(
  client: TargetClient,
  prefix: string,
): Promise<void> {
  const name = `vulnradar-probe-${randomBytes(8).toString("hex")}`;
  const key = objectKey(prefix, name);
  const bytes = Buffer.from(
    `VulnRadar backup target test ${new Date().toISOString()}\n`,
  );
  await client.upload(uploadBodyFromBuffer(bytes), key);
  try {
    const found = (await client.list(prefix)).find((o) => o.key === key);
    if (!found) {
      throw new BackupTargetError(
        "The test file was written but does not appear in the listing.",
      );
    }
    if (found.size !== bytes.length) {
      throw new BackupTargetError(
        `The test file reads back as ${found.size} bytes, not ${bytes.length}.`,
      );
    }
  } finally {
    await client.remove(key);
  }
}

/**
 * A failure as an admin reads it. A BackupTargetError is already written for
 * them; anything else (a socket error, a timeout) is named by its code only,
 * so a message can never carry a URL with a SAS token in it.
 */
export function describeTargetError(err: unknown): string {
  if (err instanceof BackupTargetError) return err.message;
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return "The target did not answer in time.";
    }
    const code = (err.cause as { code?: unknown } | undefined)?.code;
    return typeof code === "string"
      ? `Could not reach the target (${code}).`
      : "Could not reach the target.";
  }
  return "Could not reach the target.";
}

export { BackupTargetError };
export type { BackupTargetProvider, TargetClient };
