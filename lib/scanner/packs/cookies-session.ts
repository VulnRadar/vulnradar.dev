import type { CheckPack } from "./types";

/**
 * Check pack: cookies and session handling.
 *
 * Empty until engine-pack-cookies-session (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
