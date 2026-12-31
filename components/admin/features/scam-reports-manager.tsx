"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { Flag, RefreshCw, ShieldCheck } from "lucide-react";
import {
  AdminPanelHeader,
  EmptyState,
  RowListSkeleton,
  SkeletonRegion,
  StatusPill,
  Toast,
  listViewState,
} from "@/components/admin/shared";
import type { ToastState } from "@/components/admin/types";
import { LinkChain, ScamVerdict } from "@/components/scanner/scam-verdict";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { useConfirm } from "@/components/shared/use-confirm";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PaginationControl } from "@/components/ui/pagination-control";
import { Textarea } from "@/components/ui/textarea";
import { API } from "@/lib/config/client-constants";
import { useFormatters } from "@/lib/i18n/hooks";
import type { LinkCheck } from "@/lib/scanner/scam/check";
import type { DecisionTarget } from "@/lib/scanner/scam/decision-target";
import { MAX_REPORT_NOTE } from "@/lib/scanner/scam/report-shared";
import type {
  Page,
  Refusal,
  ReportAction,
  ScamDecisionRow,
  ScamReportRow,
} from "@/lib/scanner/scam/reports";
import { CLEARED_DAYS } from "@/lib/scanner/scam/verdict";
import { cn } from "@/lib/ui/utils";

const REFUSALS: Record<Refusal, true> = {
  gone: true,
  alreadyDecided: true,
  justDecided: true,
  ownSite: true,
  notOnePage: true,
};

/** The check stopped following it, by the rule in judge(). */
function hasRunOut({ verdict, decidedAt }: ScamDecisionRow): boolean {
  return (
    verdict === "clear" &&
    Date.now() - Date.parse(decidedAt) >= CLEARED_DAYS * 86_400_000
  );
}

function isRefusal(value: unknown): value is Refusal {
  return typeof value === "string" && value in REFUSALS;
}

function usePagedRows<T>(view: "reports" | "decisions", query = "") {
  const [asked, setAsked] = useState({ query, page: 1 });
  // A new search starts at its first page.
  const page = asked.query === query ? asked.page : 1;
  const [data, setData] = useState<(Page<T> & { limit: number }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // A slower answer to an older request must not replace a newer one.
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++latest.current;
    setLoading(true);
    const params = new URLSearchParams({ view, page: String(page) });
    if (query) params.set("q", query);
    const found = await fetch(`${API.ADMIN_SCAM_REPORTS}?${params}`)
      .then(async (res) =>
        res.ok ? ((await res.json()) as Page<T> & { limit: number }) : null,
      )
      .catch(() => null);
    if (mine !== latest.current) return;
    setLoading(false);
    setFailed(found === null);
    if (found === null) return;
    // The last row of the last page was just decided.
    if (found.rows.length === 0 && page > 1) {
      setAsked({ query, page: page - 1 });
      return;
    }
    setData(found);
  }, [view, query, page]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch on mount and on a page or search change
    void reload();
  }, [reload]);

  return {
    rows: data?.rows ?? [],
    total: data?.total ?? 0,
    totalPages: data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1,
    page,
    setPage: (next: number) => setAsked({ query, page: next }),
    loading,
    failed,
    reload,
  };
}

function RefreshButton({
  loading,
  onClick,
}: {
  loading: boolean;
  onClick: () => void;
}) {
  const t = useTranslations("adminShell.common");
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-9 shrink-0 gap-2 border-border/40 px-3"
      onClick={onClick}
      disabled={loading}
      aria-label={t("refresh")}
    >
      <RefreshCw
        aria-hidden="true"
        className={cn("h-4 w-4", loading && "animate-spin")}
      />
      <span className="hidden sm:inline">{t("refresh")}</span>
    </Button>
  );
}

