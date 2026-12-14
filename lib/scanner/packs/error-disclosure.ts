import type { CheckPack } from "./types";

/**
 * Check pack: error pages that disclose internals.
 *
 * Empty until engine-pack-error-disclosure (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
