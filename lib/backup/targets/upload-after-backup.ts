/**
 * The off-site step of a backup run: send the newest local backup to every
 * enabled target, then apply that target's retention.
 *
 * Only an encrypted backup leaves the server. It is encrypted with
 * BACKUP_ENCRYPTION_KEY, or with the API_KEY_ENCRYPTION_KEY fallback when that
 * is not set; with neither, nothing is sent and the run says why. A file that
 * is not an encrypted backup (wrong name, or no VRBKENC1 header) is never
 * sent either.
 *
 * Each target is tried on its own: one that fails records last_error on its
 * row, is console.error'd (system_error_logs keeps it), and the rest still
 * get their copy. The caller learns whether any failed, which is what the
 * scheduled worker's failure escalator counts.
 *
 * This module is the only importer of the store from a backup run, and
 * lib/backup/run-backup.ts loads it lazily, so a run with no database (the
 * tests, a broken boot) still finishes its local backup.
 */

import { createDecipheriv } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isKeyHex } from "@/lib/auth/key-hex";
import { pluralize } from "@/lib/ui/plural";
import {
  describeTargetError,
  getProvider,
  normalizePrefix,
  objectKey,
  secretsComplete,
  uploadBodyFromFile,
} from "./index";
import { applyRetention, backupTime, REMOTE_BACKUP_NAME } from "./retention";
import {
  NOT_ENCRYPTED_MESSAGE,
  backupsEncrypted,
  listEnabledTargets,
  openSecrets,
  recordUploadResult,
  type BackupTargetRow,
} from "./store";
import { BackupTargetError, type TargetClient, type UploadBody } from "./types";

const MAGIC = Buffer.from("VRBKENC1", "latin1");
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + IV_BYTES + TAG_BYTES;

/** Same resolution as scripts/backup-db.mjs and the admin backup listing. */
export function backupDir(): string {
  return resolve(process.env.BACKUP_DIR || join(process.cwd(), "backups"));
}

/** The newest encrypted backup in BACKUP_DIR, by the time in its name. */
export async function newestLocalBackup(): Promise<string | null> {
  let names: string[];
  try {
    names = await readdir(backupDir());
  } catch {
    return null;
  }
  const newest = names
    .filter((n) => REMOTE_BACKUP_NAME.test(n))
    .sort((a, b) => (backupTime(b) ?? 0) - (backupTime(a) ?? 0))[0];
  return newest ?? null;
}

/** The header backup-db.mjs writes when it encrypts, or null without one. */
async function readHeader(path: string): Promise<Buffer | null> {
  const file = await open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(
      Buffer.alloc(HEADER_BYTES),
      0,
      HEADER_BYTES,
      0,
    );
    return bytesRead === HEADER_BYTES &&
      buffer.subarray(0, MAGIC.length).equals(MAGIC)
      ? buffer
      : null;
  } finally {
    await file.close();
  }
}

export async function hasEncryptionHeader(path: string): Promise<boolean> {
  return (await readHeader(path)) !== null;
}

/**
 * The keys a backup may be encrypted with, in the order
 * scripts/restore-db.mjs backupKeyCandidates tries them, so a fetched copy is
 * kept exactly when the restore will open it. The fallback stays on the list
 * after a separate key is set, for the copies made before it.
 */
function restoreKeys(): string[] {
  const { BACKUP_ENCRYPTION_KEY, API_KEY_ENCRYPTION_KEY } = process.env;
  const primary = BACKUP_ENCRYPTION_KEY || API_KEY_ENCRYPTION_KEY;
  if (!primary) return [];
  return [
    ...new Set([
      primary,
      API_KEY_ENCRYPTION_KEY,
      process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY,
    ]),
  ].filter(isKeyHex);
}

