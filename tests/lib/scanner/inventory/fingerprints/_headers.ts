import { detect } from "@/lib/scanner/inventory/engine";
import { buildInventoryInput } from "@/lib/scanner/inventory/input";
import type { Detection, Fingerprint } from "@/lib/scanner/inventory/types";
import { assertLinear } from "../_assert-linear";

/** Detections for a response that has only these headers and no body. */
export function detectHeaders(
  table: readonly Fingerprint[],
  headers: Record<string, string | string[]>,
): Detection[] {
  const built = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    for (const one of Array.isArray(value) ? value : [value]) {
      built.append(name, one);
    }
  }
  return detect(buildInventoryInput(built, "", "https://example.test/"), table);
}

/**
 * Every regular expression a table holds, for the safety gate, whichever field
 * it is in: a new pattern field cannot slip past the gate. Read from the
 * rule's values rather than from rule.name, which made CodeQL take every
 * product name in the table for a pattern.
 */
export function regexesOf(table: readonly Fingerprint[]): RegExp[] {
  return table.flatMap((fingerprint) =>
    fingerprint.rules.flatMap((rule) =>
      Object.values(rule).filter(
        (value): value is RegExp => value instanceof RegExp,
      ),
    ),
  );
}

export function assertTableLinear(table: readonly Fingerprint[]): void {
  for (const regex of regexesOf(table)) assertLinear(regex);
}
