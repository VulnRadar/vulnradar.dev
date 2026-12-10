/**
 * ScanResultDetail hands the scan's diff to the two parts that show it: the
 * line under the verdict and the findings list. Both are replaced by stand-ins
 * that print what they were given, since each has its own suite.
 *
 * It also owns the order of a result: the verdict, then one tablist at every
 * width (Findings, Host, Notes), Findings selected, and nothing of the host
 * context between the verdict and the list.
 */
import fs from "node:fs";
import path from "node:path";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "@/lib/i18n/messages";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import type { V4Scan } from "@/lib/api/v4/public-types";
import { scanResultFromV4 } from "@/lib/history/detail";

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));
vi.mock("@/components/scanner/scan-summary", () => ({
  ScanSummary: (props: { compareScanId?: string | number | null }) => (
    <i data-summary={String(props.compareScanId ?? "none")} />
  ),
}));
vi.mock("@/components/scanner/results-list", () => ({
  ResultsList: (props: {
    newIds?: readonly string[];
    severityFilter?: string;
    children?: ReactNode;
  }) => (
    <i
      data-new={(props.newIds ?? ["none"]).join(",")}
      data-sev-filter={props.severityFilter ?? "default"}
    />
  ),
}));

const MESSAGES = await getMessages("en");

const { ScanResultDetail, ScanResultSkeleton } =
  await import("@/components/scanner/scan-result-detail");

function finding(id: string): Vulnerability {
  return {
    id,
    title: id,
    severity: "low",
    category: "headers",
    description: "",
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
  };
}

function result(findings: Vulnerability[], extra: object = {}): ScanResult {
  return {
    url: "https://example.com/",
    scannedAt: "2026-10-01T00:00:00.000Z",
    duration: 1,
    findings,
    summary: {
      critical: 0,
      high: 0,
      medium: 0,
      low: findings.length,
      info: 0,
      total: findings.length,
    },
    ...extra,
  } as ScanResult;
}

const render = (
  r: ScanResult,
  compareScanId?: string,
  extra: Partial<ComponentProps<typeof ScanResultDetail>> = {},
) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      {...({
        locale: "en",
        messages: MESSAGES,
        timeZone: "UTC",
      } as unknown as ComponentProps<typeof NextIntlClientProvider>)}
    >
      <ScanResultDetail
        result={r}
        onSelectIssue={() => {}}
        compareScanId={compareScanId}
        {...extra}
      />
    </NextIntlClientProvider>,
  );

/** The Findings tab's own markup, from its opening tag to its close. */
function findingsTab(out: string): string {
  const start = out.lastIndexOf("<button", out.indexOf(">Findings<"));
  return out.slice(start, out.indexOf("</button>", start));
}

describe("ScanResultDetail", () => {
  it("passes the diff's new ids to the findings list and the scan id to the summary", () => {
    const out = render(
      result([finding("a"), finding("b")], {
        diffAgainst: { newIds: ["b"], fixedIds: [] },
      }),
      "abc",
    );
    expect(out).toContain('data-new="b"');
    expect(out).toContain('data-summary="abc"');
  });

  it("passes nothing when the scan carries no diff", () => {
    expect(render(result([finding("a")]))).toContain('data-new="none"');
  });

  it("puts the finding count on the Findings tab and says it nowhere else", () => {
    const one = render(result([finding("a")]));
    const two = render(result([finding("a"), finding("b")]));
    expect(findingsTab(one)).toMatch(/Findings<span[^>]*>1<\/span>/);
    expect(findingsTab(two)).toMatch(/Findings<span[^>]*>2<\/span>/);
    // The verdict card owns the count (ScanSummary), so the list section
    // carries no second copy of it.
    expect(one).not.toMatch(/\b1 finding</);
  });
});

