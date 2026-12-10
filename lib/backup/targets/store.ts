/**
 * backup_targets: reading, saving and the rules a save has to pass.
 *
 * Secrets live only in secret_sealed, sealed with lib/auth/crypto.ts (the
 * same key and rotation path as every other stored credential). What leaves
 * this module is a PublicTarget, which has the last four characters of a long
 * secret and whether the stored one still opens, never the secret itself.
 *
 * An edit that leaves a secret field empty keeps the stored value: the form
 * never receives the secret back, so an empty field means "unchanged", never
 * "erase".
 *
 * Every create and update takes one transaction-scoped advisory lock, so the
 * cap on enabled targets is checked and written as one step: two admins
 * enabling a third and a fourth target at the same moment cannot both pass.
 */

import type { PoolClient } from "pg";
import pool from "@/lib/database/db";
import { decryptApiKey, encryptApiKey } from "@/lib/auth/crypto";
import { isKeyHex } from "@/lib/auth/key-hex";
import {
  MAX_ENABLED_TARGETS,
  getProvider,
  secretsComplete,
  type BackupTargetProvider,
} from "./index";
import type { BackupTargetProviderId } from "./types";

export const NOT_ENCRYPTED_MESSAGE =
  "Off-site copy skipped: backups are not encrypted (set BACKUP_ENCRYPTION_KEY)";

export const SECRET_UNREADABLE_MESSAGE =
  "The stored secret for this target cannot be opened with the current API_KEY_ENCRYPTION_KEY. Enter it again.";

/**
 * The key scripts/backup-db.mjs encrypts with: BACKUP_ENCRYPTION_KEY, else
 * the API_KEY_ENCRYPTION_KEY fallback (owner decision P17). A set but
 * malformed BACKUP_ENCRYPTION_KEY is null, not the fallback, because the
 * script uses it as is and fails, so nothing is made under the fallback.
 */
export function backupKeySource(): "backup" | "fallback" | null {
  const own = process.env.BACKUP_ENCRYPTION_KEY;
  if (own) return isKeyHex(own) ? "backup" : null;
  return isKeyHex(process.env.API_KEY_ENCRYPTION_KEY) ? "fallback" : null;
}

/** Only an encrypted backup leaves the server. */
export function backupsEncrypted(): boolean {
  return backupKeySource() !== null;
}

export interface BackupTargetRow {
  id: number;
  provider: BackupTargetProviderId;
  preset: string | null;
  name: string;
  config: Record<string, unknown>;
  secret_sealed: string | null;
  secret_last4: string | null;
  enabled: boolean;
  allow_private_network: boolean;
  retention_keep_last: number | null;
  retention_days: number | null;
  last_upload_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  created_at: string;
  updated_at: string;
}

export type SecretState = "ok" | "missing" | "unreadable";

export type PublicTarget = Omit<BackupTargetRow, "secret_sealed"> & {
  secret_state: SecretState;
};

const COLUMNS = `id, provider, preset, name, config, secret_sealed, secret_last4,
  enabled, allow_private_network, retention_keep_last, retention_days,
  last_upload_at, last_error, last_error_at, created_at, updated_at`;

const LOCK_KEY = "backup-targets:enabled-cap";

/** A long secret's last four characters; a short one shows nothing. */
function lastFour(
  provider: BackupTargetProvider,
  secrets: Record<string, string>,
): string | null {
  const first = provider.secretFields
    .map((f) => secrets[f.name])
    .find((v) => !!v);
  return first && first.length >= 12 ? first.slice(-4) : null;
}

export function openSecrets(
  row: Pick<BackupTargetRow, "secret_sealed">,
):
  { ok: true; secrets: Record<string, string> } | { ok: false; error: string } {
  if (!row.secret_sealed) return { ok: true, secrets: {} };
  try {
    const parsed: unknown = JSON.parse(decryptApiKey(row.secret_sealed));
    if (!parsed || typeof parsed !== "object") throw new Error("shape");
    return { ok: true, secrets: parsed as Record<string, string> };
  } catch {
    return { ok: false, error: SECRET_UNREADABLE_MESSAGE };
  }
}

export function toPublic(row: BackupTargetRow): PublicTarget {
  const { secret_sealed, ...rest } = row;
  const state: SecretState = !secret_sealed
    ? "missing"
    : openSecrets(row).ok
      ? "ok"
      : "unreadable";
  return { ...rest, secret_state: state };
}

export async function listTargets(): Promise<PublicTarget[]> {
  const { rows } = await pool.query<BackupTargetRow>(
    `SELECT ${COLUMNS} FROM backup_targets ORDER BY id`,
  );
  return rows.map(toPublic);
}

