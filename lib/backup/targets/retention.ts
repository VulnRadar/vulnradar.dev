/**
 * Retention on a target: keep the newest N, delete older than D days, or both.
 *
 * A bucket or a Nextcloud folder is usually shared with other things, so this
 * is written to be wrong only in the direction of keeping too much:
 * - it lists only under the target's folder, and considers an object only
 *   when its key is exactly <folder>/<name> (nothing in a subfolder, nothing
 *   in a sibling folder whose name merely starts the same, backups-old beside
 *   backups);
 * - the name must be a whole match for what scripts/backup-db.mjs writes and
 *   this feature uploads (anchored, so a look-alike is left alone);
 * - with both rules set, a backup goes only when both allow it, so a server
 *   that stopped backing up for a month still keeps its newest N;
 * - the newest backup is never deleted, whatever the rules say.
 */

import { describeTargetError, objectKey } from "./index";
import type { RemoteObject, TargetClient } from "./types";

/** An encrypted backup as backup-db.mjs names it: the timestamp is in the name. */
export const REMOTE_BACKUP_NAME =
  /^vulnradar-backup-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.sql\.gz\.enc$/;

export interface RetentionRules {
  keepLast: number | null;
  days: number | null;
}

/** When a backup was taken, from its name. Null when the name is not one. */
export function backupTime(name: string): number | null {
  const m = REMOTE_BACKUP_NAME.exec(name);
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return Number.isNaN(t) ? null : t;
}

/**
 * The backup file name a key names, when the key is exactly one of this
 * target's backups; null for anything else. What the fetch and download
 * routes accept, so neither can be pointed at another object, and the name
 * is safe to write under BACKUP_DIR.
 */
export function backupNameFromKey(prefix: string, key: unknown): string | null {
  if (typeof key !== "string") return null;
  const name = key.slice(key.lastIndexOf("/") + 1);
  return REMOTE_BACKUP_NAME.test(name) && objectKey(prefix, name) === key
    ? name
    : null;
}

/** The objects under `prefix` that are this instance's backups, newest first. */
export function ownBackups(
  objects: readonly RemoteObject[],
  prefix: string,
): { object: RemoteObject; time: number }[] {
  return objects
    .flatMap((object) => {
      const time = backupTime(object.name);
      return time !== null && object.key === objectKey(prefix, object.name)
        ? [{ object, time }]
        : [];
    })
    .sort((a, b) => b.time - a.time);
}

export function selectForDeletion(
  objects: readonly RemoteObject[],
  prefix: string,
  rules: RetentionRules,
  now: number = Date.now(),
): RemoteObject[] {
  if (!rules.keepLast && !rules.days) return [];
  const cutoff = rules.days ? now - rules.days * 24 * 60 * 60 * 1000 : null;
  return ownBackups(objects, prefix)
    .filter(({ time }, index) => {
      if (index === 0) return false;
      const beyondCount = rules.keepLast ? index >= rules.keepLast : true;
      const tooOld = cutoff !== null ? time < cutoff : true;
      return beyondCount && tooOld;
    })
    .map(({ object }) => object);
}

/**
 * Apply the rules after a successful upload. Returns how many were deleted;
 * a delete that fails is reported, and the next upload tries again.
 */
export async function applyRetention(
  client: TargetClient,
  prefix: string,
  rules: RetentionRules,
): Promise<{ deleted: number; errors: string[] }> {
  if (!rules.keepLast && !rules.days) return { deleted: 0, errors: [] };
  const doomed = selectForDeletion(await client.list(prefix), prefix, rules);
  let deleted = 0;
  const errors: string[] = [];
  for (const object of doomed) {
    try {
      await client.remove(object.key);
      deleted++;
    } catch (err) {
      errors.push(describeTargetError(err));
    }
  }
  return { deleted, errors };
}
