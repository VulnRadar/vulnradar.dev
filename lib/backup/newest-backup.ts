import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { backupDir } from "./backup-dir";

/**
 * The mtime of the newest dump in BACKUP_DIR, or null when there is none yet.
 * Same directory and name filter as the admin backup listing; an encryption
 * sidecar is written beside its dump and is not a backup of its own.
 */
export async function newestBackupMtimeMs(): Promise<number | null> {
  const dir = backupDir();
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  const stamps = await Promise.all(
    names
      .filter(
        (name) =>
          name.startsWith("vulnradar-backup-") && !name.endsWith(".json"),
      )
      .map((name) =>
        stat(join(dir, name)).then(
          (s) => s.mtimeMs,
          () => null,
        ),
      ),
  );
  const found = stamps.filter((t): t is number => t !== null);
  return found.length > 0 ? Math.max(...found) : null;
}
