#!/usr/bin/env node

/**
 * VulnRadar — Database backup.
 *
 * AUDIT-010, production-readiness #1: this app previously had NO backup or
 * disaster-recovery mechanism at all. Every customer's password hashes,
 * Stripe billing history, API keys, and scan history lived in one Postgres
 * instance with no scheduled dump, no offsite copy, and no restore path.
 *
 * What this does: SQL dump -> gzip -> AES-256-GCM encryption (on by default,
 * see BACKUP_ENCRYPTION_KEY below) -> local file under BACKUP_DIR, prunes
 * local backups past BACKUP_RETENTION_DAYS,
 * and (optional) uploads the result to BACKUP_OFFSITE_UPLOAD_URL via a plain
 * HTTP PUT. That URL is deliberately provider-agnostic: a presigned S3/R2/B2
 * PUT URL, or any receiver that accepts one, works identically -- this app
 * never needs to hold long-lived cloud credentials to get an offsite copy.
 *
 * Two ways to produce that SQL dump
 * ---------------------------------
 * `pg_dump` whenever it is installed: it is the more complete tool and stays
 * the default. When it is NOT installed the built-in JavaScript dumper
 * (scripts/_lib/_lib.sql-backup.mjs) runs instead, automatically, and says so.
 * That is not a nicety: Pterodactyl and Pelican panel installs run from source
 * on a Node egg whose image the operator cannot change and has no root in, so
 * postgresql-client can never be added there and this script used to fail
 * outright, leaving those installs with no backup at all. The JavaScript path
 * emits plain SQL in pg_dump's own shape (a SET preamble, DDL, COPY blocks,
 * setval calls), so the file it writes restores with psql, pgAdmin, DBeaver or
 * a managed provider's importer just like a pg_dump one -- and with
 * `npm run db:restore`, which needs no psql either. It covers the public
 * schema only; see DUMP_LIMITS_NOTICE for exactly what it leaves out.
 *
 * Encryption, gzip, retention and offsite upload are identical on both paths.
 *
 * Restore with: node scripts/restore-db.mjs --file=<path>
 *
 * Usage:
 *   node scripts/backup-db.mjs
 *   node scripts/backup-db.mjs --dir=/custom/backups
 *   node scripts/backup-db.mjs --js
 *                       force the built-in dumper even if pg_dump is installed
 *                       (same as BACKUP_FORCE_JS=1)
 *   node scripts/backup-db.mjs --allow-incomplete
 *                       let the built-in dumper write a file even though the
 *                       database holds objects it cannot represent (it
 *                       refuses by default)
 *
 * Env vars (all optional except DATABASE_URL):
 *   BACKUP_DIR                 Local directory for backups. Default: ./backups
 *   BACKUP_RETENTION_DAYS      Local backups older than this are deleted after
 *                               a successful run. Default: 14. Set to 0 to keep
 *                               everything.
 *   BACKUP_ENCRYPTION_KEY      64-char hex string (32 bytes). Same shape as
 *                               API_KEY_ENCRYPTION_KEY -- generate with:
 *                               node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 *                               The dump is encrypted before being written to
 *                               disk or uploaded. When this is unset the script
 *                               falls back to API_KEY_ENCRYPTION_KEY (the app's
 *                               required base key), so backups are encrypted by
 *                               default rather than silently written in
 *                               plaintext. A separate BACKUP_ENCRYPTION_KEY is
 *                               still recommended for defense in depth: it keeps
 *                               the key that decrypts the backups distinct from
 *                               the one that decrypts the live DB's stored
 *                               secrets, so leaking one does not expose the
 *                               other. (Same fallback shape AUTH_SECRET uses.)
 *                               Deliberately an env var, never a runtime admin
 *                               setting -- storing the key that decrypts the
 *                               database's own backups IN that same database is
 *                               a chicken-and-egg security smell.
 *   BACKUP_OFFSITE_UPLOAD_URL  A presigned PUT URL (or any HTTP receiver).
 *                               When set, the finished backup file is PUT
 *                               there after the local write succeeds. It is
 *                               one object: an encrypted file carries its own
 *                               IV and auth tag (see BACKUP_HEADER_BYTES),
 *                               because a presigned URL authorises exactly
 *                               one path. A failed upload fails the run,
 *                               unless --upload-may-fail is given, which the
 *                               backup before an update does.
 *   BACKUP_FORCE_JS            "1" forces the built-in JavaScript dumper even
 *                               where pg_dump exists. The env var exists as
 *                               well as --js because the admin panel spawns
 *                               this script with no arguments (see
 *                               lib/backup/run-backup.ts), so a flag alone
 *                               would be unreachable from there. Deliberately
 *                               a script-level env var and not a
 *                               SETTINGS_REGISTRY entry, exactly like the
 *                               other BACKUP_* values above.
 */
