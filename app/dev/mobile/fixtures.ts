import type { Share } from "@/components/shares/shares-types";
import type { ScanRecord } from "@/components/history/history-types";
import type { CrawlInfo } from "@/components/scanner/crawl-pages-info";
import type { DiscoveryResult } from "@/lib/scanner/subdomain-types";
import type { Severity, Vulnerability } from "@/lib/scanner/types";
import type { HostScoreTrendPoint } from "@/app/api/internal/host/[hostname]/trend/route";

/**
 * Fixture data for the mobile lab. Plain .ts, not .tsx, so a test can import
 * it: the lengths below are the point of the page, and a fixture that quietly
 * stopped being long would turn the lab into a page that proves nothing.
 *
 * Every length is the one that broke a real phone layout, from
 * research/mobile-ui.md (M1, M2, M8, S1, S2).
 */

export const LONG_URL_LENGTH = 80;
export const LONG_HEADING_LENGTH = 82;
export const LONG_TITLE_LENGTH = 90;
export const LONG_PATH_LENGTH = 120;
export const RESULT_COUNT = 30;
export const TREND_POINT_COUNT = 27;

/** `base` extended with `filler` segments, cut to exactly `length` characters. */
function padTo(base: string, length: number, filler: string): string {
  let out = base;
  let i = 1;
  while (out.length < length) out += `${filler}${i++}/`;
  return out.slice(0, length);
}

export const LONG_URL = padTo(
  "https://app.example.com/",
  LONG_URL_LENGTH,
  "reports-",
);
export const LONG_HEADING_URL = padTo(
  "https://staging.internal.example.com/",
  LONG_HEADING_LENGTH,
  "tenant-",
);
export const LONG_FINDING_TITLE = padTo(
  "Content-Security-Policy allows unsafe-inline scripts on ",
  LONG_TITLE_LENGTH,
  "checkout-",
);
export const LONG_FILE_PATH = padTo(
  "src/modules/billing/",
  LONG_PATH_LENGTH,
  "invoice-renderer-",
);

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];

export function makeFinding(
  index: number,
  overrides: Partial<Vulnerability> = {},
): Vulnerability {
  return {
    id: `lab-finding-${index + 1}`,
    title: `Lab finding ${index + 1}: response header is missing`,
    severity: SEVERITIES[index % SEVERITIES.length],
    category: "headers",
    description: "A response header the page should send was not present.",
    evidence: `HTTP/2 200\ncontent-type: text/html\n(no header ${index + 1})`,
    riskImpact: "A browser applies its default, which is the weaker choice.",
    explanation: "The server sent the page without the header.",
    fixSteps: ["Add the header in the server or proxy config.", "Reload."],
    codeExamples: [
      {
        label: "nginx",
        language: "nginx",
        code: `add_header X-Lab-${index + 1} "1" always;`,
      },
    ],
    confidence: 80 + (index % 15),
    detectionMethod: "HTTP header presence check",
    ...overrides,
  };
}

export const LAB_FINDINGS: Vulnerability[] = Array.from(
  { length: RESULT_COUNT },
  (_, i) => makeFinding(i, i === 0 ? { title: LONG_FINDING_TITLE } : {}),
);

export const LAB_ISSUE: Vulnerability = makeFinding(0, {
  title: LONG_FINDING_TITLE,
  category: "code",
  location: { file: LONG_FILE_PATH, line: 214 },
  cwe: "CWE-614",
  owasp: "A05:2021",
  confidence: 97,
  references: ["https://developer.mozilla.org/en-US/docs/Web/Security"],
});

const SUMMARY = { critical: 1, high: 2, medium: 3, low: 1, info: 0 };

export const LAB_SHARES: Share[] = [
  "https://example.com",
  LONG_URL,
  "https://shop.example.org/checkout",
  "https://docs.example.net",
  "https://api.example.io/v2/health",
].map((url, i) => ({
  id: i + 1,
  public_id: `lab-share-${i + 1}`,
  url,
  scannedAt: ago(i + 1),
  token: `labtoken${String(i + 1).padStart(2, "0")}abcdef0123456789abcdef`,
  expiresAt: i % 2 === 0 ? null : new Date(Date.now() + 6 * DAY).toISOString(),
  publiclyListed: i % 2 === 1,
  summary: SUMMARY,
  siteGrade: "B" as const,
  findings: [makeFinding(i)],
  findingsCount: 8 + i,
}));