/** The full row, sealed secret included. Never returned to a browser. */
export async function getTarget(id: number): Promise<BackupTargetRow | null> {
  const { rows } = await pool.query<BackupTargetRow>(
    `SELECT ${COLUMNS} FROM backup_targets WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listEnabledTargets(): Promise<BackupTargetRow[]> {
  const { rows } = await pool.query<BackupTargetRow>(
    `SELECT ${COLUMNS} FROM backup_targets WHERE enabled ORDER BY id`,
  );
  return rows;
}

export async function deleteTarget(id: number): Promise<PublicTarget | null> {
  const { rows } = await pool.query<BackupTargetRow>(
    `DELETE FROM backup_targets WHERE id = $1 RETURNING ${COLUMNS}`,
    [id],
  );
  return rows[0] ? toPublic(rows[0]) : null;
}

/** After an upload: clear the error on success, record it on failure. */
export async function recordUploadResult(
  id: number,
  error: string | null,
): Promise<void> {
  if (error === null) {
    await pool.query(
      `UPDATE backup_targets
          SET last_upload_at = NOW(), last_error = NULL, last_error_at = NULL
        WHERE id = $1`,
      [id],
    );
  } else {
    await pool.query(
      `UPDATE backup_targets SET last_error = $2, last_error_at = NOW() WHERE id = $1`,
      [id, error.slice(0, 1000)],
    );
  }
}

export interface TargetInput {
  name?: string;
  preset?: string | null;
  config?: Record<string, unknown>;
  /** Only the fields typed this time; an absent field keeps the stored one. */
  secrets?: Record<string, string>;
  enabled?: boolean;
  allowPrivateNetwork?: boolean;
  retentionKeepLast?: number | null;
  retentionDays?: number | null;
}

export type SaveResult =
  | { ok: true; target: PublicTarget; before: PublicTarget | null }
  | { ok: false; status: 400 | 404 | 409; error: string };

function enableProblem(
  provider: BackupTargetProvider,
  secrets: Record<string, string> | null,
): string | null {
  if (!backupsEncrypted()) return NOT_ENCRYPTED_MESSAGE;
  if (secrets === null) return SECRET_UNREADABLE_MESSAGE;
  if (!secretsComplete(provider, secrets)) {
    return "Enter the target's secret before enabling it.";
  }
  return null;
}

type Client = PoolClient;

async function inTransaction(
  work: (client: Client) => Promise<SaveResult>,
): Promise<SaveResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      LOCK_KEY,
    ]);
    const result = await work(client);
    await client.query(result.ok ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function capReached(client: Client, exceptId: number): Promise<boolean> {
  const { rows } = await client.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM backup_targets WHERE enabled AND id <> $1",
    [exceptId],
  );
  return rows[0].n >= MAX_ENABLED_TARGETS;
}

const CAP_MESSAGE = `Up to ${MAX_ENABLED_TARGETS} targets can be enabled at once. Disable one first.`;

export function createTarget(
  provider: BackupTargetProvider,
  input: TargetInput & { name: string; config: Record<string, unknown> },
  createdBy: number | null,
): Promise<SaveResult> {
  return inTransaction(async (client) => {
    const secrets = input.secrets ?? {};
    const enabled = input.enabled ?? false;
    if (enabled) {
      const problem = enableProblem(provider, secrets);
      if (problem) return { ok: false, status: 400, error: problem };
      if (await capReached(client, 0)) {
        return { ok: false, status: 409, error: CAP_MESSAGE };
      }
    }
    const hasSecrets = Object.keys(secrets).length > 0;
    const { rows } = await client.query<BackupTargetRow>(
      `INSERT INTO backup_targets
         (provider, preset, name, config, secret_sealed, secret_last4, enabled,
          allow_private_network, retention_keep_last, retention_days, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11)
       RETURNING ${COLUMNS}`,
      [
        provider.id,
        input.preset ?? null,
        input.name,
        JSON.stringify(input.config),
        hasSecrets ? encryptApiKey(JSON.stringify(secrets)) : null,
        hasSecrets ? lastFour(provider, secrets) : null,
        enabled,
        input.allowPrivateNetwork ?? false,
        input.retentionKeepLast ?? null,
        input.retentionDays ?? null,
        createdBy,
      ],
    );
    return { ok: true, target: toPublic(rows[0]), before: null };
  });
}

export function updateTarget(
  id: number,
  input: TargetInput,
): Promise<SaveResult> {
  return inTransaction(async (client) => {
    const { rows: current } = await client.query<BackupTargetRow>(
      `SELECT ${COLUMNS} FROM backup_targets WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const row = current[0];
    if (!row) return { ok: false, status: 404, error: "Target not found." };
    const provider = getProvider(row.provider);
    if (!provider) {
      return { ok: false, status: 400, error: "Unknown provider." };
    }

    const typed = input.secrets ?? {};
    const stored = openSecrets(row);
    let secrets: Record<string, string> | null = stored.ok
      ? stored.secrets
      : null;
    let sealed = row.secret_sealed;
    let last4 = row.secret_last4;
    if (Object.keys(typed).length > 0) {
      // A stored secret no key opens is replaced by what was typed, not merged.
      secrets = { ...secrets, ...typed };
      sealed = encryptApiKey(JSON.stringify(secrets));
      last4 = lastFour(provider, secrets);
    }

    const enabled = input.enabled ?? row.enabled;
    if (enabled && !row.enabled) {
      const problem = enableProblem(provider, secrets);
      if (problem) return { ok: false, status: 400, error: problem };
      if (await capReached(client, id)) {
        return { ok: false, status: 409, error: CAP_MESSAGE };
      }
    }

    const { rows } = await client.query<BackupTargetRow>(
      `UPDATE backup_targets
          SET name = $2, preset = $3, config = $4::jsonb, secret_sealed = $5,
              secret_last4 = $6, enabled = $7, allow_private_network = $8,
              retention_keep_last = $9, retention_days = $10, updated_at = NOW()
        WHERE id = $1
        RETURNING ${COLUMNS}`,
      [
        id,
        input.name ?? row.name,
        input.preset !== undefined ? input.preset : row.preset,
        JSON.stringify(input.config ?? row.config),
        sealed,
        last4,
        enabled,
        input.allowPrivateNetwork ?? row.allow_private_network,
        input.retentionKeepLast !== undefined
          ? input.retentionKeepLast
          : row.retention_keep_last,
        input.retentionDays !== undefined
          ? input.retentionDays
          : row.retention_days,
      ],
    );
    return { ok: true, target: toPublic(rows[0]), before: toPublic(row) };
  });
}
