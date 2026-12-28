/**
 * Boot backfills and seeds: the writes that heal DATA rather than shape.
 *
 * Every one of these used to sit inline between two CREATE TABLE blocks in
 * instrumentation.ts, which is how one of them ended up in the wrong place
 * entirely: migratePlaintextSecretsToEncrypted() ran BEFORE any table was
 * created, so the very first boot of a self-hosted install printed two full
 * `relation "users" does not exist` stack traces at somebody who had done
 * nothing wrong. They now all run after the schema is complete, in the same
 * relative order they had before, so every table and column each one touches
 * is guaranteed to exist.
 *
 * All of them are idempotent and all of them are non-fatal: a backfill that
 * cannot run must not stop a boot.
 *
 * These run inside the boot advisory lock (see ./schema-lock.ts). That matters
 * for two of them specifically: the super_admin bootstrap and the staff-plan
 * reconciliation are read-then-write sequences that two processes booting at
 * once would otherwise both perform.
 */

import type { Pool, PoolClient } from "pg";
import type { AuditAction } from "@/lib/admin/audit-actions";
import { isEncryptionConfigured } from "@/lib/auth/crypto";
import { sealStoredExport } from "@/lib/auth/stored-export";
import { APP_VERSION, STAFF_ROLE_HIERARCHY } from "@/lib/config/constants";
import {
  SETTINGS_REGISTRY,
  coerceSettingValue,
  isSecretSetting,
} from "@/lib/config/registry";
import { isSealedSetting, sealSetting } from "@/lib/config/secret-settings";
import { withBootClient } from "@/lib/database/boot/apply-boot-schema";
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import {
  DEFAULT_BADGES_SQL,
  REFERRAL_BADGE_SQL,
} from "@/lib/database/schema/seeds.mjs";
import { GOOGLE_REMOVAL_SQL } from "@/lib/database/schema/google-removal.mjs";
import { PLAN_ID_MIGRATION_STATEMENTS } from "@/lib/database/schema/plan-id-migration.mjs";
import { LEGACY_VALUE_MIGRATION_STATEMENTS } from "@/lib/database/schema/legacy-value-migration.mjs";
import { logError } from "@/lib/logging/log";
import { parsedFormOf } from "@/lib/scanner/canonical-url";
import { AI_FEEDBACK_NOTE } from "@/lib/scanner/feedback-source";
import { remapLegacyFindingIds } from "@/lib/scanner/finding-id-remap";
import { unshareScansOfFormerMembers } from "@/lib/teams/scan-teams";
import {
  FREQUENCIES,
  SCHEDULE_FREQUENCIES,
  computeNextRunAt,
  isScheduleFrequency,
} from "@/lib/scanner/schedule-timing";

/**
 * What the backfills below run their own SQL on: the boot's dedicated client
 * (see withBootClient), or a pool when one is called on its own.
 */
type BackfillExecutor = Pick<Pool, "query">;

/**
 * The ones that walk whole tables (scan_history, admin_audit_log,
 * scheduled_scans, scan_finding_feedback) run on the boot's own connection,
 * with its ten-minute statement timeout and five-second lock timeout, rather
 * than under the app pool's 30 seconds (ops-10): on a large scan_history the
 * URL rewrite was cancelled part way at every boot. Everything before them is
 * a handful of small queries, and most of it goes through a helper module
 * that uses the app pool itself, so it stays on the pool rather than holding
 * a third connection (the advisory lock holds one) while it waits for one.
 */
export async function runBootBackfills(
  pool: Pool,
  appName: string,
): Promise<void> {
  // First: the 4.0 CHECKs (added NOT VALID by the boot schema) refuse any
  // UPDATE to a row still holding a pre-4.0 value, so every backfill below
  // that writes a users row (the TOTP encryption, the super_admin bootstrap)
  // failed for those accounts on an in-place upgrade until these had run.
  await migratePlanIds(pool);
  await migrateLegacyValues(pool);
  await backfillEncryptedSecrets();
  await sealSecretSettings(pool, appName);
  await backfillAvatars(appName);
  // Before the bootstrap, so the staff it counts are the ones this database
  // already had rather than an account this boot has just promoted.
  await decideStaffTwoFactorDefault(pool, appName);
  await bootstrapSuperAdmin(pool, appName);
  await reconcileStaffPlans(appName);
  await seedDefaultBadges(pool, appName);
  await backfillWebhookSecrets(appName);
  await withBootClient(pool, async (executor) => {
    await backfillSubDailyScheduleSlots(executor, appName);
    await canonicalizeStoredScanUrls(executor);
    await redactSecretSettingAuditRows(executor);
    await encryptStoredDataExports(executor, appName);
    await takeFormerMembersScansBack(executor, appName);
    await clearGoogleSignIn(executor);
    await moveStoredAvatarUrls(executor);
    // Awaited, unlike the finding id remap that follows it (see
    // carryOverLegacyTriage): every read that hides a finding goes by
    // source, so an AI row still marked human would suppress a finding from
    // the first request on.
    await backfillAiFeedbackSource(executor);
  }).catch((err) => {
    logError(
      "db",
      "Could not open the boot connection for the table backfills (non-fatal)",
      err,
    );
  });
}

