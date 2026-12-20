"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Award, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inlineLinkClass } from "@/components/shared/inline-link";
import { API, ROUTES } from "@/lib/config/client-constants";
import { formatDate } from "@/lib/ui/format-date";
import { cn } from "@/lib/ui/utils";
import type { ScanResult } from "@/lib/scanner/types";
import type { SiteGrade } from "@/lib/scanner/site-grade";
import { readScanDiff } from "./scan-diff";
import { requestShareModal } from "./share-request";
import { WatchSiteCard, hostOf } from "./watch-site-card";

const GOOD_GRADES: readonly SiteGrade[] = ["A+", "A", "B"];

/** A grade worth showing off, on a scan that covered the whole site. */
export function offersBadge(result: ScanResult): boolean {
  return (
    result.siteGrade !== undefined &&
    GOOD_GRADES.includes(result.siteGrade) &&
    (result.incomplete ?? []).length === 0 &&
    result.scanners === undefined &&
    !result.authenticated
  );
}

/**
 * Where this result's score sits among the other sites scanned here, or null:
 * not available (too few sites, or a partial scan) and failed reads are the
 * same, because there is nothing to say either way.
 */
function useBenchmarkPercent(scanId: string | number | null): number | null {
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(() => {
    if (scanId === null || scanId === undefined) return;
    let cancelled = false;
    fetch(API.HISTORY_BENCHMARK(scanId))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { available?: boolean; betterThan?: unknown } | null) => {
        if (
          !cancelled &&
          data?.available === true &&
          typeof data.betterThan === "number"
        ) {
          setPercent(data.betterThan);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [scanId]);
  return percent;
}

/**
 * The two lines under the grade: how the site compares with the others, and how
 * its grade moved since the previous scan. Only the owner's and their team's
 * surfaces render this; the public and shared pages never mount it.
 */
export function ResultProgressLines({
  result,
  scanId,
  className,
}: {
  result: ScanResult;
  scanId: string | number | null;
  className?: string;
}) {
  const t = useTranslations("result");
  const percent = useBenchmarkPercent(scanId);
  const { siteGrade, previousGrade } = result;
  const previousAt = readScanDiff(result)?.previousScannedAt;
  const since = previousAt ? formatDate(previousAt) : t("sincePreviousScan");

  if (percent === null && !(previousGrade && siteGrade)) return null;
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      {percent !== null && (
        <p className="text-sm text-muted-foreground">
          {t("benchmarkLine", { percent })}
        </p>
      )}
      {previousGrade && siteGrade && (
        <p className="text-sm text-muted-foreground">
          {previousGrade === siteGrade
            ? t("gradeUnchanged", { grade: siteGrade, since })
            : t("gradeChanged", { from: previousGrade, to: siteGrade, since })}
        </p>
      )}
    </div>
  );
}

/**
 * What to do with a finished scan: the progress lines, an offer to watch the
 * site, and for a good grade the badge and the share modal. Rendered under the
 * verdict on the dashboard, for the signed-in owner of a saved result.
 */
export function ResultNextSteps({
  result,
  scanId,
}: {
  result: ScanResult;
  scanId: string | null;
}) {
  const t = useTranslations("result");
  if (scanId === null) return null;
  const host = hostOf(result.url);
  return (
    <>
      <ResultProgressLines result={result} scanId={scanId} />
      {!result.authenticated && (
        <WatchSiteCard key={result.url} url={result.url} />
      )}
      {offersBadge(result) && result.siteGrade && (
        // A brand-tinted callout, not a line of muted text: the owner found the
        // two links easy to miss, and they are the reason this row exists.
        <div className="flex flex-col gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Award
              className="h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            {t("goodGradeLine", { grade: result.siteGrade })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" className="h-11 gap-1.5 sm:h-8">
              <a
                href={`${ROUTES.BADGE}${host ? `?host=${encodeURIComponent(host)}` : ""}`}
              >
                {t("goodGradeBadge")}
              </a>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 gap-1.5 sm:h-8"
              onClick={() => requestShareModal(scanId)}
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              {t("goodGradeShare")}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
