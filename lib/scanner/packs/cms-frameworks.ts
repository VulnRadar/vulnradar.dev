import type { CheckPack } from "./types";

/**
 * Check pack: CMS and framework exposures.
 *
 * Empty until engine-pack-cms-frameworks (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
