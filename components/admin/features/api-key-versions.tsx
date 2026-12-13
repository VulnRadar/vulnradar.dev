"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, KeyRound, RefreshCw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { SkeletonRegion } from "@/components/shared/skeleton-shapes";
import { useConfirm } from "@/components/shared/use-confirm";
import {
  ADMIN_PANEL_SHAPES,
  AdminPanelHeader,
  EmptyState,
  PanelSkeleton,
  StatusPill,
  type AdminStatusTone,
} from "@/components/admin/shared";
import { FilterChips } from "@/components/admin/shared/filter-chips";
import { API } from "@/lib/config/client-constants";
import {
  V3_SUNSET_RECENT_DAYS,
  formatSunsetDate,
  type V3SunsetStage,
} from "@/lib/email/campaigns";
import { formatDateTime } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { formatRelativeTime } from "@/lib/ui/relative-time";
import { cn } from "@/lib/ui/utils";

type Filter = "all" | "v3" | "no-client";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All keys" },
  { id: "v3", label: "Last call on v3" },
  { id: "no-client", label: "No client name" },
];

interface KeyRow {
  keyId: number;
  keyPrefix: string;
  keyName: string;
  ownerEmail: string;
  lastUsedApiVersion: "v3" | "v4" | null;
  lastUsedClient: string | null;
  lastUsedAt: string | null;
}

interface StageRow extends V3SunsetStage {
  owners: number;
  lastSentAt: string | null;
}

interface Overview {
  keys: KeyRow[];
  page: number;
  hasMore: boolean;
  sunset: string | null;
  emailConfigured: boolean;
  stages: StageRow[];
}

const ENDPOINT = `${API.ADMIN}/api-key-versions`;
const LOAD_FAILED = "Couldn't load API key versions";

const VERSION_PILL: Record<
  "v3" | "v4" | "none",
  { tone: AdminStatusTone; label: string }
> = {
  v3: { tone: "warn", label: "v3" },
  v4: { tone: "ok", label: "v4" },
  none: { tone: "neutral", label: "Not recorded" },
};

function audienceLine(stage: StageRow): string {
  const who =
    stage.audience === "recent"
      ? `used in the last ${V3_SUNSET_RECENT_DAYS} days`
      : "whose last call went to v3";
  return `${pluralize(stage.owners, "owner")} of keys ${who}`;
}

/**
 * Admin > API Versions. Which API version and client each live key last
 * called with, for the v3 retirement: who still has to move, and who an
 * update cannot reach. Below it, the v3 sunset notice, sent one stage at a
 * time when an admin chooses to.
 */
