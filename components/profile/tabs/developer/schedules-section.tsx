"use client";

import { cn } from "@/lib/ui/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertTriangle,
  Globe,
  Plus,
  Trash2,
  CalendarClock,
  Loader2,
  Lock,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ROUTES, BILLING_ENABLED } from "@/lib/config/client-constants";
import { PLANS } from "@/lib/billing/catalog";
import { useFormatters } from "@/lib/i18n/hooks";
import {
  FREQUENCIES,
  SCHEDULE_FREQUENCIES,
  type ScheduleFrequency,
} from "@/lib/scanner/schedule-timing";
import { useState, type ReactNode } from "react";
import { EditDialog, KEEP_OPEN } from "@/components/shared/edit-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { getCrawlPageSelectionLimit } from "@/lib/billing/crawl-page-limits";
import { getQueryParam } from "@/lib/ui/url-state";
import { localHourLabel } from "./schedule-time-utils";
import {
  DEFAULT_SCAN_OPTIONS,
  buildSchedulePatch,
  editDraftOf,
  frequencyLabel,
  scanOptionsFromQuery,
  scheduleStatus,
  type ScheduleEditDraft,
  type ScheduleRow,
  type ScheduleScanOptions,
} from "./schedule-form-utils";
import type { ConfirmAction } from "./types";
import { TeamAssignSelect } from "@/components/shared/team-assign-select";
import type { AssignableTeamsResult } from "@/lib/hooks/use-assignable-teams";
import { tourAnchor } from "@/lib/tour/anchors";
import { focus } from "@/lib/ui/animations";

/** The weekday's name in the reader's language (0 is Sunday). 2024-01-07 was a Sunday. */
function dayName(dow: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, 0, 7 + dow)));
}

export interface SchedulesSectionProps {
  schedules: ScheduleRow[];
  scheduleUrl: string;
  onScheduleUrlChange: (value: string) => void;
  scheduleFreq: string;
  onScheduleFreqChange: (value: string) => void;
  /** Local hour (0-23) the new schedule should run at. Ignored for "hourly"
   *  (which fires every hour, so a preferred hour has no effect). */
  scheduleHourLocal: number;
  onScheduleHourLocalChange: (value: number) => void;
  /** Local day of week (0-6, Sunday=0). Only used when frequency is "weekly". */
  scheduleDayOfWeekLocal: number;
  onScheduleDayOfWeekLocalChange: (value: number) => void;
  /** Local day of month (1-28). Only used when frequency is "monthly". */
  scheduleDayOfMonthLocal: number;
  onScheduleDayOfMonthLocalChange: (value: number) => void;
  addingSchedule: boolean;
  /** The schedules request failed. An empty list then means "unknown", so the
   *  list is replaced by this notice and nothing can be added on top of it. */
  loadFailed?: boolean;
  onRetryLoad?: () => void;
  /** Called with what the new schedule scans and who can see it. The form
   *  owns those fields (they start from the scan the schedule was made from),
   *  so they are handed over at submit instead of threaded through as props. */
  onAddSchedule: (options: ScheduleScanOptions) => void;
  /** Saves an edit and resolves to nothing, or to the message to show inside
   *  the dialog. Without it the rows have no Edit control. */
  onSaveScheduleEdit?: (
    id: number,
    patch: Record<string, unknown>,
  ) => Promise<string | null>;
  onRequestConfirm: (action: ConfirmAction) => void;
  scheduleTimestamp: (
    sch: ScheduleRow,
    which: "next_run" | "last_run",
  ) => string | null;
  /** Session user's plan id, for the hourly/6-hourly upgrade gate. null
   *  while /auth/me is still in flight: nothing is locked on a plan nobody
   *  knows yet, since the guess was "free" and that told a paying user
   *  their hourly scans needed an upgrade they had already paid for. */
  userPlan: string | null;
  /** The fastest the plan lets a schedule run, in hours between runs (168
   *  weekly .. 1 hourly), from /auth/me. null while that is in flight, so
   *  nothing is locked on a plan nobody knows yet. */
  minIntervalHours: number | null;
  /** Pause/resume a schedule in place. Not routed through the destructive
   *  confirm dialog: flipping it back is one click either way. */
  onToggleSchedule: (id: number, active: boolean) => void;
  /** Id of the schedule currently mid-toggle, for a per-row spinner. */
  togglingScheduleId: number | null;
  /** Run a schedule straight away. Its owner's alone, as on the server. */
  onRunSchedule: (id: number) => void;
  startingScheduleId: number | null;
  /** Session user id, or null while /auth/me is in flight. The list also
   *  carries schedules a teammate shared, and PATCH refuses a team change
   *  from anyone but the schedule's owner. */
  currentUserId: number | null;
  /** The caller's teams, split into the ones they may assign to and the ones
   *  they merely belong to. Nothing team-shaped is drawn until it is loaded,
   *  so the picker does not appear a beat after the row it belongs to. */
  teams: AssignableTeamsResult;
  assigningTeamScheduleId: number | null;
  onAssignScheduleTeam: (
    id: number,
    teamId: number | null,
  ) => Promise<string | null>;
}

