"use client";

import Link from "next/link";
import { X, ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PaginationControl } from "@/components/ui/pagination-control";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { type Member, type MemberScan } from "./teams-types";

interface TeamMemberScansProps {
  member: Member;
  scans: MemberScan[];
  loading: boolean;
  /** Set when the member-scans request failed. Kept separate from an empty
   *  list so "we could not load these" never renders as "no scans found". */
  loadError?: string | null;
  page: number;
  pageSize: number;
  totalPages: number;
  paginatedScans: MemberScan[];
  onClose: () => void;
  onPageChange: (p: number) => void;
  onPageSizeChange: (s: number) => void;
}

// /history opens either id, but the public one is what it keeps in the address
// bar, so links carry it when they can.
const scanParam = (scan: MemberScan): string | number =>
  scan.public_id ?? scan.id;

/** One scan row's box, shared by the row and its skeleton. */
const ROW = "flex min-h-[60px] items-center gap-3 px-4 py-2.5";

function ScansSkeleton() {
  const t = useTranslations("teams");
  return (
    <SkeletonRegion label={t("memberScansLoading")}>
      <div className="divide-y divide-border/50">
        {["55%", "40%", "62%"].map((w, i) => (
          <div key={i} className={ROW}>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <SkeletonBlock width={w} height={20} />
              <SkeletonBlock width="30%" height={16} />
            </div>
            <SkeletonBlock width={72} height={32} />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

export function TeamMemberScans({
  member,
  scans,
  loading,
  loadError = null,
  page,
  pageSize,
  totalPages,
  paginatedScans,
  onClose,
  onPageChange,
  onPageSizeChange,
}: TeamMemberScansProps) {
  const t = useTranslations("teams");
  const fmt = useFormatters();
  const now = useNow();
  const label = member.name || member.email;
  // The nested tone: this panel is a drill-down opened from a row of the
  // members panel above it, so it reads as subordinate rather than as a peer.
  return (
    <section
      data-skeleton-section="member-scans"
      className="overflow-hidden rounded-xl border border-border/50 bg-card/50"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border/50 px-4 py-3.5">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold tracking-tight text-foreground">
            {t("memberScansHeading", { name: label })}
          </h2>
          {/* While loading the count is not known yet, so it is not stated. */}
          {!loading && !loadError && (
            <p className="text-xs text-muted-foreground">
              {t("memberScansTotal", { count: scans.length })}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-11 w-11 sm:h-8 sm:w-8 p-0 shrink-0"
          onClick={onClose}
          aria-label={t("memberScansClose")}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {loading ? (
        <ScansSkeleton />
      ) : loadError ? (
        <div className="py-12 text-center px-5" role="alert">
          <p className="text-sm text-destructive">{loadError}</p>
        </div>
      ) : scans.length === 0 ? (
        <div className="py-12 text-center px-5">
          <p className="text-sm text-muted-foreground">
            {t("memberScansEmpty", { name: label })}
          </p>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border/50">
            {paginatedScans.map((scan) => (
              <li key={scan.id} className={ROW}>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-sm font-semibold text-foreground">
                    {scan.url}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("memberScanMeta", {
                      time: fmt.relativeTime(scan.scanned_at, now) ?? "",
                      count: scan.findings_count,
                    })}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-11 gap-1.5 shrink-0 sm:h-8"
                  asChild
                >
                  {/* /history selects a scan from ?scan=, by the public id it
                      keeps in its address bar. */}
                  <Link href={`/history?scan=${scanParam(scan)}`}>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("view")}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
          <div className="border-t border-border/50 p-4">
            <PaginationControl
              currentPage={page}
              totalPages={totalPages}
              onPageChange={onPageChange}
              pageSize={pageSize}
              onPageSizeChange={(s) => {
                onPageSizeChange(s);
                onPageChange(1);
              }}
              totalItems={scans.length}
            />
          </div>
        </>
      )}
    </section>
  );
}
