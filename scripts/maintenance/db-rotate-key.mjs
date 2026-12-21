#!/usr/bin/env node

/**
 * VulnRadar: finish an encryption key rotation (enc-4)
 *
 * Setting PREVIOUS_API_KEY_ENCRYPTION_KEY keeps the old key readable, but
 * nothing moved a value off it until something happened to rewrite that
 * value. So a leaked key kept opening most of the data, and the old key could
 * never be dropped without locking people out of two-factor. This re-encrypts
 * every value that opens only under the previous key with the current one:
 * every column in scripts/_lib/_lib.encrypted-columns.mjs, plus TOTP seeds.
 *
 * Safety model:
 *   - Dry run by default: reads every registered column and prints, per
 *     column, how many values are on the current key, on the previous key,
 *     unreadable, and plaintext. Writes nothing.
 *   - --apply refuses to start without a previous key, with a previous key
 *     equal to the current one, and until the operator confirms a fresh
 *     backup (npm run db:backup).
 *   - At most 200 rows per batch, each batch its own transaction, and each
 *     row an UPDATE guarded on the value read, so an edit saved meanwhile
 *     wins and is counted as skipped. Stopping half way loses nothing: every
 *     committed batch is on the new key, the rest still opens under the old
 *     one, and a second run picks up where this one stopped.
 *   - A value neither key opens is left exactly as it is and counted: that is
 *     db:diagnose and db:repair's job, not this one's.
 *
 * No key id goes in front of the ciphertext: GCM's tag already rejects the
 * wrong key, so trying the current key and then the previous one tells the
 * two apart without one.
 *
 * Usage:
 *   node scripts/maintenance/db-rotate-key.mjs                        # dry run (default)
 *   node scripts/maintenance/db-rotate-key.mjs --apply                # real run, asks about the backup
 *   node scripts/maintenance/db-rotate-key.mjs --apply --backup-taken # real run, unattended
 */
import { fileURLToPath } from "node:url";
import { loadEnv, requireDatabaseUrl } from "../_lib/_lib.env.mjs";
import { createPool, connect } from "../_lib/_lib.db.mjs";
import {
  c,
  log,
  info,
  success,
  warn,
  error,
  banner,
  section,
} from "../_lib/_lib.output.mjs";
import { askExact } from "../_lib/_lib.prompts.mjs";
import {
  ENCRYPTED_COLUMNS,
  LEGACY_API_KEY_COLUMN,
  TOTP_SECRET_COLUMN,
  ciphertextOf,
  storedFormOf,
} from "../_lib/_lib.encrypted-columns.mjs";
import {
  encryptApiKeyMirror,
  getEncryptionKey,
  getPreviousEncryptionKey,
  isPreviousKeyUnusable,
  openWithKnownKeys,
} from "../_lib/_lib.2fa-crypto-mirror.mjs";

export const BATCH_SIZE = 200;

/** Every column a rotation has to move, in the order it moves them. */
export const ROTATION_COLUMNS = [...ENCRYPTED_COLUMNS, TOTP_SECRET_COLUMN];

/**
 * Read and counted, never moved: the pre-4.0.0 API key ciphertext. The boot
 * migration turns each one into a digest under either key, and re-encrypting
 * one would only keep a reversible copy of a customer's key alive. But one
 * the boot has not converted yet still opens only under the previous key, so
 * it counts against removing that key like any other value: drop the key
 * first and the boot can never convert it.
 */
const COUNTED_ONLY = [LEGACY_API_KEY_COLUMN];

/**
 * Why this run cannot go ahead, or null.
 *
 * A malformed previous key stops even a dry run: every value under the old
 * key would be counted as unreadable, which reads as data loss when it is a
 * typo in .env.
 */
export function rotationRefusal({ apply }) {
  const current = getEncryptionKey();
  if (!current) {
    return "API_KEY_ENCRYPTION_KEY is not set to a 64-character hex string, so nothing can be opened or written.";
  }
  if (isPreviousKeyUnusable()) {
    return "PREVIOUS_API_KEY_ENCRYPTION_KEY is set but is not a 64-character hex string. Fix it before rotating: as it stands, every value under the old key looks unreadable.";
  }
  if (!apply) return null;
  const previous = getPreviousEncryptionKey();
  if (!previous) {
    return "PREVIOUS_API_KEY_ENCRYPTION_KEY is not set, so there is no old key to move values off. Set it to the old key and API_KEY_ENCRYPTION_KEY to the new one, restart the app, then run this.";
  }
  if (previous.equals(current)) {
    return "PREVIOUS_API_KEY_ENCRYPTION_KEY and API_KEY_ENCRYPTION_KEY are the same key, so there is nothing to rotate.";
  }
  return null;
}

