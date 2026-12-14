import type { CheckPack } from "./types";

/**
 * Check pack: authentication surface.
 *
 * Empty until engine-pack-auth-surface (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