describe("the order of a result", () => {
  const out = render(result([finding("a"), finding("b")]), "abc", {
    panelFooter: <i data-footer="yes" />,
    subdomain: <i data-subdomain="yes" />,
  });

  it("is verdict, then the tabs, then the findings, then the host and notes panels", () => {
    const verdict = out.indexOf("data-summary");
    const tabs = out.indexOf('role="tablist"');
    const findings = out.indexOf('data-result-part="findings"');
    const list = out.indexOf("data-sev-filter");
    const host = out.indexOf('data-result-part="host"');
    const notes = out.indexOf('data-result-part="notes"');
    expect(verdict).toBeGreaterThan(-1);
    expect(verdict).toBeLessThan(tabs);
    expect(tabs).toBeLessThan(findings);
    expect(findings).toBeLessThan(list);
    expect(list).toBeLessThan(host);
    expect(host).toBeLessThan(notes);
  });

  it("leaves the severity filter to the verdict: the list draws no tiles of its own", () => {
    expect(out).toContain('data-sev-filter="none"');
  });

  it("puts nothing of the host context between the verdict and the list", () => {
    const between = out.slice(
      out.indexOf("data-summary"),
      out.indexOf("data-sev-filter"),
    );
    expect(between).not.toContain("This scan");
    expect(between).not.toContain("data-host-group");
  });

  it("is one tablist at every width: no breakpoint hides it or a panel", () => {
    expect(out.match(/role="tablist"/g)).toHaveLength(1);
    expect(out).toMatch(/role="tablist"[^>]*aria-label="Result sections"/);
    expect(out).not.toMatch(/(?:max-)?lg:hidden/);
    expect(out).not.toContain("<aside");
    for (const name of ["Findings", "Host", "Notes"]) {
      expect(out).toMatch(new RegExp(`role="tab"[^>]*>${name}<`));
    }
  });

  it("opens on Findings, with the other panels mounted and hidden", () => {
    const panel = (part: string) =>
      new RegExp(`<div[^>]*data-result-part="${part}"[^>]*>`).exec(out)?.[0] ??
      "";
    expect(out).toMatch(
      /role="tab" aria-selected="true"[^>]*data-state="active"[^>]*>Findings</,
    );
    expect(panel("findings")).toContain('data-state="active"');
    expect(panel("findings")).toContain('role="tabpanel"');
    expect(panel("host")).toContain('data-state="inactive"');
    expect(panel("notes")).toContain('data-state="inactive"');
    // Hidden by state, so a switch back keeps an open finding as it was.
    expect(panel("host")).toContain("data-[state=inactive]:hidden");
    expect(out).toContain('data-footer="yes"');
  });

  it("has no Notes tab or panel when the surface passes no notes (shared and host views)", () => {
    const bare = render(result([finding("a")]));
    expect(bare).not.toMatch(/role="tab"[^>]*>Notes</);
    expect(bare).not.toContain('data-result-part="notes"');
    expect(bare.match(/role="tab"/g)).toHaveLength(2);
  });

  it("lists This scan with a fixed label column and right-aligned values", () => {
    expect(out).toContain("This scan");
    expect(out).toContain("data-rail-facts");
    expect(out).toContain("grid-cols-[7rem_minmax(0,1fr)]");
    expect(out).toContain("text-right");
    expect(out).toContain(">Scanned<");
    expect(out).toContain(">Took<");
  });

  it("hides the Took row on the host report, whose duration is synthetic", () => {
    const host = render(result([finding("a")]), undefined, {
      hideDuration: true,
    });
    expect(host).not.toContain(">Took<");
  });

  it("groups the host context under headed panels, two columns from lg", () => {
    const headings = [
      ...out.matchAll(/<h2 class="[^"]*text-base[^"]*">([^<]+)<\/h2>/g),
    ].map((m) => m[1]);
    expect(headings).toEqual([
      "This scan",
      "Connection and headers",
      "DNS",
      "Ports and software",
      "Outside services",
    ]);
    expect(out).toMatch(/<div[^>]*data-result-part="host"[^>]*>/);
    expect(/<div[^>]*data-result-part="host"[^>]*>/.exec(out)?.[0]).toContain(
      "lg:grid-cols-2",
    );
    expect(out).toContain("[&amp;:not(:has([data-host-rows]&gt;*))]:hidden");
  });

  it("renders the notes panel and the subdomain row from the caller's nodes", () => {
    expect(out).toContain('data-footer="yes"');
    expect(out).toContain('data-subdomain="yes"');
  });
});

