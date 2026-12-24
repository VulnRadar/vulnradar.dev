#!/usr/bin/env node

/**
 * VulnRadar: make existing API-key public scans private (one-time cleanup).
 *
 * Until 3.9.3 and 4.0.0 a scan request that did not send `isPublic` took the account
 * default, which is public unless the owner changed it. The browser extension
 * never sends `isPublic`, including the auto-scans it runs on pages the user
 * only visited, so those findings landed on the public /host/<hostname> page.
 * Both releases make new extension and scheduled scans private on the server. This
 * script is the optional catch-up for scans created before that.
 *
 * What it can and cannot tell apart. scan_history has no record of which
 * client started a scan: an extension scan and a CLI or script scan are both
 * stored with source = 'api'. So the target set is every PUBLIC scan with
 * source = 'api' scanned before the cutoff. That includes API-key scans from
 * the CLI and from scripts, and scans where the caller sent isPublic: true on
 * purpose. Each owner can make any of them public again from the scan's own
 * menu. Web-app scans (source = 'web') and scheduled runs are never touched.
 *
 * For each target it does to the public host page what making a scan private
 * from its menu does: is_public becomes false and the host_reputation row the
 * scan is the source of is deleted, so /host/<hostname> stops showing it.
 * Unlike that menu action it leaves share links alone. A share link is its own
 * capability that the owner created on purpose, and the public host page does
 * not depend on it.
 *
 * Dry run by default: it only counts and lists. Nothing is written without
 * --apply, and --apply refuses to run without an explicit --before. An applied
 * run is one transaction: the UPDATE returns the ids it changed, the
 * host_reputation rows those ids sourced are deleted by id, the full id list is
 * written to a file, and only then does it commit. The file and the printed
 * statement are how to put is_public back; the cleared host pages refill on
 * the next public scan of each host.
 *
 * Usage:
 *   node scripts/maintenance/privatize-extension-scans.mjs           # dry run
 *   node scripts/maintenance/privatize-extension-scans.mjs --before=2026-11-29T00:00:00Z
 *   node scripts/maintenance/privatize-extension-scans.mjs --user=42 # one account
 *   node scripts/backup-db.mjs
 *   node scripts/maintenance/privatize-extension-scans.mjs --before=<deploy time> --apply
 *
 * --before limits the run to scans made before that moment, and is required
 * with --apply. Pass the time
 * the fix went live (3.9.3 or 4.0.0, whichever came first), so API scans made after the fix keep whatever their
 * caller chose. A dry run without it uses the moment the script starts.
 * --out=<file> names the id list an applied run writes (default
 * privatize-extension-scans-<timestamp>.json in the current directory).
 */

import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv, requireDatabaseUrl } from "../_lib/_lib.env.mjs";
import { createPool, connect } from "../_lib/_lib.db.mjs";
import {
  log,
  info,
  success,
  warn,
  error,
  banner,
  section,
} from "../_lib/_lib.output.mjs";

const SAMPLE_LIMIT = 25;

/**
 * The one WHERE clause every statement in this file uses, so the dry run
 * counts exactly the rows an applied run changes.
 *
 * @param {{ before: Date, userIds?: number[] | null }} options
 * @returns {{ where: string, params: unknown[] }}
 */
export function targetPredicate({ before, userIds = null }) {
  const params = [before.toISOString()];
  let where =
    "sh.is_public = true AND sh.source = 'api' AND sh.scanned_at < $1";
  if (userIds && userIds.length > 0) {
    params.push(userIds);
    where += " AND sh.user_id = ANY($2::int[])";
  }
  return { where, params };
}

/**
 * Parse argv into options. Throws on a value it cannot use rather than
 * guessing, because a mistyped cutoff that silently became "now" would widen
 * an applied run.
 *
 * @param {string[]} argv
 * @param {Date} [now]
 */
export function parseArgs(argv, now = new Date()) {
  const apply = argv.includes("--apply");
  let before = null;
  let userIds = null;
  let out = null;
  for (const arg of argv) {
    if (arg.startsWith("--out=")) {
      out = arg.slice("--out=".length);
      if (!out) throw new Error("--out needs a file name");
    } else if (arg.startsWith("--before=")) {
      const value = arg.slice("--before=".length);
      const parsed = new Date(value);
      if (!value || Number.isNaN(parsed.getTime())) {
        throw new Error(`--before is not a date: ${value || "(empty)"}`);
      }
      before = parsed;
    } else if (arg.startsWith("--user=")) {
      const ids = arg
        .slice("--user=".length)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (ids.length === 0 || ids.some((id) => !/^\d+$/.test(id))) {
        throw new Error(`--user takes numeric account ids: ${arg}`);
      }
      userIds = ids.map(Number);
    }
  }
  if (apply && !before) {
    throw new Error(
      "--apply needs an explicit --before=<ISO time>: the time the fix went live, so scans made after it keep what their caller chose",
    );
  }
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  return {
    apply,
    before: before ?? now,
    userIds,
    out: out ?? `privatize-extension-scans-${stamp}.json`,
  };
}

