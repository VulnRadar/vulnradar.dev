"use client";

import { Fragment, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, ExternalLink, ShieldCheck } from "lucide-react";
import { OG_INSPECT_URL_TEMPLATE } from "@/lib/config/client-constants";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import { describeIncompleteAreas } from "@/lib/scanner/incomplete-labels";
import { EmptyState } from "@/components/shared/empty-state";
import { pluralize } from "@/lib/ui/plural";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import { Skeleton } from "@/components/ui/skeleton";
import { ScanSummary } from "./scan-summary";
import { readScanDiff } from "./scan-diff";
import { ResultsList } from "./results-list";
import {
  CrawlPagesInfo,
  type CrawlInfo,
  type CrawlPageData,
} from "./crawl-pages-info";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { hasUnreadPages } from "@/components/scanner/crawl-pages-utils";

/**
 * Every host row in the rail collapses to one line at px-4 py-3 around a 20px
 * line, so 46px.
 *
 * None of these code-split panels passed a `loading` fallback, and a dynamic()
 * without one renders nothing at all while its chunk is in flight. The block
 * was therefore 0px tall on first paint on all four result surfaces
 * (dashboard, history, /shared, /host) and then pushed the findings list down
 * by several rows at once. It is also why a single h-24 box in the scan
 * skeletons looked plausible: the loaded page really was that short for a
 * moment.
 */
function PanelRowFallback() {
  return (
    <div
      aria-hidden
      className="h-[46px] w-full animate-pulse motion-reduce:animate-none bg-muted/40"
    />
  );
}

const ScreenshotPanel = dynamic(
  () =>
    import("./screenshot-panel").then((m) => ({ default: m.ScreenshotPanel })),
  { loading: PanelRowFallback },
);
const ResponseHeaders = dynamic(
  () =>
    import("./response-headers").then((m) => ({ default: m.ResponseHeaders })),
  { loading: PanelRowFallback },
);
const DnsRecordsPanel = dynamic(
  () =>
    import("./dns-records-panel").then((m) => ({ default: m.DnsRecordsPanel })),
  { loading: PanelRowFallback },
);
const ThirdPartyLookupsPanel = dynamic(
  () =>
    import("./third-party-lookups-panel").then((m) => ({
      default: m.ThirdPartyLookupsPanel,
    })),
  // Every sibling here passes one. Without it next/dynamic gives the chunk no
  // Suspense boundary of its own, so it suspends the route instead and the
  // page replays its whole skeleton over content that had already arrived.
  // This panel is one collapsed row at the end of the section, so there is no
  // shape worth reserving and the right fallback is nothing.
  { loading: () => null },
);
const PortScanPanel = dynamic(
  () => import("./port-scan-panel").then((m) => ({ default: m.PortScanPanel })),
  { loading: PanelRowFallback },
);
/**
 * These two deliberately draw nothing while their chunk is in flight: each
 * returns null when the scan carries no threat-intel or software data, and
 * that check lives inside the panel. Reserving a row for something that may
 * never render would trade one reflow for the opposite one, and duplicating
 * the predicate out here is exactly the kind of copy that drifts.
 *
 * `loading` is what makes that "nothing" local, and omitting it was the last
 * double skeleton in the app. next/dynamic only wraps the lazy component in a
 * Suspense boundary when it is given a `loading` option or `ssr: false`
 * (`hasSuspenseBoundary = !opts.ssr || !!opts.loading`, see
 * next/dist/shared/lib/lazy-dynamic/loadable.js). Without one, the chunk
 * suspends the nearest ANCESTOR boundary instead, which on every surface that
 * renders a scan report is the route's own loading.tsx. So the sequence on
 * /history?scan=X was: route skeleton, then the page's detail skeleton, then
 * the detail resolves, these two mount, the segment re-suspends and the route
 * skeleton plays a THIRD time over the report that had already arrived.
 * A fallback of null keeps the deliberate "draw nothing" and confines the
 * suspension to this row.
 */
