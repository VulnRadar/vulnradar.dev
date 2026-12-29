import type { Pool } from "pg";

export interface DatabaseBootOptions {
  appName: string;
  appVersion: string;
  minSchemaVersion: string;
  /** false only for a copy of production data (a restore test, the 4.0
   *  migration dry run): the copy must not scan, mail or call out. */
  startWorkers: boolean;
}

/**
 * The database half of a server's first boot, in the order it has to run:
 * the schema version gate, the boot schema, the backfills, the background
 * workers, the initial cleanup and the safety nets. instrumentation.ts runs
 * it under the boot schema lock; the 4.0 migration dry run calls the same
 * function, so a rehearsal cannot drift from what production will do.
 *
 * The legacy triage carry-over and the initial cleanup are not awaited, so
 * the server starts serving before they finish; `pending` settles when both
 * have, for a caller that has to wait for them.
 */
export async function runDatabaseBoot(
  pool: Pool,
  { appName, appVersion, minSchemaVersion, startWorkers }: DatabaseBootOptions,
): Promise<{ pending: Promise<unknown> }> {
  // Under the lock because its first statement creates the meta table, and
  // two first boots on an empty database raced that statement into a crash
  // on pg_type's unique index (bug-db-9).
  const { ensureSchemaVersion } = await import("./schema-version");
  await ensureSchemaVersion(pool, { appName, appVersion, minSchemaVersion });

  // Not on a copy of production data (startWorkers false): nothing to protect.
  if (startWorkers) {
    const { requireUpdateBackup } = await import("@/lib/backup/update-backup");
    await requireUpdateBackup(pool, { appName, appVersion });
  }

  const { applyBootSchema } = await import("./apply-boot-schema");
  await applyBootSchema(pool, appName);

  const { runBootBackfills, carryOverLegacyTriage } =
    await import("./backfills");
  await runBootBackfills(pool, appName);
  // Runs once per database and records when it has (see its own comment).
  const triage = carryOverLegacyTriage(pool, appName);

  const { runInitialCleanup, startBackgroundWorkers } =
    await import("./workers");
  if (startWorkers) await startBackgroundWorkers(appName);
  // A full retention pass here made the health probe wait on it, and the time
  // to first request grew with the database. It catches its own failures.
  const cleanup = runInitialCleanup(appName);

  const { runBootSafetyNets } = await import("./safety-nets");
  const previousVersion = await runBootSafetyNets(pool, appName);

  // Not awaited, and never from a copy of production data.
  if (startWorkers && previousVersion) {
    const { announceRelease } = await import("@/lib/changelog/announce");
    void announceRelease(previousVersion);
  }

  return { pending: Promise.all([triage, cleanup]) };
}
