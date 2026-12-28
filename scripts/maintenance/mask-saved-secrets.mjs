#!/usr/bin/env node

/**
 * VulnRadar: blank passwords and tokens in findings that are already saved.
 *
 * A finding quotes the page it came from. Until 4.2.8 some checks quoted a
 * password or a token in full, and the quote was saved with the scan and
 * copied to the public host report, AI reviews and stored exports. New scans
 * mask the value (lib/scanner/mask-secrets.mjs). This runs the same rule over
 * what was saved before, plus the notes people wrote on findings and scans.
 *
 * Dry run by default: it only counts. It never prints a value, in either
 * mode. Finding ids do not change, so false-positive marks and "new since last
 * scan" keep working. Running it again changes nothing.
 *
 * There is no undo but a backup, and that backup still holds the values:
 * delete it once you are sure. So do the older backups.
 *
 * Usage:
 *   node scripts/maintenance/mask-saved-secrets.mjs                 # dry run
 *   node scripts/backup-db.mjs
 *   node scripts/maintenance/mask-saved-secrets.mjs --apply         # asks about the backup
 *   node scripts/maintenance/mask-saved-secrets.mjs --apply --backup-taken
 */

import { fileURLToPath } from "node:url";
import {
  maskFinding,
  maskSecrets,
  maskStrings,
} from "../../lib/scanner/mask-secrets.mjs";
import {
  encryptApiKeyMirror,
  getKnownKeys,
  openWithKnownKeys,
} from "../_lib/_lib.2fa-crypto-mirror.mjs";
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
import { askExact } from "../_lib/_lib.prompts.mjs";

const BATCH_SIZE = 100;

/** Free text saved beside findings: what the AI wrote, and people's notes. */
const TEXT_KEYS = new Set([
  "aiSummary",
  "aiReason",
  "ai_reason",
  "note",
  "notes",
]);

/**
 * A saved value with everything a finding quotes masked, however deep the
 * findings sit in it. The same value back when nothing changed.
 *
 * @param {unknown} value
 * @param {(checkId: string) => void} [onFinding] told each finding that changed
 * @returns {unknown}
 */
export function maskSaved(value, onFinding = () => {}) {
  if (Array.isArray(value)) {
    const out = value.map((v) => maskSaved(v, onFinding));
    return out.some((v, i) => v !== value[i]) ? out : value;
  }
  if (value === null || typeof value !== "object") return value;
  const isFinding =
    typeof value.evidence === "string" && typeof value.id === "string";
  const base = isFinding ? maskFinding(value) : value;
  if (base !== value) onFinding(value.id.split("--")[0]);
  let out = base;
  for (const [key, inner] of Object.entries(base)) {
    const next =
      typeof inner === "string" && TEXT_KEYS.has(key)
        ? maskSecrets(inner)
        : maskSaved(inner, onFinding);
    if (next !== inner) out = { ...out, [key]: next };
  }
  return out;
}

/** Every column that can hold a finding's text. `pk` orders the pages. */
export const PLACES = [
  {
    name: "Saved scans",
    table: "scan_history",
    pk: "id",
    columns: ["findings", "result_meta", "notes"],
  },
  {
    name: "Public host reports",
    table: "host_reputation",
    pk: "host",
    columns: ["findings", "result_meta"],
  },
  {
    name: "Notes on findings",
    table: "finding_remediation",
    pk: "id",
    columns: ["note"],
  },
  {
    name: "Feedback and AI verdicts",
    table: "scan_finding_feedback",
    pk: "id",
    columns: ["notes", "ai_reason"],
  },
  {
    name: "Saved exports",
    table: "data_requests",
    pk: "id",
    columns: ["data"],
    sealed: true,
  },
  {
    name: "Assistant chats",
    table: "ai_conversations",
    pk: "id",
    columns: ["messages"],
    countOnly: true,
  },
];

/**
 * The value to store instead, or undefined when nothing changes. An export is
 * a JSON string, encrypted when the install has a key.
 */
function maskColumn(place, value, keys, stats, onFinding) {
  if (value === null || value === undefined) return undefined;
  if (place.countOnly) {
    const next = maskStrings(value);
    return next === value ? undefined : JSON.stringify(next);
  }
  if (place.sealed) {
    const plain = value.startsWith("{");
    const json = plain ? value : openWithKnownKeys(value, keys).plaintext;
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch {
      stats.unreadable++;
      return undefined;
    }
    const masked = maskSaved(parsed, onFinding);
    if (masked === parsed) return undefined;
    const next = JSON.stringify(masked);
    // Under no key an export is kept as plain JSON, the rule the app follows.
    return keys.current ? encryptApiKeyMirror(next, keys.current) : next;
  }
  if (typeof value === "string") {
    const next = maskSecrets(value);
    return next === value ? undefined : next;
  }
  const next = maskSaved(value, onFinding);
  return next === value ? undefined : JSON.stringify(next);
}

