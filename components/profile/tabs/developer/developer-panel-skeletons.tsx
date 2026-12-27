"use client";

import { useTranslations } from "next-intl";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  frequencyLabel,
  scheduleStatus,
  type ScheduleRow,
} from "./schedule-form-utils";
import { useListCount } from "@/components/shared/list-count-hint";
import { useFormatters } from "@/lib/i18n/hooks";
import { SchedulesSection } from "./schedules-section";
import { useSchedulesSeed, type SeededSchedule } from "./schedules-seed";
import { WebhooksSection } from "./webhooks-section";

/**
 * The loading state of the webhooks and schedules panels: the loaded panel
 * itself, switched off, with bone rows where the list goes. The heading,
 * the explanation and the add form need no data, so they wrap and measure
 * exactly as they will. Each root carries the `data-skeleton-section` its
 * loaded panel carries.
 */

const noop = () => {};
const noopAsync = async () => null;
const NO_TEAMS = { all: [], assignable: [], loaded: false };

// Stand-ins for a saved row's own words, so it wraps as one does.
const SAMPLE_DATE = new Date(2026, 0, 10, 22, 0);

/** A schedule's row while the account's own schedules are not known. */
const UNKNOWN_SCHEDULE: Partial<SeededSchedule> = {
  frequency: "weekly",
  next_run_at: "-",
  last_run_at: "-",
};

