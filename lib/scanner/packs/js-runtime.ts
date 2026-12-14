import type { CheckPack } from "./types";

/**
 * Check pack: JavaScript runtime and client code.
 *
 * Empty until engine-pack-js-runtime (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
