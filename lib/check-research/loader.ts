/**
 * The instance checks a scan runs: enabled, gated for the definition they
 * hold, and readable by this release.
 *
 * Cached for a minute like the check overrides (lib/scanner/check-overrides.ts),
 * and dropped at once by every write in lib/check-research/store.ts, so an
 * admin's change shows on the next scan of this process and on every other
 * process within a minute. Fail-open: a failed read means no instance checks,
 * never a failed scan.
 */
import pool from "@/lib/database/db";
import { APP_NAME } from "@/lib/config/constants";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import {
  parseStored,
  type InstanceCheckDefinition,
  type StoredDefinitionRow,
} from "./definition";

const CACHE_TTL_MS = 60 * 1000;

const cache = globalSingleton("vulnradar.check-research.loader", () => ({
  checks: null as InstanceCheckDefinition[] | null,
  fetchedAt: 0,
}));

/** The runnable instance checks. Never throws. */
export async function getEnabledInstanceChecks(): Promise<
  InstanceCheckDefinition[]
> {
  if (cache.checks && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.checks;
  }
  try {
    const { rows } = await pool.query<StoredDefinitionRow>(
      `SELECT check_id, definition, definition_version FROM instance_checks
        WHERE status = 'enabled' AND proposal = 'new'
          AND gate->>'passed' = 'true' AND gate_hash = definition_hash
        ORDER BY check_id`,
    );
    const checks: InstanceCheckDefinition[] = [];
    for (const row of rows) {
      const parsed = parseStored(row);
      if (parsed.ok) checks.push(parsed.definition);
    }
    cache.checks = checks;
    cache.fetchedAt = Date.now();
    return checks;
  } catch (err) {
    console.error(
      `[${APP_NAME}] check-research: failed to read instance checks (non-fatal):`,
      err,
    );
    return [];
  }
}

/** So a change made in this process shows on the next scan, not a minute later. */
export function invalidateInstanceChecksCache(): void {
  cache.checks = null;
}