import { spawn } from "node:child_process";
import { createGzip } from "node:zlib";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { loadEnv, requireDatabaseUrl, ROOT } from "./_lib/_lib.env.mjs";
import pg from "pg";
import {
  createPool,
  pgPoolOptions,
  pgToolConnection,
} from "./_lib/_lib.db.mjs";
import { getProjectMeta } from "./_lib/_lib.meta.mjs";
import { isValidKeyHex } from "./_lib/_lib.2fa-crypto-mirror.mjs";
import {
  generateSqlDump,
  DUMP_LIMITS_NOTICE,
} from "./_lib/_lib.sql-backup.mjs";

/**
 * Smallest file that could plausibly hold a dump. A gzip stream carrying no
 * data is 20 bytes, which is exactly what a failed run used to leave behind,
 * so anything in that region is an empty artefact rather than a backup.
 */
const MIN_USABLE_BACKUP_BYTES = 512;
import {
  banner,
  info,
  success,
  warn,
  error,
  section,
} from "./_lib/_lib.output.mjs";

// Exported so the pre-migration backup path (scripts/_lib/_lib.backup.mjs)
// writes the same `.json` sidecar this file does, rather than hardcoding a
// second copy of the algorithm name that could drift from it.
export const ENCRYPTION_ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

/**
 * What an encrypted backup starts with: magic, IV, auth tag, then ciphertext.
 *
 * The auth tag does not exist until the last byte has been encrypted, so the
 * space is reserved when the file is opened and filled in afterwards rather
 * than the tag trailing the data: a reader can then learn everything it needs
 * from the first bytes, and a run killed before the stamp leaves zeroes, which
 * no reader will take for a header.
 */
const BACKUP_MAGIC = Buffer.from("VRBKENC1", "latin1");
export const BACKUP_HEADER_BYTES =
  BACKUP_MAGIC.length + IV_LENGTH + AUTH_TAG_LENGTH;

/**
 * Read the header off the first bytes of a file, or null when it has none
 * (a backup from before the header existed, which relies on its sidecar).
 * Exported for tests and for restore.
 */
export function parseBackupHeader(bytes) {
  if (
    bytes.length < BACKUP_HEADER_BYTES ||
    !bytes.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)
  ) {
    return null;
  }
  const tagStart = BACKUP_MAGIC.length + IV_LENGTH;
  return {
    iv: bytes.subarray(BACKUP_MAGIC.length, tagStart).toString("hex"),
    authTag: bytes.subarray(tagStart, BACKUP_HEADER_BYTES).toString("hex"),
    payloadOffset: BACKUP_HEADER_BYTES,
  };
}

/** `vulnradar-backup-<ISO-with-safe-chars>.sql.gz`. Exported for tests. */
export function backupFileName(date = new Date()) {
  const iso = date.toISOString().replace(/[:.]/g, "-");
  return `vulnradar-backup-${iso}.sql.gz`;
}

/**
 * Given a directory listing's { name, mtimeMs } entries, return the names of
 * every VulnRadar backup file older than retentionDays. retentionDays <= 0
 * disables pruning entirely (returns []). Exported for tests -- pure
 * function, no filesystem access.
 */
export function selectExpiredBackups(entries, retentionDays, now = new Date()) {
  if (!retentionDays || retentionDays <= 0) return [];
  const cutoffMs = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
  return entries
    .filter((e) => e.name.startsWith("vulnradar-backup-"))
    .filter((e) => e.mtimeMs < cutoffMs)
    .map((e) => e.name);
}

/**
 * AES-256-GCM cipher for one backup. Returns the cipher stream plus a
 * function that resolves the hex-encoded IV/authTag once the stream has
 * finished -- the auth tag is only available after every byte has been
 * written, so it can't be read up front. Exported for tests.
 */
