import { describe, expect, it, vi } from "vitest";
import {
  applyRetention,
  backupNameFromKey,
  backupTime,
  selectForDeletion,
} from "@/lib/backup/targets/retention";
import type { RemoteObject, TargetClient } from "@/lib/backup/targets/types";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-09T12:00:00.000Z");

/** A backup name as backup-db.mjs writes it, `daysAgo` before NOW. */
function backupName(daysAgo: number): string {
  const iso = new Date(NOW - daysAgo * DAY).toISOString().replace(/[:.]/g, "-");
  return `vulnradar-backup-${iso}.sql.gz.enc`;
}

function obj(key: string): RemoteObject {
  return {
    key,
    name: key.slice(key.lastIndexOf("/") + 1),
    size: 10,
    modifiedAt: null,
  };
}

function backups(prefix: string, ...daysAgo: number[]): RemoteObject[] {
  return daysAgo.map((d) =>
    obj(prefix ? `${prefix}/${backupName(d)}` : backupName(d)),
  );
}

const keys = (list: RemoteObject[]) => list.map((o) => o.key).sort();

describe("backup names", () => {
  it("reads the time out of a name backup-db.mjs writes", () => {
    expect(
      backupTime("vulnradar-backup-2026-12-01T03-04-05-678Z.sql.gz.enc"),
    ).toBe(Date.parse("2026-12-01T03:04:05.678Z"));
  });

  it("is anchored at both ends", () => {
    for (const name of [
      "vulnradar-backup-2026-12-01T03-04-05-678Z.sql.gz",
      "vulnradar-backup-2026-12-01T03-04-05-678Z.sql.gz.enc.bak",
      "old-vulnradar-backup-2026-12-01T03-04-05-678Z.sql.gz.enc",
      "vulnradar-backup-2026-12-01.sql.gz.enc",
      "vulnradar-backup-2026-12-01T03-04-05-678Z.sql.gz.enc.json",
    ]) {
      expect(backupTime(name), name).toBeNull();
    }
  });

  it("accepts a key only when it is exactly one of the target's backups", () => {
    const name = backupName(1);
    expect(backupNameFromKey("backups", `backups/${name}`)).toBe(name);
    expect(backupNameFromKey("", name)).toBe(name);
    expect(backupNameFromKey("backups", `backups-old/${name}`)).toBeNull();
    expect(backupNameFromKey("backups", `backups/sub/${name}`)).toBeNull();
    expect(backupNameFromKey("backups", `backups/../${name}`)).toBeNull();
    expect(backupNameFromKey("backups", "backups/notes.txt")).toBeNull();
    expect(backupNameFromKey("backups", 42)).toBeNull();
  });
});

describe("selectForDeletion", () => {
  it("keeps the newest N", () => {
    const list = backups("b", 0, 1, 2, 3, 4);
    expect(
      keys(selectForDeletion(list, "b", { keepLast: 3, days: null }, NOW)),
    ).toEqual(keys(backups("b", 3, 4)));
  });

  it("deletes older than D days", () => {
    const list = backups("b", 0, 5, 10, 40);
    expect(
      keys(selectForDeletion(list, "b", { keepLast: null, days: 7 }, NOW)),
    ).toEqual(keys(backups("b", 10, 40)));
  });

  it("with both rules, deletes only what both allow", () => {
    // A server that stopped backing up a month ago still keeps its newest 3.
    const list = backups("b", 30, 31, 32, 33);
    expect(
      keys(selectForDeletion(list, "b", { keepLast: 3, days: 7 }, NOW)),
    ).toEqual(keys(backups("b", 33)));
  });

  it("never deletes the newest backup", () => {
    const list = backups("b", 400);
    expect(
      selectForDeletion(list, "b", { keepLast: null, days: 1 }, NOW),
    ).toEqual([]);
  });

  it("does nothing with no rules", () => {
    expect(
      selectForDeletion(
        backups("b", 0, 900),
        "b",
        { keepLast: null, days: null },
        NOW,
      ),
    ).toEqual([]);
  });

  it("leaves everything that is not this target's own backup alone, however old", () => {
    const own = backups("backups", 0, 1, 50);
    const foreign = [
      // Other files in the same folder.
      obj("backups/photos-2019.zip"),
      obj("backups/README"),
      // A look-alike name.
      obj(`backups/${backupName(60).replace(".enc", ".enc.bak")}`),
      obj(`backups/old-${backupName(60)}`),
      // Outside the prefix, including a folder whose name the prefix starts.
      obj(backupName(90)),
      obj(`other/${backupName(90)}`),
      obj(`backups-old/${backupName(90)}`),
      obj(`backups/nested/${backupName(90)}`),
    ];
    const doomed = selectForDeletion(
      [...own, ...foreign],
      "backups",
      { keepLast: 1, days: 7 },
      NOW,
    );
    expect(keys(doomed)).toEqual(keys(backups("backups", 50)));
  });

  it("at the root, ignores everything in a folder", () => {
    const list = [...backups("", 0, 20), obj(`x/${backupName(30)}`)];
    expect(
      keys(selectForDeletion(list, "", { keepLast: 1, days: null }, NOW)),
    ).toEqual(keys(backups("", 20)));
  });
});

describe("applyRetention", () => {
  it("lists under the prefix, deletes the selected and reports a failed delete", async () => {
    const list = backups("b", 0, 1, 2);
    const client: TargetClient = {
      upload: vi.fn(),
      download: vi.fn(),
      list: vi.fn(async () => list),
      remove: vi.fn(async (key: string) => {
        if (key === list[2].key) throw new Error("boom");
      }),
    };
    const result = await applyRetention(client, "b", {
      keepLast: 1,
      days: null,
    });
    expect(client.list).toHaveBeenCalledWith("b");
    expect(client.remove).toHaveBeenCalledTimes(2);
    expect(result.deleted).toBe(1);
    expect(result.errors).toHaveLength(1);
  });
});
