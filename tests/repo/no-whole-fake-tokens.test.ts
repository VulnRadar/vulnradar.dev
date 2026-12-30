import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * No whole provider-shaped credential in the scanner's fixtures, pack tests or
 * packs, however fake.
 *
 * GitHub's push protection scans every commit a push adds and refuses the
 * push on a token in a provider's format, real or not, and a later commit
 * that removes it does not help. The corpus keeps such a value in two halves
 * under `fakes` and writes {{fakeN}} where it goes
 * (tests/fixtures/scanner-corpus/README.md); a test writes it as two string
 * literals. A finding is reported as file and rule, never with the value.
 */

const ROOT = path.resolve(__dirname, "../..");
const DIRS = [
  "tests/fixtures/scanner-corpus",
  "tests/lib/scanner/packs",
  "lib/scanner/packs",
];

// Whole tokens only: a prefix, or a PEM header with no key under it, is fine.
const RULES: Record<string, RegExp> = {
  "github-token": /\bgh[pousr]_[A-Za-z0-9]{36}/,
  "github-fine-grained-token": /\bgithub_pat_[A-Za-z0-9_]{60,}/,
  "openai-key": /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}/,
  "anthropic-key": /\bsk-ant-[A-Za-z0-9_-]{20,}/,
  "slack-token": /\bxox[abposr]-[A-Za-z0-9-]{10,}/,
  "slack-app-token": /\bxapp-\d-[A-Z0-9]+-\d+-[a-f0-9]{32,}/,
  "databricks-token": /\bdapi[a-f0-9]{32}/,
  "digitalocean-token": /\bdo[opr]_v1_[a-f0-9]{64}/,
  "grafana-token": /\bglsa_[A-Za-z0-9]{32}_[a-f0-9]{8}/,
  "postman-key": /\bPMAK-[a-f0-9]{24}-[a-f0-9]{34}/,
  "pulumi-token": /\bpul-[a-f0-9]{40}/,
  "sentry-token": /\bsntry[su]_[A-Za-z0-9+/=_]{40,}/,
  "shopify-token": /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}/,
  "terraform-token": /\b[A-Za-z0-9]{14}\.atlasv1\.[A-Za-z0-9_=-]{60,}/,
  "airtable-token": /\bpat[A-Za-z0-9]{14}\.[a-f0-9]{64}/,
  "atlassian-token": /\bATATT3[A-Za-z0-9_\-=]{100,}/,
  "contentful-token": /\bCFPAT-[A-Za-z0-9_-]{43}/,
  "doppler-token":
    /\bdp\.(?:st|ct|sa|pt|scim|audit)\.(?:[a-z0-9_-]+\.)?[A-Za-z0-9_]{40,}/,
  "dynatrace-token": /\bdt0c01\.[A-Z0-9]{24}\.[A-Z0-9]{64}/,
  "figma-token": /\bfigd_[A-Za-z0-9_-]{40,}/,
  "flutterwave-key": /\bFLWSECK(?:_TEST)?-[a-f0-9]{32}-X/,
  "shippo-token": /\bshippo_(?:live|test)_[a-f0-9]{40}/,
  "age-key": /\bAGE-SECRET-KEY-1[0-9A-Z]{58}/,
  "vault-token": /\bhv[sbr]\.[A-Za-z0-9_-]{24,}/,
  // Before Vault 1.10 a service token was s. and 24 characters, which secret
  // scanning still reports; mixed case and a digit keep minified code out.
  "vault-legacy-token":
    /(?<![\w.$])s\.(?=[A-Za-z0-9]{0,23}\d)(?=[A-Za-z0-9]{0,23}[A-Z])(?=[A-Za-z0-9]{0,23}[a-z])[A-Za-z0-9]{24}(?![\w.-])/,
  "telegram-token": /(?<![0-9])\d{8,10}:AA[A-Za-z0-9_-]{33}/,
  "discord-token": /\b[MNO][A-Za-z\d]{23,25}\.[\w-]{6}\.[\w-]{27,38}/,
  jwt: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  "aws-key-id": /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  "stripe-key": /\b[sr]k_live_[A-Za-z0-9]{20,}/,
  "google-key": /\bAIza[0-9A-Za-z_-]{35}/,
  "sendgrid-key": /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/,
  "npm-token": /\bnpm_[A-Za-z0-9]{36}/,
  "gitlab-token": /\bglpat-[A-Za-z0-9_-]{20}/,
  "mailchimp-key": /\b[0-9a-f]{32}-us\d{1,2}\b/i,
  "planetscale-token": /\bpscale_(?:pw|tkn|oauth)_[A-Za-z0-9_.-]{32,}/,
  "tailscale-key": /\btskey-[A-Za-z0-9_-]{16,}/,
  "stripe-webhook-secret": /\bwhsec_[A-Za-z0-9]{24,}/,
  "private-key":
    /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:\\n|\s)+[A-Za-z0-9+/=]{40,}/,
};

