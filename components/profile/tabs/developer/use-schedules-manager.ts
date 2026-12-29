"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/providers/auth-provider";
import { useConfirm } from "@/components/shared/use-confirm";
import { useToast } from "@/components/ui/use-toast";
import { API, ROUTES } from "@/lib/config/client-constants";
import { useAssignableTeams } from "@/lib/hooks/use-assignable-teams";
import {
  getQueryParam,
  setQueryParams,
  useQuerySeededState,
} from "@/lib/ui/url-state";
import type { ScheduleItem } from "@/components/profile/types";
import { getConfirmCopy } from "./confirm-copy";
import { statusReason } from "./failure-reason";
import type { ScheduleScanOptions } from "./schedule-form-utils";
import {
  localHourAndDomToUtc,
  localHourAndDowToUtc,
  localHourToUtc,
} from "./schedule-time-utils";
import type { SchedulesSectionProps } from "./schedules-section";
import type { ConfirmAction } from "./types";

function listFrom(data: unknown): ScheduleItem[] {
  if (Array.isArray(data)) return data as ScheduleItem[];
  const list = (data as { schedules?: unknown } | null)?.schedules;
  return Array.isArray(list) ? (list as ScheduleItem[]) : [];
}

// The schedules API returns `next_run_at` / `last_run_at` (see
// app/api/v3/schedules/route.ts and its tests), but the shared ScheduleItem
// type declares `next_run` / `last_run`. Read both spellings so "when does this
// run" is not silently blank because of a mismatch in a type nobody here owns.
export function scheduleTimestamp(
  sch: ScheduleItem,
  which: "next_run" | "last_run",
): string | null {
  const record = sch as unknown as Record<string, string | null | undefined>;
  return record[which] ?? record[`${which}_at`] ?? null;
}

/**
 * Everything the Schedules page does: the list, the add form, pause and resume,
 * edit, team sharing and delete. The Profile developer tab used to own this and
 * pass it down as props; the page owns the request now, and the panel gets the
 * same props from here.
 *
 * Hour, day of week and day of month are held in the person's own local time
 * (schedule-time-utils.ts converts to UTC once, at submit) and start at "now",
 * so a person who never touches them gets a schedule anchored to roughly when
 * they made it.
 */
