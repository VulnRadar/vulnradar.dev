"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, KeyRound, RefreshCw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useConfirm } from "@/components/shared/use-confirm";
import {
  AdminPanelHeader,
  AdminPanelSkeleton,
  EmptyState,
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
import { useFormatters } from "@/lib/i18n/hooks";
import { relativeWords } from "./queue-status-utils";
import { cn } from "@/lib/ui/utils";

type Filter = "all" | "v3" | "no-client";

const FILTERS: Filter[] = ["all", "v3", "no-client"];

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

const VERSION_TONES: Record<"v3" | "v4" | "none", AdminStatusTone> = {
  v3: "warn",
  v4: "ok",
  none: "neutral",
};

/**
 * Admin > API Versions. Which API version and client each live key last
 * called with, for the v3 retirement: who still has to move, and who an
 * update cannot reach. Below it, the v3 sunset notice, sent one stage at a
 * time when an admin chooses to.
 */
export function ApiKeyVersionsManager() {
  const t = useTranslations("adminSystem.apiKeys");
  const tCommon = useTranslations("adminShell.common");
  const locale = useLocale();
  const fmt = useFormatters();
  const [filter, setFilter] = useState<Filter>("all");
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  // A slower answer for the previous filter must not land under the new one.
  const latest = useRef(0);

  const load = useCallback(
    async (which: Filter, page = 1) => {
      const request = ++latest.current;
      if (page === 1) setLoading(true);
      else setLoadingMore(true);
      setError(null);
      try {
        const params = new URLSearchParams({ page: String(page) });
        if (which !== "all") params.set("only", which);
        const res = await fetch(`${ENDPOINT}?${params}`);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || t("loadFailed"));
        if (request !== latest.current) return;
        const next = body as Overview;
        setData((prev) =>
          page > 1 && prev
            ? { ...next, keys: [...prev.keys, ...next.keys] }
            : next,
        );
      } catch (e) {
        if (request !== latest.current) return;
        setError(e instanceof Error ? e.message : t("loadFailed"));
      } finally {
        if (request === latest.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [t],
  );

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
    if (!res.ok) throw new Error(body.error || t("sendFailed"));
    setNotice(
      t("sent", {
        stage: t(`stage.${stage.id}.label`),
        count: Number(body.queued),
      }),
    );
    await load(filter);
  }

  function askToSend(stage: StageRow) {
    confirm({
      title: t(`stage.${stage.id}.confirmTitle`),
      description: t(
        stage.audience === "recent" ? "confirmRecent" : "confirmV3",
        { count: Number(stage.owners), days: V3_SUNSET_RECENT_DAYS },
      ),
      confirmLabel: t("sendNotice"),
      onConfirm: () => send(stage),
    });
  }

  // The setting's calendar day, read by campaigns.ts, then worded here.
  const sunsetDate = (sunset: string) => {
    const english = formatSunsetDate(sunset);
    return fmt.date(new Date(english)) ?? english;
  };

  if (loading && !data) {
    return <AdminPanelSkeleton tab="api-key-versions" />;
  }

  const refreshButton = (
    <Button
      variant="outline"
      size="sm"
      className="h-9 px-3 gap-2 shrink-0"
      onClick={() => load(filter)}
      disabled={loading}
      aria-label={t("refreshLabel")}
    >
      <RefreshCw
        className={cn("h-4 w-4", loading && "animate-spin")}
        aria-hidden="true"
      />
      <span className="hidden sm:inline">{tCommon("refresh")}</span>
    </Button>
  );

  return (
    <div className="space-y-4">
      {confirmDialog}

      <section
        data-skeleton-section="keys"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <AdminPanelHeader
          icon={KeyRound}
          title={t("title")}
          subtitle={t("subtitle")}
          hint={
            <InfoHint label={t("hintLabel")} size="lg">
              {t("hint")}
            </InfoHint>
          }
          actions={refreshButton}
        >
          <FilterChips
            label={t("filterLabel")}
            options={FILTERS.map((id) => ({ id, label: t(`filter.${id}`) }))}
            value={filter}
            onChange={setFilter}
          />
        </AdminPanelHeader>

        {error && !data ? (
          <EmptyState
            tone="error"
            icon={AlertTriangle}
            title={t("loadFailed")}
            description={error}
            action={
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                onClick={() => load(filter)}
              >
                {t("tryAgain")}
              </Button>
            }
          />
        ) : !data || data.keys.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title={filter === "all" ? t("emptyTitle") : t("emptyFilteredTitle")}
            description={
              filter === "all" ? t("emptyText") : t("emptyFilteredText")
            }
          />
        ) : (
          <>
            {error && (
              <div className="px-4 pt-4 sm:px-5">
                <InlineAlert tone="error" title={t("refreshFailed")}>
                  {error}
                </InlineAlert>
              </div>
            )}
            <ul className="divide-y divide-border/50">
              {data.keys.map((key) => {
                const version = key.lastUsedApiVersion;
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
                      <p className="text-xs text-muted-foreground wrap-anywhere">
                        {key.ownerEmail}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:justify-end">
                      <StatusPill tone={VERSION_TONES[version ?? "none"]}>
                        {version ?? t("notRecorded")}
                      </StatusPill>
                      <span
                        className={cn(
                          "max-w-[16rem] truncate",
                          key.lastUsedClient && "font-mono",
                        )}
                        title={key.lastUsedClient ?? undefined}
                      >
                        {key.lastUsedClient ?? t("noClient")}
                      </span>
                      <span className="whitespace-nowrap">
                        {key.lastUsedAt
                          ? t("used", {
                              when: relativeWords(
                                new Date(key.lastUsedAt),
                                locale,
                              ),
                            })
                          : t("neverUsed")}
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
                  {loadingMore ? tCommon("loading") : t("loadMore")}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {data && (
        <section
          data-skeleton-section="stages"
          className="overflow-hidden rounded-xl border border-border bg-card"
        >
          <AdminPanelHeader
            icon={Send}
            tone={data.sunset ? "info" : "neutral"}
            title={t("sunsetTitle")}
            subtitle={
              data.sunset
                ? t("sunsetOn", { date: sunsetDate(data.sunset) })
                : t("sunsetUnset")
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
                {t("noMail")}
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
                    {t(`stage.${stage.id}.label`)}{" "}
                    <span className="font-normal text-muted-foreground">
                      {t(`stage.${stage.id}.when`)}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(stage.audience === "recent" ? "lineRecent" : "lineV3", {
                      count: Number(stage.owners),
                      days: V3_SUNSET_RECENT_DAYS,
                    })}{" "}
                    {stage.lastSentAt
                      ? t("lastSent", {
                          date: fmt.dateTime(stage.lastSentAt) ?? "",
                        })
                      : t("notSent")}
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
                  {t("send")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
