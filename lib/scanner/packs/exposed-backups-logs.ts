import type { CheckPack } from "./types";

/**
 * Check pack: exposed backups, dumps and logs.
 *
 * Empty until engine-pack-exposed-backups-logs (wave 8i) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
