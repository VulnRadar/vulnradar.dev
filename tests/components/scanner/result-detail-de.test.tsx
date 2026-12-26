/**
 * The scan result, the finding detail and the scan form's leftovers in German
 * (i18n-result-detail).
 *
 * Every surface below used to print English words it wrote itself. Each one is
 * rendered through a real provider with the German catalog and checked two
 * ways: the German sentence from the catalog is on the page, and the English
 * one that used to be hard-coded is not. German is the language that runs
 * longest, so it is also the one that shows a label a fixed width would clip.
 */
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import type { Vulnerability } from "@/lib/scanner/types";
import { textOf } from "../../lib/i18n/_chrome";

vi.mock("@/components/scanner/finding-translation-toggle", () => ({
  FindingTranslationToggle: () => null,
}));
vi.mock("@/components/scanner/use-teammates", () => ({
  useTeammates: () => [],
}));

const { SeverityDistribution } =
  await import("@/components/scanner/severity-distribution");
const { SeverityBadge } = await import("@/components/scanner/severity-badge");
const { SeverityStrip } = await import("@/components/scanner/severity-strip");
const { ScoreHint } = await import("@/components/scanner/score-hint");
const { ResponseHeaders } =
  await import("@/components/scanner/response-headers");
const { ThreatIntelPanel } =
  await import("@/components/scanner/threat-intel-panel");
const { ThirdPartyLookupsPanel } =
  await import("@/components/scanner/third-party-lookups-panel");
const { SoftwareInventoryPanel } =
  await import("@/components/scanner/software-inventory-panel");
const { DashboardBulkResult } =
  await import("@/components/scanner/dashboard-bulk-result");
const { DashboardErrorState } =
  await import("@/components/scanner/dashboard-error-state");
const { ScanningIndicator } =
  await import("@/components/scanner/scanning-indicator");
const { FindingRecheckButton } =
  await import("@/components/scanner/finding-recheck-button");
const { ScanOptionsPanel } =
  await import("@/components/scanner/scan-options-panel");
const { CrawlPagesInfo } =
  await import("@/components/scanner/crawl-pages-info");
const { IssueDetail } = await import("@/components/scanner/issue-detail");
const { ResultsList } = await import("@/components/scanner/results-list");

const de = CATALOG.de;
const result = de.result as Record<string, string>;
const severityWords = de.severity as Record<string, string>;
const scan = de.scan as unknown as Record<string, unknown>;
const scanForm = de.scanForm as Record<string, string>;
const dashboard = de.dashboard as Record<string, string>;

function inGerman(node: ReactElement): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="de" messages={de} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
}

function finding(over: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id: "hsts-missing--abc",
    title: "HSTS fehlt",
    severity: "high",
    category: "headers",
    description: "Der Header fehlt.",
    evidence: "Strict-Transport-Security: nicht gesetzt",
    riskImpact: "Downgrade-Angriffe",
    explanation: "Ohne HSTS bleibt HTTP möglich.",
    fixSteps: ["Header setzen"],
    codeExamples: [],
    ...over,
  };
}

describe("severity words", () => {
  it("print the German word, never the English one", () => {
    const html = inGerman(
      <>
        <SeverityBadge severity="critical" />
        <SeverityDistribution
          counts={{ critical: 1, high: 0, medium: 2, low: 0, info: 0 }}
        />
        <SeverityStrip
          counts={{ critical: 1, high: 0, medium: 2, low: 0, info: 0 }}
        />
      </>,
    );
    const text = textOf(html);
    expect(text).toContain(severityWords.severityCritical);
    expect(text).toContain(severityWords.severityMedium);
    expect(text).not.toContain("Critical");
    expect(html).toContain(result.findingsBySeverity);
  });
});

describe("the grading hints", () => {
  it("read their label, title and paragraphs from the catalog", () => {
    const html = inGerman(<ScoreHint hint="dangerScore" />);
    expect(html).toContain(`aria-label="${result.hintDangerScoreLabel}"`);
    expect(textOf(html)).toContain(result.hintDangerScoreTitle);
    expect(textOf(html)).toContain(result.howGradingWorks);
    expect(html).not.toContain("What does the risk score mean?");
  });
});

describe("the host panels", () => {
  it("response headers", () => {
    const html = inGerman(
      <ResponseHeaders
        headers={{ "strict-transport-security": "max-age=1" }}
      />,
    );
    expect(textOf(html)).toContain(result.headersTitle);
    expect(html).not.toContain("Response headers");
  });

  it("threat intelligence", () => {
    const html = inGerman(
      <ThreatIntelPanel
        threatIntel={{
          host: "example.com",
          checkedAt: "2026-12-12T00:00:00.000Z",
          flaggedCount: 0,
          reachableCount: 1,
          sources: [{ source: "Quelle", verdict: "clean" }],
        }}
      />,
    );
    expect(textOf(html)).toContain(result.tiTitle);
    expect(textOf(html)).toContain(result.tiNoneFlagged);
  });

  it("the look-this-up-elsewhere panel", () => {
    const html = inGerman(
      <ThirdPartyLookupsPanel url="https://example.com/" />,
    );
    expect(textOf(html)).toContain(result.lookTitle);
    expect(textOf(html)).not.toContain("Look this up elsewhere");
  });

  it("the software inventory", () => {
    const html = inGerman(
      <SoftwareInventoryPanel
        softwareInventory={{
          host: "example.com",
          analyzedAt: "2026-12-12T00:00:00.000Z",
          itemCount: 1,
          vulnerableCount: 0,
          items: [
            {
              name: "nginx",
              category: "server",
              source: "Server-Header",
              cveStatus: "clean",
            },
          ],
        }}
      />,
    );
    expect(textOf(html)).toContain(result.swTitle);
    expect(html).not.toContain("Software inventory");
  });

  it("the crawl's other pages", () => {
    const html = inGerman(
      <CrawlPagesInfo
        crawlInfo={{
          pagesDiscovered: 2,
          pagesScanned: 2,
          pages: [
            {
              url: "https://example.com/",
              findings: [],
              findings_count: 0,
              summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
              duration: 1,
            },
            {
              url: "https://example.com/a",
              findings: [],
              findings_count: 0,
              summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
              duration: 1,
            },
          ],
        }}
        onSelectIssue={() => {}}
      />,
    );
    expect(textOf(html)).toContain(result.crawlPages);
  });
});

