"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, FileSearch, Loader2 } from "lucide-react";
import {
  AdminPanelHeader,
  EmptyState,
  StatusPill,
  TableScrollArea,
} from "@/components/admin/shared";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PaginationControl } from "@/components/ui/pagination-control";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { useConfirm } from "@/components/shared/use-confirm";
import { API } from "@/lib/config/client-constants";
import { formatDateTime } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { downloadBlob } from "@/lib/ui/download";
import { fetchAdvisories, fetchAllAdvisories, researchRequest } from "./api";
import {
  advisoriesCsv,
  advisoryStateWords,
  canDraftNow,
  rangesInWords,
} from "./format";
import { KevChip, SeverityChip } from "./parts";
import type { AdvisoryPage, AdvisoryView } from "./types";

const STATE_FILTERS: { id: string; label: string }[] = [
  { id: "", label: "Any state" },
  { id: "draft-ready", label: "Draft-ready" },
  { id: "drafted", label: "Drafted" },
  { id: "covered", label: "Covered by a built-in check" },
  { id: "unprovable", label: "Range not provable" },
  { id: "below-threshold", label: "Below high" },
  { id: "skipped", label: "Skipped" },
  { id: "failed", label: "Failed" },
];

const SELECT =
  "h-10 min-w-0 rounded-md border border-border bg-background px-2 text-base md:text-sm max-sm:h-11 sm:w-auto";

