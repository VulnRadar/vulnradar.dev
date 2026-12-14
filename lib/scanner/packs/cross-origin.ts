import type { CheckPack } from "./types";

/**
 * Check pack: cross-origin policy.
 *
 * Empty until engine-pack-cross-origin (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