export function ApiKeyVersionsManager() {
  const [filter, setFilter] = useState<Filter>("all");
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  // A slower answer for the previous filter must not land under the new one.
  const latest = useRef(0);

  const load = useCallback(async (which: Filter, page = 1) => {
    const request = ++latest.current;
    if (page === 1) setLoading(true);
    else setLoadingMore(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (which !== "all") params.set("only", which);
      const res = await fetch(`${ENDPOINT}?${params}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || LOAD_FAILED);
      if (request !== latest.current) return;
      const next = body as Overview;
      setData((prev) =>
        page > 1 && prev
          ? { ...next, keys: [...prev.keys, ...next.keys] }
          : next,
      );
    } catch (e) {
      if (request !== latest.current) return;
      setError(e instanceof Error ? e.message : LOAD_FAILED);
    } finally {
      if (request === latest.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: the request is the point of this effect
    void load(filter);
  }, [load, filter]);

  async function send(stage: StageRow) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: stage.id }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "The notice did not go out.");
    setNotice(
      `${stage.label} is going out to ${pluralize(body.queued, "key owner")}.`,
    );
    await load(filter);
  }

  function askToSend(stage: StageRow) {
    confirm({
      title: `Send the ${stage.label.toLowerCase()}?`,
      description: `This emails ${audienceLine(stage)}, one message each naming their keys. Owners who switched off API key emails, or whose address is not verified, are skipped. An email cannot be taken back.`,
      confirmLabel: "Send notice",
      onConfirm: () => send(stage),
    });
  }

  if (loading && !data) {
    return (
      <SkeletonRegion label="Loading API key versions">
        <PanelSkeleton {...ADMIN_PANEL_SHAPES["api-key-versions"]} />
      </SkeletonRegion>
    );
  }

  const refreshButton = (
    <Button
      variant="outline"
      size="sm"
      className="h-9 px-3 gap-2 shrink-0"
      onClick={() => load(filter)}
      disabled={loading}
      aria-label="Refresh API key versions"
    >
      <RefreshCw
        className={cn("h-4 w-4", loading && "animate-spin")}
        aria-hidden="true"
      />
      <span className="hidden sm:inline">Refresh</span>
    </Button>
  );

  return (
    <div className="space-y-4">
      {confirmDialog}

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <AdminPanelHeader
          icon={KeyRound}
          title="API keys by version"
          subtitle="Live keys, the ones still calling v3 first."
          hint={
            <InfoHint label="About API versions and clients" size="lg">
              Recorded on each authenticated API call. The version is the API
              the key last called. The client is what the caller named itself in
              the X-VulnRadar-Client header, which the current CLI, GitHub
              Action and browser extension send. No client name means an older
              build of one of those, or a script calling the API directly, which
              an update cannot reach. Not recorded means the key has not been
              used since this was added.
            </InfoHint>
          }
          actions={refreshButton}
        >
          <FilterChips
            label="Filter keys"
            options={FILTERS}
            value={filter}
            onChange={setFilter}
          />
        </AdminPanelHeader>

        {error && !data ? (
          <EmptyState
            tone="error"
            icon={AlertTriangle}
            title={LOAD_FAILED}
            description={error}
            action={
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                onClick={() => load(filter)}
              >
                Try again
              </Button>
            }
          />
        ) : !data || data.keys.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title={filter === "all" ? "No live API keys" : "No keys match"}
            description={
              filter === "all"
                ? "Nobody on this deployment holds an unrevoked API key."
                : "No live key fits this filter."
            }
          />
        ) : (
          <>
            {error && (
              <div className="px-4 pt-4 sm:px-5">
                <InlineAlert tone="error" title="Couldn't refresh">
                  {error}
                </InlineAlert>
              </div>
            )}
            <ul className="divide-y divide-border/50">
              {data.keys.map((key) => {
                const pill = VERSION_PILL[key.lastUsedApiVersion ?? "none"];
                return (
                  <li
                    key={key.keyId}
                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground break-words">
                        {key.keyName}{" "}
                        <span className="font-mono text-xs font-normal text-muted-foreground">
                          {key.keyPrefix}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground break-all">
                        {key.ownerEmail}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:justify-end">
                      <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
                      <span
                        className={cn(
                          "max-w-[16rem] truncate",
                          key.lastUsedClient && "font-mono",
                        )}
                        title={key.lastUsedClient ?? undefined}
                      >
                        {key.lastUsedClient ?? "No client name"}
                      </span>
                      <span className="whitespace-nowrap">
                        {key.lastUsedAt
                          ? `Used ${formatRelativeTime(key.lastUsedAt)}`
                          : "Never used"}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            {data.hasMore && (
              <div className="border-t border-border/50 px-4 py-3 sm:px-5">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9"
                  onClick={() => load(filter, data.page + 1)}
                  disabled={loadingMore}
                >
                  {loadingMore ? "Loading" : "Load more"}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {data && (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <AdminPanelHeader
            icon={Send}
            tone={data.sunset ? "info" : "neutral"}
            title="v3 sunset notice"
            subtitle={
              data.sunset
                ? `API v3 stops on ${formatSunsetDate(data.sunset)}. Each stage goes out only when you send it.`
                : "No sunset date yet. The release sets it, and every notice names it."
            }
          />
          {notice && (
            <div className="px-4 pt-4 sm:px-5">
              <InlineAlert tone="success" onDismiss={() => setNotice(null)}>
                {notice}
              </InlineAlert>
            </div>
          )}
          {data.sunset && !data.emailConfigured && (
            <div className="px-4 pt-4 sm:px-5">
              <InlineAlert tone="warning" live="off">
                This deployment has no mail server configured, so no notice can
                be sent.
              </InlineAlert>
            </div>
          )}
          <ul className="divide-y divide-border/50">
            {data.stages.map((stage) => (
              <li
                key={stage.id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-foreground">
                    {stage.label}{" "}
                    <span className="font-normal text-muted-foreground">
                      {stage.when}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {audienceLine(stage)}.{" "}
                    {stage.lastSentAt
                      ? `Last sent ${formatDateTime(stage.lastSentAt)}.`
                      : "Not sent yet."}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 px-3 gap-2 shrink-0 self-start sm:self-auto"
                  onClick={() => askToSend(stage)}
                  disabled={
                    !data.sunset || !data.emailConfigured || stage.owners === 0
                  }
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Send
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