describe("the dashboard", () => {
  it("the bulk summary reads as one German sentence", () => {
    const html = inGerman(
      <DashboardBulkResult
        error={null}
        items={[
          { url: "https://a.test", id: "a".repeat(32), state: "scanning" },
          { url: "https://b.test", id: "b".repeat(32), state: "waiting" },
        ]}
        onDismiss={() => {}}
      />,
    );
    expect(textOf(html)).toContain("0 von 2 fertig");
    expect(html).toContain(`aria-label="${dashboard.bulkDismiss}"`);
    expect(html).not.toContain("still being scanned");
  });

  it("the failure screen names the failure and its buttons in German", () => {
    const html = inGerman(
      <DashboardErrorState
        error="boom"
        status={500}
        forcedKind="server"
        onRetry={() => {}}
        onBack={() => {}}
      />,
    );
    const kinds = scan.errorKind as Record<string, Record<string, string>>;
    expect(textOf(html)).toContain(kinds.server.title);
    expect(textOf(html)).toContain(scan.errTryAgain as string);
    expect(textOf(html)).toContain(scan.errBack as string);
    expect(textOf(html)).not.toContain("Try again");
  });
});

describe("the scanning card", () => {
  it("steps, counters and the leave-the-page note are German", () => {
    const html = inGerman(
      <ScanningIndicator
        url="https://example.com/"
        categoriesCompleted={2}
        categoriesTotal={5}
      />,
    );
    const text = textOf(html);
    expect(text).toContain(scan.siFoundHeading as string);
    expect(text).toContain(scan.siLeave as string);
    expect(text).not.toContain("Check families");
    expect(html).toContain(`aria-label="${scan.siProgressAria}"`);
  });
});

describe("the scan options", () => {
  it("the probe list is translated, one label and one sentence each", () => {
    const html = inGerman(
      <ScanOptionsPanel
        disabled={false}
        keepPrivate={false}
        onKeepPrivate={() => {}}
        privacyDisabled={false}
        privacyHint=""
        screenshot={false}
        onScreenshot={() => {}}
        authDropsExtras={false}
        ports={false}
        onPorts={() => {}}
        portsBlocked={false}
        portsHost={null}
        enabledFamilies={new Set()}
        autoDisabledFamilies={new Set()}
        effectiveFamilies={0}
        probeOnly={false}
        onToggleFamily={() => {}}
        onEnableAllFamilies={() => {}}
        onDisableAllFamilies={() => {}}
        selectedProbes={new Set()}
        onToggleProbe={() => {}}
        defaultOpenSection="probes"
      />,
    );
    expect(textOf(html)).toContain(scanForm.probeXssLabel);
    expect(textOf(html)).toContain(scanForm.probeSqliDescription);
    expect(textOf(html)).not.toContain("Reflected XSS canary");
  });
});

describe("the finding detail", () => {
  it("headings, links and the back button are German", () => {
    const html = inGerman(<IssueDetail issue={finding()} onBack={() => {}} />);
    const text = textOf(html);
    expect(text).toContain(result.issueBack);
    expect(text).toContain(result.issueMeans);
    expect(text).toContain(result.issueUnfixed);
    expect(text).toContain(result.issueHowToFix);
    expect(text).toContain(severityWords.severityHigh);
    expect(text).not.toContain("What this means");
    expect(text).not.toContain("Back to findings");
  });

  it("the re-check button is German", () => {
    const html = inGerman(
      <FindingRecheckButton
        findingId="hsts-missing--abc"
        findingUrl="https://example.com/"
        scanId="abc"
        alreadyFixed={false}
      />,
    );
    expect(textOf(html)).toContain(result.rcRecheck);
  });
});

describe("the findings list", () => {
  it("search, sort and grouping controls are German", () => {
    const html = inGerman(
      <ResultsList
        findings={[
          finding(),
          finding({ id: "csp-missing--def", severity: "medium" }),
        ]}
        onSelectIssue={() => {}}
      />,
    );
    expect(html).toContain(`placeholder="${result.rlSearchPlaceholder}"`);
    expect(html).toContain(`aria-label="${result.rlListAria}"`);
    expect(textOf(html)).toContain(result.rlSortMost);
    expect(textOf(html)).toContain(result.rlGrouped);
    expect(textOf(html)).not.toContain("Most severe first");
  });
});
