import type { CheckPack } from "./types";

/**
 * Check pack: published advisories as version checks.
 *
 * Empty on purpose. A version check an admin adds on one server (an
 * instance- check) is offered upstream through Propose upstream, which
 * exports its definition and the gate's corpus cases
 * (lib/scanner/version-check-gate.ts); an accepted one lands here under an id
 * without the instance- prefix, and its cases under
 * tests/fixtures/scanner-corpus/advisories/.
 */
export const pack: CheckPack = {
  pageChecks: [],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
  versionChecks: [],
};
