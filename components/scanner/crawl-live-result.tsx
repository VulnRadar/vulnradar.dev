"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { V4CrawlProgress } from "@/lib/api/v4/public-types";
import type { Vulnerability } from "@/lib/scanner/types";
import { IssueDetail } from "./issue-detail";
import { ProgressStateIcon } from "./progress-state-icon";
import { ResultsList } from "./results-list";

interface CrawlLiveResultProps {
  /** A running crawl whose first page has finished. */
  progress: V4CrawlProgress;
  selectedIssue: Vulnerability | null;
  onSelectIssue: (issue: Vulnerability | null) => void;
}

const PAGE_STATE_KEY = {
  waiting: "clWaiting",
  scanning: "clScanning",
  unread: "clUnread",
} as const;

function pathOf(url: string): string {
  try {
    const { pathname, search } = new URL(url);
    return pathname + search;
  } catch {
    return url;
  }
}

/**
 * A crawl's first finished page, whole and usable, while the other pages are
 * still being scanned, with where every page stands.
 */
export function CrawlLiveResult({
  progress,
  selectedIssue,
  onSelectIssue,
}: CrawlLiveResultProps) {
  const t = useTranslations("scan");
  // The first page never changes, but each poll parses it again: one identity
  // keeps the list from starting over every two seconds.
  const [first] = useState(progress.firstResult);
  if (!first) return null;
  const { pages } = progress;
  const over = pages.filter(
    (p) => p.state === "done" || p.state === "unread",
  ).length;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="px-4 py-3">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("clPagesTitle")}
          </h2>
          <p role="status" className="mt-1 text-sm text-foreground">
            {over < pages.length
              ? t("clProgress", { done: over, total: pages.length })
              : t("clAllRead", { count: pages.length })}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("clNote")}</p>
        </div>
        <ul
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container has to take focus to be scrolled from the keyboard
          tabIndex={0}
          aria-label={t("clPagesTitle")}
          className="max-h-56 divide-y divide-border overflow-y-auto border-t border-border focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {pages.map((page) => (
            <li
              key={page.url}
              className="flex items-center gap-3 px-4 py-2 text-xs"
            >
              <ProgressStateIcon
                state={page.state === "unread" ? "problem" : page.state}
              />
              <span
                title={page.url}
                className="min-w-0 flex-1 wrap-anywhere font-mono text-foreground"
              >
                {pathOf(page.url)}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {page.state === "done"
                  ? t("clFindings", { count: page.findingsCount ?? 0 })
                  : t(PAGE_STATE_KEY[page.state])}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label={t("clFirstTitle")} className="min-w-0">
        {selectedIssue ? (
          <IssueDetail
            issue={selectedIssue}
            onBack={() => onSelectIssue(null)}
          />
        ) : (
          <>
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {t("clFirstTitle")}
            </h2>
            <p className="mb-3 mt-1 wrap-anywhere font-mono text-xs text-muted-foreground">
              {first.url}
            </p>
            {first.findings.length > 0 ? (
              <ResultsList
                findings={first.findings}
                onSelectIssue={onSelectIssue}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("clFirstClean")}
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
