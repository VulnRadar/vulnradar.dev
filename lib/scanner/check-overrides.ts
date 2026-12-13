/**
 * Admin overrides of one scanner check, read at scan time.
 *
 * An admin can hide a check's findings (suppress) or keep them but show them
 * as info, for everyone on the instance, until a date they choose
 * (check_overrides, set from Admin > Engine Feedback). Overrides are explicit,
 * audited and always expire; the false-positive feedback in
 * check-accuracy.ts never creates one.
 *
 * The active rows are cached for a minute, so an expired override stops
 * applying within a minute and a new one starts as fast. Fail-open like every
 * other post-processing pass: a failed read means no overrides, never a failed
 * scan.
 */
import pool from "@/lib/database/db";
import { APP_NAME } from "@/lib/config/constants";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { SEVERITY_PRIORITY } from "@/lib/config/client-constants";
import { extractCheckId } from "./check-id";
import type { Vulnerability } from "./types";
import {
  isCheckOverrideAction,
  type CheckOverrideAction,
} from "./check-override-limits";

const CACHE_TTL_MS = 60 * 1000;

// On globalThis so the admin route that sets an override and the scan that
// reads it share one cache, however many copies of this module Next bundles.
const cache = globalSingleton("vulnradar.check-overrides.cache", () => ({
  map: null as Map<string, CheckOverrideAction> | null,
  fetchedAt: 0,
}));

/** checkId to action for every override that has not expired. Never throws. */
export async function getActiveCheckOverrides(): Promise<
  Map<string, CheckOverrideAction>
> {
  if (cache.map && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.map;
  }
  try {
    const result = await pool.query<{ check_id: string; action: string }>(
      "SELECT check_id, action FROM check_overrides WHERE expires_at > now()",
    );
    const map = new Map<string, CheckOverrideAction>();
    for (const row of result.rows) {
      if (isCheckOverrideAction(row.action)) map.set(row.check_id, row.action);
    }
    cache.map = map;
    cache.fetchedAt = Date.now();
    return map;
  } catch (err) {
    console.error(
      `[${APP_NAME}] check-overrides: failed to read overrides (non-fatal):`,
      err,
    );
    return new Map();
  }
}

/** So a change made in this process shows on the next scan, not a minute later. */
export function invalidateCheckOverridesCache(): void {
  cache.map = null;
}

/**
 * Drops the findings of a suppressed check and sets an info-override check's
 * findings to info severity. A check with no override, or whose override has
 * expired, keeps its finding objects as they were. Never throws.
 */
export async function applyCheckOverrides(
  findings: Vulnerability[],
): Promise<Vulnerability[]> {
  if (findings.length === 0) return findings;
  const overrides = await getActiveCheckOverrides();
  if (overrides.size === 0) return findings;

  let demoted = false;
  const out: Vulnerability[] = [];
  for (const finding of findings) {
    const action = overrides.get(extractCheckId(finding.id));
    if (action === "suppress") continue;
    if (action === "info" && finding.severity !== "info") {
      demoted = true;
      out.push({ ...finding, severity: "info" });
    } else {
      out.push(finding);
    }
  }
  // The scan sorts worst-first before this pass; keep that true after it.
  if (demoted) {
    out.sort(
      (a, b) => SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity],
    );
  }
  return out;
}

/** The overrides a scan ran under, as stored in its result_meta. */
export type CheckOverrideSnapshot = Record<string, CheckOverrideAction>;

/**
 * The overrides in force now, to store on the scan they were applied to. Two
 * scans compared across a change of override differ only because a check was
 * hidden or shown, and the diff needs that record to say so.
 */
export async function snapshotCheckOverrides(): Promise<CheckOverrideSnapshot> {
  return Object.fromEntries(await getActiveCheckOverrides());
}

/** The checkOverrides of a stored result_meta; empty when it has none or it is malformed. */
export function readCheckOverrides(meta: unknown): CheckOverrideSnapshot {
  const raw =
    meta && typeof meta === "object"
      ? (meta as { checkOverrides?: unknown }).checkOverrides
      : undefined;
  const out: CheckOverrideSnapshot = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [checkId, action] of Object.entries(raw)) {
    if (isCheckOverrideAction(action)) out[checkId] = action;
  }
  return out;
}

/**
 * Check ids that had an override on any of the scans being compared. A
 * finding of one of them that appears, disappears or changes severity between
 * the scans did so because of the override, not because the site changed, so
 * a diff leaves it out of "new", "fixed" and "escalated".
 */
export function overriddenCheckIds(
  ...snapshots: (CheckOverrideSnapshot | null | undefined)[]
): Set<string> {
  return new Set(snapshots.flatMap((s) => (s ? Object.keys(s) : [])));
}
