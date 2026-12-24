"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { History } from "lucide-react";
import {
  AdminPanelHeader,
  EmptyState,
  StatusPill,
} from "@/components/admin/shared";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { formatDateTime } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { fetchRuns } from "./api";
import {
  RUN_STATUS_WORD,
  advisoriesLeft,
  runStatusTone,
  sourceLabel,
  sourceStatusTone,
} from "./format";
import type { RunView } from "./types";

function RunRow({ run }: { run: RunView }) {
  const sources = Object.entries(run.sources);
  const left = advisoriesLeft(run);
  return (
    <li className="space-y-2 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusPill tone={left ? "info" : runStatusTone(run.status)}>
          {left ? "Finished, more to read" : RUN_STATUS_WORD[run.status]}
        </StatusPill>
        <span className="text-sm font-medium">
          {formatDateTime(run.startedAt)}
        </span>
        <span className="text-xs text-muted-foreground">
          {run.trigger === "schedule" ? "Scheduled" : "Started by an admin"}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {pluralize(run.advisoriesSeen, "advisory", "advisories")} read,{" "}
        {pluralize(run.draftsCreated, "draft")},{" "}
        {pluralize(run.proposalsCreated, "proposal")},{" "}
        {pluralize(run.tokensUsed, "token")} used.
      </p>
      {sources.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {sources.map(([key, source]) => (
            <li key={key}>
              <StatusPill
                tone={sourceStatusTone(source.status)}
                className="whitespace-normal"
              >
                {sourceLabel(key)}: {source.status},{" "}
                {source.count.toLocaleString()}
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
          One run stores a limited number at a time.{" "}
          {pluralize(left, "advisory", "advisories")} left: press Run now again,
          or the next scheduled run reads them.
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
  const [runs, setRuns] = useState<RunView[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async (which: number) => {
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const next = await fetchRuns(which);
      if (request !== latest.current) return;
      setRuns((prev) =>
        which > 1 && prev ? [...prev, ...next.runs] : next.runs,
      );
      setHasMore(next.hasMore);
      setPage(which);
    } catch (e) {
      if (request === latest.current) {
        setError(e instanceof Error ? e.message : "Couldn't load the run log");
      }
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, []);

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
        title="Run log"
        subtitle="Each run, and what every source answered."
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
                Try again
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
          Loading the run log
        </p>
      ) : runs.length === 0 ? (
        <EmptyState
          icon={History}
          title="No runs yet"
          description="Press Run now at the top, or switch the schedule on in Settings."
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
                Show older runs
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