/**
 * The statement that puts is_public back for the ids an applied run changed.
 *
 * @param {number[]} ids
 */
export function reversalStatement(ids) {
  return `UPDATE scan_history SET is_public = true WHERE id = ANY(ARRAY[${ids.join(",")}]::int[]);`;
}

async function writeIdsFile(path, record) {
  const full = resolve(path);
  await writeFile(full, JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  return full;
}

/**
 * Count, list and (with apply) privatize the target scans.
 *
 * Takes a pg-Pool-shaped object so the test suites can pass a fake one (unit
 * tier) or the real one (integration tier).
 *
 * @param {{ query: Function, connect: Function }} pool
 * @param {{ apply?: boolean, before: Date, userIds?: number[] | null, out?: string, saveIds?: Function }} options
 */
export async function runPrivatizeExtensionScans(
  pool,
  {
    apply = false,
    before,
    userIds = null,
    out = "privatize-extension-scans.json",
    saveIds = writeIdsFile,
  },
) {
  const { where, params } = targetPredicate({ before, userIds });

  const counts = await pool.query(
    `SELECT COUNT(*)::int AS scans,
            COUNT(DISTINCT sh.user_id)::int AS accounts,
            COUNT(hr.host)::int AS host_pages
       FROM scan_history sh
       LEFT JOIN host_reputation hr ON hr.source_scan_id = sh.id
      WHERE ${where}`,
    params,
  );
  const sample = await pool.query(
    `SELECT sh.id, sh.user_id, sh.url, sh.scanned_at
       FROM scan_history sh
      WHERE ${where}
      ORDER BY sh.scanned_at DESC
      LIMIT ${SAMPLE_LIMIT}`,
    params,
  );

  const summary = {
    dryRun: !apply,
    scans: counts.rows[0]?.scans ?? 0,
    accounts: counts.rows[0]?.accounts ?? 0,
    hostPages: counts.rows[0]?.host_pages ?? 0,
    sample: sample.rows,
    updated: 0,
    hostPagesCleared: 0,
    ids: [],
    idsFile: null,
    reversal: null,
  };
  if (!apply || summary.scans === 0) return summary;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // UPDATE first and delete by the ids it returns, so the reputation rows
    // cleared are exactly those of the scans this run made private, including
    // a scan that matched only after the dry run counted.
    const updated = await client.query(
      `UPDATE scan_history sh SET is_public = false WHERE ${where} RETURNING sh.id`,
      params,
    );
    const ids = updated.rows.map((r) => r.id);
    const cleared = await client.query(
      "DELETE FROM host_reputation WHERE source_scan_id = ANY($1::int[])",
      [ids],
    );
    // Written before COMMIT: a run whose id list could not be saved is rolled
    // back rather than left with no record of what it changed.
    summary.idsFile = await saveIds(out, {
      before: before.toISOString(),
      userIds,
      ids,
    });
    await client.query("COMMIT");
    summary.ids = ids;
    summary.updated = ids.length;
    summary.hostPagesCleared = cleared.rowCount ?? 0;
    summary.reversal = reversalStatement(ids);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return summary;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    error(err.message);
    process.exit(1);
  }

  banner(
    "VulnRadar: make API-key public scans private",
    options.apply ? "Applying" : "Dry run (pass --apply to write)",
  );
  if (options.apply) {
    warn(
      "This writes to the database. Run `node scripts/backup-db.mjs` first if you have not.",
    );
  }
  info(`Cutoff: scans made before ${options.before.toISOString()}`);
  if (options.userIds) info(`Accounts: ${options.userIds.join(", ")}`);

  loadEnv();
  requireDatabaseUrl();

  const pool = createPool();
  if (!(await connect(pool))) {
    await pool.end();
    process.exit(1);
  }

  try {
    const result = await runPrivatizeExtensionScans(pool, options);
    section(result.dryRun ? "Dry run results" : "Results");
    if (result.scans === 0) {
      success("No public API-key scans match. Nothing to do.");
      return;
    }
    for (const row of result.sample) {
      const at = new Date(row.scanned_at).toISOString();
      log(`  scan #${row.id}  account #${row.user_id}  ${at}  ${row.url}`);
    }
    if (result.scans > result.sample.length) {
      log(`  ...and ${result.scans - result.sample.length} more`);
    }
    log("");
    if (result.dryRun) {
      info(
        `${result.scans} public scan(s) across ${result.accounts} account(s) ` +
          `would become private, and ${result.hostPages} public host page(s) ` +
          `they currently feed would be cleared. Re-run with --apply to write.`,
      );
    } else {
      success(
        `Made ${result.updated} scan(s) private and cleared ` +
          `${result.hostPagesCleared} public host page(s).`,
      );
      info(`Every changed id is in ${result.idsFile}`);
      info("To put is_public back for all of them:");
      log(`  ${result.reversal}`);
    }
  } catch (err) {
    error(`Cleanup failed: ${err.message}`);
    if (err.stack) console.error(err.stack);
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
