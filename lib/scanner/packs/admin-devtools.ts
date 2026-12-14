import type { CheckPack } from "./types";

/**
 * Check pack: exposed admin panels and developer tools.
 *
 * Empty until engine-pack-admin-devtools (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