/**
 * Count, and with `apply` rewrite, one page of rows. The rows are locked while
 * they are read, so a note saved in the meantime is not overwritten.
 */
async function runBatch(client, place, after, ctx) {
  const { apply, size, keys, stats, checks } = ctx;
  const write = apply && !place.countOnly;
  const { rows } = await client.query(
    `SELECT ${place.pk} AS pk, ${place.columns.join(", ")}
       FROM ${place.table}
      ${after === undefined ? "" : `WHERE ${place.pk} > $2`}
      ORDER BY ${place.pk}
      LIMIT $1
      ${write ? "FOR UPDATE" : ""}`,
    after === undefined ? [size] : [size, after],
  );
  for (const row of rows) {
    stats.rows++;
    const set = [];
    const params = [row.pk];
    for (const column of place.columns) {
      const next = maskColumn(place, row[column], keys, stats, (checkId) => {
        stats.findings++;
        checks.set(checkId, (checks.get(checkId) ?? 0) + 1);
      });
      if (next === undefined) continue;
      params.push(next);
      set.push(`${column} = $${params.length}`);
    }
    if (set.length === 0) continue;
    stats.changed++;
    if (write)
      await client.query(
        `UPDATE ${place.table} SET ${set.join(", ")} WHERE ${place.pk} = $1`,
        params,
      );
  }
  return rows;
}

/**
 * Takes a pg-Pool-shaped object so the integration tier can pass the real one.
 *
 * @param {{ connect: Function }} pool
 * @param {{ apply?: boolean, size?: number }} [options]
 */
export async function runMaskSavedSecrets(
  pool,
  { apply = false, size = BATCH_SIZE } = {},
) {
  const keys = getKnownKeys();
  const places = [];
  const checks = new Map();
  const client = await pool.connect();
  try {
    for (const place of PLACES) {
      const stats = {
        name: place.name,
        countOnly: place.countOnly === true,
        rows: 0,
        changed: 0,
        findings: 0,
        unreadable: 0,
      };
      let after;
      for (;;) {
        // One transaction a page: locks stay short, and a stopped run has
        // finished whole pages that the next one simply finds masked.
        await client.query("BEGIN");
        const ctx = { apply, size, keys, stats, checks };
        const rows = await runBatch(client, place, after, ctx);
        await client.query("COMMIT");
        if (rows.length < size) break;
        after = rows[rows.length - 1].pk;
      }
      places.push(stats);
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return {
    places,
    checks: [...checks].sort((a, b) => b[1] - a[1]),
    toChange: places
      .filter((p) => !p.countOnly)
      .reduce((sum, p) => sum + p.changed, 0),
  };
}

function print(result) {
  for (const p of result.places) {
    log(
      `  ${p.name}: ${p.changed} of ${p.rows}` +
        (p.findings > 0 ? ` (${p.findings} findings)` : "") +
        (p.countOnly ? ", counted only, never changed" : ""),
    );
    if (p.unreadable > 0)
      warn(`${p.unreadable} could not be decrypted and were left alone.`);
  }
  if (result.checks.length === 0) return;
  log("");
  log("  By check:");
  for (const [id, count] of result.checks) log(`    ${id}: ${count}`);
}

async function main() {
  const argv = process.argv.slice(2);
  const unknown = argv.filter(
    (a) => !["--apply", "--backup-taken"].includes(a),
  );
  if (unknown.length > 0) {
    error(`Unknown option: ${unknown.join(" ")}`);
    process.exit(1);
  }
  const apply = argv.includes("--apply");
  banner(
    "VulnRadar: mask passwords and tokens in saved findings",
    apply ? "Applying" : "Dry run (pass --apply to write)",
  );
  loadEnv();
  requireDatabaseUrl();

  if (apply && !argv.includes("--backup-taken")) {
    warn("This rewrites saved scans and cannot be undone without a backup.");
    const confirmed = await askExact(
      "Type backed-up once you have a fresh backup (or 'n' to cancel)",
      "backed-up",
    );
    if (!confirmed) {
      info("No changes made. Unattended runs need --backup-taken.");
      process.exitCode = process.stdin.isTTY ? 0 : 1;
      return;
    }
  }

  const pool = createPool();
  if (!(await connect(pool))) {
    await pool.end();
    process.exit(1);
  }
  try {
    section(apply ? "Masked" : "Would be masked");
    const result = await runMaskSavedSecrets(pool, { apply });
    print(result);
    log("");
    if (!apply) {
      if (result.toChange === 0) success("Nothing to mask.");
      else
        info("Nothing was written. Take a backup, then run this with --apply.");
      return;
    }
    // Read it all once more, so the last line is about the database now.
    const left = (await runMaskSavedSecrets(pool)).toChange;
    if (left === 0) success("Checked again: nothing is left to mask.");
    else {
      error(`${left} row(s) still hold a value. Run it again.`);
      process.exitCode = 1;
    }
  } catch (err) {
    error(`Stopped: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main();