const ThreatIntelPanel = dynamic(
  () =>
    import("./threat-intel-panel").then((m) => ({
      default: m.ThreatIntelPanel,
    })),
  { loading: () => null },
);
const SoftwareInventoryPanel = dynamic(
  () =>
    import("./software-inventory-panel").then((m) => ({
      default: m.SoftwareInventoryPanel,
    })),
  { loading: () => null },
);

// Re-exported so existing importers keep resolving these from here; the
// canonical definitions live in ./crawl-pages-info.
export type { CrawlInfo, CrawlPageData };

export interface ScanResultDetailProps {
  result: ScanResult;
  onSelectIssue: (issue: Vulnerability) => void;
  crawlInfo?: CrawlInfo | null;
  /** Host report only: its `duration` is synthetic, so hide the "in Ns" line. */
  hideDuration?: boolean;
  /** Rendered right after the verdict summary. Host report uses it for the trend chart. */
  afterSummary?: ReactNode;
  /** Screenshot image URL. Absent when this scan has no screenshot. */
  screenshotSrc?: string;
  /** Owner only: enables the screenshot capture / re-capture control. Also
   *  renders the panel for a scan that has NO screenshot yet, so an owner who
   *  left the option off can capture one without re-running the whole scan. */
  screenshotRefreshScanId?: string | number;
  onScreenshotRefreshed?: (screenshot: ScanResult["screenshot"]) => void;
  /** Owner only: enables the DNS + port on-demand fetch/refresh controls,
   *  including on a scan that carries neither yet (a scan run without the
   *  port-scan option, or one whose DNS cache was cold). Both panels render
   *  nothing at all when this is absent, which is what the public /host and
   *  /shared views want. */
  refreshScanId?: string | number;
  onDnsRefreshed?: (records: ScanResult["dnsRecords"]) => void;
  onPortRefreshed?: (portScan: ScanResult["portScan"]) => void;
  /** The <SubdomainDiscovery> element, whose owner/read-only mode differs per surface. */
  subdomain?: ReactNode;
  /** Tags + notes cards (owner) or a read-only note (shared). Sits at the end of the panel block. */
  panelFooter?: ReactNode;
  /** Overrides the zero-findings block (the dashboard adds a "New scan" action). */
  emptyFindings?: ReactNode;
  /** Owner only: turns on the findings list's multi-select bulk remediation
   *  bar. Set on the owner's own scan surfaces (dashboard, history); left off
   *  on the public host and shared-token views, which have no remediation. */
  canRemediate?: boolean;
  /** Owner only: this scan's id as Compare takes it. Makes the "new since last
   *  scan" line under the verdict a link to the comparison. */
  compareScanId?: string | number | null;
}

type ResultTab = "findings" | "host" | "notes";

/**
 * The phone's way between the three parts of a result. From lg up all three
 * are on screen (findings left, host and notes in the rail), so this renders
 * nothing there. A group of toggle buttons rather than a tablist: a tablist
 * promises one tabpanel per tab and arrow-key movement, and the rail is one
 * element holding two of the three.
 */