export function useSchedulesManager() {
  const t = useTranslations("profileDeveloper");
  const router = useRouter();
  const { me, isStaff, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const teams = useAssignableTeams();
  const { confirm, confirmDialog } = useConfirm();

  // Staff are held to the Pro plan's limits, as the server does, whatever
  // their own raw `plan` says. The frequencies come from /auth/me's
  // scheduleMinIntervalHours, which the server already resolved.
  // `me?.plan ?? "free"` is a guess while /auth/me is in flight, so an
  // unresolved `me` is passed as null and nothing is gated on it.
  const planKnown = !authLoading && !!me;
  const effectivePlan = isStaff ? "pro" : (me?.plan ?? "free");

  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  // "Scan this site on a schedule" on a scan result lands here with the URL in
  // ?schedule=, so the form starts filled in. The param is dropped once the
  // schedule is created, so a reload after that does not refill it.
  const [scheduleUrl, setScheduleUrl] = useQuerySeededState(
    () => getQueryParam("schedule") ?? "",
    "",
  );
  const [scheduleFreq, setScheduleFreq] = useState("weekly");
  const [hourLocal, setHourLocal] = useState(() => new Date().getHours());
  const [dayOfWeekLocal, setDayOfWeekLocal] = useState(() =>
    new Date().getDay(),
  );
  const [dayOfMonthLocal, setDayOfMonthLocal] = useState(() =>
    Math.min(new Date().getDate(), 28),
  );
  const [addingSchedule, setAddingSchedule] = useState(false);
  const [togglingScheduleId, setTogglingScheduleId] = useState<number | null>(
    null,
  );
  const [startingScheduleId, setStartingScheduleId] = useState<number | null>(
    null,
  );
  const [assigningTeamId, setAssigningTeamId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(API.SCHEDULES);
      if (res.status === 401) {
        router.push(ROUTES.LOGIN);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSchedules(listFrom(await res.json()));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState only fires after the request resolves, not synchronously in this effect
    void load();
  }, [load]);

  const teamName = (teamId: number) =>
    teams.all.find((team) => team.id === teamId)?.name ??
    t("schedulesMgr.thatTeam");

  async function handleAddSchedule(options: ScheduleScanOptions) {
    setAddingSchedule(true);
    try {
      // Convert the local-time picks to UTC once, right before sending:
      // everything downstream (the API, the worker's next_run_at) works in UTC.
      // Day of week and day of month convert jointly with the hour, since a
      // late-night local pick can land on a different UTC day.
      let preferredHourUtc = localHourToUtc(hourLocal);
      let preferredDayOfWeek = new Date().getDay();
      let preferredDayOfMonth = Math.min(new Date().getDate(), 28);
      if (scheduleFreq === "weekly") {
        const converted = localHourAndDowToUtc(hourLocal, dayOfWeekLocal);
        preferredHourUtc = converted.hourUtc;
        preferredDayOfWeek = converted.dowUtc;
      } else if (scheduleFreq === "monthly") {
        const converted = localHourAndDomToUtc(hourLocal, dayOfMonthLocal);
        preferredHourUtc = converted.hourUtc;
        preferredDayOfMonth = converted.domUtc;
      }

      const res = await fetch(API.SCHEDULES, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: scheduleUrl,
          frequency: scheduleFreq,
          preferredHourUtc,
          preferredDayOfWeek,
          preferredDayOfMonth,
          isPublic: options.isPublic,
          mode: options.mode,
          scanners: options.scanners,
          portScan: options.portScan,
          captureScreenshot: options.captureScreenshot,
          keepLatestOnly: options.keepLatestOnly,
          aiReview: options.aiReview,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        // 200 { schedule, existing: true } is a site already watched: nothing
        // was made, so no row is added and the picked options were not applied.
        // 201 answers the new row itself.
        if (!data.existing) setSchedules((prev) => [data, ...prev]);
        setScheduleUrl("");
        setQueryParams(
          {
            schedule: null,
            schedulePublic: null,
            scheduleMode: null,
            scheduleScanners: null,
            schedulePorts: null,
            scheduleScreenshot: null,
          },
          { replace: true },
        );
        toast(
          data.existing
            ? {
                variant: "info",
                title: t("schedulesMgr.alreadyScheduled"),
                description: t("schedulesMgr.alreadyScheduledBody"),
              }
            : { variant: "success", title: t("schedulesMgr.created") },
        );
      } else {
        toast({
          variant: "error",
          title: t("schedulesMgr.createFailed"),
          description:
            statusReason(res.status, t, data.reason) ??
            t("schedulesMgr.createFailedBody"),
        });
      }
    } catch {
      toast({
        variant: "error",
        title: t("schedulesMgr.createFailed"),
        description: t("schedulesMgr.unreachable"),
      });
    }
    setAddingSchedule(false);
  }

  async function handleToggleSchedule(id: number, active: boolean) {
    setTogglingScheduleId(id);
    try {
      const res = await fetch(API.SCHEDULES, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, active }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          variant: "error",
          title: t("schedulesMgr.changeFailed"),
          description:
            statusReason(res.status, t) ?? t("schedulesMgr.changeFailedBody"),
        });
        return;
      }
      setSchedules((prev) => prev.map((s) => (s.id === id ? data : s)));
      toast({
        variant: "info",
        title: active ? t("schedulesMgr.resumed") : t("schedulesMgr.paused"),
      });
    } catch {
      toast({
        variant: "error",
        title: t("schedulesMgr.changeFailed"),
        description: t("schedulesMgr.unreachable"),
      });
    } finally {
      setTogglingScheduleId(null);
    }
  }

  async function handleRunSchedule(id: number) {
    setStartingScheduleId(id);
    try {
      const res = await fetch(API.SCHEDULE_RUN(id), { method: "POST" });
      toast(
        res.ok
          ? {
              variant: "success",
              title: t("schedulesMgr.runStarted"),
              description: t("schedulesMgr.runStartedBody"),
            }
          : {
              variant: "error",
              title: t("schedulesMgr.runFailed"),
              description: statusReason(res.status, t) ?? undefined,
            },
      );
    } catch {
      toast({
        variant: "error",
        title: t("schedulesMgr.runFailed"),
        description: t("schedulesMgr.unreachable"),
      });
    } finally {
      setStartingScheduleId(null);
    }
  }

  /** Share a recurring scan with a team, or take it back. Owner-only on the
   *  route, so the row only offers this on the caller's own schedules. */
  async function handleAssignScheduleTeam(
    id: number,
    teamId: number | null,
  ): Promise<string | null> {
    const url =
      schedules.find((s) => s.id === id)?.url ?? t("schedulesMgr.thatScan");
    setAssigningTeamId(id);
    try {
      const res = await fetch(API.SCHEDULES, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, teamId }),
      });
      const data = await res.json();
      if (!res.ok) {
        return statusReason(res.status, t) ?? t("schedulesMgr.teamFailed");
      }
      setSchedules((prev) => prev.map((s) => (s.id === id ? data : s)));
      toast({
        variant: "success",
        title:
          teamId === null
            ? t("schedulesMgr.personalAgain", { url })
            : t("schedulesMgr.sharedWithTeam", { url, team: teamName(teamId) }),
        description:
          teamId === null ? undefined : t("schedulesMgr.sharedWithTeamBody"),
      });
      return null;
    } catch {
      return t("schedulesMgr.teamFailed");
    } finally {
      setAssigningTeamId(null);
    }
  }

  /** Save an edit to a recurring scan. Resolves to nothing when it worked, or
   *  to the message the edit dialog shows. */
  async function handleSaveScheduleEdit(
    id: number,
    patch: Record<string, unknown>,
  ): Promise<string | null> {
    try {
      const res = await fetch(API.SCHEDULES, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...patch }),
      });
      const data = await res.json();
      if (!res.ok) {
        return (
          statusReason(res.status, t, data.reason) ??
          t("schedulesMgr.updateFailed")
        );
      }
      setSchedules((prev) =>
        prev.map((s) => (s.id === id ? { ...s, ...data } : s)),
      );
      toast({ variant: "success", title: t("schedulesMgr.updated") });
      return null;
    } catch {
      return t("schedulesMgr.updateFailed");
    }
  }

  async function handleDeleteSchedule(id: number) {
    let res: Response;
    try {
      res = await fetch(API.SCHEDULES, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
    } catch {
      throw new Error(t("schedulesMgr.removeFailed"));
    }
    if (!res.ok) {
      throw new Error(
        statusReason(res.status, t) ?? t("schedulesMgr.removeFailed"),
      );
    }
    setSchedules((prev) => prev.filter((s) => s.id !== id));
    toast({ variant: "success", title: t("schedulesMgr.removed") });
  }

  const requestConfirm = (action: ConfirmAction) => {
    const copy = getConfirmCopy(action, t);
    confirm({
      title: copy.title,
      description: copy.description,
      confirmLabel: copy.confirmLabel,
      danger: copy.destructive,
      onConfirm: () => {
        if (action.kind === "delete-schedule")
          return handleDeleteSchedule(action.id);
      },
    });
  };

  const sectionProps: SchedulesSectionProps = {
    schedules,
    scheduleUrl,
    onScheduleUrlChange: setScheduleUrl,
    scheduleFreq,
    onScheduleFreqChange: setScheduleFreq,
    scheduleHourLocal: hourLocal,
    onScheduleHourLocalChange: setHourLocal,
    scheduleDayOfWeekLocal: dayOfWeekLocal,
    onScheduleDayOfWeekLocalChange: setDayOfWeekLocal,
    scheduleDayOfMonthLocal: dayOfMonthLocal,
    onScheduleDayOfMonthLocalChange: setDayOfMonthLocal,
    addingSchedule,
    onAddSchedule: handleAddSchedule,
    onSaveScheduleEdit: handleSaveScheduleEdit,
    loadFailed,
    onRetryLoad: () => void load(),
    onRequestConfirm: requestConfirm,
    scheduleTimestamp,
    userPlan: planKnown ? effectivePlan : null,
    minIntervalHours: planKnown ? (me?.scheduleMinIntervalHours ?? 1) : null,
    onToggleSchedule: handleToggleSchedule,
    togglingScheduleId,
    onRunSchedule: handleRunSchedule,
    startingScheduleId,
    currentUserId: me?.userId ?? null,
    teams,
    assigningTeamScheduleId: assigningTeamId,
    onAssignScheduleTeam: handleAssignScheduleTeam,
  };

  return { loading, count: schedules.length, sectionProps, confirmDialog };
}
