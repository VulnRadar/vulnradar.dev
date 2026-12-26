"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Server } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ClosedPort, PortScanResult } from "@/lib/scanner/port-scan";
import { API } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { CONFIG_PORT_SCAN_CACHE_TTL_MS } from "@/lib/config/config-values";
import { PREMIUM_FEATURES } from "@/components/modals/premium-upgrade-modal";
import {
  PanelActionBar,
  PanelNotRunRow,
  PanelRefreshError,
  usePanelRefresh,
} from "./panel-refresh";

/**
 * The sweep cache TTL itself, imported rather than restated: a refresh within
 * that window returns the cached sweep, so "Available to refresh in Xm" tells
 * the user when a genuinely fresh sweep is next available. lib/scanner/
 * port-scan.ts reads the same constant; a second copy here was one number in
 * two places with a comment asking someone to notice.
 */
const REFRESH_COOLDOWN_MS = CONFIG_PORT_SCAN_CACHE_TTL_MS;

interface PortScanPanelProps {
  portScan?: PortScanResult | null;
  /** The scan was asked for a sweep and could not run it. */
  skipped?: boolean;
  /**
   * Owner-only: the scan id whose sweep this panel can re-run. When set (and
   * not the shared/read-only view), a small refresh control re-runs the
   * ownership-gated port sweep for this scan and updates the panel in place.
   * Omitted on the shared page, so anonymous viewers get no control.
   */
  scanId?: string | number | null;
  /** Called with the fresh sweep after a successful refresh so the parent can
   *  update its copy of the result in place. */
  onRefreshed?: (portScan: PortScanResult) => void;
}

/**
 * What a screen reader hears about a sweep: that it is running, and when it has
 * finished, in a live region that is always mounted (a region inserted with its
 * first text is not reliably announced) and sits outside the panel, which
 * changes shape when the result lands.
 */
export function PortScanStatus({
  busy,
  message,
}: {
  busy: boolean;
  message: string;
}) {
  const t = useTranslations("result");
  return (
    <div aria-live="polite" aria-busy={busy} className="sr-only">
      <p role="status">{busy ? t("portsRunning") : message}</p>
    </div>
  );
}

/**
 * "Open ports" panel: the result of the opt-in, ownership-gated curated port
 * sweep (lib/scanner/port-scan.ts). Collapsible, monospace, with each open
 * port's number, service, and any banner. Mirrors DnsRecordsPanel's styling
 * and the response-headers panel's "render nothing when absent" behavior --
 * but when the sweep DID run and found nothing open, it still renders a short
 * definitive "no open ports" line, since that is itself a useful result.
 *
 * The checked-but-closed ports are shown in a collapsed section beneath the
 * open ones, the same way SubdomainDiscovery lists unreachable hosts, so a
 * closed port reads as "checked, nothing there" without flooding the findings
 * list with an info entry per closed port.
 */
