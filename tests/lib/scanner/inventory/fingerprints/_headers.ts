import { detect } from "@/lib/scanner/inventory/engine";
import { buildInventoryInput } from "@/lib/scanner/inventory/input";
import type {
  Detection,
  Fingerprint,
  Rule,
} from "@/lib/scanner/inventory/types";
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

/** Every regular expression a table holds, for the safety gate. */
export function regexesOf(table: readonly Fingerprint[]): RegExp[] {
  const out: RegExp[] = [];
  for (const fingerprint of table) {
    for (const rule of fingerprint.rules as readonly Rule[]) {
      if ("match" in rule && rule.match) out.push(rule.match);
      if (rule.in === "cookie") {
        if (rule.name instanceof RegExp) out.push(rule.name);
        if (rule.valueMatch) out.push(rule.valueMatch);
      }
      if (rule.in === "attr" && rule.name instanceof RegExp) {
        out.push(rule.name);
      }
    }
  }
  return out;
}

export function assertTableLinear(table: readonly Fingerprint[]): void {
  for (const regex of regexesOf(table)) assertLinear(regex);
}
