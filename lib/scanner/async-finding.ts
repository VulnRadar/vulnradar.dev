/**
 * The finding every async check builds, in one place so the async layer and
 * the exposed-file table (exposed-files.ts) cannot drift apart.
 */

import type { AsyncCheckDef } from "@/lib/scanner/async-check-catalog";
import { generateId } from "@/lib/scanner/_helpers";
import type { Vulnerability } from "@/lib/scanner/types";

/**
 * `def` is deliberately the only way to give a finding its title, severity
 * and category: they come from lib/scanner/async-check-catalog.ts, which
 * is what lets the admin Engine Feedback panel resolve an `async-*` id
 * back to a real category and severity instead of showing "Unknown".
 */
export function makeVuln(
  url: string,
  def: AsyncCheckDef,
  description: string,
  evidence: string,
  riskImpact: string,
  explanation: string,
  fixSteps: string[],
  codeExamples: { label: string; language: string; code: string }[] = [],
  confidence = 90,
): Vulnerability {
  return {
    // def.checkId is the slugified title, fixed per check, so the id is stable
    // across scans. It is the hash every sync check uses too; a private copy
    // here is how async and sync ids would silently stop sharing one format.
    id: generateId(def.checkId, url),
    title: def.title,
    severity: def.severity,
    category: def.category,
    description,
    evidence,
    riskImpact,
    explanation,
    fixSteps,
    codeExamples,
    references: [],
    confidence,
    detectionMethod: "Async network probe",
  };
}
