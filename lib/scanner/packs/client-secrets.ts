import type { CheckPack } from "./types";

/**
 * Check pack: secrets shipped to the client.
 *
 * Empty until engine-pack-client-secrets (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
