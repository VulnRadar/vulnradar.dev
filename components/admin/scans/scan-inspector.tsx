"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { ScanSearch, ShieldOff } from "lucide-react";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import { StatusPill } from "@/components/admin/shared";
import { useScanStatusPill } from "@/components/admin/scans/use-scan-status";
import {
  ScanInspectorHeader,
  ScanInspectorSkeleton,
} from "@/components/admin/scans/scan-inspector-skeleton";
import { SeverityBadge, toSeverity } from "@/components/scanner/severity-badge";
import type { AdminScanDetail } from "@/components/admin/types";
import { isEngineFailure, isFailureKind } from "@/lib/scanner/failure-kinds";
import { API, ROUTES } from "@/lib/config/client-constants";

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  if (seconds < 120) return `${seconds.toFixed(1)} s`;
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

/** Started to finished on the wall clock, which includes time spent queued. */
function wallTimeMs(scan: AdminScanDetail): number | null {
  if (!scan.startedAt || !scan.scannedAt) return null;
  if (scan.status === "pending" || scan.status === "running") return null;
  const ms = Date.parse(scan.scannedAt) - Date.parse(scan.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function metaNumber(
  meta: Record<string, unknown> | null,
  key: string,
): number | null {
  const value = meta?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function metaStrings(
  meta: Record<string, unknown> | null,
  key: string,
): string[] {
  const value = meta?.[key];
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : [];
}

/** result_meta can carry a whole crawl's page list; the view stops here. */
const RAW_META_CHARS = 20_000;

function rawMeta(
  meta: Record<string, unknown> | null,
  cut: (count: string) => string,
): string {
  if (!meta) return "";
  const text = JSON.stringify(meta, null, 2);
  return text.length > RAW_META_CHARS
    ? `${text.slice(0, RAW_META_CHARS)}\n${cut(RAW_META_CHARS.toLocaleString())}`
    : text;
}

function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="w-32 shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-foreground">
        {children}
      </dd>
    </div>
  );
}

function Outcome({ scan }: { scan: AdminScanDetail }) {
  const t = useTranslations("adminActivity");
  const statusPill = useScanStatusPill();
  const pill = statusPill({
    status: scan.status,
    failure_kind: scan.failureKind,
  });
  const incomplete = metaStrings(scan.resultMeta, "incomplete");
  const kind = isFailureKind(scan.failureKind) ? scan.failureKind : null;
  const wall = wallTimeMs(scan);

  return (
    <section
      aria-labelledby="scan-outcome"
      data-skeleton-section="outcome"
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2
          id="scan-outcome"
          className="text-base font-semibold tracking-tight text-foreground"
        >
          {t("scan.whatHappened")}
        </h2>
        <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
      </div>

      {scan.status === "failed" && (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-foreground leading-relaxed">
            {kind ? t(`failureExplanations.${kind}`) : t("scan.noReason")}{" "}
            <span className="text-muted-foreground">
              {isEngineFailure(scan.failureKind)
                ? t("scan.countsHealth")
                : t("scan.notHealth")}
            </span>
          </p>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">
              {t("scan.storedError")}
            </p>
            {scan.errorMessage ? (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/50 bg-muted/40 p-3 font-mono text-xs leading-relaxed text-foreground">
                {scan.errorMessage}
              </pre>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("scan.noErrorText")}
              </p>
            )}
          </div>
        </div>
      )}

      {scan.status === "completed" && (
        <p className="mt-3 text-sm text-foreground leading-relaxed">
          {t("scan.finished", {
            count: scan.findingsCount,
            hasWall: wall !== null ? "yes" : "no",
            wall: wall !== null ? formatMs(wall) : "",
            hasEngine: scan.durationMs > 0 ? "yes" : "no",
            engine: formatMs(scan.durationMs),
          })}
        </p>
      )}

      {scan.progress && (
        <p className="mt-3 text-sm text-foreground leading-relaxed">
          {t(scan.progress.total > 0 ? "scan.progress" : "scan.notStarted", {
            completed: String(scan.progress.completed),
            total: scan.progress.total,
            hasCurrent: scan.progress.currentCategory ? "yes" : "no",
            current: scan.progress.currentCategory ?? "",
          })}
        </p>
      )}

      {incomplete.length > 0 && (
        <div className="mt-3">
          <InlineAlert tone="warning" title={t("scan.incomplete")}>
            <p className="font-mono text-xs break-words">
              {incomplete.join(", ")}
            </p>
          </InlineAlert>
        </div>
      )}
    </section>
  );
}

