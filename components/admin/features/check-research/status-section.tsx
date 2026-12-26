"use client";

import Link from "next/link";
import { FlaskConical, Loader2, Play } from "lucide-react";
import { AdminPanelHeader, StatusPill } from "@/components/admin/shared";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ROUTES } from "@/lib/config/client-constants";
import { formatDateTime } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { formatRelativeTime } from "@/lib/ui/relative-time";
import { RUN_STATUS_WORD, runStatusTone } from "./format";
import type { ResearchStatus } from "./types";

const number = (n: number) => n.toLocaleString("en-US");

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1 py-2.5 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm text-foreground">{children}</dd>
    </div>
  );
}

export function StatusSection({
  status,
  starting,
  runError,
  onRun,
}: {
  status: ResearchStatus;
  starting: boolean;
  runError: string | null;
  onRun: () => void;
}) {
  const { provider, schedule, tokens, lastRun } = status;
  const running = status.running || starting;
  const share =
    tokens.dailyCap > 0
      ? Math.min(100, Math.round((tokens.used24h / tokens.dailyCap) * 100))
      : 0;

  return (
    <section
      data-skeleton-section="status"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <AdminPanelHeader
        icon={FlaskConical}
        title="Check Research"
        subtitle="Version checks drafted from public advisories. None runs until you approve it or ask AI to."
        hint={
          <InfoHint label="About check research" size="lg">
            A run reads public advisories (OSV including GitHub advisories, NVD
            and CISA&apos;s known exploited list) for the products a scan can
            read a version for, and drafts a version check for each advisory
            whose range it can prove. Only product names and advisory ids leave
            this server, never anything about a scan or a user. The AI provider
            sees one advisory&apos;s text at a time and writes the wording. Code
            sets the product, CVEs, ranges and severity. Nothing runs in a scan
            until a person turns it on, or asks AI to review the drafts and turn
            on the ones it is sure about.
          </InfoHint>
        }
        actions={
          <Button
            type="button"
            size="sm"
            className="h-9 gap-2 px-3"
            onClick={onRun}
            disabled={running}
          >
            {running ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Play aria-hidden="true" className="h-4 w-4" />
            )}
            {running ? "Running" : "Run now"}
          </Button>
        }
      />
      <div className="space-y-4 px-4 py-4 sm:px-5">
        {runError && <InlineAlert tone="error">{runError}</InlineAlert>}
        {!provider.configured && (
          <InlineAlert tone="info" live="off">
            No AI provider: matching advisories are listed, nothing is drafted.{" "}
            <Link
              href={`${ROUTES.DOCS}/ai`}
              className="rounded-sm underline underline-offset-2"
            >
              How to configure one
            </Link>
          </InlineAlert>
        )}
        <dl className="divide-y divide-border/50">
          <Row label="AI provider">
            {provider.configured
              ? `Configured${provider.name ? `: ${provider.name}` : ""}`
              : "Not configured"}
          </Row>
          <Row label="Schedule">
            {schedule.enabled
              ? `Every ${pluralize(schedule.intervalHours, "hour")}`
              : "Off. Runs start when you press Run now."}
          </Row>
          <Row label="Tokens, last 24 hours">
            <div className="space-y-1.5">
              <p>
                {number(tokens.used24h)} of {number(tokens.dailyCap)} used
              </p>
              <div
                role="progressbar"
                aria-label="Share of the daily token cap used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={share}
                className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${share}%` }}
                />
              </div>
            </div>
          </Row>
          <Row label="Last run">
            {lastRun ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <StatusPill tone={runStatusTone(lastRun.status)}>
                  {RUN_STATUS_WORD[lastRun.status]}
                </StatusPill>
                <span title={formatDateTime(lastRun.startedAt)}>
                  {formatRelativeTime(lastRun.startedAt)}
                </span>
                <span className="text-muted-foreground">
                  {pluralize(lastRun.draftsCreated, "draft")},{" "}
                  {pluralize(lastRun.proposalsCreated, "proposal")}
                </span>
              </span>
            ) : (
              "No run yet"
            )}
          </Row>
        </dl>
      </div>
    </section>
  );
}