/**
 * Mark the AI verifier's feedback rows written before 4.0.0 as AI (owner
 * decision T2).
 *
 * scan_finding_feedback.source defaults to 'human', which is right for every
 * row a person wrote and wrong for the ones the verifier pre-filled, about
 * 3,456 in production. Those are recognisable by the exact note the verifier
 * writes, and only by it: a person who then clicks a verdict overwrites the
 * note, which is what makes that row theirs, so it stays human.
 *
 * Only until the legacy carry-over has finished (carryOverLegacyTriage): from
 * 4.0.0 on the verifier writes source = 'ai' and a person's verdict writes
 * source = 'human', so the column is the record and the note is only text. IS
 * DISTINCT FROM keeps a boot with nothing to fix from rewriting a single row.
 */
export async function backfillAiFeedbackSource(
  executor: BackfillExecutor,
): Promise<void> {
  try {
    await executor.query(
      `UPDATE scan_finding_feedback
          SET source = 'ai'
        WHERE notes = $1
          AND source IS DISTINCT FROM 'ai'
          AND EXISTS (SELECT 1 FROM vulnradar_schema_meta
                       WHERE id = 1 AND legacy_triage_done_at IS NULL)`,
      [AI_FEEDBACK_NOTE],
    );
  } catch (err) {
    logError(
      "scan",
      "Failed to mark AI-written scan feedback as AI (non-fatal)",
      err,
    );
  }
}

/** Any fixed key, as long as nothing else in the app takes the same one. */
const LEGACY_TRIAGE_LOCK_KEY = "vulnradar.legacy-triage-carry-over";

/**
 * Carry triage written before 4.0.0 over to the finding ids the scanner now
 * produces (lib/scanner/finding-id-remap.ts), once per database.
 *
 * Once, because the copies are a snapshot of triage at the moment the ids
 * changed and the legacy rows are kept on purpose. A second pass after people
 * have triaged under the new ids undoes their work: setting a finding back to
 * open deletes its row under the new key (POST /scan/remediation), and the
 * next pass copied the legacy accepted_risk or wont_fix row back over it, so
 * the finding was silently re-triaged and its regression alerts stopped again
 * after every deploy. A confirmed verdict under the new id that retention
 * pruned was replaced the same way by the legacy false_positive, which never
 * ages out.
 *
 * Recorded in vulnradar_schema_meta.legacy_triage_done_at only after a pass
 * that walked both tables with no error, so a pass cut short by a restart or
 * a failed query runs again in full on the next boot, where the part already
 * copied inserts nothing. A database with nothing to carry over (every fresh
 * install) records it on its first boot.
 *
 * Not awaited by register(), the way runInitialCleanup is not: Next serves
 * nothing until register() resolves, and this walks both triage tables and
 * looks up a stored finding for each multi-hit row. It runs on a connection of
 * its own with the boot timeouts, under a session advisory lock that ends with
 * the connection, so two processes starting together do not both walk the
 * tables. Never throws.
 */
/**
 * Waits before each retry of the carry-over. A first boot opens many
 * connections at once (the schema, the backfills, the cleanup), and a 4.0
 * dry run on a production copy saw this pass time out waiting for one and
 * give up until the next restart, leaving every verdict on its old finding
 * id meanwhile. The pass is safe to repeat, so it tries again.
 */
export const LEGACY_TRIAGE_RETRY_DELAYS_MS = [2_000, 10_000, 30_000] as const;

export async function carryOverLegacyTriage(
  pool: Pool,
  appName: string,
  retryDelaysMs: readonly number[] = LEGACY_TRIAGE_RETRY_DELAYS_MS,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await carryOverLegacyTriageOnce(pool, appName);
      return;
    } catch (err) {
      if (attempt >= retryDelaysMs.length) {
        logError(
          "scan",
          "Failed to carry triage over to the new finding ids (non-fatal)",
          err,
        );
        return;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelaysMs[attempt]),
      );
    }
  }
}