/**
 * Pushed before this rule existed, so taking them out of history is not an
 * option; they stay as they are and nothing joins them. An entry that no
 * longer holds a token fails below, so the list only shrinks.
 */
const LEGACY = new Set([
  "tests/fixtures/scanner-corpus/pages/admin-dashboard-leaks/body.html",
  "tests/fixtures/scanner-corpus/secrets/aws-access-key-id/body.html",
  "tests/fixtures/scanner-corpus/secrets/aws-documented-example-key/body.html",
  "tests/fixtures/scanner-corpus/secrets/aws-documented-example-key/response.json",
  "tests/fixtures/scanner-corpus/secrets/firebase-config-reminder/body.html",
  "tests/fixtures/scanner-corpus/secrets/firebase-web-config/body.html",
  "tests/fixtures/scanner-corpus/secrets/github-token-placeholder/body.html",
  "tests/fixtures/scanner-corpus/secrets/google-maps-browser-key/body.html",
  "tests/fixtures/scanner-corpus/secrets/jwt-in-documentation/body.html",
  "tests/fixtures/scanner-corpus/secrets/presigned-s3-url/body.html",
  "tests/fixtures/scanner-corpus/secrets/private-key-pem/body.txt",
  "tests/fixtures/scanner-corpus/secrets/stripe-live-secret-key/body.html",
  "tests/fixtures/scanner-corpus/secrets/stripe-live-secret-key/response.json",
]);

function rulesIn(text: string): string[] {
  return Object.entries(RULES)
    .filter(([, re]) => re.test(text))
    .map(([rule]) => rule);
}

function filesUnder(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((e) => e.isFile())
    .map((e) =>
      path.relative(ROOT, path.join(e.parentPath, e.name)).replace(/\\/g, "/"),
    );
}

describe("whole fake credentials", () => {
  const files = DIRS.flatMap(filesUnder);
  const found = new Map(
    files.map((f) => [f, rulesIn(readFileSync(path.join(ROOT, f), "utf8"))]),
  );

  it("reads the corpus and the packs", () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it("appear in no file but the legacy ones", () => {
    const hits = [...found]
      .filter(([f, rules]) => rules.length > 0 && !LEGACY.has(f))
      .map(([f, rules]) => `${f}: ${rules.join(", ")}`);
    expect(hits).toEqual([]);
  });

  it("are still in every legacy file, or the entry goes", () => {
    for (const f of LEGACY) expect(found.get(f), f).not.toEqual([]);
  });

  it("are recognised whole and missed in halves", () => {
    const token = "ghp_" + "Ab1".repeat(12);
    expect(rulesIn(`<script>const t = "${token}";</script>`)).toEqual([
      "github-token",
    ]);
    expect(
      rulesIn(JSON.stringify([token.slice(0, 8), token.slice(8)])),
    ).toEqual([]);
    expect(rulesIn("-----BEGIN RSA PRIVATE KEY-----\n...\n")).toEqual([]);
    const legacyVault = "s." + "Ab1Cd2Ef3Gh4".repeat(2);
    expect(rulesIn(`const legacy = "${legacyVault}";`)).toEqual([
      "vault-legacy-token",
    ]);
    expect(rulesIn(JSON.stringify(["s.Ab1C", legacyVault.slice(6)]))).toEqual(
      [],
    );
  });
});