function Findings({ scan }: { scan: AdminScanDetail }) {
  const t = useTranslations("adminActivity.scan");
  return (
    <section
      aria-labelledby="scan-findings"
      data-skeleton-section="findings"
      className="rounded-xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/50 px-4 py-3 sm:px-5">
        <h2
          id="scan-findings"
          className="text-base font-semibold tracking-tight text-foreground"
        >
          {t("findings")}
        </h2>
        <p className="text-xs text-muted-foreground tabular-nums">
          {scan.findingsTruncated
            ? t("firstOf", {
                shown: String(scan.findings.length),
                total: String(scan.findingsCount),
              })
            : t("findingCount", { count: scan.findingsCount })}
        </p>
      </div>
      {scan.findings.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">
          {scan.status === "completed"
            ? t("nothingReported")
            : t("noFindingsStored")}
        </p>
      ) : (
        <ul className="divide-y divide-border/50">
          {scan.findings.map((finding, index) => (
            <li key={`${finding.id}-${index}`} className="px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <SeverityBadge severity={toSeverity(finding.severity)} />
                <p className="min-w-0 break-words text-sm font-medium text-foreground">
                  {finding.title}
                </p>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                <span className="font-mono">{finding.id || t("noId")}</span>
                {finding.category ? `, ${finding.category}` : ""}
                {finding.cwe ? `, ${finding.cwe}` : ""}
                {finding.confidence !== null
                  ? `, ${t("confidence", { value: String(finding.confidence) })}`
                  : ""}
              </p>
              {finding.evidence && (
                <details className="mt-1.5">
                  <summary className="inline-block cursor-pointer py-1 text-xs text-primary rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                    {t("evidence")}
                  </summary>
                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/50 bg-muted/40 p-3 font-mono text-xs text-foreground">
                    {finding.evidence}
                  </pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Facts({ scan }: { scan: AdminScanDetail }) {
  const t = useTranslations("adminActivity");
  const fmt = useFormatters();
  const stamp = (iso: string) =>
    fmt.dateTime(iso, { seconds: true }) ?? t("unknownDate");
  const wall = wallTimeMs(scan);
  return (
    <section
      aria-labelledby="scan-facts"
      data-skeleton-section="facts"
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <h2
        id="scan-facts"
        className="text-base font-semibold tracking-tight text-foreground"
      >
        {t("scan.theRow")}
      </h2>
      <dl className="mt-1 divide-y divide-border/50">
        <Fact label={t("scan.target")}>
          <span className="font-mono text-xs wrap-anywhere">{scan.url}</span>
        </Fact>
        <Fact label={t("scan.owner")}>
          {scan.user.email ? (
            <a
              href={`${ROUTES.ADMIN}?tab=users&user=${scan.user.id}`}
              className="-my-1 inline-block rounded-sm py-1 text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {scan.user.name || scan.user.email}
            </a>
          ) : (
            <span className="font-mono text-xs">
              {t("userNumber", { id: String(scan.user.id) })}
            </span>
          )}
          {scan.user.email && scan.user.name && (
            <span className="block wrap-anywhere font-mono text-xs text-muted-foreground">
              {scan.user.email}
            </span>
          )}
        </Fact>
        <Fact label={t("scan.source")}>
          {t("scan.sourceValue", {
            source: scan.source,
            type: scan.scanType,
            authenticated: scan.authenticated ? "yes" : "no",
          })}
        </Fact>
        <Fact label={t("scan.started")}>
          {scan.startedAt ? stamp(scan.startedAt) : t("scan.notRecorded")}
        </Fact>
        <Fact label={t("scan.finishedAt")}>
          {scan.status === "pending" || scan.status === "running"
            ? t("scan.inFlight")
            : scan.scannedAt
              ? stamp(scan.scannedAt)
              : t("scan.notRecorded")}
        </Fact>
        <Fact label={t("scan.wallTime")}>
          {wall !== null ? formatMs(wall) : t("scan.notAvailable")}
        </Fact>
        <Fact label={t("scan.engineTime")}>
          {scan.durationMs > 0
            ? formatMs(scan.durationMs)
            : t("scan.notRecorded")}
        </Fact>
        <Fact label={t("scan.visibility")}>
          {scan.isPublic === false ? t("scan.private") : t("scan.public")}
        </Fact>
        <Fact label={t("scan.ids")}>
          <span className="block font-mono text-xs">#{scan.id}</span>
          {scan.publicId && (
            <span className="block wrap-anywhere font-mono text-xs text-muted-foreground">
              {scan.publicId}
            </span>
          )}
        </Fact>
      </dl>
    </section>
  );
}

function Meta({ scan }: { scan: AdminScanDetail }) {
  const checksRun = metaNumber(scan.resultMeta, "checksRun");
  const dangerScore = metaNumber(scan.resultMeta, "dangerScore");
  const confidence = metaNumber(scan.resultMeta, "engineConfidence");
  const t = useTranslations("adminActivity.scan");
  const raw = rawMeta(scan.resultMeta, (count) => t("rawCut", { count }));
  const none = t("notRecorded");

  return (
    <section
      aria-labelledby="scan-meta"
      data-skeleton-section="meta"
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <h2
        id="scan-meta"
        className="text-base font-semibold tracking-tight text-foreground"
      >
        {t("meta")}
      </h2>
      {scan.resultMeta === null ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("metaEmpty")}</p>
      ) : (
        <>
          <dl className="mt-1 divide-y divide-border/50">
            <Fact label={t("checksRun")}>{checksRun ?? none}</Fact>
            <Fact label={t("dangerScore")}>{dangerScore ?? none}</Fact>
            <Fact label={t("engineConfidence")}>
              {confidence !== null ? `${confidence}%` : none}
            </Fact>
          </dl>
          <details className="mt-2">
            <summary className="inline-block cursor-pointer py-1 text-xs text-primary rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              {t("rawMeta")}
            </summary>
            <pre className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/50 bg-muted/40 p-3 font-mono text-xs text-foreground">
              {raw}
            </pre>
          </details>
        </>
      )}
    </section>
  );
}

type LoadState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "missing" }
  | { kind: "failed" }
  | { kind: "ready"; scan: AdminScanDetail };

export function ScanInspector({ id }: { id: string }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const t = useTranslations("adminActivity.scan");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setState({ kind: "loading" });
      try {
        const res = await fetch(API.ADMIN_SCAN(id));
        if (cancelled) return;
        if (res.status === 403) {
          setState({ kind: "forbidden" });
          return;
        }
        if (res.status === 404) {
          setState({ kind: "missing" });
          return;
        }
        if (!res.ok) {
          setState({ kind: "failed" });
          return;
        }
        const data = (await res.json()) as { scan: AdminScanDetail };
        setState({ kind: "ready", scan: data.scan });
      } catch {
        if (!cancelled) setState({ kind: "failed" });
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  return (
    <AppPageShell padding="py-8">
      <ScanInspectorHeader />

      {state.kind === "loading" && <ScanInspectorSkeleton />}

      {state.kind === "forbidden" && (
        <EmptyState
          icon={ShieldOff}
          tone="error"
          title={t("deniedTitle")}
          description={t("deniedHelp")}
          className="py-24"
        />
      )}

      {state.kind === "missing" && (
        <EmptyState
          icon={ScanSearch}
          title={t("missingTitle")}
          description={t("missingHelp")}
          className="py-24"
        />
      )}

      {state.kind === "failed" && (
        <InlineAlert title={t("failedTitle")}>{t("failedHelp")}</InlineAlert>
      )}

      {state.kind === "ready" && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0 space-y-6">
            <Outcome scan={state.scan} />
            <Findings scan={state.scan} />
          </div>
          <div className="min-w-0 space-y-6">
            <Facts scan={state.scan} />
            <Meta scan={state.scan} />
          </div>
        </div>
      )}
    </AppPageShell>
  );
}
