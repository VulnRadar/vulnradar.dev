/**
 * What the Admin > Backup target routes share: the permission gate and the
 * reading of a submitted target.
 *
 * Owner decision B3: viewing, testing, syncing, listing and fetching to this
 * server need the backup tab's admin permission; creating, editing, enabling,
 * deleting, the private-network allowance and downloading a backup need the
 * super admin. None of it is available through an impersonation session.
 */

import { NextResponse } from "next/server";
import { isSuperAdminRole, requireAdmin } from "@/lib/auth/authorization";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { cleanConfig, cleanSecrets, type BackupTargetProvider } from "./index";
import type { TargetInput } from "./store";

export type BackupAdmin = NonNullable<Awaited<ReturnType<typeof requireAdmin>>>;

export async function backupTargetGate(
  level: "admin" | "super_admin",
): Promise<
  { admin: BackupAdmin; response?: never } | { response: NextResponse }
> {
  const admin = await requireAdmin();
  if (!admin) {
    return {
      response: NextResponse.json(
        { error: "Admin access required." },
        { status: 403 },
      ),
    };
  }
  const refused = refuseWhileImpersonating(admin, "Managing off-site backups");
  if (refused) return { response: refused };
  if (level === "super_admin" && !isSuperAdminRole(admin.role)) {
    return {
      response: NextResponse.json(
        { error: "Only the super admin can change off-site backup targets." },
        { status: 403 },
      ),
    };
  }
  return { admin };
}

export function badRequest(error: string, status = 400): NextResponse {
  return NextResponse.json({ error }, { status });
}

export function parseId(raw: string): number | null {
  return /^\d{1,9}$/.test(raw) ? Number(raw) : null;
}

export async function readJson(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

function retention(
  value: unknown,
  max: number,
  label: string,
): number | null | undefined | string {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= max
  ) {
    return value;
  }
  return `${label} must be a whole number from 1 to ${max}, or empty.`;
}

/**
 * A submitted target as a TargetInput. On create the name and the config are
 * required; on an edit every field is optional and an absent one is kept.
 */
export function parseTargetInput(
  provider: BackupTargetProvider,
  body: Record<string, unknown>,
  creating: boolean,
): { ok: true; input: TargetInput } | { ok: false; error: string } {
  const input: TargetInput = {};

  if (body.name !== undefined || creating) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 1 || name.length > 80) {
      return {
        ok: false,
        error: "Give the target a name of 1 to 80 characters.",
      };
    }
    input.name = name;
  }
  if (body.config !== undefined || creating) {
    const config = cleanConfig(provider, body.config);
    if (!config.ok) return config;
    input.config = config.config;
    input.preset =
      typeof config.config.preset === "string" ? config.config.preset : null;
  }
  if (body.secrets !== undefined) {
    const secrets = cleanSecrets(provider, body.secrets);
    if (!secrets.ok) return secrets;
    input.secrets = secrets.secrets;
  }
  for (const key of ["enabled", "allowPrivateNetwork"] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "boolean") {
      return { ok: false, error: `${key} must be true or false.` };
    }
    input[key] = body[key];
  }
  const keepLast = retention(body.retentionKeepLast, 1000, "Keep the newest");
  if (typeof keepLast === "string") return { ok: false, error: keepLast };
  if (keepLast !== undefined) input.retentionKeepLast = keepLast;
  const days = retention(body.retentionDays, 3650, "Delete after days");
  if (typeof days === "string") return { ok: false, error: days };
  if (days !== undefined) input.retentionDays = days;

  return { ok: true, input };
}