const SELECT_CLASS =
  "h-9 px-2.5 rounded-md border border-border bg-card text-foreground text-base sm:text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

function isFrequencyLocked(
  freq: ScheduleFrequency,
  minIntervalHours: number | null,
) {
  return (
    BILLING_ENABLED &&
    minIntervalHours !== null &&
    FREQUENCIES[freq].hours < minIntervalHours
  );
}

/** The cheapest plan whose schedules may run this often, for the lock label. */
function planNameFor(freq: ScheduleFrequency): string | null {
  const hours = FREQUENCIES[freq].hours;
  return (
    PLANS.find((p) => p.limits.scheduleMinIntervalHours <= hours)?.name ?? null
  );
}

/** How often to scan. Shared by the add row and the edit dialog so the plan
 *  gate on hourly and 6-hourly reads the same in both. */
function FrequencySelect({
  id,
  value,
  onChange,
  minIntervalHours,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  minIntervalHours: number | null;
  className?: string;
}) {
  const t = useTranslations("profileDeveloper");
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(SELECT_CLASS, "h-10 px-3", className)}
    >
      {SCHEDULE_FREQUENCIES.map((freq) => {
        const locked = isFrequencyLocked(freq, minIntervalHours);
        return (
          <option key={freq} value={freq} disabled={locked}>
            {t(`frequency.${freq}`)}
            {locked ? ` (${planNameFor(freq) ?? ""})` : ""}
          </option>
        );
      })}
    </select>
  );
}

/** Time-of-day pickers, shown per frequency. Values are local time; whoever
 *  owns the form converts to UTC when it submits. */