/** One of the two lists: loading, failed, empty, or its rows and pager. */
function ListBody<T extends { id: number }>({
  list,
  empty,
  children,
}: {
  list: ReturnType<typeof usePagedRows<T>>;
  empty: { title: string; description: string };
  children: (row: T) => ReactNode;
}) {
  const t = useTranslations("adminContent.scamReports");
  const state = listViewState({
    loading: list.loading,
    error: list.failed ? "failed" : null,
    count: list.rows.length,
  });
  if (state === "loading") {
    return (
      <SkeletonRegion label={t("loading")}>
        <RowListSkeleton rows={3} />
      </SkeletonRegion>
    );
  }
  if (state === "error") {
    return (
      <EmptyState
        icon={Flag}
        tone="error"
        title={t("loadFailed")}
        description={t("loadFailedBody")}
      />
    );
  }
  if (state === "empty") return <EmptyState icon={Flag} {...empty} />;
  return (
    <>
      <ul className="divide-y divide-border/50">
        {list.rows.map((row) => (
          <li key={row.id} className="px-4 py-4 sm:px-5">
            {children(row)}
          </li>
        ))}
      </ul>
      {list.totalPages > 1 && (
        <div className="border-t border-border/40 px-4 py-3">
          <PaginationControl
            currentPage={list.page}
            totalPages={list.totalPages}
            onPageChange={list.setPage}
            totalItems={list.total}
          />
        </div>
      )}
    </>
  );
}

/** What the link check says today about a reported link, under a row of
 *  buttons that starts with the one that asks. */
function CheckNow({ id, children }: { id: number; children: ReactNode }) {
  const t = useTranslations("adminContent.scamReports");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<LinkCheck | null>(null);

  async function run() {
    setBusy(true);
    setFailed(false);
    setResult(null);
    const found = await fetch(API.ADMIN_SCAM_REPORTS_CHECK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    })
      .then(async (res) => (res.ok ? ((await res.json()) as LinkCheck) : null))
      .catch(() => null);
    setBusy(false);
    setResult(found);
    setFailed(found === null);
  }

  return (
    <>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className="h-11 sm:h-8"
          onClick={run}
          disabled={busy}
        >
          {busy ? t("checking") : t("check")}
        </Button>
        {children}
      </div>
      {failed && (
        <InlineAlert tone="error" className="mt-3">
          {t("checkFailed")}
        </InlineAlert>
      )}
      {result && (
        <div className="mt-3">
          <ScamVerdict check={result} live="assertive">
            <LinkChain check={result} />
          </ScamVerdict>
        </div>
      )}
    </>
  );
}

