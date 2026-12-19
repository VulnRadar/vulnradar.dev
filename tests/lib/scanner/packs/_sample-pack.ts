import type { CheckPack, PackCheckMeta } from "@/lib/scanner/packs/types";

/**
 * One check of every kind, for the tests that prove a pack's checks reach
 * the engine, the registry, the /checks pages, the tier lookup, the check
 * count and the corpus. Mocked in place of a real (empty) pack file.
 */

// Each check writes its id as a string literal in its own object, the form
// the check count reads (scripts/knowledge/pack-checks.mjs).
const meta = (
  overrides: Partial<PackCheckMeta> = {},
): Omit<PackCheckMeta, "id"> => ({
  title: "Sample pack check",
  category: "information-disclosure",
  severity: "medium",
  description: "A sample pack check fired.",
  riskImpact: "None, it is a test fixture.",
  explanation: "Proves the pack wiring.",
  fixSteps: ["Nothing to fix."],
  codeExamples: [{ label: "None", language: "text", code: "none" }],
  references: ["https://example.test/sample"],
  cwe: "CWE-200",
  owasp: "A05:2021",
  evidenceClass: "observed",
  ...overrides,
});

export const SAMPLE_PAGE_ID = "sample-pack-page-marker";
export const SAMPLE_TLS_ID = "sample-pack-tls-v12";
export const SAMPLE_DNS_ID = "sample-pack-dns-txt";
export const SAMPLE_PATH_ID = "sample-pack-path-file";
export const SAMPLE_REFERENCED_ID = "sample-pack-referenced-bucket";

/** The marker the page check looks for in a body. */
export const SAMPLE_MARKER = "SAMPLE-PACK-MARKER";

export const samplePack: CheckPack = {
  pageChecks: [
    {
      ...meta({
        evidenceClass: "proof",
        tier: "exploitable",
        seoDescription:
          "A sample pack check that proves a pack check gets a /checks page of its own.",
      }),
      id: "sample-pack-page-marker",
      method: "body-pattern",
      needs: ["body"],
      run(ctx) {
        const at = ctx.body.indexOf(SAMPLE_MARKER);
        return at === -1
          ? null
          : { evidence: `The body carries ${SAMPLE_MARKER} at offset ${at}.` };
      },
    },
  ],
  tlsChecks: [
    {
      ...meta({ category: "tls", tier: "hardening" }),
      id: "sample-pack-tls-v12",
      run(handshake, target) {
        return handshake.protocol === "TLSv1.2"
          ? { evidence: `${target.hostname} negotiated TLSv1.2.` }
          : null;
      },
    },
  ],
  dnsChecks: [
    {
      ...meta({ category: "dns" }),
      id: "sample-pack-dns-txt",
      async run(ctx) {
        return ctx.records.txt.includes("sample-pack")
          ? { evidence: "A TXT record reads sample-pack." }
          : null;
      },
    },
  ],
  pathProbes: [
    {
      ...meta(),
      id: "sample-pack-path-file",
      dedupeGroup: "document-write-sink",
      paths: ["/sample-pack.txt"],
      method: "GET",
      scanTier: "quick",
      verify(response) {
        return response.body.startsWith(SAMPLE_MARKER)
          ? { evidence: `${response.url} starts with ${SAMPLE_MARKER}.` }
          : null;
      },
    },
  ],
  referenced: [
    {
      ...meta({ category: "configuration" }),
      id: "sample-pack-referenced-bucket",
      hosts: ["storage.example.test"],
      method: "HEAD",
      extract(page) {
        return page.scripts.flatMap((s) =>
          s.resolved?.includes("storage.example.test") ? [s.resolved] : [],
        );
      },
      verify(response) {
        return response.status === 200
          ? { evidence: `${response.url} answered 200.` }
          : null;
      },
    },
  ],
};

export const SAMPLE_IDS = [
  SAMPLE_PAGE_ID,
  SAMPLE_TLS_ID,
  SAMPLE_DNS_ID,
  SAMPLE_PATH_ID,
  SAMPLE_REFERENCED_ID,
];
