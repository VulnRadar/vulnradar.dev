/**
 * Holds every stored instance check against the release that just booted.
 *
 * An instance check is a row, so an update, a rollback and a restore from a
 * backup all leave it in place while the code around it changes. On every
 * boot, under an advisory lock so one process does it:
 *
 *   (a) a row written in an older definition version goes through the
 *       upgraders in its own transaction; a row an upgrader refuses, or that
 *       fails this release's schema (upgraded or not), is turned off as
 *       needs_review with the reason in its notice, so a check that stopped
 *       running says so. A row written by a NEWER release is left alone:
 *       the loader never runs it, and rolling forward again brings it back.
 *   (b) an approved, enabled or disabled check whose CVEs a built-in check of
 *       this release now covers is turned off as superseded, so scans do not
 *       report the same vulnerability twice. A built-in on the same product
 *       with an overlapping range under a different CVE only writes a notice:
 *       a different CVE is a different vulnerability.
 *
 * The cost is the row count times an in-memory lookup. Fire and forget from
 * lib/database/boot/workers.ts; never throws.
 */
import type { Pool, PoolClient } from "pg";
import pool from "@/lib/database/db";
import { recordAuditEvent } from "@/lib/audit/record";
import { APP_NAME, APP_VERSION } from "@/lib/config/constants";
import { logError } from "@/lib/logging/log";
import {
  builtinCveIndex,
  supersedeDecision,
  type CveIndex,
} from "@/lib/scanner/builtin-cve-index";
import {
  DEFINITION_VERSION,
  hashDefinition,
  parseStored,
  type InstanceCheckDefinition,
} from "./definition";
import { invalidateInstanceChecksCache } from "./loader";
import { transition, type InstanceCheckStatus } from "./store";

const LOCK_KEY = "vulnradar.check-research.boot-pass";

interface Row {
  id: string;
  check_id: string;
  status: InstanceCheckStatus;
  cve_ids: string[];
  definition: unknown;
  definition_version: number;
  definition_hash: string;
  notice: string | null;
}

export interface BootPassCounts {
  upgraded: number;
  needsReview: number;
  superseded: number;
  overlap: number;
}

export interface BootPassOptions {
  db?: Pick<Pool, "connect">;
  index?: () => CveIndex;
  appVersion?: string;
}

const LIVE = new Set<InstanceCheckStatus>(["approved", "enabled", "disabled"]);

async function inTransaction(
  client: PoolClient,
  work: () => Promise<void>,
): Promise<void> {
  await client.query("BEGIN");
  try {
    await work();
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  }
}

/**
 * Upgrade an older row, or turn off for review a row this release cannot run
 * (an upgrader refused it, or it fails the schema). Returns the definition it
 * can run.
 */
async function upgradeRow(
  client: PoolClient,
  row: Row,
  appVersion: string,
  counts: BootPassCounts,
): Promise<InstanceCheckDefinition | null> {
  const parsed = parseStored(row);
  const id = Number(row.id);
  if (parsed.ok && !parsed.upgraded) return parsed.definition;
  if (parsed.ok) {
    const hash = hashDefinition(parsed.definition);
    // A format change, not a new check: a gate that passed for the old
    // definition passed for this one, so it follows the hash.
    await client.query(
      `UPDATE instance_checks
          SET definition = $2, definition_version = $3, definition_hash = $4,
              gate_hash = CASE WHEN gate_hash = definition_hash THEN $4 ELSE gate_hash END,
              updated_at = now()
        WHERE id = $1 AND definition_version = $5`,
      [
        id,
        JSON.stringify(parsed.definition),
        DEFINITION_VERSION,
        hash,
        row.definition_version,
      ],
    );
    counts.upgraded++;
    return parsed.definition;
  }
  await inTransaction(client, async () => {
    const moved = await transition(
      id,
      row.status,
      "needs_review",
      { kind: "system" },
      { notice: `Turned off for review: ${parsed.reason}` },
      client,
    );
    if (!moved.ok) return;
    counts.needsReview++;
    await recordAuditEvent(
      {
        event: "check_research.needs_review",
        actor: "system",
        metadata: {
          checkId: row.check_id,
          cveIds: row.cve_ids,
          appVersion,
          reason: parsed.reason.slice(0, 200),
        },
      },
      { client },
    );
  });
  return null;
}

