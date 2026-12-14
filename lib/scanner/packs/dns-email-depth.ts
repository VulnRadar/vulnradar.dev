import type { CheckPack } from "./types";

/**
 * Check pack: DNS and email record depth.
 *
 * Empty until engine-pack-dns-email-depth (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
