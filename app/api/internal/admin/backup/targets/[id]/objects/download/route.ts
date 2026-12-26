import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { logAction } from "@/lib/auth/authorization";
import { getClientIp } from "@/lib/api/request-utils";
import {
  describeTargetError,
  objectKey,
  type TargetClient,
} from "@/lib/backup/targets";
import { backupNameFromKey } from "@/lib/backup/targets/retention";
import { getTarget } from "@/lib/backup/targets/store";
import { clientFor } from "@/lib/backup/targets/upload-after-backup";
import {
  backupTargetGate,
  badRequest,
  parseId,
} from "@/lib/backup/targets/admin-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?key=: stream one remote backup to the browser, still encrypted. Super
 * admin only (owner decision B3): it is the whole database leaving through a
 * browser, and it is recorded.
 */
export const GET = withErrorHandling(
  async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
    const gate = await backupTargetGate("super_admin");
    if (gate.response) return gate.response;

    const id = parseId((await params).id);
    if (id === null) return badRequest("Invalid target ID.");
    const row = await getTarget(id);
    if (!row) return badRequest("Target not found.", 404);

    const key = new URL(request.url).searchParams.get("key");
    let name: string | null;
    let download: Awaited<ReturnType<TargetClient["download"]>>;
    try {
      const { client, prefix } = clientFor(row);
      name = backupNameFromKey(prefix, key);
      if (!name) return badRequest("That is not one of this target's backups.");
      download = await client.download(objectKey(prefix, name));
    } catch (err) {
      return badRequest(describeTargetError(err), 502);
    }

    await logAction(
      gate.admin.userId,
      null,
      "backup_target_downloaded",
      `Downloaded ${name} from off-site backup target "${row.name}"`,
      await getClientIp(),
    );
    return new NextResponse(download.body, {
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "no-store",
        ...(download.size !== null
          ? { "content-length": String(download.size) }
          : {}),
      },
    });
  },
);
