/**
 * What the dashboard does with ?scan=.
 *
 * It is overloaded. A URL/host-looking value is a target; anything else -- an
 * opaque history public_id (hex) or a legacy numeric id -- is a saved scan to
 * open in History. Hosts and URLs always carry a dot, slash, or scheme colon,
 * and neither an opaque public_id nor a numeric id ever does, so that cleanly
 * separates the two meanings.
 *
 * A target only ever prefills the form. Starting the scan is a separate
 * decision, and it needs the grant in lib/ui/scan-again.ts: a link from
 * another site must not be able to spend the visitor's scans.
 */

import type { ScanFormPayload } from "@/components/scanner/scan-form";
import type { ScanAgainOptions } from "@/lib/ui/scan-again";

export function scanParamIsTarget(value: string): boolean {
  return /[./:]/.test(value);
}

/** The target ?scan= should drop into the form, if it names one. */
export function scanParamPrefill(scanParam: string | null): string | undefined {
  return scanParam && scanParamIsTarget(scanParam) ? scanParam : undefined;
}

/** A scan the dashboard may start right now, and what the person ran it with. */
export interface ScanStart {
  url: string;
  grant: ScanAgainOptions;
}

/**
 * The scan to start right now, or null.
 *
 * Null for no param, for a saved scan's id, while a scan is already running
 * (a second would be refused for concurrency anyway, and the grant should not
 * be spent on it), and for a target nobody armed. `consume` is injected so
 * this stays testable without a browser; the page passes consumeScanAgain.
 */
export function scanParamToStart(
  scanParam: string | null,
  scanning: boolean,
  consume: (url: string) => ScanAgainOptions | null,
): ScanStart | null {
  if (!scanParam || !scanParamIsTarget(scanParam) || scanning) return null;
  const grant = consume(scanParam);
  return grant ? { url: scanParam, grant } : null;
}

/**
 * The form submission a grant stands for. Only what the grant names is sent,
 * so an omitted isPublic still falls back to the account's own default on the
 * server instead of defaulting to public.
 */
export function scanAgainPayload(
  url: string,
  grant: ScanAgainOptions,
): ScanFormPayload {
  return {
    url,
    mode: grant.mode ?? "quick",
    ...(grant.scanners?.length ? { scanners: grant.scanners } : {}),
    ...(grant.isPublic !== undefined ? { isPublic: grant.isPublic } : {}),
    ...(grant.captureScreenshot ? { captureScreenshot: true } : {}),
    ...(grant.portScan ? { portScan: true } : {}),
  };
}
