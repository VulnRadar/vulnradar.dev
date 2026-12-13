/**
 * The target type a person may choose for a scan: before it runs (POST
 * /api/v4/scan and /scan/crawl take `targetType`) and after (PATCH
 * /api/internal/history/[id]/target-type). The classifier reads one response
 * and can be wrong; the person knows what they deployed.
 *
 * Pure and client-safe, so the scan form and the history filter read the same
 * list the routes validate against.
 */

import { TARGET_TYPES } from "./target-type";
import type { TargetType } from "./types";

export type ChosenTargetType = Exclude<TargetType, "unknown">;

/**
 * Every type but unknown, which is the classifier saying it could not tell,
 * never a choice someone makes about their own site.
 */
export const CHOOSABLE_TARGET_TYPES = TARGET_TYPES.filter(
  (type): type is ChosenTargetType => type !== "unknown",
);

export function isChoosableTargetType(
  value: unknown,
): value is ChosenTargetType {
  return (
    typeof value === "string" &&
    (CHOOSABLE_TARGET_TYPES as readonly string[]).includes(value)
  );
}

export type TargetTypeChoice =
  | { ok: true; targetType: ChosenTargetType | null }
  | { ok: false; error: string };

/**
 * `null` is auto: the classifier decides, which is what a scan did before this
 * field existed, so leaving it out changes nothing.
 */
export function parseTargetTypeChoice(value: unknown): TargetTypeChoice {
  if (value === undefined || value === null || value === "auto") {
    return { ok: true, targetType: null };
  }
  if (isChoosableTargetType(value)) return { ok: true, targetType: value };
  return {
    ok: false,
    error: `targetType must be auto or one of: ${CHOOSABLE_TARGET_TYPES.join(", ")}.`,
  };
}
