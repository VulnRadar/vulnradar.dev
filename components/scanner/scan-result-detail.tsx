"use client";

import { SkeletonBlock } from "@/components/shared/skeleton";
import { useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, ExternalLink, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { OG_INSPECT_URL_TEMPLATE, ROUTES } from "@/lib/config/client-constants";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import { describeIncompleteAreas } from "@/lib/scanner/incomplete-labels";
import { EmptyState } from "@/components/shared/empty-state";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import { useTranslations } from "next-intl";
import { focus } from "@/lib/ui/animations";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScanSummary } from "./scan-summary";
import { readScanDiff } from "./scan-diff";
import { ResultsList } from "./results-list";
import {
  CrawlPagesInfo,
  type CrawlInfo,
  type CrawlPageData,
} from "./crawl-pages-info";
import { InlineAlert } from "@/components/shared/inline-alert";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { hasUnreadPages } from "@/components/scanner/crawl-pages-utils";
import { NotApplicableList } from "./not-applicable-list";
import { TargetTypeChip } from "./target-type-chip";
import { API_TARGET_TYPES } from "@/lib/scanner/api-quality/grade";
import { readApiQuality } from "./api-quality";
import { ApiQualityGrade } from "./api-quality-grade";
import { ApiQualityPanel } from "./api-quality-panel";
import {
  readNotApplicable,
  readResultTarget,
  type TargetType,
  type TargetTypeChange,
} from "./target-type";

/**
 * Every host row collapses to one line at px-4 py-3 around a 20px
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
    <SkeletonBlock height={46} className="w-full rounded-none bg-muted/40" />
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
  /** Who may change the target type is the route's write rule (owner or a
   *  team editor), wider than the owner-only refresh controls. Falls back to
   *  refreshScanId so a surface that is always the owner passes one id. */
  targetTypeScanId?: string | number;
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
  /** The target type was changed in the dialog beside the type. The grade is
   *  worked out again server-side, so the page loads the scan again to show it. */
  onTargetTypeChanged?: (change: TargetTypeChange) => void;
}

type ResultTab = "findings" | "api" | "host" | "notes";

/**
 * A titled panel of host rows: the panel draws the border and the rules, each
 * row draws itself. Hidden when none of its rows rendered (every row panel
 * returns null when it has nothing, and that check lives in the panel), unless
 * the heading carries an action of its own. The @container lets a row decide
 * what to show from the width of the panel rather than of the screen.
 */
