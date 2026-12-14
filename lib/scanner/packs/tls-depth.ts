import type { CheckPack } from "./types";

/**
 * Check pack: certificate and handshake depth.
 *
 * Empty until engine-pack-tls-depth (wave 8j) fills it.
 * What each list holds: lib/scanner/packs/types.ts.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
