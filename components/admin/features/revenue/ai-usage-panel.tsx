"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { AdminLink, TableScrollArea } from "@/components/admin/shared";
import { createFormatters } from "@/lib/i18n/format";
import { cn } from "@/lib/ui/utils";
import { ROUTES } from "@/lib/config/client-constants";
import type { AiUsageReport } from "@/lib/admin/ai-usage-report";
import { RevenuePanel } from "./revenue-parts";

const TH = "px-4 h-10 text-[11px] font-semibold uppercase tracking-wider";
const TH_RIGHT = `${TH} text-right`;
const TD = "px-4 py-3";

/**
 * The cost side of the page: tokens spent per window and who spends the most.
 * Collapsed until asked for, because it answers a different question from the
 * revenue above it, and it keeps its own failure state: a failed usage read
 * says so here and leaves the revenue standing.
 */
export function AiUsagePanel({ report }: { report: AiUsageReport | null }) {
  const t = useTranslations("adminContent.revenue");
  const [open, setOpen] = useState(false);

  return (
    <RevenuePanel
      section="ai-usage"
      title={t("ai.title")}
      hint={t("ai.hint")}
      aside={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-3"
          aria-expanded={open}
          aria-label={open ? t("ai.hideLabel") : t("ai.showLabel")}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t("ai.hide") : t("ai.show")}
        </Button>
      }
    >
      {!report ? (
        <EmptyState
          variant="inline"
          size="sm"
          tone="warning"
          icon={AlertTriangle}
          title={t("ai.readFailed")}
          description={t("ai.readFailedBody")}
        />
      ) : !open ? null : report.windows.length === 0 ? (
        <EmptyState
          variant="inline"
          size="sm"
          icon={Sparkles}
          title={t("ai.none")}
          description={t("ai.noneBody")}
        />
      ) : (
        <AiUsageBody report={report} />
      )}
    </RevenuePanel>
  );
}

/** The per-window table and the leaderboard, side by side from lg up. */
function AiUsageBody({ report }: { report: AiUsageReport }) {
  const t = useTranslations("adminContent.revenue");
  const locale = useLocale();
  const fmt = createFormatters(locale);
  const peak = Math.max(1, ...report.windows.map((w) => w.tokensUsed));
  return (
    <div className="grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:divide-x divide-border/40">
      <TableScrollArea maxHeight="26rem">
        <Table className="min-w-[440px]">
          <TableHeader className="bg-muted/40">
            <TableRow className="border-y border-border/50 hover:bg-transparent">
              <TableHead className={TH}>{t("ai.windowStart")}</TableHead>
              <TableHead className={TH_RIGHT}>{t("ai.tokens")}</TableHead>
              <TableHead className={TH_RIGHT}>{t("ai.accounts")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.windows.map((window) => (
              <TableRow key={window.windowStart} className="border-border/40">
                <TableCell className={cn(TD, "text-foreground")}>
                  <span className="tabular-nums">
                    {fmt.dateTime(window.windowStart) ?? t("unknownDate")}
                  </span>
                  {window.windowStart === report.currentWindowStart && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      {t("ai.now")}
                    </span>
                  )}
                </TableCell>
                <TableCell className={cn(TD, "text-right")}>
                  <span className="tabular-nums font-medium">
                    {fmt.number(window.tokensUsed)}
                  </span>
                  <div
                    aria-hidden="true"
                    className="ml-auto mt-1 h-1 rounded-full bg-primary/60"
                    style={{
                      width: `${Math.max(2, Math.round((window.tokensUsed / peak) * 100))}%`,
                      maxWidth: "100%",
                    }}
                  />
                </TableCell>
                <TableCell
                  className={cn(
                    TD,
                    "text-right tabular-nums text-muted-foreground",
                  )}
                >
                  {fmt.number(window.users)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableScrollArea>
      <div className="p-4 sm:p-5">
        <p className="text-xs font-medium text-muted-foreground mb-2">
          {t("ai.heaviest")}
        </p>
        {report.topUsers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("ai.nobody")}</p>
        ) : (
          <ol className="divide-y divide-border/40">
            {report.topUsers.map((user, index) => (
              <li key={user.id} className="flex items-center gap-3 py-2">
                <span className="w-5 shrink-0 text-xs tabular-nums text-muted-foreground">
                  {index + 1}
                </span>
                <AdminLink
                  href={`${ROUTES.ADMIN}?tab=users&user=${user.id}`}
                  className="min-w-0 flex-1 truncate rounded-sm py-1 text-sm text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {user.name || user.email}
                </AdminLink>
                <span className="shrink-0 text-sm font-medium tabular-nums">
                  {fmt.number(user.tokensUsed)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