async function carryOverLegacyTriageOnce(
  pool: Pool,
  appName: string,
): Promise<void> {
  await withBootClient(pool, async (executor) => {
    const lock = await executor.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [LEGACY_TRIAGE_LOCK_KEY],
    );
    if (lock.rows[0]?.locked !== true) return;

    const meta = await executor.query<{ done_at: Date | null }>(
      "SELECT legacy_triage_done_at AS done_at FROM vulnradar_schema_meta WHERE id = 1",
    );
    // No meta row means nowhere to record a finished pass, and a pass that
    // cannot be recorded would run on every boot, which is the bug this
    // exists to stop. ensureSchemaVersion writes the row before the schema.
    if (meta.rows.length === 0 || meta.rows[0].done_at !== null) return;

    const counts = await remapLegacyFindingIds(executor);
    if (!counts.complete) return;
    await executor.query(
      `UPDATE vulnradar_schema_meta
            SET legacy_triage_done_at = NOW()
          WHERE id = 1 AND legacy_triage_done_at IS NULL`,
    );
    if (counts.feedback + counts.remediation > 0) {
      console.log(
        `[${appName}] Carried ${counts.feedback} verdict(s) and ${counts.remediation} remediation status(es) over to the new finding ids.`,
      );
    }
  });
}

/** Read from the registry, so a setting marked secret later is covered too. */
const SECRET_SETTING_KEYS =
  Object.keys(SETTINGS_REGISTRY).filter(isSecretSetting);

/** The two sentences that quoted a value, and what each one becomes. */
const SECRET_SETTING_AUDIT_REWRITES: ReadonlyArray<{
  action: AuditAction;
  prefix: string;
  replacement: string;
}> = SECRET_SETTING_KEYS.flatMap((key) => [
  {
    action: "system_setting_changed" as const,
    prefix: `Changed "${key}" from `,
    replacement: `Changed "${key}" (value redacted)`,
  },
  {
    action: "system_setting_reset" as const,
    prefix: `Reset "${key}" to its default (was `,
    replacement: `Reset "${key}" to its default (value redacted)`,
  },
]);

/**
 * Take old values of the secret settings out of admin_audit_log.
 *
 * A Slack or Discord webhook URL carries its token in the path, and
 * ADMIN_ALERT_WEBHOOK_SECRET and STAFF_OIDC_CLIENT_SECRET are credentials
 * outright. None was marked secret when these rows were written, so each one
 * kept a working credential where any staff member who can read the log could
 * copy it, for the year the log is retained. Marking a setting secret only
 * stopped new rows.
 *
 * Compared with left() rather than LIKE because the underscores in a key are
 * LIKE wildcards. The impersonation note logAction appends is kept: it says
 * who really made the change and holds no part of the value. The brackets in
 * its pattern are bracket expressions, so no backslash has to survive being
 * quoted twice. Idempotent: a rewritten row no longer starts with the prefix.
 */
export async function redactSecretSettingAuditRows(
  pool: BackfillExecutor,
): Promise<void> {
  try {
    for (const rewrite of SECRET_SETTING_AUDIT_REWRITES) {
      await pool.query(
        `UPDATE admin_audit_log
            SET details = $3::text || COALESCE(
                  substring(details FROM ' [[]while impersonating user #[0-9]+[]]$'),
                  '')
          WHERE action = $1
            AND left(details, length($2::text)) = $2::text`,
        [rewrite.action, rewrite.prefix, rewrite.replacement],
      );
    }
  } catch (err) {
    logError(
      "admin",
      "Failed to redact secret settings from the audit log (non-fatal)",
      err,
    );
  }
}

/**
 * Clear what Google sign-in left behind (removed in 4.0) on a database that
 * boots 4.0 without running db:migrate first. The statement and its reasoning
 * are in lib/database/schema/google-removal.mjs; the migration runs the same
 * one. Idempotent: a second boot matches no row.
 */
export async function clearGoogleSignIn(pool: BackfillExecutor): Promise<void> {
  try {
    const { rowCount } = await pool.query(GOOGLE_REMOVAL_SQL);
    recordBackfill("google_sign_in_removed", rowCount ?? 0);
  } catch (err) {
    logError(
      "db",
      "Failed to clear the stored Google sign-in data (non-fatal)",
      err,
    );
  }
}

/**
 * Move every stored pre-4.0 plan id to the plan that replaced it, on a
 * database that boots 4.0 without running db:migrate first. The statements
 * and the mapping are in lib/database/schema/plan-id-migration.mjs; the
 * migration runs the same ones. Idempotent: a second boot matches no row.
 */
export async function migratePlanIds(pool: BackfillExecutor): Promise<void> {
  let changed = 0;
  try {
    for (const sql of PLAN_ID_MIGRATION_STATEMENTS) {
      changed += (await pool.query(sql)).rowCount ?? 0;
    }
    recordBackfill("plan_ids_migrated", changed);
  } catch (err) {
    logError("db", "Failed to move the pre-4.0 plan ids (non-fatal)", err);
  }
}

/**
 * Move stored values a 4.0 CHECK rule refuses to the value that replaced
 * them (lib/database/schema/legacy-value-migration.mjs), so the app can
 * still UPDATE those rows. Idempotent: a second boot matches no row.
 */
