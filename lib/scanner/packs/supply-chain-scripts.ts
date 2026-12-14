import type { CheckPack } from "./types";

/**
 * Check pack: third-party scripts and supply chain.
 *
 * Empty until engine-pack-supply-chain-scripts (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