export const LAB_SCANS: ScanRecord[] = [
  LONG_URL,
  LONG_URL.replace("reports-", "exports-"),
  "https://example.com",
  "https://example.org/a/b/c",
  LONG_URL.replace("app.", "api."),
].map((url, i) => ({
  id: `lab-scan-${i + 1}`,
  url,
  status: "completed",
  summary: SUMMARY,
  findingsCount: 7,
  duration: 2400 + i * 300,
  scannedAt: ago(i),
  source: i % 2 ? "api" : "web",
  tags: i === 0 ? [{ tag: "production", source: "user" }] : [],
}));

const crawlPage = (path: string, count: number) => ({
  url: `https://example.com/${path}`,
  findings: [] as Vulnerability[],
  findings_count: count,
  summary: {
    critical: 0,
    high: count,
    medium: 0,
    low: 0,
    info: 0,
    total: count,
  },
  duration: 900,
});

export const LAB_CRAWL: CrawlInfo = {
  pagesDiscovered: 4,
  pagesScanned: 4,
  pages: [
    crawlPage("", 3),
    crawlPage(padTo("docs/", LONG_URL_LENGTH, "getting-started-"), 2),
    crawlPage(`search?q=${"a".repeat(70)}&page=2`, 1),
    crawlPage(padTo("blog/2026/", LONG_URL_LENGTH, "release-notes-"), 0),
  ],
};

const SUBDOMAIN_LABELS = [
  "www",
  "staging-eu-west-1-internal-api-gateway-canary",
  "a-very-long-customer-facing-landing-page-preview-branch-2026",
  "mail",
  "vpn-gateway-primary-datacenter-frankfurt-rack-12",
];

export const LAB_DISCOVERY: DiscoveryResult = {
  domain: "example.com",
  total: SUBDOMAIN_LABELS.length,
  reachable: 4,
  subdomains: SUBDOMAIN_LABELS.map((label, i) => ({
    subdomain: `${label}.example.com`,
    url: `https://${label}.example.com`,
    reachable: i !== 3,
    statusCode: i !== 3 ? 200 : undefined,
    sources: i % 2 ? ["crt.sh", "dns"] : ["crt.sh"],
  })),
  sources: { "crt.sh": 5, dns: 2 },
};

/** The eight profile tabs, in order; the lab opens the last one. */
export const LAB_PROFILE_TABS = [
  "Account",
  "Security",
  "Sessions",
  "Developer",
  "Teams",
  "AI",
  "Notifications",
  "Privacy",
] as const;

export const LAB_TREND: HostScoreTrendPoint[] = Array.from(
  { length: TREND_POINT_COUNT },
  (_, i) => ({
    scanId: i + 1,
    scannedAt: ago(TREND_POINT_COUNT - i),
    dangerScore: 20 + ((i * 17) % 55),
  }),
);

/** Each section of the lab: the anchor, what it shows, where the real one lives. */
export const LAB_SECTIONS = [
  {
    id: "shares",
    title: "Shares table, five rows",
    source: "components/shares/shares-table.tsx",
  },
  {
    id: "history",
    title: "History list, 80 character URLs",
    source: "components/history/history-scan-list.tsx",
  },
  {
    id: "results",
    title: "Results list, 30 findings",
    source: "components/scanner/results-list.tsx",
  },
  {
    id: "issue",
    title: "Issue detail, 120 character path",
    source: "components/scanner/issue-detail.tsx",
  },
  {
    id: "crawl",
    title: "Crawl pages, long paths",
    source: "components/scanner/crawl-pages-info.tsx",
  },
  {
    id: "subdomains",
    title: "Subdomains, long names",
    source: "components/scanner/subdomain-discovery.tsx",
  },
  {
    id: "tabs",
    title: "Profile tab strip, last tab active",
    source: "app/profile/page.tsx",
  },
  {
    id: "heading",
    title: "Copyable heading, 82 character URL",
    source: "components/shared/copyable-heading.tsx",
  },
  {
    id: "trend",
    title: "Danger score trend, 27 points",
    source: "components/host/danger-score-trend.tsx",
  },
] as const;
