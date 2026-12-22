"use client";

import { useRef, type ReactNode } from "react";

import { CopyableHeading } from "@/components/shared/copyable-heading";
import { SharesTable } from "@/components/shares/shares-table";
import { HistoryScanList } from "@/components/history/history-scan-list";
import { ResultsList } from "@/components/scanner/results-list";
import { IssueDetail } from "@/components/scanner/issue-detail";
import { CrawlPagesInfo } from "@/components/scanner/crawl-pages-info";
import { SubdomainDiscovery } from "@/components/scanner/subdomain-discovery";
import { DangerScoreTrend } from "@/components/host/danger-score-trend";
import { useScrollActiveIntoView } from "@/lib/hooks/use-scroll-active-into-view";
import { cn } from "@/lib/ui/utils";
import {
  LAB_CRAWL,
  LAB_DISCOVERY,
  LAB_FINDINGS,
  LAB_ISSUE,
  LAB_PROFILE_TABS,
  LAB_SCANS,
  LAB_SECTIONS,
  LAB_SHARES,
  LAB_TREND,
  LONG_HEADING_URL,
} from "./fixtures";

const noop = () => {};

/**
 * The profile page builds its tab strip inline and a page cannot be imported,
 * so this is the same markup with the same hook, wired to the last tab. That
 * is the case the strip exists for: the active tab starts off screen.
 */
function ProfileTabStrip() {
  const stripRef = useRef<HTMLDivElement>(null);
  const active = LAB_PROFILE_TABS[LAB_PROFILE_TABS.length - 1];
  useScrollActiveIntoView(stripRef, active);
  return (
    <div
      ref={stripRef}
      className="scroll-x-only scrollbar-hide -mx-4 px-4 border-b border-border/80 data-[fade-end=true]:[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]"
    >
      <div className="flex gap-0.5 min-w-max">
        {LAB_PROFILE_TABS.map((label) => (
          <button
            key={label}
            type="button"
            aria-current={label === active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2 px-3.5 py-3 text-sm font-medium transition-colors whitespace-nowrap border-b-2 -mb-px",
              label === active
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

const SECTION_BODY: Record<(typeof LAB_SECTIONS)[number]["id"], ReactNode> = {
  shares: (
    <SharesTable
      shares={LAB_SHARES}
      revoking={null}
      togglingPubliclyListed={null}
      onRevoke={noop}
      onOpenShareModal={noop}
      onTogglePubliclyListed={noop}
    />
  ),
  history: (
    <HistoryScanList
      scans={LAB_SCANS}
      onViewScan={noop}
      onRescan={noop}
      onAddTag={noop}
      onRemoveTag={noop}
      rescanningScanId={null}
    />
  ),
  results: <ResultsList findings={LAB_FINDINGS} onSelectIssue={noop} />,
  issue: <IssueDetail issue={LAB_ISSUE} onBack={noop} />,
  crawl: <CrawlPagesInfo crawlInfo={LAB_CRAWL} onSelectIssue={noop} />,
  subdomains: (
    <SubdomainDiscovery
      url="https://example.com"
      readOnly
      cachedResult={LAB_DISCOVERY}
    />
  ),
  tabs: <ProfileTabStrip />,
  heading: <CopyableHeading value={LONG_HEADING_URL} noun="URL" />,
  trend: <DangerScoreTrend hostname="example.com" points={LAB_TREND} />,
};

export function MobileLab() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
      <h1 className="text-xl font-semibold tracking-tight text-balance text-foreground sm:text-2xl">
        Mobile lab
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Signed-in layouts with the long values that broke them on a phone. Open
        it at 360, 390 and 640 pixels wide; the page itself should never scroll
        sideways. Subdomains and crawl pages open on a click.
      </p>
      <nav aria-label="Lab sections" className="mt-4 flex flex-wrap gap-x-4">
        {LAB_SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className="-my-1.5 block rounded-sm py-1.5 text-sm text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            {s.id}
          </a>
        ))}
      </nav>

      <div className="mt-8 flex flex-col gap-10">
        {LAB_SECTIONS.map((s) => (
          <section key={s.id} id={s.id} className="scroll-mt-20">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {s.title}
            </h2>
            <p className="mb-3 mt-1 wrap-anywhere font-mono text-xs text-muted-foreground">
              {s.source}
            </p>
            {SECTION_BODY[s.id]}
          </section>
        ))}
      </div>
    </main>
  );
}
