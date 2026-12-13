import { NextResponse } from "next/server";
import { logAction } from "@/lib/auth/authorization";
import { getClientIp } from "@/lib/api/request-utils";
import {
  BACKUP_TARGET_PROVIDERS,
  MAX_ENABLED_TARGETS,
  getProvider,
} from "@/lib/backup/targets";
import { S3_PRESETS } from "@/lib/backup/targets/presets";
import {
  backupKeySource,
  backupsEncrypted,
  createTarget,
  listTargets,
} from "@/lib/backup/targets/store";
import {
  backupTargetGate,
  badRequest,
  parseTargetInput,
  readJson,
} from "@/lib/backup/targets/admin-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET: the off-site backup targets, without their secrets, plus the forms the
 * panel renders (each provider's fields and the S3 presets) and whether
 * backups are encrypted, since nothing is sent until they are.
 */
export async function GET() {
  const gate = await backupTargetGate("admin");
  if (gate.response) return gate.response;

  return NextResponse.json({
    targets: await listTargets(),
    providers: Object.values(BACKUP_TARGET_PROVIDERS).map((p) => ({
      id: p.id,
      label: p.label,
      configFields: p.configFields,
      secretFields: p.secretFields,
    })),
    s3Presets: S3_PRESETS,
    maxEnabled: MAX_ENABLED_TARGETS,
    encrypted: backupsEncrypted(),
    fallbackKey: backupKeySource() === "fallback",
  });
}

/** POST: add a target. Super admin only (owner decision B3). */
export async function POST(request: Request) {
  const gate = await backupTargetGate("super_admin");
  if (gate.response) return gate.response;

  const body = await readJson(request);
  if (!body) return badRequest("Send the target as JSON.");
  const provider = getProvider(body.provider);
  if (!provider) return badRequest("Choose a provider.");
  const parsed = parseTargetInput(provider, body, true);
  if (!parsed.ok) return badRequest(parsed.error);
  const { input } = parsed;

  const result = await createTarget(
    provider,
    { ...input, name: input.name!, config: input.config! },
    gate.admin.userId,
  );
  if (!result.ok) return badRequest(result.error, result.status);

  const t = result.target;
  await logAction(
    gate.admin.userId,
    null,
    "backup_target_created",
    `Added off-site backup target "${t.name}" (${provider.label})` +
      (t.enabled ? ", enabled" : "") +
      (t.allow_private_network ? ", private network addresses allowed" : ""),
    await getClientIp(),
  );
  return NextResponse.json({ target: t }, { status: 201 });
}
