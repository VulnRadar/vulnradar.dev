import type { CheckPack } from "./types";

/**
 * Check pack: Content-Security-Policy depth.
 *
 * Empty until engine-pack-csp-depth (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
