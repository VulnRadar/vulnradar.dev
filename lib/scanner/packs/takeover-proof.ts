import type { CheckPack } from "./types";

/**
 * Check pack: proven subdomain takeover.
 *
 * Empty until engine-pack-takeover-proof (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