export function PortScanPanel({
  portScan,
  skipped,
  scanId,
  onRefreshed,
}: PortScanPanelProps) {
  const t = useTranslations("result");
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const [finished, setFinished] = useState("");
  // Where focus goes when a sweep started from the "Run port sweep" row ends:
  // that row is replaced by the panel, and its button goes with it.
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusPanel = useRef(false);
  // Owner gate, plan gate, in-flight state and the keep-stale-on-failure rule
  // all come from the shared hook; see components/scanner/panel-refresh.tsx.
  const refresh = usePanelRefresh<PortScanResult>({
    scanId,
    endpoint: API.SCAN_REFRESH_PORTS,
    responseKey: "portScan",
    feature: PREMIUM_FEATURES.port_refetch,
    failureMessage: t("portsFailed"),
    onRefreshed: (fresh) => {
      if (!portScan) focusPanel.current = true;
      setFinished(
        t("portsFinished", {
          open: fresh.open.length,
          checked: fresh.portsScanned,
        }),
      );
      onRefreshed?.(fresh);
    },
  });

  useEffect(() => {
    if (focusPanel.current && portScan) {
      focusPanel.current = false;
      toggleRef.current?.focus();
    }
  }, [portScan]);

  // Absent field: the port sweep is opt-in at scan time (lib/scanner/
  // execute-scan.ts only runs it when the portScan flag is set), so a scan
  // run without ticking the option carries nothing here.
  //
  // Returning null in that case took the refresh control down with the panel,
  // which is the one case it was built for: POST /api/internal/history/[id]/ports
  // resolves the host, runs the sweep and merges it into result_meta whether
  // or not one was there before, so the endpoint works perfectly well from
  // cold. The control could only ever refresh data that already existed, and
  // the user's only recourse was re-running the whole scan, spending a daily
  // quota slot and leaving a second history row for the same host. Offer the
  // sweep instead, but only on the owner's own surfaces: /shared and /host
  // pass no scanId, and there it is still correct to render nothing.
  if (!portScan) {
    if (!refresh.offered) return null;
    return (
      <>
        {refresh.modal}
        <PortScanStatus busy={refresh.refreshing} message={finished} />
        <PanelNotRunRow
          icon={Server}
          title={t("portsTitle")}
          status={t(skipped ? "portsDidNotRun" : "portsNotScanned")}
          actionLabel={t("portsRunAction")}
          proLabel="Pro"
          note={t(skipped ? "portsSkippedNote" : "portsNote")}
          state={refresh}
        />
      </>
    );
  }

  const openCount = portScan.open.length;
  const closed = portScan.closed ?? [];

  return (
    <>
      {refresh.modal}
      <PortScanStatus busy={refresh.refreshing} message={finished} />
      <div className="overflow-hidden">
        <button
          ref={toggleRef}
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          aria-controls={panelId}
          className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Server
            aria-hidden
            className="h-4 w-4 shrink-0 text-muted-foreground"
          />
          <span className="flex-1 text-sm font-medium text-foreground">
            {t("portsTitle")}
          </span>
          <span className="hidden flex-wrap items-center gap-1 @xl:flex">
            {portScan.open.slice(0, 8).map((p) => (
              <span
                key={p.port}
                className="rounded-md border border-primary/20 bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] text-primary"
              >
                {p.port}
              </span>
            ))}
            {openCount > 8 && (
              <span className="font-mono text-[11px] text-muted-foreground">
                +{openCount - 8}
              </span>
            )}
          </span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {t("portsOpenCount", {
              open: openCount,
              checked: portScan.portsScanned,
            })}
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-180",
            )}
          />
        </button>

        {expanded && (
          <div id={panelId} className="border-t border-border">
            {/* Host + open count on the left, freshness and the owner refresh
                on the right. The freshness line is NOT gated on ownership:
                /shared and /host still need to know how old this sweep is. */}
            <PanelActionBar
              state={refresh}
              capturedAt={portScan.scannedAt}
              cooldownMs={REFRESH_COOLDOWN_MS}
              refreshTitle={t("portsRefreshTitle")}
            >
              {/* min-w-0 + truncate: a hostname is one unbreakable token, so
                  without them a long host pushed the open count and the
                  Refresh button out of the card, which is overflow-hidden.
                  Matches the same bar in
                  components/scanner/dns-records-panel.tsx. */}
              <span className="min-w-0 truncate font-mono text-[11px] font-semibold uppercase tracking-wide text-primary">
                {portScan.host}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {t("portsOpenHeader", { open: openCount })}
              </span>
            </PanelActionBar>

            {/* Under the bar, above the ports: a failed refresh explains itself
                without disturbing the sweep already on screen. */}
            <PanelRefreshError error={refresh.error} />

            {openCount === 0 && closed.length === 0 ? (
              <p className="px-4 py-3 text-xs text-muted-foreground">
                {t("portsNoneOpen", {
                  checked: portScan.portsScanned,
                  host: portScan.host,
                })}
              </p>
            ) : (
              <>
                {openCount > 0 && (
                  // Long banners scroll horizontally inside this container so
                  // the page body never does.
                  <div className="max-h-96 overflow-auto">
                    <div className="divide-y divide-border/50">
                      {portScan.open.map((p) => (
                        <div key={p.port} className="px-4 py-1.5">
                          <div className="flex items-center gap-2">
                            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-foreground">
                              {p.port}
                            </span>
                            <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                              {p.service}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-[hsl(var(--severity-medium))]">
                              {t("portOpen")}
                            </span>
                          </div>
                          {p.banner && (
                            <div className="mt-1 overflow-x-auto">
                              <code className="whitespace-pre font-mono text-[11px] text-muted-foreground">
                                {p.banner}
                              </code>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {closed.length > 0 && <ClosedSection ports={closed} />}
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * Collapsed "N closed" section, mirroring SubdomainDiscovery's
 * UnreachableSection: a chevron toggle over a monospace list of the ports the
 * sweep probed and found closed/filtered.
 */
function ClosedSection({ ports }: { ports: ClosedPort[] }) {
  const t = useTranslations("result");
  const [show, setShow] = useState(false);

  return (
    <div className="border-t border-border px-4 py-3">
      <button
        type="button"
        onClick={() => setShow(!show)}
        // a11y (SC 4.1.2): the open-ports disclosure at the top of this file
        // already reports its state; this one did not, so the chevron was the
        // only signal that anything was collapsed.
        aria-expanded={show}
        // The visible control is 10px type beside a 12px chevron with no
        // padding, so the tappable box was about 12px tall against the 24px
        // floor in SC 2.5.8 - and its own sibling disclosure higher up this
        // file already uses px-4 py-3. py-1.5 plus an after: hit area widens
        // the target without moving the text, the same trick
        // components/scanner/inline-auth-form.tsx uses for its icon button.
        className="relative flex items-center gap-1 py-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground transition-colors after:absolute after:-inset-x-2 after:-inset-y-1 after:content-[''] hover:text-foreground"
      >
        {show ? (
          <ChevronDown className="h-3 w-3" />
        ) : (
          <ChevronRight className="h-3 w-3" />
        )}
        {t("portsClosedCount", { count: ports.length })}
      </button>
      {show && (
        <div className="mt-2 flex flex-col gap-1">
          {ports.map((p) => (
            <div
              key={p.port}
              className="flex items-center gap-2 rounded-md px-2 py-1"
            >
              <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                {p.port}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                {p.service}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {t("portClosed")}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
