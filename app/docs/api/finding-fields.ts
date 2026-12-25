import { ALL_CATEGORIES } from "@/lib/scanner/types";

/**
 * One row per property of the Vulnerability interface in lib/scanner/types.ts,
 * in the interface's own order. TypeScript interfaces do not exist at run time,
 * so tests/app/docs/api-reference-finding.test.ts parses that file and fails
 * when this list and the interface name different properties.
 */
export interface FindingField {
  name: string;
  type: string;
  /** Always present on a finding, or only in the case `when` describes. */
  when: string;
  description: string;
}

export const FINDING_FIELDS: readonly FindingField[] = [
  {
    name: "id",
    type: "string",
    when: "Always",
    description:
      "The check id, two dashes and a short hash of the URL the check ran on: <checkId>--<hash>. Stable for one check on one URL.",
  },
  {
    name: "title",
    type: "string",
    when: "Always",
    description: "A one-line name for the problem.",
  },
  {
    name: "severity",
    type: "string",
    when: "Always",
    description: "critical, high, medium, low or info.",
  },
  {
    name: "category",
    type: "string",
    when: "Always",
    description: "The group of checks that raised it. The list is below.",
  },
  {
    name: "description",
    type: "string",
    when: "Always",
    description: "What the check looks for and why it matters.",
  },
  {
    name: "evidence",
    type: "string",
    when: "Always",
    description: "What the scanner saw on this page, as a sentence.",
  },
  {
    name: "riskImpact",
    type: "string",
    when: "Always",
    description: "What an attacker gains from it.",
  },
  {
    name: "explanation",
    type: "string",
    when: "Always",
    description: "A plain-language walk through the problem.",
  },
  {
    name: "fixSteps",
    type: "string[]",
    when: "Always",
    description: "Ordered steps that fix it.",
  },
  {
    name: "codeExamples",
    type: "{ label, language, code }[]",
    when: "Always",
    description: "Config or code to paste, one entry per stack. May be empty.",
  },
  {
    name: "references",
    type: "string[]",
    when: "When the check cites any",
    description: "Links to the standard or write-up behind the check.",
  },
  {
    name: "cwe",
    type: "string",
    when: "When one CWE fits",
    description: "The Common Weakness Enumeration id, such as CWE-319.",
  },
  {
    name: "owasp",
    type: "string",
    when: "When one category fits",
    description: "The OWASP Top 10 (2021) category, such as A02:2021.",
  },
  {
    name: "confidence",
    type: "number",
    when: "When the check rates itself",
    description: "0 to 100: how sure the check is that this is a real problem.",
  },
  {
    name: "detectionMethod",
    type: "string",
    when: "When the check names one",
    description: "How it was found, such as a header presence check.",
  },
  {
    name: "evidenceExcerpts",
    type: "{ label, value, line? }[]",
    when: "When the check keeps proof",
    description:
      "Verbatim text from the response, so you can check the finding without running the scan again.",
  },
  {
    name: "alsoReportedBy",
    type: "string[]",
    when: "When findings were merged",
    description:
      "Check ids that found the same problem and were folded into this one.",
  },
  {
    name: "affectedPages",
    type: "string[]",
    when: "Crawls, when it recurs",
    description:
      "Every page of a crawl this finding appeared on. A crawl reports one finding and lists where.",
  },
  {
    name: "component",
    type: "string",
    when: "When one library is the cause",
    description: "The software involved, as package@version.",
  },
  {
    name: "aiVerdict",
    type: "string",
    when: "After AI verification",
    description:
      "confirmed, possible_fp or uncertain. Written by POST /scan/verify, never by the scan itself.",
  },
  {
    name: "aiConfidence",
    type: "number",
    when: "With aiVerdict",
    description: "60 to 97: how sure the AI is of its own verdict.",
  },
  {
    name: "aiReason",
    type: "string",
    when: "With aiVerdict",
    description: "One sentence on why the AI decided as it did.",
  },
  {
    name: "location",
    type: "{ file, line? }",
    when: "Repository scans only",
    description:
      "Where in the source the problem is, for a finding that came from code.",
  },
  {
    name: "cveIds",
    type: "string[]",
    when: "When the text names a CVE",
    description: "CVE ids found in the finding's own text.",
  },
  {
    name: "epssScore",
    type: "number",
    when: "When a CVE was looked up",
    description:
      "0 to 1: the modelled chance the CVE is exploited in the next 30 days.",
  },
  {
    name: "inKev",
    type: "boolean",
    when: "When the catalogue was reachable",
    description:
      "Whether CISA lists one of the CVEs as exploited in the wild. Absent, not false, when the lookup failed.",
  },
  {
    name: "cvssVector",
    type: "string",
    when: "Always on a finished scan",
    description:
      "A representative CVSS 3.1 vector for this kind of finding, not an assessment of your instance.",
  },
  {
    name: "cvssScore",
    type: "number",
    when: "Always on a finished scan",
    description: "The base score of that vector, 0.0 to 10.0.",
  },
  {
    name: "suppressed",
    type: "boolean",
    when: "On your own scan, when you marked it",
    description:
      "True when you marked it a false positive. History reads and reports leave such findings out of the counts.",
  },
  {
    name: "remediation",
    type: "{ status, note?, notePublic?, assignee?, dueAt? }",
    when: "On your own scan, when you set one",
    description:
      "Your own tracking for the finding: open, in progress, fixed, accepted risk or won't fix.",
  },
  {
    name: "ownerNote",
    type: "{ status, note }",
    when: "On a teammate's scan or a share link, when its owner published one",
    description:
      "Why the owner of the scan marked the finding the way they did, in their words.",
  },
];

/** The categories a finding can carry, from the engine's own list plus the opt-in one. */
export const FINDING_CATEGORIES: readonly string[] = [
  ...ALL_CATEGORIES,
  "active-probes",
];

export const FINDING_SEVERITIES: readonly string[] = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
];

/** The id of the worked example, a real check id with the hash of its URL. */
export const FINDING_EXAMPLE_ID = "hsts-missing--v03177";

export const FINDING_EXAMPLE = `{
  "id": "${FINDING_EXAMPLE_ID}",
  "title": "Missing HTTP Strict Transport Security (HSTS)",
  "severity": "medium",
  "category": "headers",
  "description": "The page does not tell browsers to use HTTPS only.",
  "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
  "riskImpact": "A visitor on a hostile network can be moved to plain HTTP before the first secure request.",
  "explanation": "HSTS makes a browser refuse plain HTTP for your domain for a set time. Without it, the first request of every visit can be intercepted.",
  "fixSteps": [
    "Add Strict-Transport-Security to every HTTPS response.",
    "Set max-age to at least 31536000."
  ],
  "codeExamples": [
    {
      "label": "nginx",
      "language": "nginx",
      "code": "add_header Strict-Transport-Security \\"max-age=31536000; includeSubDomains\\" always;"
    }
  ],
  "references": ["https://developer.mozilla.org/docs/Web/HTTP/Headers/Strict-Transport-Security"],
  "cwe": "CWE-319",
  "owasp": "A02:2021",
  "confidence": 95,
  "detectionMethod": "HTTP header presence check",
  "evidenceExcerpts": [
    { "label": "Response headers", "value": "server: nginx; content-type: text/html" }
  ],
  "cvssVector": "CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:L/A:N",
  "cvssScore": 4.2
}`;