function TimeFields({
  frequency,
  hour,
  onHourChange,
  dayOfWeek,
  onDayOfWeekChange,
  dayOfMonth,
  onDayOfMonthChange,
}: {
  frequency: string;
  hour: number;
  onHourChange: (value: number) => void;
  dayOfWeek: number;
  onDayOfWeekChange: (value: number) => void;
  dayOfMonth: number;
  onDayOfMonthChange: (value: number) => void;
}) {
  const t = useTranslations("profileDeveloper");
  const locale = useLocale();
  const showHour = frequency !== "hourly";
  const showDayOfWeek = frequency === "weekly";
  const showDayOfMonth = frequency === "monthly";
  if (!showHour && !showDayOfWeek && !showDayOfMonth) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {showDayOfWeek && (
        <select
          aria-label={t("schedules.dayOfWeek")}
          value={dayOfWeek}
          onChange={(e) => onDayOfWeekChange(Number(e.target.value))}
          className={SELECT_CLASS}
        >
          {[0, 1, 2, 3, 4, 5, 6].map((dow) => (
            <option key={dow} value={dow}>
              {dayName(dow, locale)}
            </option>
          ))}
        </select>
      )}
      {showDayOfMonth && (
        <select
          aria-label={t("schedules.dayOfMonth")}
          value={dayOfMonth}
          onChange={(e) => onDayOfMonthChange(Number(e.target.value))}
          className={SELECT_CLASS}
        >
          {Array.from({ length: 28 }, (_, i) => i + 1).map((dom) => (
            <option key={dom} value={dom}>
              {t("schedules.dayN", { day: dom })}
            </option>
          ))}
        </select>
      )}
      {showHour && (
        <select
          aria-label={t("schedules.timeOfDay")}
          value={hour}
          onChange={(e) => onHourChange(Number(e.target.value))}
          className={SELECT_CLASS}
        >
          {Array.from({ length: 24 }, (_, h) => h).map((h) => (
            <option key={h} value={h}>
              {localHourLabel(h, undefined, locale)}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** Categories shown before the rest sit behind "Show N more". */
export const SCANNER_PREVIEW_COUNT = 4;

/**
 * The scanner checkboxes: the first few in a row, the rest behind a control
 * that says how many it is hiding. The count is the length of the list that is
 * not shown, never a number typed beside it (it used to say "and 12 more"
 * over thirteen, ledger 6k5). The control sits on the checkboxes' own line,
 * centred on it, so it reads as the next item of the row rather than as a
 * caption under it.
 */
export function ScannerCategories({
  idPrefix,
  chosen,
  all,
  onToggle,
}: {
  idPrefix: string;
  chosen: readonly string[];
  /** Every category is on (the API's null), which the summary says in words. */
  all: boolean;
  onToggle: (category: string, on: boolean) => void;
}) {
  const t = useTranslations("profileDeveloper");
  const [expanded, setExpanded] = useState(false);
  const shown = expanded
    ? ALL_CATEGORIES
    : ALL_CATEGORIES.slice(0, SCANNER_PREVIEW_COUNT);
  const hidden = ALL_CATEGORIES.length - shown.length;
  const picked = ALL_CATEGORIES.filter((c) => chosen.includes(c)).length;
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-xs font-medium text-foreground">
        {t("schedules.categories")}
      </legend>
      <p className="text-xs text-muted-foreground">
        {all
          ? t("schedules.categoriesAll", { count: ALL_CATEGORIES.length })
          : t("schedules.categoriesSome", {
              picked,
              count: ALL_CATEGORIES.length,
            })}
      </p>
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-5 gap-y-2",
          expanded && "sm:grid sm:grid-cols-2",
        )}
      >
        {shown.map((category) => (
          <label
            key={category}
            htmlFor={`${idPrefix}-scanner-${category}`}
            className="flex min-h-6 items-center gap-2 text-sm text-foreground"
          >
            <Checkbox
              id={`${idPrefix}-scanner-${category}`}
              checked={chosen.includes(category)}
              onCheckedChange={(on) => onToggle(category, on === true)}
            />
            {t(`categories.${category}`)}
          </label>
        ))}
        {(hidden > 0 || expanded) && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
            className={cn(
              "-my-1 inline-flex min-h-6 items-center self-center rounded-sm py-1 text-sm font-medium text-primary hover:underline underline-offset-4",
              focus.ring,
              expanded && "sm:col-span-2 sm:justify-self-start",
            )}
          >
            {expanded
              ? t("schedules.showFewer")
              : t("schedules.showMore", { count: hidden })}
          </button>
        )}
      </div>
    </fieldset>
  );
}

/**
 * What a schedule scans and who sees the result: visibility, quick or deep,
 * screenshot, ports and the scanner list. Shared by the add row and the edit
 * dialog. A deep run is capped by the plan's crawl page limit when billing is
 * on, which is the number the line under the pickers quotes.
 */
function ScanOptionsFields({
  idPrefix,
  value,
  onChange,
  userPlan,
}: {
  idPrefix: string;
  value: ScheduleScanOptions;
  onChange: (value: ScheduleScanOptions) => void;
  userPlan: string | null;
}) {
  const t = useTranslations("profileDeveloper");
  const { confirm, confirmDialog } = useConfirm();
  const crawlCap =
    BILLING_ENABLED && userPlan !== null
      ? getCrawlPageSelectionLimit(userPlan)
      : null;
  const deep = value.mode === "deep";
  const chosen: readonly string[] = value.scanners ?? ALL_CATEGORIES;
  // Selectors the list has no checkbox for (an active probe set through the
  // API) ride along untouched rather than vanishing on the first toggle.
  const extras = chosen.filter(
    (name) => !(ALL_CATEGORIES as readonly string[]).includes(name),
  );
  const toggleScanner = (category: string, on: boolean) => {
    const picked = ALL_CATEGORIES.filter((c) =>
      c === category ? on : chosen.includes(c),
    );
    if (picked.length === 0) return;
    onChange({
      ...value,
      scanners:
        picked.length === ALL_CATEGORIES.length && extras.length === 0
          ? null
          : [...picked, ...extras],
    });
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="flex max-w-full flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-visibility`} className="text-xs">
            {t("schedules.visibility")}
          </Label>
          <select
            id={`${idPrefix}-visibility`}
            value={value.isPublic ? "public" : "private"}
            onChange={(e) =>
              onChange({ ...value, isPublic: e.target.value === "public" })
            }
            className={SELECT_CLASS}
          >
            <option value="private">{t("schedules.visibilityPrivate")}</option>
            <option value="public">{t("schedules.visibilityPublic")}</option>
          </select>
        </div>
        <div className="flex max-w-full flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-mode`} className="text-xs">
            {t("schedules.mode")}
          </Label>
          <select
            id={`${idPrefix}-mode`}
            value={value.mode}
            onChange={(e) =>
              onChange({
                ...value,
                mode: e.target.value === "deep" ? "deep" : "quick",
              })
            }
            className={SELECT_CLASS}
          >
            <option value="quick">{t("schedules.modeQuick")}</option>
            <option value="deep">{t("schedules.modeDeep")}</option>
          </select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {deep
          ? crawlCap && crawlCap > 0
            ? t("schedules.modeDeepCapped", { count: crawlCap })
            : t("schedules.modeDeepNote")
          : t("schedules.modeQuickNote")}
      </p>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <label className="flex min-h-6 items-center gap-2 text-sm text-foreground">
          <Checkbox
            checked={value.captureScreenshot}
            onCheckedChange={(on) =>
              onChange({ ...value, captureScreenshot: on === true })
            }
          />
          {t("schedules.screenshot")}
        </label>
        <label className="flex min-h-6 items-center gap-2 text-sm text-foreground">
          <Checkbox
            checked={value.portScan}
            onCheckedChange={(on) =>
              onChange({ ...value, portScan: on === true })
            }
          />
          {t("schedules.ports")}
        </label>
        <label className="flex min-h-6 items-center gap-2 text-sm text-foreground">
          <Checkbox
            checked={value.keepLatestOnly}
            onCheckedChange={(on) =>
              on === true
                ? confirm({
                    title: t("schedules.keepLatestConfirm"),
                    description: t("schedules.keepLatestNote"),
                    confirmLabel: t("schedules.keepLatest"),
                    danger: true,
                    onConfirm: () =>
                      onChange({ ...value, keepLatestOnly: true }),
                  })
                : onChange({ ...value, keepLatestOnly: false })
            }
          />
          {t("schedules.keepLatest")}
        </label>
        <label className="flex min-h-6 items-center gap-2 text-sm text-foreground">
          <Checkbox
            checked={value.aiReview}
            onCheckedChange={(on) =>
              onChange({ ...value, aiReview: on === true })
            }
          />
          {t("schedules.aiReview")}
        </label>
      </div>
      {value.portScan && (
        <p className="text-xs text-muted-foreground">
          {t("schedules.portsNote")}
        </p>
      )}
      {value.keepLatestOnly && (
        <p className="text-xs text-muted-foreground">
          {t("schedules.keepLatestNote")}
        </p>
      )}
      {value.aiReview && (
        <p className="text-xs text-muted-foreground">
          {t("schedules.aiReviewNote")}
        </p>
      )}
      <ScannerCategories
        idPrefix={idPrefix}
        chosen={chosen}
        all={value.scanners === null}
        onToggle={toggleScanner}
      />
      {confirmDialog}
    </div>
  );
}

/**
 * Change an existing schedule: its address, cadence, time of day and what it
 * scans. Mounted only while open, so each opening starts from the saved row
 * and a refetch cannot overwrite what is half typed. A teammate who may pause
 * the schedule edits its timing only: the address, visibility and scan
 * options are the owner's, and the API refuses them from anyone else.
 */
export function ScheduleEditDialog({
  schedule,
  isOwner,
  userPlan,
  minIntervalHours,
  onSave,
  onClose,
}: {
  schedule: ScheduleRow;
  isOwner: boolean;
  userPlan: string | null;
  minIntervalHours: number | null;
  onSave: (
    id: number,
    patch: Record<string, unknown>,
  ) => Promise<string | null>;
  onClose: () => void;
}) {
  const t = useTranslations("profileDeveloper");
  const [draft, setDraft] = useState<ScheduleEditDraft>(() =>
    editDraftOf(schedule),
  );
  const patch = buildSchedulePatch(schedule, draft, isOwner);
  const dirty = Object.keys(patch).length > 0;
  const freq = draft.frequency as ScheduleFrequency;
  const locked =
    freq !== schedule.frequency &&
    freq in FREQUENCIES &&
    isFrequencyLocked(freq, minIntervalHours);
  const set = (next: Partial<ScheduleEditDraft>) =>
    setDraft((prev) => ({ ...prev, ...next }));
  const { confirm, confirmDialog } = useConfirm();

  // Making a private schedule public exposes what its runs find, so that one
  // change asks first, on top of the dialog's own Save.
  const save = () => {
    if (patch.isPublic !== true) return onSave(schedule.id, patch);
    confirm({
      title: t("schedules.publicTitle"),
      description: t("schedules.publicBody", { url: schedule.url }),
      confirmLabel: t("schedules.publicConfirm"),
      onConfirm: async () => {
        const error = await onSave(schedule.id, patch);
        if (error) throw new Error(error);
        onClose();
      },
    });
    return KEEP_OPEN;
  };

  return (
    <>
      <EditDialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={t("schedules.editTitle")}
        size="md"
        dirty={dirty}
        canSave={dirty && !locked && draft.url.trim() !== ""}
        onSave={save}
      >
        <div className="grid gap-4">
          {isOwner ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="edit-schedule-url">
                {t("schedules.editUrl")}
              </Label>
              <Input
                id="edit-schedule-url"
                type="url"
                value={draft.url}
                onChange={(e) => set({ url: e.target.value })}
                className="font-mono"
                autoFocus
              />
            </div>
          ) : (
            <p className="wrap-anywhere font-mono text-sm text-foreground">
              {schedule.url}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-schedule-freq">
              {t("schedules.frequency")}
            </Label>
            <FrequencySelect
              id="edit-schedule-freq"
              value={draft.frequency}
              onChange={(frequency) => set({ frequency })}
              minIntervalHours={minIntervalHours}
              className="w-full sm:w-auto sm:self-start"
            />
            <TimeFields
              frequency={draft.frequency}
              hour={draft.hourLocal}
              onHourChange={(hourLocal) => set({ hourLocal })}
              dayOfWeek={draft.dayOfWeekLocal}
              onDayOfWeekChange={(dayOfWeekLocal) => set({ dayOfWeekLocal })}
              dayOfMonth={draft.dayOfMonthLocal}
              onDayOfMonthChange={(dayOfMonthLocal) => set({ dayOfMonthLocal })}
            />
          </div>
          {isOwner ? (
            <ScanOptionsFields
              idPrefix="edit-schedule"
              value={draft.options}
              onChange={(options) => set({ options })}
              userPlan={userPlan}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("schedules.editOwnerOnly")}
            </p>
          )}
        </div>
      </EditDialog>
      {confirmDialog}
    </>
  );
}

/**
 * The Schedules page's panel. Purely presentational: useSchedulesManager owns
 * the form state, the API calls, and the confirmation. Frequency + time-of-day pickers are UTC-agnostic
 * from the caller's perspective -- everything here is local-time, the
 * shell converts to UTC once at submit (see schedule-time-utils.ts).
 */
export function SchedulesSection({
  loadingRows,
  schedules,
  scheduleUrl,
  onScheduleUrlChange,
  scheduleFreq,
  onScheduleFreqChange,
  scheduleHourLocal,
  onScheduleHourLocalChange,
  scheduleDayOfWeekLocal,
  onScheduleDayOfWeekLocalChange,
  scheduleDayOfMonthLocal,
  onScheduleDayOfMonthLocalChange,
  addingSchedule,
  loadFailed = false,
  onRetryLoad,
  onAddSchedule,
  onSaveScheduleEdit,
  onRequestConfirm,
  scheduleTimestamp,
  userPlan,
  minIntervalHours,
  onToggleSchedule,
  togglingScheduleId,
  onRunSchedule,
  startingScheduleId,
  currentUserId,
  teams,
  assigningTeamScheduleId,
  onAssignScheduleTeam,
}: SchedulesSectionProps & {
  /** The loading picture's rows, drawn where the list goes. */
  loadingRows?: ReactNode;
}) {
  const t = useTranslations("profileDeveloper");
  const fmt = useFormatters();
  const teamLabel = (teamId: number) =>
    teams.all.find((team) => team.id === teamId)?.name ?? t("schedules.aTeam");
  const formatScheduleTime = (iso: string | null) =>
    iso ? (fmt.dateTime(iso) ?? iso) : t("schedules.never");
  const [scanOptions, setScanOptions] = useState<ScheduleScanOptions>(() => ({
    ...DEFAULT_SCAN_OPTIONS,
    ...scanOptionsFromQuery(getQueryParam),
  }));
  const [editingId, setEditingId] = useState<number | null>(null);
  const editTarget =
    editingId === null
      ? null
      : (schedules.find((s) => s.id === editingId) ?? null);
  // Self-hosted with billing off: every frequency is unlocked, same as
  // every other plan-gated feature in this codebase (see
  // userMeetsScheduleFrequency in lib/billing/plan-limits.ts).
  const isLocked =
    scheduleFreq in FREQUENCIES &&
    isFrequencyLocked(scheduleFreq as ScheduleFrequency, minIntervalHours);
  const requiredPlanName = isLocked
    ? planNameFor(scheduleFreq as ScheduleFrequency)
    : null;

  return (
    <section data-skeleton-section="schedules" className="flex flex-col gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("schedules.heading")}
          </h2>
          <InfoHint label={t("schedules.hintLabel")}>
            <span className="block">{t("schedules.hintRuns")}</span>
            {teams.assignable.length > 0 && (
              <span className="mt-2 block">{t("schedules.hintTeam")}</span>
            )}
          </InfoHint>
        </div>
        <p className="text-sm text-muted-foreground mt-0.5">
          {t("schedules.intro")}
        </p>
      </div>
      <Card className="border-border/50 bg-card/50">
        <CardContent className="pt-6 space-y-4">
          {/* Add schedule form */}
          <div
            {...tourAnchor("schedulesForm")}
            className="flex flex-col gap-3 p-4 rounded-lg border border-border bg-secondary/30"
          >
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex-1 min-w-0">
                <Label htmlFor="schedule-url" className="sr-only">
                  {t("schedules.urlLabel")}
                </Label>
                <Input
                  id="schedule-url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="https://example.com"
                  value={scheduleUrl}
                  onChange={(e) => onScheduleUrlChange(e.target.value)}
                  className="bg-card h-10 w-full"
                />
              </div>
              <div>
                <Label htmlFor="schedule-freq" className="sr-only">
                  {t("schedules.frequency")}
                </Label>
                <FrequencySelect
                  id="schedule-freq"
                  value={scheduleFreq}
                  onChange={onScheduleFreqChange}
                  minIntervalHours={minIntervalHours}
                  className="w-full sm:w-auto"
                />
              </div>
              <Button
                disabled={
                  !scheduleUrl || addingSchedule || isLocked || loadFailed
                }
                onClick={() => onAddSchedule(scanOptions)}
                className="shrink-0"
              >
                {addingSchedule ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span className="ml-1.5">{t("schedules.add")}</span>
              </Button>
            </div>

            {/* Time-of-day controls: shown/hidden per frequency. Values are
                local-time; the shell converts to UTC at submit. */}
            <TimeFields
              frequency={scheduleFreq}
              hour={scheduleHourLocal}
              onHourChange={onScheduleHourLocalChange}
              dayOfWeek={scheduleDayOfWeekLocal}
              onDayOfWeekChange={onScheduleDayOfWeekLocalChange}
              dayOfMonth={scheduleDayOfMonthLocal}
              onDayOfMonthChange={onScheduleDayOfMonthLocalChange}
            />

            <ScanOptionsFields
              idPrefix="schedule"
              value={scanOptions}
              onChange={setScanOptions}
              userPlan={userPlan}
            />

            {isLocked && requiredPlanName && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t.rich("schedules.needsPlan", {
                  cadence: frequencyLabel(scheduleFreq, t) ?? "",
                  plan: requiredPlanName,
                  link: (chunks) => (
                    <Link
                      href={ROUTES.PRICING}
                      className="text-primary hover:underline"
                    >
                      {chunks}
                    </Link>
                  ),
                })}
              </p>
            )}
          </div>

          {/* Schedule list */}
          {loadingRows ? (
            loadingRows
          ) : loadFailed ? (
            <div className="flex flex-col items-start gap-3">
              <InlineAlert tone="error">
                {t("schedules.loadFailed")}
              </InlineAlert>
              {onRetryLoad && (
                <Button variant="outline" size="sm" onClick={onRetryLoad}>
                  {t("retry")}
                </Button>
              )}
            </div>
          ) : schedules.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2 max-w-prose leading-relaxed">
              {t("schedules.empty")}
            </p>
          ) : (
            <div
              {...tourAnchor("schedulesList")}
              className="rounded-lg border border-border divide-y divide-border/60 overflow-hidden"
            >
              {schedules.map((sch) => {
                const nextRun = scheduleTimestamp(sch, "next_run");
                const lastRun = scheduleTimestamp(sch, "last_run");
                const isPaused = sch.active === false;
                const status = scheduleStatus(sch, t);
                const isToggling = togglingScheduleId === sch.id;
                const crawls = sch.mode === "deep";

                // Pause and delete both need canWrite on the server, and this
                // list mixes the caller's own schedules with ones a teammate
                // shared into a team. Same mirror of getTeamResourceAccess the
                // webhooks list uses: the owner, or a co-member whose role
                // grants manage_scans, which is what teams.assignable holds.
                // Drawn on every row before this, so a viewer-role co-member
                // was offered both and refused by both.
                const isWritable =
                  (currentUserId !== null && sch.user_id === currentUserId) ||
                  (sch.team_id != null &&
                    teams.assignable.some((t) => t.id === sch.team_id));
                return (
                  <div
                    key={sch.id}
                    // The controls take their own line below sm, same reasoning
                    // as the webhook and domain rows: the team picker plus
                    // pause and delete is more than a 320px screen can hold
                    // beside a full URL.
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 hover:bg-muted/30 transition-colors"
                  >
                    <CalendarClock
                      className={cn(
                        "h-4 w-4 shrink-0",
                        isPaused ? "text-muted-foreground" : "text-primary",
                      )}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground truncate font-mono">
                        {sch.url}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                        <Badge
                          variant="secondary"
                          className="text-[10px] px-1.5 py-0 uppercase font-semibold"
                        >
                          {/* The raw frequency enum ("weekly") is an
                              implementation detail, not copy -- shown only if
                              a value ever lands outside the known set. */}
                          {frequencyLabel(sch.frequency, t) ??
                            t("schedules.custom")}
                        </Badge>
                        {isPaused && (
                          <Badge
                            variant="outline"
                            className="text-[10px] px-1.5 py-0 uppercase font-semibold border-[hsl(var(--warning))]/40 text-[hsl(var(--warning))]"
                          >
                            {t("schedules.paused")}
                          </Badge>
                        )}
                        {sch.team_id != null && (
                          <Badge
                            variant="outline"
                            className="gap-1 border-primary/20 bg-primary/10 px-1.5 py-0 text-[10px] font-semibold uppercase text-primary"
                          >
                            <Users className="h-2.5 w-2.5" aria-hidden="true" />
                            {teamLabel(sch.team_id)}
                          </Badge>
                        )}
                        <Badge
                          variant="outline"
                          className="gap-1 px-1.5 py-0 text-[10px] font-semibold uppercase"
                        >
                          {sch.is_public === true ? (
                            <Globe className="h-2.5 w-2.5" aria-hidden="true" />
                          ) : (
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                          )}
                          {sch.is_public === true
                            ? t("schedules.public")
                            : t("schedules.private")}
                        </Badge>
                        {crawls && (
                          <Badge
                            variant="outline"
                            className="px-1.5 py-0 text-[10px] font-semibold uppercase"
                          >
                            {t("schedules.crawls")}
                          </Badge>
                        )}
                        {nextRun && (
                          <span>
                            {t("schedules.next", {
                              when: formatScheduleTime(nextRun),
                            })}
                          </span>
                        )}
                        {lastRun && (
                          <span>
                            {t("schedules.last", {
                              when: formatScheduleTime(lastRun),
                            })}
                          </span>
                        )}
                      </div>
                      {status && (
                        <p className="mt-1 flex items-start gap-1.5 text-xs text-foreground">
                          <AlertTriangle
                            className={cn(
                              "mt-0.5 h-3 w-3 shrink-0",
                              status.kind === "failed"
                                ? "text-destructive"
                                : "text-[hsl(var(--warning))]",
                            )}
                            aria-hidden="true"
                          />
                          <Link
                            href={`${ROUTES.HISTORY}?q=${encodeURIComponent(sch.url)}`}
                            className="-my-1.5 block min-w-0 rounded-sm py-1.5 text-balance underline-offset-2 hover:underline"
                          >
                            {status.text}
                          </Link>
                        </p>
                      )}
                    </div>
                    <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto sm:shrink-0">
                      {/* Owner only: PATCH /api/v3/schedules refuses a team
                          change from a co-member, even one whose role lets
                          them pause and delete the same schedule. */}
                      {teams.loaded &&
                        currentUserId !== null &&
                        sch.user_id === currentUserId && (
                          <TeamAssignSelect
                            className="mr-1"
                            teams={teams.assignable}
                            value={sch.team_id ?? null}
                            currentTeamName={
                              sch.team_id != null
                                ? teamLabel(sch.team_id)
                                : null
                            }
                            busy={assigningTeamScheduleId === sch.id}
                            label={t("schedules.teamFor", { url: sch.url })}
                            description={t("schedules.teamDescription")}
                            onChange={(teamId) =>
                              onAssignScheduleTeam(sch.id, teamId)
                            }
                          />
                        )}
                      {!isPaused &&
                        currentUserId !== null &&
                        sch.user_id === currentUserId && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-11 w-11 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground shrink-0"
                            disabled={startingScheduleId === sch.id}
                            onClick={() => onRunSchedule(sch.id)}
                            title={t("schedules.runNow")}
                            aria-label={t("schedules.runNowAria", {
                              url: sch.url,
                            })}
                          >
                            {startingScheduleId === sch.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        )}
                      {isWritable && onSaveScheduleEdit && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-11 w-11 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground shrink-0"
                          onClick={() => setEditingId(sch.id)}
                          aria-label={t("schedules.editAria", { url: sch.url })}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {isWritable && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-11 w-11 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground shrink-0"
                          disabled={isToggling}
                          onClick={() => onToggleSchedule(sch.id, isPaused)}
                          aria-label={
                            isPaused
                              ? t("schedules.resumeAria", { url: sch.url })
                              : t("schedules.pauseAria", { url: sch.url })
                          }
                        >
                          {isToggling ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : isPaused ? (
                            <Play className="h-3.5 w-3.5" />
                          ) : (
                            <Pause className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      )}
                      {isWritable && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-11 w-11 sm:h-7 sm:w-7 text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                          onClick={() =>
                            onRequestConfirm({
                              kind: "delete-schedule",
                              id: sch.id,
                              label: sch.url,
                            })
                          }
                          aria-label={t("schedules.deleteAria", {
                            url: sch.url,
                          })}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {editTarget && onSaveScheduleEdit && (
        <ScheduleEditDialog
          schedule={editTarget}
          isOwner={
            currentUserId !== null && editTarget.user_id === currentUserId
          }
          userPlan={userPlan}
          minIntervalHours={minIntervalHours}
          onSave={onSaveScheduleEdit}
          onClose={() => setEditingId(null)}
        />
      )}
    </section>
  );
}