async function presentColumns(pool) {
  const { rows } = await pool.query(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`,
  );
  return new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
}

/** One page of a column, after the last primary key the previous page ended on. */
async function readBatch(pool, col, after, batchSize) {
  const params = [...(col.rowFilter?.params ?? [])];
  let where = `"${col.column}" IS NOT NULL`;
  if (col.rowFilter) where += ` AND ${col.rowFilter.sql}`;
  if (after !== undefined) {
    params.push(after);
    where += ` AND "id" > $${params.length}`;
  }
  params.push(batchSize);
  const { rows } = await pool.query(
    `SELECT "id" AS pk, "${col.column}" AS value FROM "${col.table}" WHERE ${where} ORDER BY "id" LIMIT $${params.length}`,
    params,
  );
  return rows;
}

/** One batch, one transaction. A failure rolls the batch back and stops the run. */
async function writeBatch(pool, col, moves, counts) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let moved = 0;
    let skipped = 0;
    for (const move of moves) {
      const result = await client.query(
        `UPDATE "${col.table}" SET "${col.column}" = $1 WHERE "id" = $2 AND "${col.column}" = $3`,
        [move.next, move.pk, move.old],
      );
      if ((result.rowCount ?? 0) > 0) moved++;
      else skipped++;
    }
    await client.query("COMMIT");
    counts.moved += moved;
    counts.skipped += skipped;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Count, and with `apply` move, every value on the previous key.
 *
 * @param {{query: Function, connect: Function}} pool
 * @param {{apply?: boolean, batchSize?: number}} [options]
 */
export async function runRotation(
  pool,
  { apply = false, batchSize = BATCH_SIZE } = {},
) {
  const refusal = rotationRefusal({ apply });
  if (refusal) throw new Error(refusal);

  const current = getEncryptionKey();
  const previous = getPreviousEncryptionKey();
  const keys = {
    current,
    previous: previous && !previous.equals(current) ? previous : null,
  };

  const present = await presentColumns(pool);
  const columns = [];
  for (const col of [...ROTATION_COLUMNS, ...COUNTED_ONLY]) {
    if (!present.has(`${col.table}.${col.column}`)) continue;
    const countOnly = COUNTED_ONLY.includes(col);
    const size = Math.min(batchSize, col.rotationBatchSize ?? batchSize);
    const counts = {
      table: col.table,
      column: col.column,
      countOnly,
      current: 0,
      previous: 0,
      unreadable: 0,
      plaintext: 0,
      moved: 0,
      skipped: 0,
    };
    let after;
    for (;;) {
      const rows = await readBatch(pool, col, after, size);
      if (rows.length === 0) break;
      after = rows[rows.length - 1].pk;
      const moves = [];
      for (const row of rows) {
        const ciphertext = ciphertextOf(col, row.value);
        if (ciphertext === null) {
          if (row.value !== "") counts.plaintext++;
          continue;
        }
        const opened = openWithKnownKeys(ciphertext, keys, col.isGenuine);
        if (opened.status === "current") counts.current++;
        else if (opened.status !== "previous") counts.unreadable++;
        else {
          counts.previous++;
          if (countOnly) continue;
          moves.push({
            pk: row.pk,
            old: row.value,
            next: storedFormOf(
              col,
              encryptApiKeyMirror(opened.plaintext, keys.current),
            ),
          });
        }
      }
      if (apply && moves.length > 0) await writeBatch(pool, col, moves, counts);
      if (rows.length < size) break;
    }
    columns.push(counts);
  }

  const totals = {
    current: 0,
    previous: 0,
    unreadable: 0,
    plaintext: 0,
    moved: 0,
    skipped: 0,
  };
  for (const col of columns) {
    for (const key of Object.keys(totals)) totals[key] += col[key];
  }
  return { apply, previousKeySet: Boolean(keys.previous), columns, totals };
}

/**
 * The last line of a run: whether the previous key can go.
 *
 * Counted from what this run read, so after --apply it still counts the
 * values it has just moved; main() reads the database once more for this.
 */
export function summaryLine(result) {
  if (!result.previousKeySet) {
    return "PREVIOUS_API_KEY_ENCRYPTION_KEY is not set, or is the current key, so no value is on it.";
  }
  const remaining = result.apply
    ? result.totals.previous - result.totals.moved
    : result.totals.previous;
  if (remaining === 0) {
    return "PREVIOUS_API_KEY_ENCRYPTION_KEY is safe to remove: no stored value opens only under it.";
  }
  return `Keep PREVIOUS_API_KEY_ENCRYPTION_KEY: ${remaining} stored value(s) still open only under PREVIOUS_API_KEY_ENCRYPTION_KEY.`;
}

export function parseArgs(argv) {
  const apply = argv.includes("--apply");
  if (apply && argv.includes("--dry-run")) {
    throw new Error("Pass either --apply or --dry-run, not both.");
  }
  return {
    apply,
    backupTaken: argv.includes("--backup-taken"),
    help: argv.includes("--help") || argv.includes("-h"),
  };
}

function printColumns(result) {
  for (const col of result.columns) {
    const parts = [
      `current ${col.current}`,
      `previous ${col.previous}`,
      `unreadable ${col.unreadable}`,
    ];
    if (col.plaintext > 0) parts.push(`not encrypted yet ${col.plaintext}`);
    if (col.countOnly) parts.push("never re-encrypted, see below");
    else if (result.apply)
      parts.push(`moved ${col.moved}`, `skipped ${col.skipped}`);
    log(`  ${c.bold}${col.table}.${col.column}${c.reset}  ${parts.join(", ")}`);
  }
}

async function main() {
  banner(
    "VulnRadar: Rotate the Encryption Key",
    "Dry run by default. Pass --apply to re-encrypt.",
  );

  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    error(err.message);
    process.exit(1);
  }
  if (args.help) {
    log(`
Usage:
  node scripts/maintenance/db-rotate-key.mjs                        # dry run (default)
  node scripts/maintenance/db-rotate-key.mjs --apply                # re-encrypt, asks about the backup
  node scripts/maintenance/db-rotate-key.mjs --apply --backup-taken # re-encrypt, unattended

Before --apply: take a backup (node scripts/backup-db.mjs), set PREVIOUS_API_KEY_ENCRYPTION_KEY
to the old key and API_KEY_ENCRYPTION_KEY to the new one, and apply it to the app
(docker compose up -d app, or restart the process on a source install).
`);
    process.exit(0);
  }

  loadEnv();
  const refusal = rotationRefusal({ apply: args.apply });
  if (refusal) {
    error(refusal);
    process.exit(1);
  }
  requireDatabaseUrl();

  if (args.apply && !args.backupTaken) {
    section("Confirm the backup");
    info(
      `A rotation rewrites ciphertext in place. Take a fresh backup with ${c.bold}node scripts/backup-db.mjs${c.reset} first.`,
    );
    const confirmed = await askExact(
      `Type ${c.bold}${c.red}backed-up${c.reset} once you have a fresh backup (or 'n' to cancel)`,
      "backed-up",
    );
    if (!confirmed) {
      if (!process.stdin.isTTY) {
        error(
          "Refusing to re-encrypt unattended without --backup-taken. Take a backup with node scripts/backup-db.mjs, then rerun with --apply --backup-taken.",
        );
        process.exit(1);
      }
      info("Cancelled. No changes made.");
      return;
    }
  }

  const pool = createPool();
  if (!(await connect(pool))) {
    await pool.end();
    process.exit(1);
  }
  success("Connected.");

  try {
    section(args.apply ? "Re-encrypt" : "Dry run");
    const result = await runRotation(pool, { apply: args.apply });
    printColumns(result);
    log("");

    const movable = result.columns
      .filter((col) => !col.countOnly)
      .reduce((sum, col) => sum + col.previous, 0);
    let final = result;
    if (args.apply) {
      success(
        `Moved ${result.totals.moved} value(s) to the current key, in batches of at most ${BATCH_SIZE}.`,
      );
      if (result.totals.skipped > 0) {
        info(
          `${result.totals.skipped} value(s) changed while this ran and were left as their new value.`,
        );
      }
      // Read once more, so the last line is about the database now rather
      // than about what this run meant to do.
      final = await runRotation(pool);
    } else if (movable > 0) {
      info(
        `Dry run only. Run ${c.bold}node scripts/maintenance/db-rotate-key.mjs --apply${c.reset} to move ${movable} value(s) to the current key.`,
      );
    }
    const legacyKeys = final.columns
      .filter((col) => col.countOnly)
      .reduce((sum, col) => sum + col.previous, 0);
    if (legacyKeys > 0) {
      info(
        `${legacyKeys} API key(s) from before 4.0.0 are still under the previous key. This command does not re-encrypt them: restart the app with both keys set, and its boot step stores each one as a digest.`,
      );
    }
    if (final.totals.unreadable > 0) {
      warn(
        `${final.totals.unreadable} value(s) open under neither key and were left as they are. Run ${c.bold}node scripts/maintenance/db-diagnose.mjs${c.reset}, then ${c.bold}node scripts/maintenance/db-repair.mjs${c.reset} if they really are lost.`,
      );
    }
    log("");
    log(summaryLine(final));
  } catch (err) {
    error(`Rotation stopped: ${err.message}`);
    info(
      "Every batch committed before this is on the new key, and the rest still opens under the old one. Fix the cause and run it again.",
    );
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main();
}