async function supersedeRow(
  client: PoolClient,
  row: Row,
  definition: InstanceCheckDefinition,
  index: CveIndex,
  appVersion: string,
  counts: BootPassCounts,
): Promise<void> {
  const decision = supersedeDecision(definition, index);
  const id = Number(row.id);
  if (decision.kind === "superseded") {
    const cves = definition.cves.join(", ");
    const notice = `${APP_NAME} ${appVersion} ships ${decision.checkId} for ${cves}; this copy was turned off so scans do not report it twice`;
    await inTransaction(client, async () => {
      const moved = await transition(
        id,
        row.status,
        "superseded",
        { kind: "system" },
        { notice, supersededBy: decision.checkId, supersededIn: appVersion },
        client,
      );
      if (!moved.ok) return;
      counts.superseded++;
      await recordAuditEvent(
        {
          event: "check_research.superseded",
          actor: "system",
          metadata: {
            checkId: row.check_id,
            cveIds: [...definition.cves],
            builtInId: decision.checkId,
            appVersion,
            reason: notice.slice(0, 200),
          },
        },
        { client },
      );
    });
    return;
  }
  if (decision.kind === "overlap") {
    const notice = `${APP_NAME} ${appVersion} ships ${decision.checkId}, which reports a different CVE on ${definition.product} in an overlapping range; both stay on`;
    const { rowCount } = await client.query(
      `UPDATE instance_checks SET notice = $2, updated_at = now()
        WHERE id = $1 AND notice IS DISTINCT FROM $2`,
      [id, notice],
    );
    if (rowCount) counts.overlap++;
  }
}

export async function runInstanceCheckBootPass(
  options: BootPassOptions = {},
): Promise<BootPassCounts> {
  const counts: BootPassCounts = {
    upgraded: 0,
    needsReview: 0,
    superseded: 0,
    overlap: 0,
  };
  const appVersion = options.appVersion ?? APP_VERSION;
  let client: PoolClient | null = null;
  try {
    client = await (options.db ?? pool).connect();
    // Session-level: it ends with the connection, released below.
    const lock = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [LOCK_KEY],
    );
    if (lock.rows[0]?.locked !== true) return counts;

    const { rows } = await client.query<Row>(
      `SELECT id, check_id, status, cve_ids, definition, definition_version,
              definition_hash, notice
         FROM instance_checks
        WHERE status IN ('draft', 'approved', 'enabled', 'disabled')
          AND proposal = 'new'
        ORDER BY id`,
    );
    const index = (options.index ?? builtinCveIndex)();
    for (const row of rows) {
      try {
        // A row from a newer release is left for that release to read.
        if (row.definition_version > DEFINITION_VERSION) continue;
        const definition = await upgradeRow(client, row, appVersion, counts);
        if (definition && LIVE.has(row.status)) {
          await supersedeRow(
            client,
            row,
            definition,
            index,
            appVersion,
            counts,
          );
        }
      } catch (err) {
        logError(
          "scan",
          `Instance check ${row.check_id} could not be checked against this release (non-fatal)`,
          err,
        );
      }
    }
    if (counts.upgraded + counts.needsReview + counts.superseded > 0) {
      invalidateInstanceChecksCache();
      console.log(
        `[${APP_NAME}] Instance checks: ${counts.upgraded} upgraded, ${counts.needsReview} set aside for review, ${counts.superseded} superseded by this release.`,
      );
    }
  } catch (err) {
    logError("scan", "The instance check boot pass failed (non-fatal)", err);
  } finally {
    // Destroyed rather than returned to the pool, so the session lock goes with it.
    client?.release(true);
  }
  return counts;
}
