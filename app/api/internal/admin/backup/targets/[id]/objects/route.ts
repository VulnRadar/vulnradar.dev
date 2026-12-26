import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { describeTargetError } from "@/lib/backup/targets";
import { ownBackups } from "@/lib/backup/targets/retention";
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
 * GET: the backups stored on one target, newest first. Only this instance's
 * backup files under the target's folder are listed; anything else in the
 * bucket or folder is not this panel's business.
 */
export const GET = withErrorHandling(
  async (
    _request: Request,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const gate = await backupTargetGate("admin");
    if (gate.response) return gate.response;

    const id = parseId((await params).id);
    if (id === null) return badRequest("Invalid target ID.");
    const row = await getTarget(id);
    if (!row) return badRequest("Target not found.", 404);

    try {
      const { client, prefix } = clientFor(row);
      const objects = ownBackups(await client.list(prefix), prefix).map(
        ({ object }) => object,
      );
      return NextResponse.json({ objects });
    } catch (err) {
      return badRequest(describeTargetError(err), 502);
    }
  },
);
