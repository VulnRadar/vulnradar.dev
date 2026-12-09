import { NextResponse } from "next/server";
import { logAction } from "@/lib/auth/authorization";
import { getClientIp } from "@/lib/api/request-utils";
import { getProvider } from "@/lib/backup/targets";
import {
  deleteTarget,
  getTarget,
  updateTarget,
  type PublicTarget,
} from "@/lib/backup/targets/store";
import {
  backupTargetGate,
  badRequest,
  parseId,
  parseTargetInput,
  readJson,
} from "@/lib/backup/targets/admin-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** What an edit changed, for the audit row. Names fields, never values of secrets. */
function describeChanges(
  before: PublicTarget,
  after: PublicTarget,
  secretTyped: boolean,
): string[] {
  const changes: string[] = [];
  if (before.name !== after.name) changes.push(`renamed from "${before.name}"`);
  if (JSON.stringify(before.config) !== JSON.stringify(after.config)) {
    changes.push("settings changed");
  }
  if (secretTyped) changes.push("secret replaced");
  if (before.enabled !== after.enabled) {
    changes.push(after.enabled ? "enabled" : "disabled");
  }
  if (before.allow_private_network !== after.allow_private_network) {
    changes.push(
      after.allow_private_network
        ? "private network addresses allowed"
        : "private network addresses no longer allowed",
    );
  }
  if (
    before.retention_keep_last !== after.retention_keep_last ||
    before.retention_days !== after.retention_days
  ) {
    changes.push("retention changed");
  }
  return changes;
}

/** PATCH: edit a target. An empty secret field keeps the stored secret. */
export async function PATCH(request: Request, { params }: Params) {
  const gate = await backupTargetGate("super_admin");
  if (gate.response) return gate.response;

  const id = parseId((await params).id);
  if (id === null) return badRequest("Invalid target ID.");
  const existing = await getTarget(id);
  if (!existing) return badRequest("Target not found.", 404);
  const provider = getProvider(existing.provider);
  if (!provider) return badRequest("Unknown provider.");

  const body = await readJson(request);
  if (!body) return badRequest("Send the changes as JSON.");
  const parsed = parseTargetInput(provider, body, false);
  if (!parsed.ok) return badRequest(parsed.error);

  const result = await updateTarget(id, parsed.input);
  if (!result.ok) return badRequest(result.error, result.status);

  const changes = describeChanges(
    result.before!,
    result.target,
    Object.keys(parsed.input.secrets ?? {}).length > 0,
  );
  if (changes.length > 0) {
    await logAction(
      gate.admin.userId,
      null,
      "backup_target_updated",
      `Changed off-site backup target "${result.target.name}" (${provider.label}): ${changes.join(", ")}`,
      await getClientIp(),
    );
  }
  return NextResponse.json({ target: result.target });
}

/**
 * DELETE: remove the target. Only the row goes: the backups already stored
 * on the provider stay where they are.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const gate = await backupTargetGate("super_admin");
  if (gate.response) return gate.response;

  const id = parseId((await params).id);
  if (id === null) return badRequest("Invalid target ID.");
  const removed = await deleteTarget(id);
  if (!removed) return badRequest("Target not found.", 404);

  await logAction(
    gate.admin.userId,
    null,
    "backup_target_deleted",
    `Removed off-site backup target "${removed.name}" (${getProvider(removed.provider)?.label ?? removed.provider}). Backups already stored there were left in place.`,
    await getClientIp(),
  );
  return NextResponse.json({ ok: true });
}
