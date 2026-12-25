"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { downloadBlob } from "@/lib/ui/download";
import { API, APP_SLUG } from "@/lib/config/client-constants";
import {
  auditExportAllParams,
  auditExportParams,
  hasActiveAuditFilters,
  type AuditFilters,
} from "@/components/admin/audit/audit-filters";

type Format = "csv" | "json";
type Scope = "filtered" | "all";

/**
 * The export control for AuditLog's `exportMenu` slot. With a filter on, the
 * first two items send the filters on screen and the last two ask for the
 * whole retained log by name, which the route requires. Not drawn at all for
 * a role without EXPORT_AUDIT_LOG: it could only answer 403.
 */
export function AuditExportMenu({
  filters,
  total,
  totalCapped,
  canExport,
  onNotify,
}: {
  filters: AuditFilters;
  total: number;
  totalCapped: boolean;
  canExport: boolean;
  onNotify: (message: string, type: "success" | "error") => void;
}) {
  const [busy, setBusy] = useState<`${Scope}-${Format}` | null>(null);
  if (!canExport) return null;

  const filtered = hasActiveAuditFilters(filters);
  const count = `${total.toLocaleString()}${totalCapped ? "+" : ""}`;

  const run = async (scope: Scope, format: Format) => {
    setBusy(`${scope}-${format}`);
    try {
      const params =
        scope === "all"
          ? auditExportAllParams(format)
          : auditExportParams(filters, format);
      const res = await fetch(`${API.ADMIN}/audit-log/export?${params}`);
      if (!res.ok) {
        // Said out loud: a refusal that did nothing and explained nothing.
        const body = await res.json().catch(() => null);
        onNotify(
          body?.error ||
            (res.status === 403
              ? "Your role cannot export the audit log."
              : "Couldn't export the audit log."),
          "error",
        );
        return;
      }
      downloadBlob(
        await res.blob(),
        `${APP_SLUG}-audit-log-${new Date().toISOString().split("T")[0]}.${format}`,
      );
    } catch {
      onNotify("Couldn't export the audit log.", "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-2 border-border/40 px-3"
          disabled={busy !== null}
          aria-label={
            filtered
              ? "Export the filtered audit log"
              : "Export the full audit log"
          }
        >
          {busy !== null ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="h-4 w-4" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">Export</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {filtered && (
          <>
            <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
              This view
            </DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => run("filtered", "csv")}>
              CSV, matching these filters ({count.toLocaleString()})
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => run("filtered", "json")}>
              JSON, matching these filters
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
          Everything
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => run("all", "csv")}>
          CSV, the whole log
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run("all", "json")}>
          JSON, the whole log
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