describe("every host panel is still reachable from the Host tab", () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), "components/scanner/scan-result-detail.tsx"),
    "utf8",
  );
  const hostStart = src.indexOf('value="host"\n          forceMount');
  const notesStart = src.indexOf('value="notes"', hostStart);
  const host = src.slice(hostStart, notesStart);
  const group = (title: string) => {
    const at = host.indexOf(`title={t("${title}")}`);
    return host.slice(at, host.indexOf("</HostGroup>", at));
  };

  it.each([
    ["hostGroupConnection", "<ResponseHeaders"],
    ["hostGroupConnection", "<ScreenshotPanel"],
    ["hostGroupDns", "<DnsRecordsPanel"],
    ["hostGroupDns", "{subdomain}"],
    ["hostGroupPorts", "<PortScanPanel"],
    ["hostGroupPorts", "<SoftwareInventoryPanel"],
    ["hostGroupOutside", "<ThirdPartyLookupsPanel"],
    ["hostGroupOutside", "<ThreatIntelPanel"],
    ["hostGroupOutside", "Preview social cards"],
  ])("puts %s around %s", (title, needle) => {
    expect(hostStart).toBeGreaterThan(-1);
    expect(group(title)).toContain(needle);
  });

  it("keeps the notes in their own tab", () => {
    expect(src.slice(notesStart)).toContain("{panelFooter}");
  });

  it("keeps the crawl pages list with the findings it selects, not in the Host tab", () => {
    expect(host).not.toContain("<CrawlPagesInfo");
    const findings = src.slice(
      src.indexOf('value="findings"\n          forceMount'),
      hostStart,
    );
    expect(findings).toContain("<CrawlPagesInfo");
  });
});

describe("the loading picture", () => {
  const out = renderToStaticMarkup(<ScanResultSkeleton />);

  it("is one busy status region with a label", () => {
    expect(out).toMatch(/role="status"[^>]*aria-busy="true"/);
    expect(out).toContain("Loading scan result");
  });

  it("marks the same sections, in the same order, as the loaded result", () => {
    const names = [...out.matchAll(/data-skeleton-section="([a-z]+)"/g)].map(
      (m) => m[1],
    );
    expect(names).toEqual(["verdict", "findings"]);
    const loaded = render(result([finding("a")]), undefined, {
      panelFooter: <i />,
    });
    expect(loaded).toContain('data-skeleton-section="findings"');
    expect(loaded).not.toContain('data-skeleton-section="rail"');
    // The tab strip is drawn at every width, as the loaded one is.
    expect(out).toContain("data-skeleton-tabs");
    expect(out).not.toContain("lg:hidden");
  });
});

describe("ScanResultDetail on a closed v4 Scan", () => {
  // The Scan the status route and the history item send: every key the page
  // reads is one the v4 allow-list keeps, and the previous scan is named only
  // by the ids that changed (its numeric id is not sent).
  const scan: Omit<V4Scan, "id"> = {
    url: "https://example.com/",
    scannedAt: "2026-10-01T00:00:00.000Z",
    duration: 1,
    summary: { low: 2, total: 2 },
    findings: [finding("a"), finding("b")],
    diffAgainst: { newIds: ["b"], fixedIds: ["z"] },
  };

  it("shows what is new since the previous scan", () => {
    const out = render(scanResultFromV4(scan), "0123456789abcdef");
    expect(out).toContain('data-new="b"');
    expect(out).toContain('data-summary="0123456789abcdef"');
    expect(findingsTab(out)).toMatch(/Findings<span[^>]*>2<\/span>/);
  });

  it("shows Change type from targetTypeScanId alone, so a team editor sees what the route allows", () => {
    const withTarget = result([finding("a")], {
      target: { type: "website", confidence: "high" },
    });
    expect(render(withTarget)).not.toContain("Change type");
    expect(
      render(withTarget, undefined, { targetTypeScanId: "abc" }),
    ).toContain("Change type");
    // refreshScanId alone (the dashboard) still shows it, and does not need the other prop.
    expect(render(withTarget, undefined, { refreshScanId: "abc" })).toContain(
      "Change type",
    );
  });
});
