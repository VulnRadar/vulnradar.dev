/**
 * The one evaluator for version checks, built in (packs) and added on one
 * server (instance-), over the software inventory a scan already built.
 *
 * A check fires only on proof: the inventory found its product at an exact
 * version, at LOOKUP_MIN_CONFIDENCE or more, with no distro build behind it,
 * and that version is inside one of the advisory's affected ranges. A distro
 * banner (`Apache/2.4.41 (Ubuntu)`) backports fixes without changing the
 * number, so its version proves nothing and never fires. Nothing here reads
 * the response, and nothing looks an instance id up in the registry: the
 * finding carries the check's whole text.
 */

import { extractCveIds } from "./cve-ids";
import { combineConfidence } from "./confidence";
import { CLASS_BASE } from "./evidence-class";
import { generateId } from "./_helpers";
import {
  builtinCveIndex,
  supersedeDecision,
  type CveIndex,
} from "./builtin-cve-index";
import { SOFTWARE_FINDING_CATEGORY } from "./inventory/finding-category";
import { LOOKUP_MIN_CONFIDENCE } from "./inventory/engine";
import { evidenceSource } from "./inventory/source-label";
import type { Detection } from "./inventory/types";
import { libraryProductKey } from "./library-fingerprints";
import type { VersionPackCheck } from "./packs/types";
import type { Vulnerability } from "./types";
import {
  BUILT_IN_VERSION_REASON,
  isInstanceCheckId,
  VERSION_CHECK_CWE,
  VERSION_CHECK_OWASP,
} from "./version-check-schema";
import { describeRange, matchingRange } from "./version-range";

export const VERSION_CHECK_DETECTION_METHOD =
  "Software inventory version matched to an advisory's affected range";

/** What a check's `product` is matched against: a library's npm package, anything else's lowercased name. */
function productKey(item: Detection): string {
  const name = item.name.toLowerCase();
  return item.category === "library" ? (libraryProductKey(name) ?? name) : name;
}

/** The entry the check fires on, or undefined when nothing proves an affected version. */
function provenMatch(check: VersionPackCheck, items: readonly Detection[]) {
  for (const item of items) {
    if (productKey(item) !== check.product) continue;
    if (!item.version || item.versionKind !== "exact") continue;
    if (item.confidence < LOOKUP_MIN_CONFIDENCE) continue;
    if (item.patchedBy) continue;
    const range = matchingRange(item.version, check.ranges);
    if (range) return { item, version: item.version, range };
  }
  return undefined;
}

function cvesNamedBy(finding: Vulnerability): string[] {
  return [
    ...extractCveIds(finding),
    ...(finding.cveIds ?? []).map((id) => id.toUpperCase()),
  ];
}

function reasonFor(check: VersionPackCheck): string {
  return isInstanceCheckId(check.id)
    ? `Added on this server by its admins from ${check.cves.join(", ")}.`
    : BUILT_IN_VERSION_REASON;
}

/**
 * The findings `checks` raise over the inventory, new ones only. One CVE, one
 * finding: a check naming a CVE another finding of the scan already names
 * (the live correlation, the OSV check, the library snapshot) stays quiet, and
 * built-in checks run first so one wins over an instance check naming the
 * same CVE. An instance check the built-in index supersedes never fires, even
 * before anything has marked it superseded.
 */
export function runVersionChecks(
  checks: readonly VersionPackCheck[],
  items: readonly Detection[],
  findings: readonly Vulnerability[],
  url: string,
  index: CveIndex = builtinCveIndex(),
): Vulnerability[] {
  const named = new Set(findings.flatMap(cvesNamedBy));
  const ordered = [
    ...checks.filter((c) => !isInstanceCheckId(c.id)),
    ...checks.filter((c) => isInstanceCheckId(c.id)),
  ];
  const out: Vulnerability[] = [];
  for (const check of ordered) {
    if (check.cves.some((cve) => named.has(cve.toUpperCase()))) continue;
    if (
      isInstanceCheckId(check.id) &&
      supersedeDecision(check, index).kind === "superseded"
    )
      continue;
    const match = provenMatch(check, items);
    if (!match) continue;

    const { item, version, range } = match;
    const component = `${check.product}@${version}`;
    const cvss =
      check.cvss && check.cvss.version.startsWith("3.")
        ? { cvssVector: check.cvss.vector, cvssScore: check.cvss.score }
        : {};
    out.push({
      id: generateId(check.id, url, component),
      title: check.title,
      severity: check.severity,
      category: SOFTWARE_FINDING_CATEGORY[item.category],
      description: check.description,
      evidence: `${evidenceSource(item.evidence)} ${item.name}/${version}, inventory confidence ${item.confidence}; ${describeRange(range)}`,
      riskImpact: check.riskImpact,
      explanation: check.explanation,
      fixSteps: [...check.fixSteps],
      codeExamples: [],
      references: [...check.references],
      cwe: check.cwe ?? VERSION_CHECK_CWE,
      owasp: VERSION_CHECK_OWASP,
      detectionMethod: VERSION_CHECK_DETECTION_METHOD,
      component,
      cveIds: [...check.cves],
      ...cvss,
      ...combineConfidence(
        {},
        {
          evidence: {
            confidence: CLASS_BASE.observed,
            reason: reasonFor(check),
          },
        },
      ),
    });
    for (const cve of check.cves) named.add(cve.toUpperCase());
  }
  return out;
}
