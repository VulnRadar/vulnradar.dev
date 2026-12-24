/**
 * The identity the self-updater hands cosign, and the command it builds.
 *
 * The identity was the bare repository URL with no anchors and an unescaped
 * dot, so a signature minted by any workflow on any branch of the repository,
 * or of a repository whose name merely starts the same way, was accepted. It
 * is now the exact string release.yml verifies its own bundles with
 * (tests/repo/release-identities.test.ts holds the two equal).
 *
 * The fixture is the real sums file and sums bundle of the v3.9.4 release,
 * so the identity is checked against the SAN Fulcio actually issued rather
 * than against one typed into a test.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash, createVerify, X509Certificate } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const mockExecFile = vi.fn();
vi.mock("@/lib/updater/exec", () => ({
  execFileAsync: (...a: unknown[]) => mockExecFile(...a),
  commandAvailable: vi.fn(async () => true),
}));

const {
  COSIGN_CERTIFICATE_OIDC_ISSUER,
  cosignCertificateIdentityRegexp,
  verifyCosignSignature,
} = await import("@/lib/updater/cosign");

const WORKFLOWS =
  "https://github.com/VulnRadar/vulnradar.dev/.github/workflows";
const identity = new RegExp(cosignCertificateIdentityRegexp());

describe("cosignCertificateIdentityRegexp", () => {
  it("is anchored at both ends", () => {
    const id = cosignCertificateIdentityRegexp();
    expect(id.startsWith("^")).toBe(true);
    expect(id.endsWith("$")).toBe(true);
  });

  it.each([
    `${WORKFLOWS}/release.yml@refs/heads/main`,
    `${WORKFLOWS}/release.yml@refs/tags/v4.0.0`,
    `${WORKFLOWS}/release.yml@refs/tags/v4.0.0-rc.1`,
  ])("accepts the release workflow's own SAN %s", (san) => {
    expect(identity.test(san)).toBe(true);
  });

  it.each([
    `${WORKFLOWS}/ci.yml@refs/heads/main`,
    `${WORKFLOWS}/docker-publish.yml@refs/tags/v4.0.0`,
    `${WORKFLOWS}/release.yml@refs/heads/feature`,
    `${WORKFLOWS}/release.yml@refs/pull/1/merge`,
    "https://github.com/VulnRadar/vulnradarXdev/.github/workflows/release.yml@refs/heads/main",
    "https://github.com/VulnRadar/vulnradar.dev-evil/.github/workflows/release.yml@refs/heads/main",
    "https://github.com/VulnRadar/vulnradar.dev.evil/.github/workflows/release.yml@refs/heads/main",
    "https://githubXcom/VulnRadar/vulnradar.dev/.github/workflows/release.yml@refs/heads/main",
    "https://github.com/VulnRadar/vulnradar.dev",
  ])("refuses %s", (san) => {
    expect(identity.test(san)).toBe(false);
  });
});

describe("the real v3.9.4 sums bundle", () => {
  const dir = path.join(__dirname, "fixtures", "release-v3.9.4");
  const sums = readFileSync(path.join(dir, "sha256sums.txt"));
  const bundle = JSON.parse(
    readFileSync(path.join(dir, "sha256sums.txt.cert"), "utf8"),
  ) as {
    verificationMaterial: { certificate: { rawBytes: string } };
    messageSignature: {
      messageDigest: { algorithm: string; digest: string };
      signature: string;
    };
  };
  const cert = new X509Certificate(
    Buffer.from(bundle.verificationMaterial.certificate.rawBytes, "base64"),
  );

  it("was issued to a SAN the identity accepts", () => {
    const san = /^URI:(.+)$/.exec(cert.subjectAltName ?? "")?.[1];
    expect(san).toBe(`${WORKFLOWS}/release.yml@refs/heads/main`);
    expect(identity.test(san!)).toBe(true);
  });

  it("signs exactly this sums file with the certificate's key", () => {
    const { messageDigest, signature } = bundle.messageSignature;
    expect(messageDigest.algorithm).toBe("SHA2_256");
    expect(messageDigest.digest).toBe(
      createHash("sha256").update(sums).digest("base64"),
    );
    const verifier = createVerify("sha256");
    verifier.update(sums);
    expect(
      verifier.verify(cert.publicKey, Buffer.from(signature, "base64")),
    ).toBe(true);
  });
});

describe("verifyCosignSignature", () => {
  beforeEach(() => {
    mockExecFile.mockReset();
  });

  it("runs verify-blob with the bundle, the anchored identity, the issuer and the blob", async () => {
    mockExecFile.mockResolvedValue({ stdout: "Verified OK", stderr: "" });

    const result = await verifyCosignSignature({
      bundlePath: "/tmp/x/sha256sums.txt.cert",
      blobPath: "/tmp/x/sha256sums.txt",
    });

    expect(result.ok).toBe(true);
    const [cmd, args] = mockExecFile.mock.calls[0] as [string, string[]];
    expect(cmd).toBe("cosign");
    expect(args).toEqual([
      "verify-blob",
      "--bundle",
      "/tmp/x/sha256sums.txt.cert",
      "--certificate-identity-regexp",
      cosignCertificateIdentityRegexp(),
      "--certificate-oidc-issuer",
      COSIGN_CERTIFICATE_OIDC_ISSUER,
      "/tmp/x/sha256sums.txt",
    ]);
  });

  it("reports a failure, including a binary that vanished, as not ok", async () => {
    mockExecFile.mockImplementation(() => {
      throw new Error("spawn cosign ENOENT");
    });

    const result = await verifyCosignSignature({
      bundlePath: "a.cert",
      blobPath: "a",
    });

    expect(result).toEqual({ ok: false, error: "spawn cosign ENOENT" });
  });

  it("prefers a cosign kept in the app's data/bin folder", async () => {
    const app = mkdtempSync(path.join(tmpdir(), "vr-cosign-"));
    const local = path.join(app, "data", "bin", "cosign");
    mkdirSync(path.dirname(local), { recursive: true });
    writeFileSync(local, "");
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(app);
    mockExecFile.mockResolvedValue({ stdout: "Verified OK", stderr: "" });
    try {
      await verifyCosignSignature({ bundlePath: "a.cert", blobPath: "a" });
      expect(mockExecFile.mock.calls[0][0]).toBe(local);
    } finally {
      cwd.mockRestore();
    }
  });
});