function HostGroup({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      data-host-group
      className={cn(
        "min-w-0 overflow-clip rounded-xl border border-border bg-card",
        !action && "[&:not(:has([data-host-rows]>*))]:hidden",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 pb-3 pt-4">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        {action}
      </div>
      <div
        data-host-rows
        className="@container divide-y divide-border/50 border-t border-border/50"
      >
        {children}
      </div>
    </section>
  );
}

/**
 * The body every scan-result surface shares: the verdict strip, then the
 * result's parts behind one tablist. Rendered as a fragment so each page's own
 * flex container controls the spacing (and keeps its own header/CTA chrome as
 * siblings). Extracted from four hand-assembled copies
 * (components/scanner/dashboard-results.tsx, app/history/page.tsx,
 * app/shared/[token]/page.tsx, app/host/[hostname]/page.tsx) that had drifted --
 * SSL grade, threat intel, and software inventory were showing on some and not
 * others. One assembly means a field added to ScanResult can't quietly go
 * missing on one surface again.
 *
 * Findings, Host and Notes are tabs at every width, Findings first. The host
 * context used to sit in a 320px rail beside the findings from lg up, which
 * made a scan with one finding as tall as its rail, and squeezed both. The
 * owner asked for the phone's tabs on the desktop too. Every panel stays
 * mounted (forceMount) and the inactive ones are hidden, so switching tabs
 * keeps an open finding, a selection or a refreshed DNS panel as it was.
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
  targetTypeScanId = refreshScanId,
  onDnsRefreshed,
  onPortRefreshed,
  subdomain,
  panelFooter,
  emptyFindings,
  canRemediate,
  compareScanId,
  onTargetTypeChanged,
}: ScanResultDetailProps) {
  const t = useTranslations("result");
  const fmt = useFormatters();
  const [tab, setTab] = useState<ResultTab>("findings");
  // The type just saved in the dialog, shown until the page loads the scan
  // again. Only a viewer with a refresh id can edit, so only they set it.
  const [savedType, setSavedType] = useState<TargetType | null>(null);
  const target = readResultTarget(result);
  const notApplicable = readNotApplicable(result);
  // The report is about an API. Once the type is changed to anything else it
  // is kept but not shown, so changing the type back brings it back.
  const shownType = savedType ?? target?.type;
  const apiQuality =
    shownType && API_TARGET_TYPES.has(shownType)
      ? readApiQuality(result)
      : null;
  const hasResponseHeaders =
    !!result.responseHeaders && Object.keys(result.responseHeaders).length > 0;
  const hasNotes = !!panelFooter;
  // A tab whose content is gone (the footer unmounted) falls back to findings.
  const shownTab: ResultTab =
    (tab === "notes" && !hasNotes) || (tab === "api" && !apiQuality)
      ? "findings"
      : tab;

  // Branch keys the scanner records in ScanResult.incomplete, mapped to
  // words a user recognises. Anything unrecognised falls through as-is
  // rather than being dropped, so a new branch still surfaces.
  const incompleteAreas = describeIncompleteAreas(result.incomplete);
  const diff = readScanDiff(result);

  const tabClass = "min-h-11 flex-1 gap-2 sm:min-h-9 sm:flex-none sm:px-4";
  // Inactive panels stay in the DOM so their state survives a switch.
  const panelClass = "mt-0 data-[state=inactive]:hidden";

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
                ? t("redirectLogin")
                : t("redirectOther")}
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {result.redirect.kind === "login"
                ? t("redirectLoginBody")
                : t("redirectOtherBody")}
            </p>
            <p className="wrap-anywhere font-mono text-[11px] text-muted-foreground">
              {result.redirect.requestedUrl} &rarr; {result.redirect.finalUrl}
            </p>
          </div>
        </div>
      )}

      {/* Above the verdict: a page with no findings reads as a clean site
          unless the reader knows the site's own checks are not in it. */}
      {result.crawlPage && (
        <InlineAlert
          tone="info"
          live="off"
          actions={
            result.crawlPage.crawlId ? (
              <Link
                href={`${ROUTES.HISTORY}?scan=${result.crawlPage.crawlId}`}
                className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-[hsl(var(--primary-text))] hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6"
              >
                {t("crawlPageOpen")}
              </Link>
            ) : undefined
          }
        >
          {t("crawlPageNotice")}
        </InlineAlert>
      )}

      {result.limited && (
        <InlineAlert
          tone="info"
          live="off"
          actions={
            <Link
              href="/docs/sharing#unverified-sites"
              className="inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-[hsl(var(--primary-text))] hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6"
            >
              {t("limitedLink")}
            </Link>
          }
        >
          {t("limitedNotice")}
        </InlineAlert>
      )}

      <ScanSummary
        result={result}
        hideHeader
        hideDuration={hideDuration}
        compareScanId={compareScanId}
        filterFindings
      />

      {/* The watch card, the badge line and the grade-change lines stay with
          the verdict, above the tabs. The host report's trend chart too. */}
      {afterSummary}

      {target && (
        <TargetTypeChip
          target={
            savedType ? { ...target, type: savedType, setByUser: true } : target
          }
          scanId={targetTypeScanId}
          url={result.url}
          onChanged={(change) => {
            setSavedType(change.type);
            onTargetTypeChanged?.(change);
          }}
        />
      )}

      {/* Its own block, not a part of the verdict: the security grade above is
          the one on badges, shares and the CI gate, and this one only says how
          well the API is built. */}
      {apiQuality && (
        <ApiQualityGrade
          report={apiQuality}
          onSeeChecks={() => setTab("api")}
        />
      )}

      <Tabs
        value={shownTab}
        onValueChange={(v) => setTab(v as ResultTab)}
        className="flex flex-col gap-4"
      >
        <TabsList
          aria-label={t("resultSections")}
          className="flex h-auto w-full sm:w-fit"
        >
          <TabsTrigger value="findings" className={tabClass}>
            {t("findingsLabel")}
            <span className="tabular-nums text-muted-foreground">
              {fmt.number(result.findings.length) ?? result.findings.length}
            </span>
          </TabsTrigger>
          {apiQuality && (
            <TabsTrigger value="api" className={tabClass}>
              {t("apiQualityHeading")}
            </TabsTrigger>
          )}
          <TabsTrigger value="host" className={tabClass}>
            {t("hostTab")}
          </TabsTrigger>
          {hasNotes && (
            <TabsTrigger value="notes" className={tabClass}>
              {t("notesTab")}
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent
          value="findings"
          forceMount
          data-skeleton-section="findings"
          data-result-part="findings"
          className={cn("flex min-w-0 flex-col gap-4", panelClass)}
        >
          {/* Stays directly above the findings list: it selects whose findings
              you are reading, so it is not a host row. Also when only the
              root page was read: the crawl stopped saving rows for pages it
              could not fetch, so a crawl whose other pages all failed has one
              page and a "not read" list worth showing. */}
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
            (result.limited ? (
              <EmptyState
                icon={AlertTriangle}
                title={t("limitedEmptyTitle")}
                description={t("limitedVerdictDetail")}
              />
            ) : incompleteAreas.length > 0 ? (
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
                title={t("emptyIncompleteTitle")}
                description={t("emptyIncompleteBody", {
                  areas: incompleteAreas.join(", "),
                  count: incompleteAreas.length,
                })}
              />
            ) : (
              /* The best news this product delivers, and it used to render at
                 size="sm" with no icon: a small green sentence in a dashed
                 box, indistinguishable at a glance from "no assets yet". Full
                 size and the same shield the verdict uses. */
              <EmptyState
                icon={ShieldCheck}
                tone="success"
                title={t("verdictCleanHeadline")}
                description={t("emptyCleanBody")}
              />
            )))
          )}

          <NotApplicableList checks={notApplicable} />
        </TabsContent>

        {apiQuality && (
          <TabsContent
            value="api"
            forceMount
            data-result-part="api-quality"
            className={cn("min-w-0 max-w-3xl", panelClass)}
          >
            <ApiQualityPanel report={apiQuality} url={result.url} />
          </TabsContent>
        )}

        {/* The host context in headed panels, two columns where there is room.
            Each row inside still collapses to one line behind its own
            disclosure, so a long list (headers, records, ports) stays one
            line until it is opened. */}
        <TabsContent
          value="host"
          forceMount
          data-result-part="host"
          className={cn(
            "grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start",
            panelClass,
          )}
        >
          <HostGroup title={t("hostGroupConnection")}>
            {hasResponseHeaders && (
              <ResponseHeaders headers={result.responseHeaders!} />
            )}

            {/* Two ways in: there is an image to show, or the viewer owns the
                scan and may capture one. The second is why this is not gated
                on 'result.screenshot' any more: a scan run without ticking the
                screenshot option rendered no panel at all, so the only route
                to a screenshot was re-running the whole scan. /shared and
                /host pass no refresh id, so they still show the panel only
                when an image exists. */}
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
          </HostGroup>

          <HostGroup title={t("hostGroupDns")}>
            <DnsRecordsPanel
              records={result.dnsRecords}
              scanId={refreshScanId}
              onRefreshed={onDnsRefreshed}
            />
            {subdomain}
          </HostGroup>

          <HostGroup title={t("hostGroupPorts")}>
            <PortScanPanel
              portScan={result.portScan}
              skipped={result.portScanSkipped}
              scanId={refreshScanId}
              onRefreshed={onPortRefreshed}
            />
            <SoftwareInventoryPanel
              softwareInventory={result.softwareInventory}
              targetType={result.target?.type}
            />
          </HostGroup>

          <HostGroup
            title={t("hostGroupOutside")}
            action={
              /* Social/OG preview lives off our engine: a link-out to a
                 third-party inspector rather than something we fetch. */
              OG_INSPECT_URL_TEMPLATE && result.url ? (
                <a
                  href={OG_INSPECT_URL_TEMPLATE.replace(
                    "{url}",
                    encodeURIComponent(result.url),
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    "-my-1 inline-flex min-h-6 w-fit items-center gap-1.5 rounded-sm py-1 text-xs text-muted-foreground transition-colors hover:text-foreground",
                    focus.ring,
                  )}
                >
                  {t("previewSocial")}
                  <ExternalLink aria-hidden className="h-3 w-3 opacity-70" />
                </a>
              ) : undefined
            }
          >
            {/* The one row that answers a question this scan did not:
                everything else is what we found, and this is where to go
                next. Every entry is a link the reader's own browser follows,
                so nothing here costs a request or stores a verdict. */}
            <ThirdPartyLookupsPanel url={result.url} />
            <ThreatIntelPanel threatIntel={result.threatIntel} />
          </HostGroup>
        </TabsContent>

        {hasNotes && (
          <TabsContent
            value="notes"
            forceMount
            data-result-part="notes"
            className={cn(
              "min-w-0 max-w-3xl divide-y divide-border overflow-clip rounded-xl border border-border bg-card",
              panelClass,
            )}
          >
            {panelFooter}
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}

export { ScanDetailSkeleton as ScanResultSkeleton } from "@/components/scanner/scan-detail-skeleton";
