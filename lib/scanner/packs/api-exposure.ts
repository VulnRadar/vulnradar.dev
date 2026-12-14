import type { CheckPack } from "./types";

/**
 * Check pack: exposed API descriptions and endpoints.
 *
 * Empty until engine-pack-api-exposure (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