/** What people reported, and what staff decided about it. */
export function ScamReportsManager() {
  const t = useTranslations("adminContent.scamReports");
  const tReport = useTranslations("scamCheck.report");
  const fmt = useFormatters();
  const { confirm, confirmDialog } = useConfirm();
  const [toast, setToast] = useState<ToastState | null>(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const reports = usePagedRows<ScamReportRow>("reports");
  const decisions = usePagedRows<ScamDecisionRow>("decisions", query);

  // Debounced, the 300ms the other admin lists use.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const covers = (target: DecisionTarget) =>
    t(target.scope === "site" ? "coversSite" : "coversLink", {
      target: target.target,
    });

  /** Throws the reason when it did not go through, which keeps the dialog
   *  open. The lists are read again either way: a refusal means they moved. */
  async function send(
    body: { action: ReportAction | "withdraw"; id: number; reason?: string },
    done: string,
  ) {
    const res = await fetch(API.ADMIN_SCAM_REPORTS, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    void reports.reload();
    void decisions.reload();
    if (res?.ok) {
      setToast({ message: done, type: "success" });
      return;
    }
    const refusal = (
      (await res?.json().catch(() => null)) as { refusal?: unknown } | null
    )?.refusal;
    throw new Error(
      isRefusal(refusal) ? t(`refusal.${refusal}`) : t("actionFailed"),
    );
  }

  function askAbout(report: ScamReportRow, action: ReportAction) {
    let reason = "";
    const target =
      typeof report.target === "string" ? report.link : report.target.target;
    confirm({
      title: t(`${action}.title`),
      description: t(`${action}.description`, { target, days: CLEARED_DAYS }),
      confirmLabel: t(`${action}.button`),
      danger: action === "confirm",
      children:
        action === "dismiss" ? undefined : (
          <div className="space-y-1.5">
            <Label htmlFor="scam-decision-reason">{t("reasonLabel")}</Label>
            <Textarea
              id="scam-decision-reason"
              maxLength={MAX_REPORT_NOTE}
              rows={2}
              onChange={(e) => {
                reason = e.target.value;
              }}
            />
          </div>
        ),
      onConfirm: () =>
        send(
          { action, id: report.id, ...(reason.trim() ? { reason } : {}) },
          t(`${action}.done`),
        ),
    });
  }

  return (
    <div className="space-y-4">
      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}

      <section
        data-skeleton-section="reports"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <AdminPanelHeader
          icon={Flag}
          title={t("reportsTitle")}
          subtitle={t("reportsSubtitle")}
          actions={
            <RefreshButton loading={reports.loading} onClick={reports.reload} />
          }
        />
        <ListBody
          list={reports}
          empty={{ title: t("noReports"), description: t("noReportsBody") }}
        >
          {(report) => (
            <>
              {/* Text on purpose: a link here would be one click into the
                  very page that was reported. */}
              <p className="font-mono text-xs wrap-anywhere text-foreground">
                {report.link}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                <StatusPill tone={report.kind === "scam" ? "crit" : "info"}>
                  {t(`kind.${report.kind}`)}
                </StatusPill>
                {report.fromOwner && (
                  <StatusPill tone="warn">{t("fromOwner")}</StatusPill>
                )}
                {report.type && <span>{tReport(`types.${report.type}`)}</span>}
                <span>{t("count", { count: report.count })}</span>
                <span>
                  {t("sent", { date: fmt.date(report.createdAt) ?? "" })}
                </span>
              </div>
              {report.note && (
                <p className="mt-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground">
                  {report.note}
                </p>
              )}
              <p className="mt-2 text-xs wrap-anywhere text-muted-foreground">
                {typeof report.target === "string"
                  ? t(`refusal.${report.target}`)
                  : covers(report.target)}
              </p>
              <CheckNow id={report.id}>
                {typeof report.target !== "string" && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-11 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive sm:h-8"
                      onClick={() => askAbout(report, "confirm")}
                    >
                      {t("confirm.button")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-11 sm:h-8"
                      onClick={() => askAbout(report, "clear")}
                    >
                      {t("clear.button")}
                    </Button>
                  </>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="h-11 sm:h-8"
                  onClick={() => askAbout(report, "dismiss")}
                >
                  {t("dismiss.button")}
                </Button>
              </CheckNow>
            </>
          )}
        </ListBody>
      </section>

      <section
        data-skeleton-section="decisions"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <AdminPanelHeader
          icon={ShieldCheck}
          title={t("decisionsTitle")}
          subtitle={t("decisionsSubtitle", { days: CLEARED_DAYS })}
          actions={
            <RefreshButton
              loading={decisions.loading}
              onClick={decisions.reload}
            />
          }
        >
          <ListSearchInput
            value={search}
            onChange={setSearch}
            placeholder={t("search")}
            label={t("search")}
          />
        </AdminPanelHeader>
        <ListBody
          list={decisions}
          empty={{
            title: query ? t("noMatch") : t("noDecisions"),
            description: query
              ? t("noMatchBody", { query })
              : t("noDecisionsBody"),
          }}
        >
          {(decision) => {
            const ranOut = hasRunOut(decision);
            return (
              <>
                <p className="text-sm wrap-anywhere text-foreground">
                  {covers(decision)}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                  <StatusPill
                    tone={
                      decision.verdict === "scam"
                        ? "crit"
                        : ranOut
                          ? "neutral"
                          : "ok"
                    }
                  >
                    {ranOut ? t("ranOut") : t(`verdict.${decision.verdict}`)}
                  </StatusPill>
                  <span>
                    {t("decided", {
                      date: fmt.date(decision.decidedAt) ?? "",
                      name: decision.decidedBy ?? t("formerStaff"),
                    })}
                  </span>
                </div>
                {decision.reason && (
                  <p className="mt-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground">
                    {decision.reason}
                  </p>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3 h-11 sm:h-8"
                  onClick={() =>
                    confirm({
                      title: t("withdraw.title"),
                      description: t("withdraw.description", {
                        target: decision.target,
                      }),
                      confirmLabel: t("withdraw.button"),
                      danger: true,
                      onConfirm: () =>
                        send(
                          { action: "withdraw", id: decision.id },
                          t("withdraw.done"),
                        ),
                    })
                  }
                >
                  {t("withdraw.button")}
                </Button>
              </>
            );
          }}
        </ListBody>
      </section>
      {confirmDialog}
    </div>
  );
}
