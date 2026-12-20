/**
 * The version-check pass a scan runs over its own software inventory: the
 * built-in version checks and this server's enabled instance checks, through
 * the one evaluator (lib/scanner/version-checks.ts).
 *
 * The scan calls it after the inventory findings are in and before the
 * exploit-intel pass, so an instance finding gets the KEV and EPSS annotation
 * like any other, and a CVE another finding already names is not reported
 * again. Nothing here fetches. Fail-open like every post-processing pass: an
 * error means no version-check findings, never a failed scan.
 */
import { APP_NAME } from "@/lib/config/constants";
import type { SoftwareItem } from "@/lib/scanner/software-inventory";
import type { Detection } from "@/lib/scanner/inventory/types";
import { packVersionChecks } from "@/lib/scanner/packs";
import type { Vulnerability } from "@/lib/scanner/types";
import { runVersionChecks } from "@/lib/scanner/version-checks";
import { getEnabledInstanceChecks } from "./loader";

/**
 * An inventory row as the evaluator reads it. A row stored before the
 * fingerprint engine has no confidence, which reads as 0 and never fires.
 */
function toDetection(item: SoftwareItem): Detection {
  return {
    name: item.name,
    category: item.category,
    confidence: item.confidence ?? 0,
    version: item.version,
    versionKind: item.versionKind,
    patchedBy: item.patchedBy,
    evidence: item.evidence ?? [],
  };
}

export async function versionCheckFindings(
  items: readonly SoftwareItem[] | undefined,
  findings: readonly Vulnerability[],
  url: string,
): Promise<Vulnerability[]> {
  if (!items || items.length === 0) return [];
  try {
    const instance = await getEnabledInstanceChecks();
    return runVersionChecks(
      [...packVersionChecks, ...instance],
      items.map(toDetection),
      findings,
      url,
    );
  } catch (err) {
    console.error(`[${APP_NAME}] version checks failed (non-fatal):`, err);
    return [];
  }
}
