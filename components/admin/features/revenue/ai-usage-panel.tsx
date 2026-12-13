"use client";

import { useState } from "react";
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
import { formatTimestamp } from "@/components/admin/utils";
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
  const [open, setOpen] = useState(false);

  return (
    <RevenuePanel
      section="ai-usage"
      title="AI token usage"
      hint={
        <>
          The cost side of the product, not revenue. Tokens recorded per window
          across every account, newest first, and the heaviest accounts in the
          current window. Chat, finding verification and scan summaries all
          count.
        </>
      }
      aside={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-3"
          aria-expanded={open}
          aria-label={open ? "Hide AI token usage" : "Show AI token usage"}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Hide" : "Show"}
        </Button>
      }
    >
      {!report ? (
        <EmptyState
          variant="inline"
          size="sm"
          tone="warning"
          icon={AlertTriangle}
          title="Couldn't read AI usage"
          description="The revenue numbers above are unaffected. Use Refresh to try again, and check Error Logs if it keeps failing."
        />
      ) : !open ? null : report.windows.length === 0 ? (
        <EmptyState
          variant="inline"
          size="sm"
          icon={Sparkles}
          title="No AI usage recorded yet"
          description="Nothing has been spent in the last 30 windows."
        />
      ) : (
        <AiUsageBody report={report} />
      )}
    </RevenuePanel>
  );
}

/** The per-window table and the leaderboard, side by side from lg up. */
function AiUsageBody({ report }: { report: AiUsageReport }) {
  const peak = Math.max(1, ...report.windows.map((w) => w.tokensUsed));
  return (
    <div className="grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:divide-x divide-border/40">
      <TableScrollArea maxHeight="26rem">
        <Table className="min-w-[440px]">
          <TableHeader className="bg-muted/40">
            <TableRow className="border-y border-border/50 hover:bg-transparent">
              <TableHead className={TH}>Window start</TableHead>
              <TableHead className={TH_RIGHT}>Tokens</TableHead>
              <TableHead className={TH_RIGHT}>Accounts</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.windows.map((window) => (
              <TableRow key={window.windowStart} className="border-border/40">
                <TableCell className={cn(TD, "text-foreground")}>
                  <span className="tabular-nums">
                    {formatTimestamp(window.windowStart)}
                  </span>
                  {window.windowStart === report.currentWindowStart && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      now
                    </span>
                  )}
                </TableCell>
                <TableCell className={cn(TD, "text-right")}>
                  <span className="tabular-nums font-medium">
                    {window.tokensUsed.toLocaleString("en-US")}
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
                  {window.users.toLocaleString("en-US")}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableScrollArea>
      <div className="p-4 sm:p-5">
        <p className="text-xs font-medium text-muted-foreground mb-2">
          Heaviest this window
        </p>
        {report.topUsers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nobody has spent anything in the current window yet.
          </p>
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
                  {user.tokensUsed.toLocaleString("en-US")}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