/** Advisories the sources returned, and what became of each. */
export function AdvisoriesSection({
  providerConfigured,
  reloadToken,
  onDrafted,
}: {
  providerConfigured: boolean;
  /** Bumped when a run ends, so the list shows what it found. */
  reloadToken: number;
  onDrafted: () => void | Promise<void>;
}) {
  const [state, setState] = useState("");
  const [kev, setKev] = useState(false);
  const [product, setProduct] = useState("");
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdvisoryPage | null>(null);
  // The route has no list of products, so the filter offers the ones seen so far.
  const [products, setProducts] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<"csv" | "json" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  const latest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(text.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);

  const filters = useCallback(() => {
    const params = new URLSearchParams();
    if (state) params.set("state", state);
    if (kev) params.set("kev", "true");
    if (product) params.set("product", product);
    if (query) params.set("q", query);
    return params;
  }, [state, kev, product, query]);

  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const params = filters();
      params.set("page", String(page));
      const next = await fetchAdvisories(params);
      if (request === latest.current) {
        setData(next);
        const seen = next.advisories.flatMap((a) =>
          a.product ? [a.product] : [],
        );
        setProducts((prev) => [...new Set([...prev, ...seen])].sort());
      }
    } catch (e) {
      if (request === latest.current) {
        setError(e instanceof Error ? e.message : "Couldn't load advisories");
      }
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [page, filters]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-change: the request is the point of this effect
    void load();
  }, [load, reloadToken]);

  const exportAs = async (format: "csv" | "json") => {
    setExporting(format);
    setExportError(null);
    try {
      const all = await fetchAllAdvisories(filters());
      downloadBlob(
        format === "csv"
          ? new Blob([advisoriesCsv(all)], { type: "text/csv;charset=utf-8" })
          : new Blob([JSON.stringify(all, null, 2)], {
              type: "application/json",
            }),
        `vulnradar-advisories-${new Date().toISOString().slice(0, 10)}.${format}`,
      );
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "The export failed.");
    } finally {
      setExporting(null);
    }
  };

  const draftNow = (advisory: AdvisoryView) =>
    confirm({
      title: "Draft this advisory now?",
      description: `The AI provider writes a draft check for ${advisory.id}. It counts toward today's token cap, and the draft still waits for a person to approve it.`,
      confirmLabel: "Draft now",
      onConfirm: async () => {
        await researchRequest(
          API.ADMIN_CHECK_RESEARCH_ADVISORIES,
          { method: "POST", body: { advisoryId: advisory.advisoryId } },
          "The draft was not started.",
        );
        await Promise.all([load(), onDrafted()]);
      },
    });

  const rows = data?.advisories ?? [];
  const pageSize = data?.pageSize ?? 25;
  const total = data?.total ?? 0;
  const filtered = state !== "" || kev || product !== "" || query !== "";

  return (
    <section
      data-skeleton-section="advisories"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={FileSearch}
        title="Matching advisories"
        subtitle="Advisories for the products version checks can prove, and what became of each."
        hint={
          <InfoHint label="About matching advisories" size="lg">
            An advisory is listed when it names a product a scan can read a
            version for. A built-in check that already covers it says so. One
            whose range cannot be proven from a version alone is listed and
            never drafted. Below high is listed, and drafted only when you press
            Draft now.
          </InfoHint>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <ListSearchInput
            value={text}
            onChange={setText}
            placeholder="Search id, CVE or title"
            label="Search advisories"
          />
          <select
            aria-label="Filter by state"
            value={state}
            onChange={(e) => {
              setState(e.target.value);
              setPage(1);
            }}
            className={SELECT}
          >
            {STATE_FILTERS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by product"
            value={product}
            onChange={(e) => {
              setProduct(e.target.value);
              setPage(1);
            }}
            className={SELECT}
          >
            <option value="">Any product</option>
            {[...new Set([...products, ...(product ? [product] : [])])]
              .sort()
              .map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
          </select>
          <Button
            type="button"
            variant={kev ? "default" : "outline"}
            size="sm"
            aria-pressed={kev}
            className="h-10 px-3 max-sm:h-11"
            onClick={() => {
              setKev((v) => !v);
              setPage(1);
            }}
          >
            Known exploited only
          </Button>
          {(["csv", "json"] as const).map((format) => (
            <Button
              key={format}
              type="button"
              variant="outline"
              size="sm"
              className="h-10 gap-2 px-3 max-sm:h-11"
              disabled={exporting !== null || total === 0}
              onClick={() => void exportAs(format)}
            >
              {exporting === format ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <Download aria-hidden="true" className="h-4 w-4" />
              )}
              {exporting === format
                ? "Exporting"
                : `Export ${format.toUpperCase()}`}
            </Button>
          ))}
        </div>
      </AdminPanelHeader>

      {exportError && (
        <div className="p-4 pb-0 sm:p-5 sm:pb-0">
          <InlineAlert tone="error">{exportError}</InlineAlert>
        </div>
      )}

      {error ? (
        <div className="p-4 sm:p-5">
          <InlineAlert
            tone="error"
            actions={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void load()}
              >
                Try again
              </Button>
            }
          >
            {error}
          </InlineAlert>
        </div>
      ) : loading && !data ? (
        <p
          role="status"
          className="px-5 py-10 text-center text-sm text-muted-foreground"
        >
          Loading advisories
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={FileSearch}
          title={
            filtered ? "No advisory matches these filters" : "No advisories yet"
          }
          description={
            filtered
              ? "Clear a filter to see more."
              : "Run research and the advisories it reads are listed here."
          }
        />
      ) : (
        <>
          <TableScrollArea maxHeight="60vh">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Advisory</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead>Severity</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((a) => {
                  const words = advisoryStateWords(a);
                  return (
                    <TableRow key={a.advisoryId}>
                      <TableCell className="min-w-[16rem] max-w-md align-top">
                        <p className="break-words text-sm font-medium">
                          {a.id}
                        </p>
                        <p className="break-words text-xs text-muted-foreground">
                          {a.cveIds.join(", ")}
                        </p>
                        {a.title && (
                          <p className="mt-1 line-clamp-2 break-words text-xs">
                            {a.title}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-muted-foreground">
                          {a.source.toUpperCase()}, fetched{" "}
                          {formatDateTime(a.fetchedAt)}
                        </p>
                      </TableCell>
                      <TableCell className="align-top text-sm">
                        <p className="break-words">{a.product ?? "Unknown"}</p>
                        <p className="break-words text-xs text-muted-foreground">
                          {rangesInWords(a.ranges)}
                        </p>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-wrap gap-1.5">
                          {a.severity ? (
                            <SeverityChip severity={a.severity} />
                          ) : (
                            <StatusPill tone="neutral">No severity</StatusPill>
                          )}
                          {a.kev && <KevChip />}
                        </div>
                      </TableCell>
                      <TableCell className="align-top">
                        <StatusPill
                          tone={words.tone}
                          className="whitespace-normal"
                        >
                          {words.label}
                        </StatusPill>
                      </TableCell>
                      <TableCell className="text-right align-top">
                        {canDraftNow(a) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-9 px-3"
                            disabled={!providerConfigured}
                            title={
                              providerConfigured
                                ? undefined
                                : "No AI provider is configured"
                            }
                            onClick={() => draftNow(a)}
                          >
                            Draft now
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableScrollArea>
          <div className="space-y-2 border-t border-border/50 px-4 py-3 sm:px-5">
            <p className="text-xs text-muted-foreground">
              {pluralize(total, "advisory", "advisories")}
              {filtered ? " match these filters." : "."}
            </p>
            <PaginationControl
              currentPage={page}
              totalPages={Math.max(1, Math.ceil(total / pageSize))}
              totalItems={total}
              pageSize={pageSize}
              onPageChange={setPage}
            />
          </div>
        </>
      )}
      {confirmDialog}
    </section>
  );
}
