import type { CheckPack } from "./types";

/**
 * Check pack: cloud storage the page references.
 *
 * Empty until engine-pack-cloud-storage (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