function ResultTabs({
  tab,
  onChange,
  findingCount,
  hasNotes,
}: {
  tab: ResultTab;
  onChange: (tab: ResultTab) => void;
  findingCount: number;
  hasNotes: boolean;
}) {
  const items: { id: ResultTab; label: string }[] = [
    { id: "findings", label: `Findings ${findingCount}` },
    { id: "host", label: "Host" },
    ...(hasNotes ? [{ id: "notes" as const, label: "Notes" }] : []),
  ];
  return (
    <div
      role="group"
      aria-label="Result sections"
      className="flex gap-1 rounded-xl border border-border bg-card p-1 lg:hidden"
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          data-primary-action
          aria-pressed={tab === item.id}
          onClick={() => onChange(item.id)}
          className={cn(
            "min-h-11 flex-1 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
            tab === item.id
              ? "bg-muted text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))]"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Key and value pairs of the rail: a fixed label column, values right-aligned,
 * a rule between rows. The values wrap anywhere, because a host or a path in
 * one is a single unbreakable token.
 */
export function RailFacts({ rows }: { rows: [string, string][] }) {
  return (
    <dl
      data-rail-facts
      className="grid grid-cols-[7rem_minmax(0,1fr)] text-[13.5px] [&>*:nth-child(n+3)]:border-t [&>*:nth-child(n+3)]:border-border/50"
    >
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="py-2 pr-4 text-muted-foreground">{label}</dt>
          <dd className="py-2 text-right tabular-nums text-foreground [overflow-wrap:anywhere]">
            {value}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** The "This scan" rows. Only what the stored result carries, so a row never
 *  says something the scan did not record. */
function ThisScanFacts({
  result,
  crawlInfo,
  hideDuration,
}: {
  result: ScanResult;
  crawlInfo?: CrawlInfo | null;
  hideDuration?: boolean;
}) {
  const fmt = useFormatters();
  const rows: [string, string][] = [];
  const scanned = fmt.dateTime(result.scannedAt);
  if (scanned) rows.push(["Scanned", scanned]);
  if (!hideDuration) {
    const took = fmt.number(result.duration / 1000, {
      style: "unit",
      unit: "second",
      unitDisplay: "narrow",
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    if (took) rows.push(["Took", took]);
  }
  if (result.checksRun !== undefined && result.checksRun > 0) {
    rows.push(["Checks run", fmt.number(result.checksRun) ?? ""]);
  }
  rows.push([
    "Scope",
    result.scanners
      ? pluralize(result.scanners.length, "category", "categories")
      : "All categories",
  ]);
  if (crawlInfo && crawlInfo.pagesScanned > 0) {
    rows.push([
      "Pages",
      `${crawlInfo.pagesScanned} of ${crawlInfo.pagesDiscovered}`,
    ]);
  }
  return <RailFacts rows={rows} />;
}

/**
 * The body every scan-result surface shares: the verdict strip, the findings
 * list straight after it, and the host context beside it. Rendered as a
 * fragment so each page's own flex container controls the spacing (and keeps
 * its own header/CTA chrome as siblings). Extracted from four hand-assembled
 * copies (components/scanner/dashboard-results.tsx, app/history/page.tsx,
 * app/shared/[token]/page.tsx, app/host/[hostname]/page.tsx) that had drifted --
 * SSL grade, threat intel, and software inventory were showing on some and not
 * others. One assembly means a field added to ScanResult can't quietly go
 * missing on one surface again.
 *
 * Findings first. The owner's earlier rule was context above the findings; the
 * approved mockup puts the host context (screenshot, headers, DNS, ports,
 * subdomains, inventory, lookups, intel, tags, notes) in a 320px rail beside
 * the list from lg up and behind a Host and a Notes tab below it, and the
 * owner checks that in the UI sweep. To put it back above the list, move the
 * <aside> in front of the findings <section> and drop the grid: nothing else
 * depends on the order.
 */
export function ScanResultDetail({
  result,
  onSelectIssue,
  crawlInfo,
  hideDuration,
  afterSummary,
  screenshotSrc,
  screenshotRefreshScanId,
  onScreenshotRefreshed,
  refreshScanId,
  onDnsRefreshed,
  onPortRefreshed,
  subdomain,
  panelFooter,
  emptyFindings,
  canRemediate,
  compareScanId,
}: ScanResultDetailProps) {
  const [tab, setTab] = useState<ResultTab>("findings");
  const hasResponseHeaders =
    !!result.responseHeaders && Object.keys(result.responseHeaders).length > 0;
  const hasNotes = !!panelFooter;
  // A tab whose content is gone (the footer unmounted) falls back to findings.
  const shownTab: ResultTab = tab === "notes" && !hasNotes ? "findings" : tab;

  // Branch keys the scanner records in ScanResult.incomplete, mapped to
  // words a user recognises. Anything unrecognised falls through as-is
  // rather than being dropped, so a new branch still surfaces.
  const incompleteAreas = describeIncompleteAreas(result.incomplete);
  const diff = readScanDiff(result);

  return (
    <>
      {/* Suppress the redirect warning for an authenticated scan: if the user
          supplied a login and it held (the target returned 200 as the real
          page, so this scan IS of the page they wanted), telling them it's
          "behind a login" would be wrong. Authenticated scans go through a
          different executor that doesn't record a redirect at all, so this is a
          belt-and-suspenders guard for any result that carries both. */}
      {result.redirect && !result.authenticated && (
        <div className="flex items-start gap-2.5 rounded-lg border border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10 px-3.5 py-3">
          <LeadingIcon
            line="sm"
            icon={AlertTriangle}
            className="text-[hsl(var(--warning))]"
          />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium text-foreground">
              {result.redirect.kind === "login"
                ? "This page is behind a login"
                : "The scanned page redirected"}
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {result.redirect.reason}
            </p>
            <p className="break-all font-mono text-[11px] text-muted-foreground">
              {result.redirect.requestedUrl} &rarr; {result.redirect.finalUrl}
            </p>
          </div>
        </div>
      )}

      <ScanSummary
        result={result}
        hideHeader
        hideDuration={hideDuration}
        compareScanId={compareScanId}
        filterFindings
      />

      {/* The watch card, the badge line and the grade-change lines stay with
          the verdict, never in the rail. The host report's trend chart too. */}
      {afterSummary}

      <ResultTabs
        tab={shownTab}
        onChange={setTab}
        findingCount={result.findings.length}
        hasNotes={hasNotes}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6">
        <div
          data-skeleton-section="findings"
          data-result-part="findings"
          className={cn(
            "flex min-w-0 flex-col gap-4",
            shownTab !== "findings" && "max-lg:hidden",
          )}
        >
          <h2 className="sr-only">Findings</h2>

          {/* Stays directly above the findings list: it selects whose findings you
              are reading, so it is not a host row. Also when only the root page
              was read: the crawl stopped saving rows for pages it could not
              fetch, so a crawl whose other pages all failed has one page and a
              "not read" list worth showing. */}
          {crawlInfo &&
            (crawlInfo.pages.length > 1 || hasUnreadPages(crawlInfo)) && (
              <CrawlPagesInfo
                crawlInfo={crawlInfo}
                onSelectIssue={onSelectIssue}
              />
            )}

          {result.findings.length > 0 ? (
            <ResultsList
              findings={result.findings}
              newIds={diff?.newIds}
              onSelectIssue={onSelectIssue}
              scanUrl={canRemediate ? result.url : undefined}
              severityFilter="none"
            />
          ) : (
            (emptyFindings ??
            (incompleteAreas.length > 0 ? (
              /* A no-findings result is only a clean result if everything
                 actually ran. ScanResult.incomplete lists branches that did not
                 finish inside the time budget, and its contract (lib/scanner/
                 types.ts) is explicit that a listed area means "not checked",
                 not "checked and clean". Reporting a partial scan as clean is
                 the worst failure mode this product has, so say what is
                 missing and offer the rescan instead. */
              <EmptyState
                icon={AlertTriangle}
                tone="warning"
                title="No findings, but this scan did not finish"
                description={
                  <>
                    {incompleteAreas.join(", ")} did not complete, so{" "}
                    {incompleteAreas.length === 1
                      ? "that area was"
                      : "those areas were"}{" "}
                    not checked. Treat this as an incomplete result rather than
                    a clean one, and run the scan again.
                  </>
                }
              />
            ) : (
              /* The best news this product delivers, and it used to render at
                 size="sm" with no icon: a small green sentence in a dashed
                 box, indistinguishable at a glance from "no assets yet". Full
                 size and the same shield the verdict uses. */
              <EmptyState
                icon={ShieldCheck}
                tone="success"
                title="Nothing found on this scan"
                description="Every enabled check ran against this host and none of them fired."
              />
            )))
          )}
        </div>

        <aside
          aria-label="About this host"
          data-skeleton-section="rail"
          data-result-part="rail"
          className={cn(
            "min-w-0 overflow-clip rounded-xl border border-border bg-card",
            shownTab === "findings" && "max-lg:hidden",
          )}
        >
          <div
            data-rail-group="host"
            className={shownTab === "notes" ? "max-lg:hidden" : undefined}
          >
            <section className="px-4 py-4">
              <h2 className="mb-1.5 text-base font-semibold tracking-tight text-foreground">
                This scan
              </h2>
              <ThisScanFacts
                result={result}
                crawlInfo={crawlInfo}
                hideDuration={hideDuration}
              />
            </section>

            <section className="border-t border-border">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 pb-1 pt-4">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  Host
                </h2>
                {/* Social/OG preview lives off our engine: a link-out to a
                    third-party inspector rather than something we fetch. */}
                {OG_INSPECT_URL_TEMPLATE && result.url && (
                  <a
                    href={OG_INSPECT_URL_TEMPLATE.replace(
                      "{url}",
                      encodeURIComponent(result.url),
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="-my-1 inline-flex min-h-6 w-fit items-center gap-1.5 rounded-sm py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Preview social cards
                    <ExternalLink aria-hidden className="h-3 w-3 opacity-70" />
                  </a>
                )}
              </div>

              {/* Compact rows, one rule between each. @container lets a row
                  decide what to show from the width of the rail rather than of
                  the screen: the same rows sit in a 320px rail on a desktop and
                  in the full-width Host tab on a phone. */}
              <div
                data-host-rows
                className="@container mt-1 divide-y divide-border/50 border-t border-border/50"
              >
                {hasResponseHeaders && (
                  <ResponseHeaders headers={result.responseHeaders!} />
                )}

                {/* Two ways in: there is an image to show, or the viewer owns
                    the scan and may capture one. The second is why this is not
                    gated on 'result.screenshot' any more: a scan run without
                    ticking the screenshot option rendered no panel at all, so
                    the only route to a screenshot was re-running the whole
                    scan. /shared and /host pass no refresh id, so they still
                    show the panel only when an image exists. */}
                {(screenshotSrc || screenshotRefreshScanId) && (
                  <ScreenshotPanel
                    src={screenshotSrc}
                    url={result.url}
                    width={result.screenshot?.width}
                    height={result.screenshot?.height}
                    capturedAt={result.screenshot?.capturedAt}
                    scanId={screenshotRefreshScanId}
                    onRefreshed={onScreenshotRefreshed}
                  />
                )}

                <DnsRecordsPanel
                  records={result.dnsRecords}
                  scanId={refreshScanId}
                  onRefreshed={onDnsRefreshed}
                />

                <PortScanPanel
                  portScan={result.portScan}
                  scanId={refreshScanId}
                  onRefreshed={onPortRefreshed}
                />

                {subdomain}

                <SoftwareInventoryPanel
                  softwareInventory={result.softwareInventory}
                />

                {/* The one row that answers a question this scan did not:
                    everything else is what we found, and this is where to go
                    next. Every entry is a link the reader's own browser
                    follows, so nothing here costs a request or stores a
                    verdict. */}
                <ThirdPartyLookupsPanel url={result.url} />

                <ThreatIntelPanel threatIntel={result.threatIntel} />
              </div>
            </section>
          </div>

          {panelFooter && (
            <div
              data-rail-group="notes"
              className={cn(
                "divide-y divide-border border-t border-border",
                shownTab === "notes" && "max-lg:border-t-0",
                shownTab === "host" && "max-lg:hidden",
              )}
            >
              {panelFooter}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

/** One grey block of the loading picture. */
function Bone({ className }: { className: string }) {
  return <Skeleton className={className} />;
}

/**
 * What a result looks like while it loads: the same three parts as the loaded
 * renderer, in the same order and at the same widths, so nothing moves when
 * the scan arrives. Each section carries the data-skeleton-section name its
 * loaded twin carries (verdict, findings, rail).
 *
 * Built from the existing Skeleton block, which already drops its pulse under
 * prefers-reduced-motion. components/shared/skeleton (ui-refresh-patterns) is
 * the shared set of region and panel primitives; once it is in, the region
 * wrapper and the panels below are the lines to swap for it.
 */
export function ScanResultSkeleton() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">Loading scan result</span>

      <div
        data-skeleton-section="verdict"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 p-4 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,24rem)] sm:gap-x-5 sm:px-[22px] sm:py-5">
          <div className="flex flex-col items-center gap-0.5">
            <Bone className="h-[52px] w-[52px] rounded-lg sm:h-16 sm:w-16" />
            <Bone className="h-6 w-6 rounded-full" />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Bone className="h-6 w-56 max-w-full" />
            <Bone className="h-4 w-full max-w-md" />
            <Bone className="h-4 w-3/5 max-w-xs" />
          </div>
          <div className="col-span-full flex flex-col gap-3 sm:col-span-1">
            <Bone className="h-1.5 w-full rounded-full" />
            <div className="grid grid-cols-5 gap-2 sm:grid-cols-[repeat(5,auto)] sm:justify-start sm:gap-x-[18px]">
              {Array.from({ length: 5 }).map((_, i) => (
                <Bone key={i} className="h-9 sm:h-5 sm:w-16" />
              ))}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border px-4 py-3 sm:px-[22px]">
          {["w-16", "w-28", "w-24", "w-20"].map((w) => (
            <Bone key={w} className={`h-4 ${w}`} />
          ))}
        </div>
      </div>

      <div className="flex gap-1 rounded-xl border border-border bg-card p-1 lg:hidden">
        <Bone className="h-11 flex-1" />
        <Bone className="h-11 flex-1" />
        <Bone className="h-11 flex-1" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6">
        <div
          data-skeleton-section="findings"
          className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
        >
          <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
            <Bone className="h-9 basis-full sm:flex-1 sm:basis-48" />
            <Bone className="h-9 w-40" />
            <Bone className="h-9 w-24" />
          </div>
          <div className="flex gap-1.5 overflow-hidden border-b border-border px-3 py-2.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Bone key={i} className="h-9 w-24 shrink-0 sm:h-7" />
            ))}
          </div>
          <div className="px-4 pb-1.5 pt-3.5">
            <Bone className="h-4 w-20" />
          </div>
          <div className="divide-y divide-border border-t border-border">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="grid grid-cols-1 gap-x-4 gap-y-1.5 py-3 pl-4 pr-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
              >
                <div className="flex flex-col gap-1">
                  <Bone className="h-5 w-3/4" />
                  <Bone className="h-4 w-full" />
                </div>
                <Bone className="h-5 w-20 sm:w-28" />
              </div>
            ))}
          </div>
        </div>

        <div
          data-skeleton-section="rail"
          className="min-w-0 overflow-hidden rounded-xl border border-border bg-card max-lg:hidden"
        >
          <div className="px-4 py-4">
            <Bone className="mb-3 h-5 w-20" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex justify-between gap-4 py-2.5">
                <Bone className="h-4 w-16" />
                <Bone className="h-4 w-24" />
              </div>
            ))}
          </div>
          <div className="border-t border-border pt-4">
            <Bone className="mx-4 mb-2 h-5 w-14" />
            <div className="divide-y divide-border/50 border-t border-border/50">
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="h-[46px] px-4 py-3">
                  <Bone className="h-5 w-full" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