export async function migrateLegacyValues(
  pool: BackfillExecutor,
): Promise<void> {
  let changed = 0;
  try {
    for (const sql of LEGACY_VALUE_MIGRATION_STATEMENTS) {
      changed += (await pool.query(sql)).rowCount ?? 0;
    }
    recordBackfill("legacy_values_migrated", changed);
  } catch (err) {
    logError("db", "Failed to move the pre-4.0 stored values (non-fatal)", err);
  }
}

/**
 * Point stored avatar URLs at the address the avatar route moved to in 4.0
 * (/api/v3/avatar/<id> to /api/avatar/<id>), keeping the ?v= cache buster, so
 * no stored URL is left on an address that retires with API v3. Only this
 * app's own relative avatar paths match; a GitHub or Discord picture is a URL
 * on another host and never does. Idempotent: a moved row no longer matches.
 */
export async function moveStoredAvatarUrls(
  pool: BackfillExecutor,
): Promise<void> {
  const from = V3_ADDRESSES.AVATAR("");
  try {
    const { rowCount } = await pool.query(
      `UPDATE users
          SET avatar_url = $2 || substr(avatar_url, length($1) + 1)
        WHERE starts_with(avatar_url, $1)`,
      [from, FROZEN.AVATAR("")],
    );
    recordBackfill("avatar_urls_moved", rowCount ?? 0);
  } catch (err) {
    logError("db", "Failed to move stored avatar URLs (non-fatal)", err);
  }
}

/**
 * Seal the secret settings stored in plain text (enc-1).
 *
 * Every row written before 4.0.0 holds its credential in the clear, and so
 * does one saved while no API_KEY_ENCRYPTION_KEY was set. Without the key this
 * does nothing, which is where the set action leaves those rows too. A sealed
 * row is left alone whether or not it opens: one that does not is under a key
 * this process lacks, and sealing it again would bury the original under a
 * second layer that nothing could take off. '' is how a secret is cleared and
 * stays ''. Re-checked in the WHERE so a save made since the SELECT is not
 * replaced by the older value. Idempotent: a sealed row no longer matches.
 */
export async function sealSecretSettings(
  pool: BackfillExecutor,
  appName: string,
): Promise<void> {
  try {
    if (!isEncryptionConfigured()) return;
    const { rows } = await pool.query<{ key: string; value: string }>(
      `SELECT key, value FROM system_settings WHERE key = ANY($1::text[])`,
      [SECRET_SETTING_KEYS],
    );
    let sealed = 0;
    for (const row of rows) {
      if (row.value === "" || isSealedSetting(row.value)) continue;
      const result = await pool.query(
        `UPDATE system_settings SET value = $2 WHERE key = $1 AND value = $3`,
        [row.key, sealSetting(row.value), row.value],
      );
      sealed += result.rowCount ?? 0;
    }
    if (sealed > 0) {
      console.log(
        `[${appName}] Encrypted ${sealed} secret setting(s) that were stored in plain text.`,
      );
    }
  } catch (err) {
    logError(
      "admin",
      "Failed to encrypt the secret settings stored in plain text (non-fatal)",
      err,
    );
  }
}

/**
 * The row that records decideStaffTwoFactorDefault has run on this database.
 * Not a registry key, so the resolver never reads it as a setting and the
 * settings page never shows it.
 */
export const STAFF_2FA_DEFAULT_DECIDED_KEY = "boot.staff_2fa_default_decided";

/** Every role at or above support: the ones ENFORCE_STAFF_2FA applies to. */
const TWO_FACTOR_STAFF_ROLES = Object.entries(STAFF_ROLE_HIERARCHY)
  .filter(([, rank]) => rank >= STAFF_ROLE_HIERARCHY.support)
  .map(([role]) => role);

/** Whether the environment sets ENFORCE_STAFF_2FA, read as the resolver reads it. */
function environmentPinsStaffTwoFactor(): boolean {
  const fromEnv = process.env.ENFORCE_STAFF_2FA;
  return (
    fromEnv !== undefined &&
    fromEnv !== "" &&
    coerceSettingValue("ENFORCE_STAFF_2FA", fromEnv) !== undefined
  );
}

/**
 * ENFORCE_STAFF_2FA on an upgrade (tm-staff-2fa-default).
 *
 * The setting ships on from 4.0.0. A database upgraded from an older release
 * with no row for it would have it turn on underneath staff who never set up
 * two-factor, and every admin page would refuse them with nothing having
 * changed on their side. So the first boot of this code decides once: with no
 * ENFORCE_STAFF_2FA row and at least one active staff account without
 * two-factor, it saves an explicit 'false' and logs the count, never a name.
 * Otherwise it saves nothing and the default applies. A fresh database has no
 * accounts on its first boot, so it always lands in the second case.
 *
 * "Once" is the marker row, not the release the meta row records: db:migrate,
 * which the self-updater runs before restarting, records the new release
 * before its first boot, and nothing would stop a later boot from turning the
 * setting back off after an admin reset it to the default or promoted someone
 * new. Disabled accounts are not counted, since they cannot sign in at all.
 *
 * An ENFORCE_STAFF_2FA environment variable is the operator's own choice and
 * is left to decide: the resolver puts a saved row above the environment, so
 * a 'false' row would switch off an enforcement the container pins on.
 *
 * Every boot after that, while the setting resolves off and such an account
 * exists, says so in one line.
 */