/** A webhook card: name, masked address and events, then its controls. */
function WebhookRows({ count }: { count: number }) {
  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border">
      {Array.from({ length: count }, (_, i) => (
        <li
          key={i}
          className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4"
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            {/* Name and format chip (21px), address, events sentence. */}
            <SkeletonBlock width={180} height={21} />
            <SkeletonBlock width={200} height={16} />
            <SkeletonBlock width={240} height={20} />
          </div>
          <div className="flex w-full items-center gap-x-2 sm:w-auto">
            <SkeletonBlock width={64} className="h-11 sm:h-8" />
            <SkeletonBlock className="ml-auto h-11 w-11 sm:ml-0 sm:h-8 sm:w-8" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A schedule row: the address, its badges, dates and last outcome, then its
 *  controls. */
function ScheduleRows({ schedules }: { schedules: Partial<SeededSchedule>[] }) {
  const t = useTranslations("profileDeveloper");
  const fmt = useFormatters();
  const when = fmt.dateTime(SAMPLE_DATE) ?? "";
  const badge =
    "px-1.5 py-0 text-[11px] leading-[13.333px] font-semibold uppercase";
  return (
    <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border">
      {schedules.map((sch, i) => {
        const status = scheduleStatus(sch as ScheduleRow, t);
        const crawls = sch.mode === "deep";
        return (
          <div
            key={i}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
          >
            <SkeletonBlock width={16} height={16} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-sm font-medium">
                <SkeletonText width={160} />
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <Badge variant="secondary" className={badge}>
                  <SkeletonText>
                    {frequencyLabel(sch.frequency ?? "", t) ??
                      t("schedules.custom")}
                  </SkeletonText>
                </Badge>
                {sch.active === false && (
                  <Badge variant="outline" className={badge}>
                    <SkeletonText>{t("schedules.paused")}</SkeletonText>
                  </Badge>
                )}
                {sch.team_id != null && (
                  <Badge variant="outline" className={`gap-1 ${badge}`}>
                    <span className="h-2.5 w-2.5" />
                    <SkeletonText>{t("schedules.aTeam")}</SkeletonText>
                  </Badge>
                )}
                <Badge variant="outline" className={`gap-1 ${badge}`}>
                  <span className="h-2.5 w-2.5" />
                  <SkeletonText>
                    {t(
                      sch.is_public === true
                        ? "schedules.public"
                        : "schedules.private",
                    )}
                  </SkeletonText>
                </Badge>
                {crawls && (
                  <Badge variant="outline" className={badge}>
                    <SkeletonText>{t("schedules.crawls")}</SkeletonText>
                  </Badge>
                )}
                {sch.next_run_at && (
                  <span>
                    <SkeletonText>{t("schedules.next", { when })}</SkeletonText>
                  </span>
                )}
                {sch.last_run_at && (
                  <span>
                    <SkeletonText>{t("schedules.last", { when })}</SkeletonText>
                  </span>
                )}
              </div>
              {status && (
                <p className="mt-1 flex items-start gap-1.5 text-xs">
                  <span className="mt-0.5 h-3 w-3 shrink-0" />
                  <span className="-my-1.5 block min-w-0 py-1.5 text-balance">
                    <SkeletonText>{status.text}</SkeletonText>
                  </span>
                </p>
              )}
            </div>
            <div className="flex w-full items-center justify-start gap-1 sm:w-auto sm:shrink-0">
              {(sch.active === false ? [0, 1, 2] : [0, 1, 2, 3]).map((n) => (
                <SkeletonBlock key={n} className="h-11 w-11 sm:h-7 sm:w-7" />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function WebhooksPanelSkeleton() {
  const t = useTranslations("profileDeveloper");
  const count = useListCount();
  return (
    <SkeletonRegion label={t("skeleton.webhooks")}>
      <div data-skeleton-section="webhooks" inert>
        {/* With nothing saved the section says so itself. */}
        <WebhooksSection
          loadingRows={
            count === 0 ? undefined : <WebhookRows count={count ?? 2} />
          }
          webhooks={[]}
          webhookEvents={null}
          webhookName=""
          onWebhookNameChange={noop}
          webhookUrl=""
          onWebhookUrlChange={noop}
          addingWebhook={false}
          onAddWebhook={noop}
          testingWebhookId={null}
          onTestWebhook={noop}
          onRequestConfirm={noop}
          newlyCreatedWebhookSecret={null}
          onDismissNewWebhookSecret={noop}
          togglingWebhookId={null}
          onToggleWebhookActive={noop}
          onWebhookEventsChange={noop}
          onSaveWebhookEdit={noopAsync}
          rotatingWebhookId={null}
          onRotateWebhookSecret={noop}
          openDeliveriesId={null}
          onToggleDeliveries={noop}
          deliveries={[]}
          loadingDeliveries={false}
          deliveriesError={null}
          currentUserId={null}
          teams={NO_TEAMS}
          assigningTeamWebhookId={null}
          onAssignWebhookTeam={noopAsync}
        />
      </div>
    </SkeletonRegion>
  );
}

export function SchedulesPanelSkeleton() {
  const t = useTranslations("profileDeveloper");
  const schedules = useSchedulesSeed() ?? [UNKNOWN_SCHEDULE, UNKNOWN_SCHEDULE];
  return (
    <SkeletonRegion label={t("skeleton.schedules")}>
      <div data-skeleton-section="schedules" inert>
        <SchedulesSection
          loadingRows={
            schedules.length === 0 ? undefined : (
              <ScheduleRows schedules={schedules} />
            )
          }
          schedules={[]}
          scheduleUrl=""
          onScheduleUrlChange={noop}
          scheduleFreq="weekly"
          onScheduleFreqChange={noop}
          scheduleHourLocal={0}
          onScheduleHourLocalChange={noop}
          scheduleDayOfWeekLocal={0}
          onScheduleDayOfWeekLocalChange={noop}
          scheduleDayOfMonthLocal={1}
          onScheduleDayOfMonthLocalChange={noop}
          addingSchedule={false}
          onAddSchedule={noop}
          onRequestConfirm={noop}
          scheduleTimestamp={() => null}
          userPlan={null}
          minIntervalHours={null}
          onToggleSchedule={noop}
          togglingScheduleId={null}
          onRunSchedule={noop}
          startingScheduleId={null}
          currentUserId={null}
          teams={NO_TEAMS}
          assigningTeamScheduleId={null}
          onAssignScheduleTeam={noopAsync}
        />
      </div>
    </SkeletonRegion>
  );
}
