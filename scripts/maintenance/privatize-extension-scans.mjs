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
 * For each target it does what PATCH /api/v3/history/[id] does when a scan is
 * made private: is_public becomes false and the host_reputation row the scan
 * is the source of is deleted, so /host/<hostname> stops showing it. Share
 * links are left alone. A share link is its own capability that the owner
 * created on purpose, and the public host page does not depend on it.
 *
 * Dry run by default: it only counts and lists. Nothing is written without
 * --apply, and an applied run is one transaction.
 *
 * Usage:
 *   npm run db:privatize-extension-scans                          # dry run
 *   npm run db:privatize-extension-scans -- --before=2026-11-29T00:00:00Z
 *   npm run db:privatize-extension-scans -- --user=42             # one account
 *   npm run db:privatize-extension-scans -- --before=<deploy time> --apply
 *
 * --before limits the run to scans made before that moment. Pass the time
 * the fix went live (3.9.3 or 4.0.0, whichever came first), so API scans made after the fix keep whatever their
 * caller chose. Without it, the cutoff is the moment the script starts.
 */

import { fileURLToPath } from "node:url";
import { loadEnv, requireDatabaseUrl } from "../_lib/_lib.env.mjs";
import { createPool, connect } from "../_lib/_lib.db.mjs";
import {
  log,
  info,
  success,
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
  let before = now;
  let userIds = null;
  for (const arg of argv) {
    if (arg.startsWith("--before=")) {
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
  return { apply, before, userIds };
}

/**
 * Count, list and (with apply) privatize the target scans.
 *
 * Takes a pg-Pool-shaped object so the test suites can pass a fake one (unit
 * tier) or the real one (integration tier).
 *
 * @param {{ query: Function, connect: Function }} pool
 * @param {{ apply?: boolean, before: Date, userIds?: number[] | null }} options
 */
export async function runPrivatizeExtensionScans(
  pool,
  { apply = false, before, userIds = null },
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
  };
  if (!apply || summary.scans === 0) return summary;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cleared = await client.query(
      `DELETE FROM host_reputation
        WHERE source_scan_id IN (SELECT sh.id FROM scan_history sh WHERE ${where})`,
      params,
    );
    const updated = await client.query(
      `UPDATE scan_history sh SET is_public = false WHERE ${where}`,
      params,
    );
    await client.query("COMMIT");
    summary.updated = updated.rowCount ?? 0;
    summary.hostPagesCleared = cleared.rowCount ?? 0;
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
