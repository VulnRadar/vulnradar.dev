/**
 * cosign signature verification for a downloaded release, mirroring the
 * `cosign verify-blob --bundle ...` commands documented in SECURITY.md's
 * "Verifying a Release" section: the sums file against sha256sums.txt.cert
 * first, then the tarball against its own bundle.
 *
 * The updater fails closed on all of it (lib/updater/apply.ts): a missing
 * bundle, a bundle cosign rejects, and a host without cosign all stop the
 * update, unless the operator set VULNRADAR_UPDATER_ALLOW_UNSIGNED, in which
 * case the job is recorded as unsigned. The official image ships no cosign
 * binary because the updater is disabled there (Dockerfile), so this only
 * ever runs on a source install, where cosign is the operator's to install.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { commandAvailable, execFileAsync } from "@/lib/updater/exec";
import { APP_REPO } from "@/lib/config/constants";

export const COSIGN_CERTIFICATE_OIDC_ISSUER =
  "https://token.actions.githubusercontent.com";

/**
 * The SAN Fulcio issues to release.yml, run from main or from a version tag:
 * the exact string release.yml's BLOB_SIGNER_IDENTITY verifies with and
 * SECURITY.md documents (tests/repo/release-identities.test.ts holds them
 * equal). Dots are written `[.]` rather than escaped so the string reads the
 * same in YAML, Markdown and a shell. A repository name can only hold
 * letters, digits, `-`, `_` and `.`, so the dot is the one character of
 * APP_REPO that needs it.
 */
export function cosignCertificateIdentityRegexp(): string {
  const repo = APP_REPO.replaceAll(".", "[.]");
  return `^https://github[.]com/${repo}/[.]github/workflows/release[.]yml@refs/(heads/main|tags/v[0-9]+[.][0-9]+[.][0-9]+(-[0-9A-Za-z.-]+)?)$`;
}

/**
 * A hosting panel (Pterodactyl, Pelican) gives no root and keeps only the
 * app's folder, so cosign can live in data/bin, which an update never touches.
 * Anywhere else it is whatever PATH finds.
 */
function cosignCommand(): string {
  const local = path.join(process.cwd(), "data", "bin", "cosign");
  return existsSync(local) ? local : "cosign";
}

export async function isCosignAvailable(): Promise<boolean> {
  return commandAvailable(cosignCommand(), ["version"]);
}

/**
 * The operator's explicit choice to install releases cosign has not checked,
 * on a host where cosign cannot be installed. An environment variable, like
 * VULNRADAR_UPDATER_DISABLED, because it is a fact about the host and must
 * not be something a compromised admin session can switch on.
 */
export function unsignedUpdatesAllowed(): boolean {
  return process.env.VULNRADAR_UPDATER_ALLOW_UNSIGNED === "true";
}

export interface CosignVerifyResult {
  ok: boolean;
  output?: string;
  error?: string;
}

export async function verifyCosignSignature(params: {
  bundlePath: string;
  blobPath: string;
}): Promise<CosignVerifyResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      cosignCommand(),
      [
        "verify-blob",
        "--bundle",
        params.bundlePath,
        "--certificate-identity-regexp",
        cosignCertificateIdentityRegexp(),
        "--certificate-oidc-issuer",
        COSIGN_CERTIFICATE_OIDC_ISSUER,
        params.blobPath,
      ],
      { timeout: 30_000 },
    );
    return { ok: true, output: `${stdout}\n${stderr}`.trim() };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
