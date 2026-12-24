"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AdminPanelSkeleton } from "@/components/admin/shared";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { API } from "@/lib/config/client-constants";
import { fetchChecks, fetchStatus, researchRequest } from "./api";
import { AdvisoriesSection } from "./advisories-section";
import {
  DraftsSection,
  InstanceChecksSection,
  ProposalsSection,
} from "./check-sections";
import { RunsSection } from "./runs-section";
import { StatusSection } from "./status-section";
import type { CheckView, ResearchStatus } from "./types";

const POLL_MS = 5000;
/** A started run that has not shown up in the status after this many polls did not start. */
const EXPECT_POLLS = 6;
const LIVE: readonly CheckView["status"][] = [
  "approved",
  "enabled",
  "disabled",
  "superseded",
  "needs_review",
];

/** Which section each row belongs in. A rejected row is in none: it is done. */
export function groupChecks(checks: readonly CheckView[]) {
  return {
    drafts: checks.filter(
      (c) => c.proposal !== "upstream" && c.status === "draft",
    ),
    instance: checks.filter(
      (c) => c.proposal === "new" && LIVE.includes(c.status),
    ),
    proposals: checks.filter(
      (c) => c.proposal === "upstream" && c.status !== "rejected",
    ),
  };
}

/**
 * Admin > Check Research. Drafts wait first, because they wait on a person;
 * below them the checks already on this server, proposals for built-in
 * checks, the advisories behind all of it and the run log.
 */
export function CheckResearchManager() {
  const [status, setStatus] = useState<ResearchStatus | null>(null);
  const [checks, setChecks] = useState<CheckView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [expecting, setExpecting] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const wasRunning = useRef(false);
  const expected = useRef({ after: 0, polls: 0 });

  /** Takes a fresh status; true when a run has just ended. */
  const take = useCallback((next: ResearchStatus) => {
    setStatus(next);
    const waiting = expected.current.polls > 0;
    const seen = waiting && (next.lastRun?.id ?? 0) > expected.current.after;
    if (waiting) {
      expected.current.polls = seen ? 0 : expected.current.polls - 1;
      if (expected.current.polls === 0) setExpecting(false);
    }
    const ended = (wasRunning.current || seen) && !next.running;
    wasRunning.current = next.running;
    return ended;
  }, []);

  const reload = useCallback(async () => {
    try {
      const [nextStatus, nextChecks] = await Promise.all([
        fetchStatus(),
        fetchChecks(),
      ]);
      if (take(nextStatus)) setReloadToken((n) => n + 1);
      setChecks(nextChecks);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load check research");
    } finally {
      setLoading(false);
    }
  }, [take]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: the request is the point of this effect
    void reload();
  }, [reload]);

  const watching = (status?.running ?? false) || expecting;
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => {
      void (async () => {
        try {
          if (take(await fetchStatus())) {
            setReloadToken((n) => n + 1);
            await reload();
          }
        } catch {
          // The next poll tries again; a failed poll must not blank the panel.
        }
      })();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [watching, take, reload]);

  async function runNow() {
    setStarting(true);
    setRunError(null);
    try {
      expected.current = {
        after: status?.lastRun?.id ?? 0,
        polls: EXPECT_POLLS,
      };
      await researchRequest(
        API.ADMIN_CHECK_RESEARCH,
        { method: "POST", body: {} },
        "The run did not start.",
      );
      setExpecting(true);
    } catch (e) {
      expected.current.polls = 0;
      setRunError(e instanceof Error ? e.message : "The run did not start.");
    } finally {
      setStarting(false);
      await reload();
    }
  }

  if (loading && !status) return <AdminPanelSkeleton tab="check-research" />;

  if (!status) {
    return (
      <InlineAlert
        tone="error"
        actions={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setLoading(true);
              void reload();
            }}
          >
            Try again
          </Button>
        }
      >
        {error ?? "Couldn't load check research"}
      </InlineAlert>
    );
  }

  const { drafts, instance, proposals } = groupChecks(checks);

  return (
    <div className="space-y-4">
      {error && <InlineAlert tone="error">{error}</InlineAlert>}
      <StatusSection
        status={status}
        starting={starting}
        runError={runError}
        onRun={() => void runNow()}
      />
      <DraftsSection checks={drafts} onChanged={reload} />
      <InstanceChecksSection checks={instance} onChanged={reload} />
      <ProposalsSection checks={proposals} onChanged={reload} />
      <AdvisoriesSection
        providerConfigured={status.provider.configured}
        reloadToken={reloadToken}
        onDrafted={reload}
      />
      <RunsSection reloadToken={reloadToken} />
    </div>
  );
}