export function createBackupCipher(hexKey) {
  if (!isValidKeyHex(hexKey)) {
    throw new Error(
      "BACKUP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).",
    );
  }
  const key = Buffer.from(hexKey, "hex");
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ENCRYPTION_ALGORITHM, key, iv);
  return {
    cipher,
    ivHex: iv.toString("hex"),
    getAuthTagHex: () => cipher.getAuthTag().toString("hex"),
  };
}

/**
 * Map a pg_dump spawn error to an actionable message. A bare ENOENT means the
 * `pg_dump` binary isn't installed / on PATH -- common on minimal Node images
 * (e.g. the Pterodactyl Node egg) that ship without the postgresql-client
 * package -- which otherwise surfaces as a cryptic failure with no backups
 * written. Deliberately names the package to install, not a server path.
 * Exported for tests.
 */
export function describePgDumpError(err) {
  if (err && err.code === "ENOENT") {
    return new Error(
      "pg_dump not found. Database backups prefer the postgresql-client " +
        "package (which provides pg_dump) to be installed and on PATH in the " +
        "container/image. Minimal Node images (e.g. the Pterodactyl Node egg) " +
        "do not include it by default. Re-run with --js (or BACKUP_FORCE_JS=1) " +
        "to use the built-in JavaScript dumper instead. See the self-hosting " +
        "docs.",
    );
  }
  return err;
}

/**
 * The major version of the `pg_dump` on PATH, or null when there is none.
 *
 * Probed up front rather than discovered by letting the real dump fail,
 * because the destination file is created before pg_dump writes a byte: a
 * post-hoc discovery would mean creating a file, failing, deleting it and
 * starting again, with a confusing error in the log in between.
 *
 * Two things steer the run to the JavaScript dumper: a missing binary, and one
 * older than the server, which pg_dump refuses to dump. Any other pg_dump
 * failure (no permission, a broken connection) is reported as the failure it
 * is; silently downgrading the format because a real error happened would hide
 * a problem the operator needs to see.
 */
