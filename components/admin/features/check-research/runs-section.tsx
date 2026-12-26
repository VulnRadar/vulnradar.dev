"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { History } from "lucide-react";
import {
  AdminPanelHeader,
  EmptyState,
  StatusPill,
} from "@/components/admin/shared";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useFormatters } from "@/lib/i18n/hooks";
import { fetchRuns } from "./api";
import {
  advisoriesLeft,
  runStatusTone,
  sourceLabel,
  sourceStatusTone,
} from "./format";
import type { RunView } from "./types";

function RunRow({ run }: { run: RunView }) {
  const t = useTranslations("adminContent.research");
  const fmt = useFormatters();
  const sources = Object.entries(run.sources);
  const left = advisoriesLeft(run);
  return (
    <li className="space-y-2 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusPill tone={left ? "info" : runStatusTone(run.status)}>
          {left ? t("runs.moreToRead") : t(`runStatus.${run.status}`)}
        </StatusPill>
        <span className="text-sm font-medium">
          {fmt.dateTime(run.startedAt)}
        </span>
        <span className="text-xs text-muted-foreground">
          {run.trigger === "schedule" ? t("runs.scheduled") : t("runs.manual")}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("runs.counts", {
          advisories: run.advisoriesSeen,
          drafts: run.draftsCreated,
          proposals: run.proposalsCreated,
          tokens: run.tokensUsed,
        })}
      </p>
      {sources.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {sources.map(([key, source]) => (
            <li key={key}>
              <StatusPill
                tone={sourceStatusTone(source.status)}
                className="whitespace-normal"
              >
                {t("runs.source", {
                  source: sourceLabel(key, t),
                  status: source.status,
                  count: source.count,
                })}
              </StatusPill>
              {source.error && (
                <span className="ml-2 break-words text-xs text-destructive">
                  {source.error}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {left ? (
        <p className="text-xs text-muted-foreground">
          {t("runs.left", { count: left })}
        </p>
      ) : (
        run.error && (
          <p className="break-words text-xs text-destructive">{run.error}</p>
        )
      )}
    </li>
  );
}

/** The last runs and what each source said. Reloads when a run ends. */
export function RunsSection({ reloadToken }: { reloadToken: number }) {
  const t = useTranslations("adminContent.research");
  const [runs, setRuns] = useState<RunView[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(
    async (which: number) => {
      const request = ++latest.current;
      setLoading(true);
      setError(null);
      try {
        const next = await fetchRuns(which, t);
        if (request !== latest.current) return;
        setRuns((prev) =>
          which > 1 && prev ? [...prev, ...next.runs] : next.runs,
        );
        setHasMore(next.hasMore);
        setPage(which);
      } catch (e) {
        if (request === latest.current) {
          setError(e instanceof Error ? e.message : t("api.loadRuns"));
        }
      } finally {
        if (request === latest.current) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: the request is the point of this effect
    void load(1);
  }, [load, reloadToken]);

  return (
    <section
      data-skeleton-section="runs"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={History}
        title={t("runs.title")}
        subtitle={t("runs.subtitle")}
      />
      {error ? (
        <div className="p-4 sm:p-5">
          <InlineAlert
            tone="error"
            actions={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void load(1)}
              >
                {t("tryAgain")}
              </Button>
            }
          >
            {error}
          </InlineAlert>
        </div>
      ) : runs === null ? (
        <p
          role="status"
          className="px-5 py-10 text-center text-sm text-muted-foreground"
        >
          {t("runs.loading")}
        </p>
      ) : runs.length === 0 ? (
        <EmptyState
          icon={History}
          title={t("runs.emptyTitle")}
          description={t("runs.emptyBody")}
        />
      ) : (
        <>
          <ul className="divide-y divide-border/50">
            {runs.map((run) => (
              <RunRow key={run.id} run={run} />
            ))}
          </ul>
          {hasMore && (
            <div className="border-t border-border/50 px-4 py-3 sm:px-5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 px-3"
                disabled={loading}
                onClick={() => void load(page + 1)}
              >
                {t("runs.older")}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
