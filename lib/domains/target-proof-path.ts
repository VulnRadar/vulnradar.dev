/**
 * Where a server serves its target proof (lib/domains/target-proof.ts), kept
 * apart from that module because it reaches the database and the Attack
 * Surface page and the docs show the same path.
 */
export const TARGET_PROOF_PATH_PREFIX = "/.well-known/vulnradar-verify/";

/** The path the target serves its proof at, for one domain's token. */
export function targetProofPath(token: string): string {
  return `${TARGET_PROOF_PATH_PREFIX}${token}`;
}