export async function decideStaffTwoFactorDefault(
  pool: BackfillExecutor,
  appName: string,
): Promise<void> {
  try {
    const lacking = await pool.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM users
        WHERE role = ANY($1::text[])
          AND disabled_at IS NULL
          AND totp_enabled IS NOT TRUE`,
      [TWO_FACTOR_STAFF_ROLES],
    );
    const count = lacking.rows[0]?.n ?? 0;

    const decided = await pool.query(
      `SELECT 1 FROM system_settings WHERE key = $1`,
      [STAFF_2FA_DEFAULT_DECIDED_KEY],
    );
    if (decided.rowCount === 0) {
      let keptOff = false;
      if (count > 0 && !environmentPinsStaffTwoFactor()) {
        const written = await pool.query(
          `INSERT INTO system_settings (key, value, description)
           VALUES ('ENFORCE_STAFF_2FA', 'false', $1)
           ON CONFLICT (key) DO NOTHING`,
          [
            `Kept off by the upgrade to ${APP_VERSION}: ${count} staff account(s) had no two-factor.`,
          ],
        );
        keptOff = (written.rowCount ?? 0) > 0;
      }
      await pool.query(
        `INSERT INTO system_settings (key, value, description)
         VALUES ($1, $2, $3)
         ON CONFLICT (key) DO NOTHING`,
        [
          STAFF_2FA_DEFAULT_DECIDED_KEY,
          APP_VERSION,
          "Written once at boot: whether an upgrade keeps ENFORCE_STAFF_2FA off has been decided. Not a setting.",
        ],
      );
      if (keptOff) {
        const { invalidateSettingsCache } =
          await import("@/lib/config/runtime-config");
        invalidateSettingsCache();
        console.error(
          `[${appName}] Require 2FA for staff (ENFORCE_STAFF_2FA) is on by default from 4.0.0 and was kept off for this upgrade, because ${count} staff account(s) have no two-factor. The Staff page of the admin panel names them; turn the setting on once they have enrolled.`,
        );
        return;
      }
    }

    if (count === 0) return;
    const { getSetting } = await import("@/lib/config/runtime-config");
    if ((await getSetting("ENFORCE_STAFF_2FA")) === true) return;
    console.error(
      `[${appName}] Require 2FA for staff (ENFORCE_STAFF_2FA) is off, and ${count} staff account(s) have no two-factor, so each reaches the admin panel with a password alone. The Staff page of the admin panel names them.`,
    );
  } catch (err) {
    logError(
      "admin",
      "Failed to decide the staff two-factor default (non-fatal)",
      err,
    );
  }
}

/** Rows per page of the scan URL rewrite; it walks the table by id. */
const SCAN_URL_PAGE = 500;

/**
 * Rewrite the scan_history URLs stored before normalizeUrl stored the parsed
 * form, so each row names the address the scanner actually fetched.
 *
 * Until then a row whose authority holds a backslash reads as having no host
 * in the SQL host expressions (lib/database/schema/sql-fragments.mjs), which
 * is the safe answer for a public listing but leaves the row outside a domain
 * block's purge and outside the domain owner's controls. Idempotent: a
 * rewritten row no longer matches, and one the parser refuses is left as it
 * is because nothing was ever fetched from it.
 */
export async function canonicalizeStoredScanUrls(
  pool: BackfillExecutor,
): Promise<void> {
  try {
    let afterId = 0;
    for (;;) {
      const { rows } = await pool.query<{ id: number; url: string }>(
        `SELECT id, url FROM scan_history
          WHERE id > $1
            AND (strpos(url, chr(92)) > 0 OR url ~ '[[:cntrl:]]')
          ORDER BY id
          LIMIT $2`,
        [afterId, SCAN_URL_PAGE],
      );
      for (const row of rows) {
        const href = parsedFormOf(row.url);
        if (href === row.url) continue;
        // Re-checked in the WHERE so a row changed since the SELECT is not
        // overwritten with an answer computed from its old value.
        await pool.query(
          `UPDATE scan_history SET url = $2 WHERE id = $1 AND url = $3`,
          [row.id, href, row.url],
        );
      }
      if (rows.length < SCAN_URL_PAGE) return;
      afterId = rows[rows.length - 1].id;
    }
  } catch (err) {
    logError(
      "scan",
      "Failed to rewrite stored scan URLs to their parsed form (non-fatal)",
      err,
    );
  }
}

/**
 * Rows per page of the stored-export walk. Small on purpose: each row is a
 * whole data export, and a large account's runs to megabytes.
 */
const STORED_EXPORT_PAGE = 20;

/** Scans that stayed with a team after their owner left it, before 4.2.8. */
async function takeFormerMembersScansBack(
  executor: BackfillExecutor,
  appName: string,
): Promise<void> {
  try {
    const count = await unshareScansOfFormerMembers(executor);
    if (count > 0)
      console.log(
        `[${appName}] Stopped sharing ${count} scan(s) with a team their owner has left.`,
      );
  } catch (err) {
    logError(
      "db",
      "Failed to unshare the scans of former team members (non-fatal)",
      err,
    );
  }
}

/**
 * STORED DATA EXPORTS IN PLAINTEXT.
 *
 * Before 4.0.0 POST /api/v3/data-request kept the copy it stores for a
 * re-download as plain JSON, webhook addresses included, so every account that
 * ever exported had its data back in the database in the clear. This seals
 * each such copy with the key the route now uses (lib/auth/stored-export.ts).
 *
 * left(data, 1) = '{' is the whole test: a plaintext copy is JSON.stringify of
 * an object, and ciphertext is base64, which never holds a "{". So a sealed
 * row is never selected again, and a second boot writes nothing. The UPDATE is
 * guarded on the value read, so an export saved in between is not replaced
 * with the older one. With no usable key there is nothing to seal with, and
 * the route keeps writing plaintext as well, so this does nothing.
 *
 * Not reversible in place: a 3.9.x binary on an upgraded database would serve
 * the stored export as ciphertext, so the rollback is the pre-upgrade backup,
 * as for the other encrypted columns.
 */
export async function encryptStoredDataExports(
  pool: BackfillExecutor,
  appName: string,
): Promise<void> {
  if (!isEncryptionConfigured()) return;
  try {
    let afterId = 0;
    let sealed = 0;
    for (;;) {
      const { rows } = await pool.query<{ id: number; data: string }>(
        `SELECT id, data FROM data_requests
          WHERE id > $1 AND left(data, 1) = '{'
          ORDER BY id
          LIMIT $2`,
        [afterId, STORED_EXPORT_PAGE],
      );
      for (const row of rows) {
        const result = await pool.query(
          `UPDATE data_requests SET data = $2 WHERE id = $1 AND data = $3`,
          [row.id, sealStoredExport(row.data), row.data],
        );
        sealed += result.rowCount ?? 0;
      }
      if (rows.length < STORED_EXPORT_PAGE) break;
      afterId = rows[rows.length - 1].id;
    }
    if (sealed > 0) {
      console.log(
        `[${appName}] Encrypted ${sealed} stored data export(s) that were held in plaintext.`,
      );
    }
  } catch (err) {
    logError(
      "db",
      "Failed to encrypt stored data exports held in plaintext (non-fatal)",
      err,
    );
  }
}

/**
 * Encrypt any plaintext TOTP / Discord tokens that were stored before
 * encryption was added. Idempotent: rows already in ciphertext form are
 * skipped.
 */
async function backfillEncryptedSecrets(): Promise<void> {
  try {
    const { migratePlaintextSecretsToEncrypted } =
      await import("@/lib/auth/security-migration");
    await migratePlaintextSecretsToEncrypted();
  } catch (err) {
    console.error(
      "[security-migration] Failed to backfill plaintext secrets:",
      err,
    );
  }
}

/**
 * One-time backfill of legacy avatars into the user_avatars table, so a plain
 * upgrade heals itself with no separate command. Both steps skip a user that
 * already has a row: the base64 conversion moves the old serverless-fallback
 * data:image URLs out of users.avatar_url (pure database, a no-op when there
 * are none), and the file import moves legacy data/avatars/<id>.png files on
 * self-hosted Docker (a clean no-op when there is no such directory).
 */
async function backfillAvatars(appName: string): Promise<void> {
  try {
    const { migrateBase64AvatarsToDatabase, migrateAvatarFilesToDatabase } =
      await import("@/lib/uploads/avatar-migration");
    await migrateBase64AvatarsToDatabase();
    await migrateAvatarFilesToDatabase();
  } catch (err) {
    console.error(
      `[${appName}] Avatar backfill to database failed (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * A boot backfill's audit row, only when it changed something: a boot with
 * nothing to heal writes nothing. Imported when there is a row to write, so
 * the writer's database pool is never loaded on behalf of a no-op.
 */
function recordBackfill(name: string, count: number): void {
  if (count <= 0) return;
  void import("@/lib/audit/record")
    .then((audit) =>
      audit.emitAuditEvent({
        event: "boot.backfill_applied",
        actorLabel: "boot",
        metadata: { name, count },
      }),
    )
    .catch(() => {});
}

/**
 * SUPER_ADMIN BOOTSTRAP - the lowest-id verified account.
 *
 * super_admin is deliberately un-assignable through the admin panel
 * (app/api/v3/admin/route.ts's set_role, see STAFF_ROLES in
 * lib/rate-limiting/daily-limits.ts) since it gates real code execution on the
 * host (the self-updater, see app/api/v3/admin/updater/apply/route.ts). On a
 * self-hosted deployment that leaves no UI path to ever gain it: someone would
 * have to hand-edit the database. Instead: if the users table has NO
 * super_admin, promote the lowest-id account that is verified and not disabled.
 *
 * This runs on every boot, so it re-promotes whenever no super_admin exists:
 * that is the recovery path for a first account demoted by mistake, and it
 * also means the last super_admin cannot be retired by editing the role, since
 * the next restart hands it to whoever is lowest then. While any account holds
 * the role, disabled or not, it does nothing.
 *
 * Verified and not disabled because the role gates code execution on the host.
 * The lowest id alone could be a sign-up that never proved its address or an
 * account an admin shut down. Without SMTP, sign-up verifies automatically, so
 * this does not strand an install that cannot send mail.
 *
 * The role and the audit row commit together: nobody clicked anything, so the
 * row is the only record of why this account can now run the updater. It is a
 * system row (boot.super_admin_bootstrapped) with the promoted account as its
 * target; it used to name that account as its own actor, because admin_id was
 * NOT NULL, which read as the account promoting itself.
 *
 * lib/billing/staff-plan.ts's syncPlanForRoleChange also grants the promoted
 * account the Business plan (super_admin's plan tier, above the Pro plan
 * the rest of staff get), the same real, non-Stripe grant/revoke bookkeeping
 * (pre_staff_plan) every other staff promotion uses. After the commit: it
 * writes on the app pool and would wait on this transaction's row lock.
 */
export async function bootstrapSuperAdmin(
  pool: Pool,
  appName: string,
): Promise<void> {
  try {
    const row = await withBootClient(pool, async (executor) => {
      await executor.query("BEGIN");
      try {
        const promoted = await promoteFirstAccount(executor);
        await executor.query("COMMIT");
        return promoted;
      } catch (err) {
        await executor.query("ROLLBACK").catch(() => {});
        throw err;
      }
    });
    if (!row) return;
    const { syncPlanForRoleChange } = await import("@/lib/billing/staff-plan");
    await syncPlanForRoleChange(row.id, row.role, "super_admin");
    console.log(
      `[${appName}] Bootstrapped user #${row.id} as super_admin (lowest-id verified account, none existed).`,
    );
  } catch (err) {
    console.error(
      `[${appName}] Failed to bootstrap super_admin (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * The promotion and its audit row, inside the caller's transaction (the audit
 * row under a savepoint of its own, so a failed row cannot undo the
 * promotion). Returns the promoted account, or null when nothing changed.
 */
export async function promoteFirstAccount(
  executor: BackfillExecutor,
): Promise<{ id: number; role: string | null } | null> {
  const existingSuperAdmin = await executor.query(
    "SELECT 1 FROM users WHERE role = 'super_admin' LIMIT 1",
  );
  if (existingSuperAdmin.rowCount !== 0) return null;

  const firstUser = await executor.query<{ id: number; role: string | null }>(
    `SELECT id, role FROM users
      WHERE disabled_at IS NULL AND email_verified_at IS NOT NULL
      ORDER BY id ASC
      LIMIT 1`,
  );
  const row = firstUser.rows[0];
  if (!row) return null;

  const promoted = await executor.query(
    `UPDATE users SET role = 'super_admin', updated_at = NOW() WHERE id = $1`,
    [row.id],
  );
  if (promoted.rowCount === 0) return null;

  const { recordAuditEvent } = await import("@/lib/audit/record");
  await recordAuditEvent(
    {
      event: "boot.super_admin_bootstrapped",
      actorLabel: "boot",
      targetUserId: row.id,
      details:
        "Made the first account the super admin: no account held the role, and this was the lowest-id verified, non-disabled account.",
    },
    { client: executor as unknown as PoolClient },
  );
  return row;
}

/**
 * Self-heals any staff role assigned by directly editing users.role in the
 * database (hand-run SQL to grant super_admin on an existing account, say):
 * see lib/billing/staff-plan.ts's reconcileStaffPlans for why that bypasses
 * the real plan grant. Also raises a staff row the floor has moved above
 * (4.0: super_admin's Elite grant mapped to Team, its floor is Business),
 * never lowers one, and logs one line per account it changes. Runs every
 * boot; fully idempotent once reconciled.
 */
async function reconcileStaffPlans(appName: string): Promise<void> {
  try {
    const { reconcileStaffPlans: reconcile } =
      await import("@/lib/billing/staff-plan");
    const reconciled = await reconcile(appName);
    recordBackfill("staff_plans", reconciled);
    if (reconciled > 0) {
      console.log(
        `[${appName}] Reconciled the staff plan floor for ${reconciled} account(s).`,
      );
    }
  } catch (err) {
    console.error(
      `[${appName}] Failed to reconcile staff plans (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }
}

/** The default badge set, shared with `npm run db:create`. */
async function seedDefaultBadges(
  pool: BackfillExecutor,
  appName: string,
): Promise<void> {
  try {
    await pool.query(DEFAULT_BADGES_SQL);
    await pool.query(REFERRAL_BADGE_SQL);
    console.log(`[${appName}] Default badges seeded.`);
  } catch (seedError) {
    console.error(`[${appName}] Failed to seed badges (non-fatal):`, seedError);
  }
}

/**
 * WEBHOOK SIGNING SECRETS (AUDIT-009 webhook-01).
 *
 * webhooks.secret was the only long-lived reversible secret still stored in
 * plaintext, so this backfills existing rows to the same AES-256-GCM form
 * every other secret uses. A row that is ciphertext under a key we no longer
 * hold is reported and left alone, never rewritten.
 */
async function backfillWebhookSecrets(appName: string): Promise<void> {
  try {
    const { migratePlaintextWebhookSecrets } =
      await import("@/lib/webhooks/secret");
    const stats = await migratePlaintextWebhookSecrets();
    recordBackfill("webhook_secrets", stats.encrypted + stats.urlsEncrypted);
  } catch (err) {
    console.error(
      `[${appName}] Failed to backfill plaintext webhook secrets (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }
}

interface SubDailyScheduleRow {
  id: number;
  frequency: string;
  preferred_hour_utc: number;
  preferred_day_of_week: number;
  preferred_day_of_month: number;
  next_run_at: Date;
}

/**
 * HOURLY AND 6-HOURLY SCHEDULES PARKED TOO FAR AHEAD.
 *
 * computeNextRunAt used to start its slot search at the schedule's anchor hour
 * and only walk forward, so a sub-daily schedule that rolled past midnight
 * before its anchor jumped straight to the anchor and skipped every slot in
 * between (lib/scanner/schedule-timing.ts has the trace). The function is
 * fixed, but the worker only rewrites next_run_at after a run, so each row it
 * mis-scheduled still holds the bad value: an hourly schedule parked at 14:00
 * when it is 00:05 would sit idle for fourteen hours before the corrected
 * code ever got a chance to run for it.
 *
 * The correct next slot is never later than the buggy one, so a row whose
 * stored next_run_at is LATER than the recomputed value is exactly a parked
 * row, and moving it earlier is the whole repair. Rows that are due, overdue
 * or already correct are never touched, so this cannot postpone a scan. The
 * one thing it can move is a claim lease that happens to outlast the next
 * slot, and only on a boot that lands in the minutes after a claim; the worst
 * case there is the scan being claimed again once its slot arrives.
 *
 * Idempotent: once a row is correct the recomputed value equals the stored
 * one and nothing is written.
 */
export async function backfillSubDailyScheduleSlots(
  pool: BackfillExecutor,
  appName: string,
): Promise<void> {
  try {
    const subDaily = SCHEDULE_FREQUENCIES.filter(
      (frequency) => FREQUENCIES[frequency].hours < 24,
    );
    const { rows } = await pool.query<SubDailyScheduleRow>(
      `SELECT id, frequency, preferred_hour_utc, preferred_day_of_week,
              preferred_day_of_month, next_run_at
         FROM scheduled_scans
        WHERE active = true
          AND next_run_at IS NOT NULL
          AND frequency = ANY($1::text[])`,
      [subDaily],
    );

    const now = new Date();
    let moved = 0;
    for (const row of rows) {
      if (!isScheduleFrequency(row.frequency)) continue;
      const correct = computeNextRunAt(
        row.id,
        {
          frequency: row.frequency,
          preferredHourUtc: row.preferred_hour_utc,
          preferredDayOfWeek: row.preferred_day_of_week,
          preferredDayOfMonth: row.preferred_day_of_month,
        },
        now,
      );
      if (new Date(row.next_run_at).getTime() <= correct.getTime()) continue;

      // Re-checked in the WHERE so a run that finished and rescheduled the row
      // between the SELECT and here is not overwritten with an older answer.
      const result = await pool.query(
        `UPDATE scheduled_scans
            SET next_run_at = $2
          WHERE id = $1 AND active = true AND next_run_at > $2`,
        [row.id, correct.toISOString()],
      );
      moved += result.rowCount ?? 0;
    }

    recordBackfill("sub_daily_schedule_slots", moved);
    if (moved > 0) {
      console.log(
        `[${appName}] Moved ${moved} hourly or 6-hourly schedule(s) that were parked past their next slot back to it.`,
      );
    }
  } catch (err) {
    logError(
      "schedules",
      "Failed to recompute sub-daily schedule slots (non-fatal)",
      err,
    );
  }
}
