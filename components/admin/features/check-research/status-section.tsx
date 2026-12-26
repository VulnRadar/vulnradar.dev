"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { FlaskConical, Loader2, Play } from "lucide-react";
import { AdminPanelHeader, StatusPill } from "@/components/admin/shared";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ROUTES } from "@/lib/config/client-constants";
import type { Formatters } from "@/lib/i18n/format";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { runStatusTone, type ResearchT } from "./format";
import type { ResearchStatus } from "./types";

/** lib/ui/relative-time.ts's steps and wording, read from the messages. */
function ago(t: ResearchT, fmt: Formatters, iso: string, now: number) {
  const then = Date.parse(iso);
  const minutes = Math.floor((now - then) / 60_000);
  if (Number.isNaN(minutes)) return "";
  if (minutes < 1) return t("ago.now");
  if (minutes < 60) return t("ago.minutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("ago.hours", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("ago.days", { count: days });
  const sameYear = new Date(then).getFullYear() === new Date(now).getFullYear();
  return sameYear ? fmt.monthDay(then) : fmt.date(then);
}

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
  const t = useTranslations("adminContent.research");
  const fmt = useFormatters();
  const now = useNow();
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
        title={t("title")}
        subtitle={t("subtitle")}
        hint={
          <InfoHint label={t("hintLabel")} size="lg">
            {t("hint")}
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
            {running ? t("status.running") : t("status.runNow")}
          </Button>
        }
      />
      <div className="space-y-4 px-4 py-4 sm:px-5">
        {runError && <InlineAlert tone="error">{runError}</InlineAlert>}
        {!provider.configured && (
          <InlineAlert tone="info" live="off">
            {t("status.noProvider")}{" "}
            <Link
              href={`${ROUTES.DOCS}/ai`}
              className="rounded-sm underline underline-offset-2"
            >
              {t("status.configureLink")}
            </Link>
          </InlineAlert>
        )}
        <dl className="divide-y divide-border/50">
          <Row label={t("status.provider")}>
            {provider.configured
              ? provider.name
                ? t("status.configuredName", { name: provider.name })
                : t("status.configured")
              : t("status.notConfigured")}
          </Row>
          <Row label={t("status.schedule")}>
            {schedule.enabled
              ? t("status.every", { count: schedule.intervalHours })
              : t("status.off")}
          </Row>
          <Row label={t("status.tokens")}>
            <div className="space-y-1.5">
              <p>
                {t("status.used", {
                  used: tokens.used24h,
                  cap: tokens.dailyCap,
                })}
              </p>
              <div
                role="progressbar"
                aria-label={t("status.share")}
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
          <Row label={t("status.lastRun")}>
            {lastRun ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <StatusPill tone={runStatusTone(lastRun.status)}>
                  {t(`runStatus.${lastRun.status}`)}
                </StatusPill>
                <span title={fmt.dateTime(lastRun.startedAt) ?? undefined}>
                  {ago(t, fmt, lastRun.startedAt, now)}
                </span>
                <span className="text-muted-foreground">
                  {t("status.counts", {
                    drafts: lastRun.draftsCreated,
                    proposals: lastRun.proposalsCreated,
                  })}
                </span>
              </span>
            ) : (
              t("status.noRun")
            )}
          </Row>
        </dl>
      </div>
    </section>
  );
}
