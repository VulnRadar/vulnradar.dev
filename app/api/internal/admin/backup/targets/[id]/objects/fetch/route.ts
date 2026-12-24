import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { access, mkdir, rename, unlink } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { logAction } from "@/lib/auth/authorization";
import { getClientIp } from "@/lib/api/request-utils";
import { backupDir } from "@/lib/backup/backup-dir";
import { describeTargetError, objectKey } from "@/lib/backup/targets";
import { backupNameFromKey } from "@/lib/backup/targets/retention";
import {
  NOT_ENCRYPTED_MESSAGE,
  backupsEncrypted,
  getTarget,
} from "@/lib/backup/targets/store";
import {
  backupOpensWithKey,
  clientFor,
} from "@/lib/backup/targets/upload-after-backup";
import {
  backupTargetGate,
  badRequest,
  parseId,
  readJson,
} from "@/lib/backup/targets/admin-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The restore command for a file in BACKUP_DIR, without the server's absolute
 * path (which never crosses the API boundary): relative to the app root when
 * the directory is under it, through $BACKUP_DIR otherwise.
 */
function restoreCommand(dir: string, name: string): string {
  const rel = relative(process.cwd(), dir).split("\\").join("/");
  const file =
    rel && !rel.startsWith("..") && !isAbsolute(rel)
      ? `./${rel}/${name}`
      : `"$BACKUP_DIR/${name}"`;
  return `node scripts/restore-db.mjs --file=${file}`;
}

/**
 * POST { key }: copy one remote backup into BACKUP_DIR. The copy is written
 * under a temporary name and kept only when it opens with a key the restore
 * tries (BACKUP_ENCRYPTION_KEY or its API_KEY_ENCRYPTION_KEY fallback).
 * Restoring stays a command run on the server (owner
 * decision B5): no button here replaces a live database, so the answer
 * carries the exact command to run.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await backupTargetGate("admin");
  if (gate.response) return gate.response;

  const id = parseId((await params).id);
  if (id === null) return badRequest("Invalid target ID.");
  const row = await getTarget(id);
  if (!row) return badRequest("Target not found.", 404);
  if (!backupsEncrypted()) return badRequest(NOT_ENCRYPTED_MESSAGE);

  const body = await readJson(request);
  let target: ReturnType<typeof clientFor>;
  try {
    target = clientFor(row);
  } catch (err) {
    return badRequest(describeTargetError(err));
  }
  const name = backupNameFromKey(target.prefix, body?.key);
  if (!name) return badRequest("That is not one of this target's backups.");

  const dir = backupDir();
  const finalPath = join(dir, name);
  if (
    await access(finalPath).then(
      () => true,
      () => false,
    )
  ) {
    return NextResponse.json({
      file: name,
      restoreCommand: restoreCommand(dir, name),
      alreadyPresent: true,
    });
  }

  await mkdir(dir, { recursive: true });
  // Not named like a backup, so neither the listing nor an upload picks it
  // up while it is being written.
  const tempPath = join(dir, `.fetch-${randomBytes(8).toString("hex")}.part`);
  try {
    const { body: stream } = await target.client.download(
      objectKey(target.prefix, name),
    );
    await pipeline(
      Readable.fromWeb(stream as import("node:stream/web").ReadableStream),
      createWriteStream(tempPath),
    );
    if (!(await backupOpensWithKey(tempPath))) {
      await unlink(tempPath).catch(() => {});
      return badRequest(
        "The copy does not open with this server's backup key, so it was not kept. It was made with another key, or it is damaged.",
        422,
      );
    }
    await rename(tempPath, finalPath);
  } catch (err) {
    await unlink(tempPath).catch(() => {});
    return badRequest(describeTargetError(err), 502);
  }

  await logAction(
    gate.admin.userId,
    null,
    "backup_target_fetched",
    `Copied ${name} from off-site backup target "${row.name}" to this server`,
    await getClientIp(),
  );
  return NextResponse.json({
    file: name,
    restoreCommand: restoreCommand(dir, name),
  });
}
