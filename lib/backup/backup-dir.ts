import { join, resolve } from "node:path";

/**
 * The directory scripts/backup-db.mjs writes into: BACKUP_DIR, or ./backups
 * under the app root. Everything in the app that lists, dates or uploads a
 * backup reads this one, so they all describe the same directory.
 *
 * turbopackIgnore because the path is the operator's and is known only at run
 * time. Without it the build takes it for a pattern over the whole project and
 * traces every file in it into the server output.
 */
export function backupDir(): string {
  return resolve(
    /*turbopackIgnore: true*/ process.env.BACKUP_DIR ||
      join(/*turbopackIgnore: true*/ process.cwd(), "backups"),
  );
}
