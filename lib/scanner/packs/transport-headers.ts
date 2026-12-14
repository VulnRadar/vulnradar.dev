import type { CheckPack } from "./types";

/**
 * Check pack: transport and response headers.
 *
 * Empty until engine-pack-transport-headers (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
