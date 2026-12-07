import type { V4Quota, V4QuotaWindow } from "../public-types";

import { isRecord } from "./shape";

/**
 * The stand-in v3 uses for an unlimited key budget. Mirrors
 * UNLIMITED_API_KEY_DAILY_LIMIT in lib/api/api-keys.ts, which is not imported
 * because that module brings the database pool with it.
 */
export const UNLIMITED_STAND_IN = 999999;

/**
 * v3 spells "no cap" as -1, as the 999999 stand-in, as Infinity on the way
 * through, or as the string "unlimited"; v4 has one spelling, null.
 */
export function isUnlimited(value: unknown): boolean {
  if (value === null || value === "unlimited") return true;
  return (
    typeof value === "number" &&
    (value === -1 || !Number.isFinite(value) || value >= UNLIMITED_STAND_IN)
  );
}

/** A limit or remaining figure in v4's spelling. Anything that is not a count passes through. */
export function countOrNull(value: unknown): unknown {
  return isUnlimited(value) ? null : value;
}

function projectWindow(value: unknown): V4QuotaWindow | null {
  if (!isRecord(value)) return null;
  const unlimited = isUnlimited(value.limit);
  return {
    limit: unlimited ? null : (value.limit as number),
    used: value.used as number,
    remaining: unlimited ? null : (countOrNull(value.remaining) as number),
    resetsAt: (value.resetsAt ?? value.resets_at) as string,
  };
}

/**
 * The quota block in v4's shape (B5). lib/api/quota.ts already writes it this
 * way; projecting it again is what keeps an older spelling from reaching a v4
 * client if a route builds the block some other way. Undefined when there is
 * no block, which happens when the figures could not be read.
 */
export function projectQuota(value: unknown): V4Quota | undefined {
  if (!isRecord(value)) return undefined;
  const scans = projectWindow(value.scans);
  if (!scans) return undefined;
  return { scans, requests: projectWindow(value.requests) };
}
