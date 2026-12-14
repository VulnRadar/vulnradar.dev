import type { CheckPack } from "./types";

/**
 * Check pack: exposed version control and config files.
 *
 * Empty until engine-pack-exposed-vcs-config (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
