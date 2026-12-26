import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { isSuperAdminRole } from "@/lib/auth/authorization";
import {
  cleanConfig,
  cleanSecrets,
  describeTargetError,
  getProvider,
  normalizePrefix,
  probeTarget,
  secretsComplete,
} from "@/lib/backup/targets";
import { getTarget, openSecrets } from "@/lib/backup/targets/store";
import {
  backupTargetGate,
  badRequest,
  readJson,
} from "@/lib/backup/targets/admin-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST: write, read back and delete a small probe object.
 *
 * Takes a saved target ({ id }), optionally with the fields being edited so a
 * form can be tested before it is saved, or an unsaved draft ({ provider,
 * config, secrets }). A failed test is an answer, not an error: 200 with
 * ok: false and the reason.
 */
export const POST = withErrorHandling(async (request: Request) => {
  const gate = await backupTargetGate("admin");
  if (gate.response) return gate.response;

  const body = await readJson(request);
  if (!body) return badRequest("Send the target as JSON.");

  let providerId: unknown = body.provider;
  let storedConfig: Record<string, unknown> | null = null;
  let storedSecrets: Record<string, string> = {};
  let allowPrivateNetwork = false;

  if (body.id !== undefined) {
    // Testing edits sends the stored secrets (a WebDAV password travels as
    // Basic auth) to whatever the edited config points at, so only the super
    // admin, who can repoint the saved target anyway, may test it edited.
    if (
      (body.config !== undefined || body.secrets !== undefined) &&
      !isSuperAdminRole(gate.admin.role)
    ) {
      return badRequest(
        "Only the super admin can test changes to a saved target.",
        403,
      );
    }
    const id = typeof body.id === "number" ? body.id : NaN;
    const row = Number.isInteger(id) ? await getTarget(id) : null;
    if (!row) return badRequest("Target not found.", 404);
    providerId = row.provider;
    storedConfig = row.config;
    allowPrivateNetwork = row.allow_private_network;
    const opened = openSecrets(row);
    if (opened.ok) storedSecrets = opened.secrets;
  }

  const provider = getProvider(providerId);
  if (!provider) return badRequest("Choose a provider.");

  // The allowance reaches private addresses, so only the super admin, who is
  // the only one who can save it, may test with it switched on.
  if (body.allowPrivateNetwork !== undefined) {
    if (typeof body.allowPrivateNetwork !== "boolean") {
      return badRequest("allowPrivateNetwork must be true or false.");
    }
    if (body.allowPrivateNetwork && !isSuperAdminRole(gate.admin.role)) {
      return badRequest(
        "Only the super admin can allow private network addresses.",
        403,
      );
    }
    allowPrivateNetwork = body.allowPrivateNetwork;
  }

  let config = storedConfig;
  if (body.config !== undefined || !config) {
    const cleaned = cleanConfig(provider, body.config);
    if (!cleaned.ok) return badRequest(cleaned.error);
    config = cleaned.config;
  }
  const typed = cleanSecrets(provider, body.secrets);
  if (!typed.ok) return badRequest(typed.error);
  const secrets = { ...storedSecrets, ...typed.secrets };
  if (!secretsComplete(provider, secrets)) {
    return NextResponse.json({
      ok: false,
      error: "Enter the target's secret to test it.",
    });
  }

  try {
    const client = provider.connect({ config, secrets, allowPrivateNetwork });
    await probeTarget(client, normalizePrefix(config.prefix) ?? "");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ ok: false, error: describeTargetError(err) });
  }
});
