import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { extractCheckId } from "@/lib/scanner/check-id";
// Not the inventory index: it re-exports the correlation, which reaches the database.
import { detect } from "@/lib/scanner/inventory/engine";
import { FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints";
import { buildInventoryInput } from "@/lib/scanner/inventory/input";
import type { Detection } from "@/lib/scanner/inventory/types";
import { packVersionChecks } from "@/lib/scanner/packs";
import { runVersionChecks } from "@/lib/scanner/version-checks";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing } from "../_harness";

/**
 * The built-in version checks over a case's detections.json (inventory
 * entries, which is what lib/scanner/version-check-gate.ts writes), or, when a
 * case has none, over what the inventory engine detects in its response.json.
 */
function detectionsOf(c: CorpusCase, body?: string): Detection[] {
  const file = path.join(c.dir, "detections.json");
  if (existsSync(file))
    return JSON.parse(readFileSync(file, "utf8")) as Detection[];
  return detect(
    buildInventoryInput(c.headers, body ?? c.body, c.response.url),
    FINGERPRINTS,
  );
}

export const kind: CorpusKind = {
  name: "version-pack",
  checkIds: new Set(packVersionChecks.map((c) => c.id)),
  // Nothing to run until a version check ships.
  applies: () => packVersionChecks.length > 0,
  run(c: CorpusCase, body?: string) {
    const findings = runVersionChecks(
      packVersionChecks,
      detectionsOf(c, body),
      [],
      c.response.url,
    );
    const fired: Firing[] = findings.map((f) => ({
      checkId: extractCheckId(f.id),
      severity: f.severity,
      evidence: f.evidence,
    }));
    return { fired, errored: [] };
  },
};