export function pgDumpMajor() {
  return new Promise((resolvePromise) => {
    let probe;
    let out = "";
    try {
      probe = spawn("pg_dump", ["--version"], {
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      resolvePromise(null);
      return;
    }
    probe.stdout?.on("data", (chunk) => {
      out += chunk;
    });
    probe.on("error", () => resolvePromise(null));
    probe.on("close", (code) => {
      const major = Number(out.match(/\(PostgreSQL\) (\d+)/)?.[1]);
      resolvePromise(code === 0 && major ? major : null);
    });
  });
}

/** The server's major version, or null when it cannot be read. */
async function serverMajor(connectionString) {
  const pool = new pg.Pool({
    ...pgPoolOptions(connectionString),
    connectionTimeoutMillis: 10000,
  });
  try {
    const res = await pool.query("SHOW server_version_num");
    return Math.floor(Number(res.rows[0].server_version_num) / 10000);
  } catch {
    return null;
  } finally {
    await pool.end().catch(() => {});
  }
}

/**
 * Which dumper this run uses, and what to tell the operator when it is not
 * pg_dump. A server that does not answer is left to pg_dump, whose own message
 * says what is wrong. Shared with db:migrate's backup (_lib/_lib.backup.mjs).
 */
export async function chooseDumper(connectionString) {
  const client = await pgDumpMajor();
  if (client === null) {
    return { usePgDump: false, reason: "pg_dump is not installed here" };
  }
  const server = await serverMajor(connectionString);
  if (server !== null && server > client) {
    return {
      usePgDump: false,
      reason: `pg_dump ${client} cannot dump a PostgreSQL ${server} server`,
    };
  }
  return { usePgDump: true, reason: null };
}

/** Inverse of createBackupCipher, for restore. Exported for tests. */
export function createBackupDecipher(hexKey, ivHex, authTagHex) {
  const key = Buffer.from(hexKey, "hex");
  const iv = Buffer.from(ivHex, "hex");
  // The length is pinned because a sidecar is unauthenticated and GCM would
  // otherwise accept a tag cut down to 4 bytes from whoever edited it.
  const decipher = createDecipheriv(ENCRYPTION_ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));
  return decipher;
}

/**
 * A dump is written under this prefix and renamed when it is whole. Nothing
 * that lists backups matches the prefix, so a run killed halfway cannot leave
 * a file that passes for one.
 */
const PARTIAL_PREFIX = "partial-";
/** A dump still being written is touched all the time. */
const PARTIAL_LEFT_BEHIND_MS = 10 * 60 * 1000;

/** Delete what a killed run left behind. Exported for tests. */
export async function removeAbandonedPartials(dir, now = Date.now()) {
  for (const name of await readdir(dir)) {
    if (!name.startsWith(`${PARTIAL_PREFIX}vulnradar-backup-`)) continue;
    const s = await stat(join(dir, name)).catch(() => null);
    if (s && now - s.mtimeMs > PARTIAL_LEFT_BEHIND_MS) {
      await unlink(join(dir, name)).catch(() => {});
    }
  }
}

async function pruneOldBackups(dir, retentionDays) {
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  const entries = await Promise.all(
    names.map(async (name) => {
      const s = await stat(join(dir, name)).catch(() => null);
      return s ? { name, mtimeMs: s.mtimeMs } : null;
    }),
  );
  const expired = selectExpiredBackups(entries.filter(Boolean), retentionDays);
  for (const name of expired) {
    await unlink(join(dir, name)).catch(() => {});
    info(`Pruned expired local backup: ${name}`);
  }
}

/**
 * Fill in the header reserved at the start of the file, then write the sidecar.
 * The sidecar is only a convenience for whoever is looking at the local
 * directory: everything restore needs is in the file. Exported for tests.
 */
export async function finishEncryptedBackup(filePath, cipherInfo) {
  const authTag = cipherInfo.getAuthTagHex();
  const header = Buffer.concat([
    BACKUP_MAGIC,
    Buffer.from(cipherInfo.ivHex, "hex"),
    Buffer.from(authTag, "hex"),
  ]);
  const file = await open(filePath, "r+");
  try {
    await file.write(header, 0, header.length, 0);
  } finally {
    await file.close();
  }
  await writeFile(
    `${filePath}.json`,
    JSON.stringify(
      {
        algorithm: ENCRYPTION_ALGORITHM,
        iv: cipherInfo.ivHex,
        authTag,
        payloadOffset: BACKUP_HEADER_BYTES,
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    ) + "\n",
  );
}

/**
 * PUT the finished file. Exported for tests.
 *
 * The length is sent explicitly because a stream body otherwise goes out
 * chunked, and S3 answers a chunked PUT with 501, on the presigned URLs this
 * setting exists for.
 */
export async function uploadOffsite(filePath, url, signal) {
  const { size } = await stat(filePath);
  const res = await fetch(url, {
    method: "PUT",
    body: createReadStream(filePath),
    duplex: "half",
    signal,
    headers: { "content-length": String(size) },
  });
  if (!res.ok) {
    throw new Error(`Offsite upload failed: HTTP ${res.status}`);
  }
}

async function runBackup() {
  banner("VulnRadar Database Backup");

  loadEnv();
  requireDatabaseUrl();

  const args = process.argv.slice(2);
  const dirArg = args
    .find((a) => a.startsWith("--dir="))
    ?.slice("--dir=".length);
  const backupDir = resolve(
    dirArg || process.env.BACKUP_DIR || join(ROOT, "backups"),
  );
  const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS ?? 14);
  // Fall back to the app's required base key (API_KEY_ENCRYPTION_KEY) when no
  // dedicated BACKUP_ENCRYPTION_KEY is set, so backups are encrypted by default
  // instead of silently written in plaintext. Both are the same 64-char-hex /
  // 32-byte AES-256 shape createBackupCipher validates. A separate
  // BACKUP_ENCRYPTION_KEY is still recommended for defense in depth (see the
  // header comment); restore-db.mjs uses the identical resolution so a backup
  // encrypted with the base-key fallback can always be decrypted again.
  const encryptionKey =
    process.env.BACKUP_ENCRYPTION_KEY ||
    process.env.API_KEY_ENCRYPTION_KEY ||
    null;
  const offsiteUrl = process.env.BACKUP_OFFSITE_UPLOAD_URL || null;

  await mkdir(backupDir, { recursive: true });

  const baseName = backupFileName();
  const finalName = encryptionKey ? `${baseName}.enc` : baseName;
  const finalPath = join(backupDir, finalName);
  const partialPath = join(backupDir, `${PARTIAL_PREFIX}${finalName}`);
  await removeAbandonedPartials(backupDir);

  section("Dumping");
  // Deliberately logs the filename, not the full finalPath: this stdout
  // stream is piped verbatim into the admin-panel job log (see
  // lib/backup/run-backup.ts + GET /api/v3/admin/backup), which the
  // browser can read. The absolute path on the server's disk must never
  // reach the client -- see the same rule for BACKUP_DIR in that route.
  info(`Target: ${finalName}`);

  const forceJs = args.includes("--js") || process.env.BACKUP_FORCE_JS === "1";
  const allowIncomplete = args.includes("--allow-incomplete");
  // The probe runs before anything is created, so the choice of path is made
  // once and logged once rather than discovered by a failure.
  const { usePgDump, reason } = forceJs
    ? { usePgDump: false, reason: null }
    : await chooseDumper(process.env.DATABASE_URL);
  if (forceJs) {
    info("Using the built-in JavaScript dumper (--js / BACKUP_FORCE_JS=1).");
  } else if (usePgDump) {
    info("Using pg_dump.");
  } else {
    warn(
      `${reason}, so the built-in JavaScript dumper is ` +
        "being used instead. It writes plain SQL that psql, pgAdmin, DBeaver " +
        "and node scripts/restore-db.mjs can all import.",
    );
  }
  if (!usePgDump) for (const line of DUMP_LIMITS_NOTICE) info(line);

  const gzip = createGzip();

  let cipherInfo = null;
  // Everything downstream of the dump source, shared by both paths verbatim:
  // gzip, optional AES-256-GCM, the file. That is what keeps encryption,
  // retention and offsite upload from quietly becoming pg_dump-only features.
  const tail = [gzip];
  if (encryptionKey) {
    cipherInfo = createBackupCipher(encryptionKey);
    tail.push(cipherInfo.cipher);
  }
  // Opened after the key is known to be usable, so a malformed key cannot
  // leave an empty file for the admin panel to list as a backup.
  const dest = createWriteStream(partialPath);
  if (cipherInfo) dest.write(Buffer.alloc(BACKUP_HEADER_BYTES));
  tail.push(dest);

  // Removes the half-written artefact and its sidecar. Every throw below has
  // to go through this: the file already exists by the time any of them can
  // fire, because createWriteStream(partialPath) created it above.
  const discardPartial = async () => {
    await unlink(partialPath).catch(() => {});
    await unlink(`${partialPath}.json`).catch(() => {});
  };

  if (usePgDump) {
    // Keep the DB password out of pg_dump's argv (visible via `ps` on a shared
    // host); libpq reads it from PGPASSWORD in the child env instead. The same
    // env carries the TLS rule, so a URL's sslmode cannot loosen it.
    const { connArg, env, cleanup } = await pgToolConnection(
      process.env.DATABASE_URL,
    );
    const pgDump = spawn(
      "pg_dump",
      ["--no-owner", "--no-privileges", "--format=plain", connArg],
      { stdio: ["ignore", "pipe", "pipe"], env },
    );
    let stderrOutput = "";
    pgDump.stderr.on("data", (chunk) => {
      stderrOutput += chunk.toString();
    });

    // spawn() reports a missing binary asynchronously via an 'error' event,
    // not a throw. Capture it (mapped to a clear message) rather than
    // rejecting, so whichever unwinds first -- this event or the pipeline
    // teardown it triggers -- the actionable message still wins. This
    // stdout/stderr also streams verbatim into the admin-panel job log via
    // lib/backup/run-backup.ts.
    let spawnError = null;
    const exitCodePromise = new Promise((resolvePromise) => {
      pgDump.on("error", (err) => {
        spawnError = describePgDumpError(err);
        resolvePromise(-1);
      });
      pgDump.on("close", (code) => resolvePromise(code));
    }).finally(() => cleanup().catch(() => {}));

    try {
      await pipeline([pgDump.stdout, ...tail]);
    } catch (err) {
      // A failed spawn also tears the pipeline down; wait for the child's own
      // 'error' event so its clearer message wins over the generic
      // stream-teardown error.
      await exitCodePromise;
      await discardPartial();
      throw spawnError || describePgDumpError(err);
    }
    const exitCode = await exitCodePromise;
    if (spawnError) {
      await discardPartial();
      throw spawnError;
    }
    if (exitCode !== 0) {
      await discardPartial();
      throw new Error(
        `pg_dump exited with code ${exitCode}: ${stderrOutput.trim()}`,
      );
    }
  } else {
    // No child process at all: the dump is produced over the same `pg`
    // connection the app already uses, which is the whole point on a host
    // where no postgresql-client binary exists or can be installed.
    const pool = createPool();
    let client = null;
    try {
      client = await pool.connect();
      const source = Readable.from(
        generateSqlDump({
          client,
          meta: { appVersion: getProjectMeta().version },
          allowIncomplete,
          onLog: info,
          onWarn: warn,
        }),
        // Byte mode, not object mode: it is what gives the pipeline real
        // backpressure, so a slow disk throttles the reader instead of
        // letting pages queue up in memory.
        { objectMode: false },
      );
      await pipeline([source, ...tail]);
    } catch (err) {
      await discardPartial();
      throw err;
    } finally {
      client?.release();
      await pool.end().catch(() => {});
    }
  }

  if (cipherInfo) {
    try {
      await finishEncryptedBackup(partialPath, cipherInfo);
    } catch (err) {
      await discardPartial();
      throw err;
    }
  }

  const written = await stat(partialPath);

  // A dump can succeed and still leave nothing worth keeping (an empty
  // database, a dump that produced only a gzip header, a truncated stream that
  // closed cleanly). A file that small cannot contain a schema, so treating it
  // as a backup is the same lie as keeping the failed ones: it is counted in
  // the admin list and it would restore nothing. MIN_USABLE_BACKUP_BYTES is
  // deliberately low, since it only has to catch "there is no dump in here",
  // not judge whether a real dump is complete. Applies to both paths: the
  // built-in dumper can be pointed at an empty database just as easily.
  if (written.size < MIN_USABLE_BACKUP_BYTES) {
    await discardPartial();
    throw new Error(
      `The dump finished but wrote only ${written.size} bytes, which cannot ` +
        `contain a usable dump. Nothing was kept. Check that DATABASE_URL ` +
        `points at a database with tables and that it can be read.`,
    );
  }

  // The backup last: its name appearing is what says it is whole.
  if (cipherInfo) await rename(`${partialPath}.json`, `${finalPath}.json`);
  await rename(partialPath, finalPath);

  success(
    `Wrote ${finalName} (${(written.size / 1024 / 1024).toFixed(2)} MB)${
      cipherInfo ? ", encrypted" : ""
    }${usePgDump ? "" : ", built-in SQL dumper"}`,
  );

  if (offsiteUrl) {
    section("Offsite upload");
    // An update waits for this run, which is stopped after 30 minutes
    // (lib/backup/run-backup.ts), so its upload gets a short time.
    const mayFail = args.includes("--upload-may-fail");
    try {
      await uploadOffsite(
        finalPath,
        offsiteUrl,
        mayFail ? AbortSignal.timeout(5 * 60 * 1000) : undefined,
      );
      success("Offsite upload complete.");
    } catch (err) {
      if (!mayFail) throw err;
      warn(`${err.message}. The local backup is complete.`);
    }
  }

  section("Retention");
  if (retentionDays > 0) {
    await pruneOldBackups(backupDir, retentionDays);
  } else {
    info("Retention pruning disabled (BACKUP_RETENTION_DAYS=0).");
  }

  success("Backup complete.");
}

// pathToFileURL, not a "file://" template. On Windows process.argv[1] is a
// backslashed drive path (C:\repo\scripts\backup-db.mjs), so the template
// produced "file://C:\repo\..." while import.meta.url is
// "file:///C:/repo/...". The two could never be equal, so this guard was false
// and the script exited 0 having done nothing at all: no output, no error, and
// an admin panel that reported a successful backup. It matched on Linux, which
// is why it shipped. pathToFileURL does the drive-letter and separator
// normalisation that makes the comparison correct on every platform.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBackup().catch((err) => {
    error(err.message);
    process.exit(1);
  });
}