async function opensWith(path: string, header: Buffer, key: string) {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(key, "hex"),
    header.subarray(MAGIC.length, MAGIC.length + IV_BYTES),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAuthTag(header.subarray(MAGIC.length + IV_BYTES));
  try {
    await pipeline(
      createReadStream(path, { start: HEADER_BYTES }),
      decipher,
      new Writable({ write: (_chunk, _enc, done) => done() }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a backup opens with a key the restore will try: its header is read
 * and the whole file is decrypted into nothing, because AES-GCM only proves
 * the key and the bytes at the very end. A fetched copy that fails this is not
 * kept, since it would only fail later, in the middle of a restore.
 */
export async function backupOpensWithKey(path: string): Promise<boolean> {
  const keys = restoreKeys();
  if (keys.length === 0) return false;
  const header = await readHeader(path);
  if (!header) return false;
  for (const key of keys) {
    if (await opensWith(path, header, key)) return true;
  }
  return false;
}

/** A client for a saved target, or a refusal naming what it is missing. */
export function clientFor(row: BackupTargetRow): {
  client: TargetClient;
  prefix: string;
} {
  const provider = getProvider(row.provider);
  if (!provider) throw new BackupTargetError("Unknown provider.");
  const opened = openSecrets(row);
  if (!opened.ok) throw new BackupTargetError(opened.error);
  if (!secretsComplete(provider, opened.secrets)) {
    throw new BackupTargetError("This target has no secret saved.");
  }
  return {
    client: provider.connect({
      config: row.config,
      secrets: opened.secrets,
      allowPrivateNetwork: row.allow_private_network,
    }),
    prefix: normalizePrefix(row.config.prefix) ?? "",
  };
}

export interface OffsiteResult {
  /** Targets the copy was attempted on. */
  attempted: number;
  failed: number;
  /** Why nothing was sent although targets are enabled. */
  skipped?: string;
}

/**
 * Enabled targets and nothing sent is a failure of the off-site copy, not a
 * quiet no-op: it is logged where a failed upload is, so the alert fires.
 */
function skip(message: string, log: (line: string) => void): OffsiteResult {
  log(message);
  console.error(`[backup] ${message}`);
  return { attempted: 0, failed: 0, skipped: message };
}

async function uploadOne(
  row: BackupTargetRow,
  body: UploadBody,
  fileName: string,
  log: (line: string) => void,
): Promise<boolean> {
  try {
    const { client, prefix } = clientFor(row);
    await client.upload(body, objectKey(prefix, fileName));
    await recordUploadResult(row.id, null);
    log(`Off-site copy: uploaded to "${row.name}".`);
    const kept = await applyRetention(client, prefix, {
      keepLast: row.retention_keep_last,
      days: row.retention_days,
    }).catch((err: unknown) => ({
      deleted: 0,
      errors: [describeTargetError(err)],
    }));
    if (kept.deleted > 0) {
      log(
        `Off-site retention on "${row.name}": removed ${pluralize(kept.deleted, "old backup")}.`,
      );
    }
    for (const error of kept.errors) {
      console.error(
        `[backup] Off-site retention on target ${row.id} failed: ${error}`,
      );
    }
    return true;
  } catch (err) {
    const message = describeTargetError(err);
    await recordUploadResult(row.id, message).catch(() => {});
    console.error(
      `[backup] Off-site copy to target ${row.id} failed: ${message}`,
    );
    log(`Off-site copy to "${row.name}" failed: ${message}`);
    return false;
  }
}

/** Upload one local backup (a name in BACKUP_DIR) to every enabled target. */
export async function uploadToEnabledTargets(
  fileName: string,
  log: (line: string) => void,
): Promise<OffsiteResult> {
  const targets = await listEnabledTargets();
  if (targets.length === 0) return { attempted: 0, failed: 0 };
  if (!backupsEncrypted()) return skip(NOT_ENCRYPTED_MESSAGE, log);
  const path = join(backupDir(), fileName);
  if (
    !REMOTE_BACKUP_NAME.test(fileName) ||
    !(await hasEncryptionHeader(path))
  ) {
    return skip(
      `Off-site copy skipped: ${fileName} is not an encrypted backup.`,
      log,
    );
  }
  const body = await uploadBodyFromFile(path);
  let failed = 0;
  for (const row of targets) {
    if (!(await uploadOne(row, body, fileName, log))) failed++;
  }
  return { attempted: targets.length, failed };
}

/** The step a finished backup run calls: the newest backup, every target. */
export async function uploadNewestBackup(
  log: (line: string) => void,
): Promise<OffsiteResult> {
  const newest = await newestLocalBackup();
  if (!newest) {
    const targets = await listEnabledTargets();
    if (targets.length === 0) return { attempted: 0, failed: 0 };
    return skip(
      backupsEncrypted()
        ? "Off-site copy skipped: no encrypted backup was found."
        : NOT_ENCRYPTED_MESSAGE,
      log,
    );
  }
  return uploadToEnabledTargets(newest, log);
}
