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
  Users,
} from "lucide-react";
import Link from "next/link";
import { ROUTES, BILLING_ENABLED } from "@/lib/config/client-constants";
import { hasFeatureAccess } from "@/components/modals/premium-upgrade-modal";
import { getPlanById } from "@/lib/billing/catalog";
import { formatDateTime } from "@/lib/ui/format-date";
import {
  FREQUENCIES,
  SCHEDULE_FREQUENCIES,
  type ScheduleFrequency,
} from "@/lib/scanner/schedule-timing";
import { useState } from "react";
import { EditDialog, KEEP_OPEN } from "@/components/shared/edit-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { getCrawlPageSelectionLimit } from "@/lib/billing/crawl-page-limits";
import { getQueryParam } from "@/lib/ui/url-state";
import { localHourLabel } from "./schedule-time-utils";
import {
  DEFAULT_SCAN_OPTIONS,
  buildSchedulePatch,
  editDraftOf,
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

const DAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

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
   *  knows yet, since the guess was "free" and that told a Pro Supporter
   *  their hourly scans needed an upgrade they had already paid for. */
  userPlan: string | null;
  /** Pause/resume a schedule in place. Not routed through the destructive
   *  confirm dialog: flipping it back is one click either way. */
  onToggleSchedule: (id: number, active: boolean) => void;
  /** Id of the schedule currently mid-toggle, for a per-row spinner. */
  togglingScheduleId: number | null;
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

// "Never" for a schedule that hasn't run yet isn't a date at all, so it
// stays a local wrapper around the shared formatter.
function formatScheduleTime(iso: string | null): string {
  if (!iso) return "Never";
  return formatDateTime(iso);
}

const SELECT_CLASS =
  "h-9 px-2.5 rounded-md border border-border bg-card text-foreground text-base sm:text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

function isFrequencyLocked(freq: ScheduleFrequency, userPlan: string | null) {
  const def = FREQUENCIES[freq];
  return (
    BILLING_ENABLED &&
    !!def.minPlan &&
    userPlan !== null &&
    !hasFeatureAccess(userPlan, def.minPlan)
  );
}

/** How often to scan. Shared by the add row and the edit dialog so the plan
 *  gate on hourly and 6-hourly reads the same in both. */
function FrequencySelect({
  id,
  value,
  onChange,
  userPlan,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  userPlan: string | null;
  className?: string;
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(SELECT_CLASS, "h-10 px-3", className)}
    >
      {SCHEDULE_FREQUENCIES.map((freq) => {
        const def = FREQUENCIES[freq];
        const locked = isFrequencyLocked(freq, userPlan);
        return (
          <option key={freq} value={freq} disabled={locked}>
            {def.label}
            {locked
              ? ` (${getPlanById(def.minPlan!)?.name ?? def.minPlan})`
              : ""}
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
  const showHour = frequency !== "hourly";
  const showDayOfWeek = frequency === "weekly";
  const showDayOfMonth = frequency === "monthly";
  if (!showHour && !showDayOfWeek && !showDayOfMonth) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {showDayOfWeek && (
        <select
          aria-label="Day of week"
          value={dayOfWeek}
          onChange={(e) => onDayOfWeekChange(Number(e.target.value))}
          className={SELECT_CLASS}
        >
          {DAY_LABELS.map((label, dow) => (
            <option key={dow} value={dow}>
              {label}
            </option>
          ))}
        </select>
      )}
      {showDayOfMonth && (
        <select
          aria-label="Day of month"
          value={dayOfMonth}
          onChange={(e) => onDayOfMonthChange(Number(e.target.value))}
          className={SELECT_CLASS}
        >
          {Array.from({ length: 28 }, (_, i) => i + 1).map((dom) => (
            <option key={dom} value={dom}>
              Day {dom}
            </option>
          ))}
        </select>
      )}
      {showHour && (
        <select
          aria-label="Time of day"
          value={hour}
          onChange={(e) => onHourChange(Number(e.target.value))}
          className={SELECT_CLASS}
        >
          {Array.from({ length: 24 }, (_, h) => h).map((h) => (
            <option key={h} value={h}>
              {localHourLabel(h)}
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
  const [expanded, setExpanded] = useState(false);
  const shown = expanded
    ? ALL_CATEGORIES
    : ALL_CATEGORIES.slice(0, SCANNER_PREVIEW_COUNT);
  const hidden = ALL_CATEGORIES.length - shown.length;
  const picked = ALL_CATEGORIES.filter((c) => chosen.includes(c)).length;
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-xs font-medium text-foreground">
        Scanner categories
      </legend>
      <p className="text-xs text-muted-foreground">
        {all
          ? `All ${ALL_CATEGORIES.length} selected. Untick to narrow it (at least one stays on).`
          : `${picked} of ${ALL_CATEGORIES.length} selected. At least one stays on.`}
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
            {CATEGORY_META[category]?.label ?? category}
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
            {expanded ? "Show fewer" : `Show ${hidden} more`}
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
  const crawlCap =
    BILLING_ENABLED && userPlan !== null
      ? getCrawlPageSelectionLimit(userPlan)
      : null;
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
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-visibility`} className="text-xs">
            Who can see the results
          </Label>
          <select
            id={`${idPrefix}-visibility`}
            value={value.isPublic ? "public" : "private"}
            onChange={(e) =>
              onChange({ ...value, isPublic: e.target.value === "public" })
            }
            className={SELECT_CLASS}
          >
            <option value="private">Private, only you and your team</option>
            <option value="public">Public, on the site&apos;s host page</option>
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-mode`} className="text-xs">
            How much of the site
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
            <option value="quick">Start page only</option>
            <option value="deep">Crawl the site</option>
          </select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {value.mode === "deep"
          ? `Follows links from the start page${crawlCap && crawlCap > 0 ? `, up to ${crawlCap} pages on your plan` : ""}.`
          : "Scans the start page only. Pick Crawl the site to cover the pages it links to."}
      </p>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <label className="flex min-h-6 items-center gap-2 text-sm text-foreground">
          <Checkbox
            checked={value.captureScreenshot}
            onCheckedChange={(on) =>
              onChange({ ...value, captureScreenshot: on === true })
            }
          />
          Capture a screenshot
        </label>
        <label className="flex min-h-6 items-center gap-2 text-sm text-foreground">
          <Checkbox
            checked={value.portScan}
            onCheckedChange={(on) =>
              onChange({ ...value, portScan: on === true })
            }
          />
          Scan common ports
        </label>
      </div>
      {value.portScan && (
        <p className="text-xs text-muted-foreground">
          Port scans only run against a domain you have verified.
        </p>
      )}
      <ScannerCategories
        idPrefix={idPrefix}
        chosen={chosen}
        all={value.scanners === null}
        onToggle={toggleScanner}
      />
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
  onSave,
  onClose,
}: {
  schedule: ScheduleRow;
  isOwner: boolean;
  userPlan: string | null;
  onSave: (
    id: number,
    patch: Record<string, unknown>,
  ) => Promise<string | null>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ScheduleEditDraft>(() =>
    editDraftOf(schedule),
  );
  const patch = buildSchedulePatch(schedule, draft, isOwner);
  const dirty = Object.keys(patch).length > 0;
  const freq = draft.frequency as ScheduleFrequency;
  const locked =
    freq !== schedule.frequency &&
    freq in FREQUENCIES &&
    isFrequencyLocked(freq, userPlan);
  const set = (next: Partial<ScheduleEditDraft>) =>
    setDraft((prev) => ({ ...prev, ...next }));
  const { confirm, confirmDialog } = useConfirm();

  // Making a private schedule public exposes what its runs find, so that one
  // change asks first, on top of the dialog's own Save.
  const save = () => {
    if (patch.isPublic !== true) return onSave(schedule.id, patch);
    confirm({
      title: "Make the results of this schedule public?",
      description: `From the next run, the results for ${schedule.url} are public, on the site's host page.`,
      confirmLabel: "Make public",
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
        title="Edit recurring scan"
        size="md"
        dirty={dirty}
        canSave={dirty && !locked && draft.url.trim() !== ""}
        onSave={save}
      >
        <div className="grid gap-4">
          {isOwner ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="edit-schedule-url">URL</Label>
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
            <p className="break-all font-mono text-sm text-foreground">
              {schedule.url}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="edit-schedule-freq">How often to scan</Label>
            <FrequencySelect
              id="edit-schedule-freq"
              value={draft.frequency}
              onChange={(frequency) => set({ frequency })}
              userPlan={userPlan}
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
              Only the person who created this schedule can change its address,
              who can see the results, or what it scans.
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
  onToggleSchedule,
  togglingScheduleId,
  currentUserId,
  teams,
  assigningTeamScheduleId,
  onAssignScheduleTeam,
}: SchedulesSectionProps) {
  const teamLabel = (teamId: number) =>
    teams.all.find((team) => team.id === teamId)?.name ?? "A team";
  const [scanOptions, setScanOptions] = useState<ScheduleScanOptions>(() => ({
    ...DEFAULT_SCAN_OPTIONS,
    ...scanOptionsFromQuery(getQueryParam),
  }));
  const [editingId, setEditingId] = useState<number | null>(null);
  const editTarget =
    editingId === null
      ? null
      : (schedules.find((s) => s.id === editingId) ?? null);
  const freqDef = FREQUENCIES[scheduleFreq as ScheduleFrequency];
  const requiredPlan = freqDef?.minPlan;
  // Self-hosted with billing off: every frequency is unlocked, same as
  // every other plan-gated feature in this codebase (see
  // userMeetsScheduleFrequency in lib/billing/plan-limits.ts).
  const isLocked = isFrequencyLocked(
    scheduleFreq as ScheduleFrequency,
    userPlan,
  );
  const requiredPlanName = requiredPlan
    ? (getPlanById(requiredPlan)?.name ?? requiredPlan)
    : null;

  return (
    <section data-skeleton-section="schedules" className="flex flex-col gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Recurring scans
          </h2>
          <InfoHint label="About recurring scans">
            <span className="block">
              Scheduled scans run automatically at the configured frequency.
              Results are saved to your scan history and any active webhooks
              will be notified.
            </span>
            {teams.assignable.length > 0 && (
              <span className="mt-2 block">
                Share one with a team and every co-member can see it and pause
                it.
              </span>
            )}
          </InfoHint>
        </div>
        <p className="text-sm text-muted-foreground mt-0.5">
          Re-scan a URL on a schedule and get told when something regresses.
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
                  URL to scan on a schedule
                </Label>
                <Input
                  id="schedule-url"
                  placeholder="https://example.com"
                  value={scheduleUrl}
                  onChange={(e) => onScheduleUrlChange(e.target.value)}
                  className="bg-card h-10 w-full"
                />
              </div>
              <div>
                <Label htmlFor="schedule-freq" className="sr-only">
                  How often to scan
                </Label>
                <FrequencySelect
                  id="schedule-freq"
                  value={scheduleFreq}
                  onChange={onScheduleFreqChange}
                  userPlan={userPlan}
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
                <span className="ml-1.5">Add</span>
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
                {freqDef.label} scans need the {requiredPlanName} plan.{" "}
                <Link
                  href={ROUTES.PRICING}
                  className="text-primary hover:underline"
                >
                  Upgrade
                </Link>
              </p>
            )}
          </div>

          {/* Schedule list */}
          {loadFailed ? (
            <div className="flex flex-col items-start gap-3">
              <InlineAlert tone="error">
                Your scheduled scans could not be loaded, so the list is not
                shown and nothing can be added until it is. They have not been
                removed.
              </InlineAlert>
              {onRetryLoad && (
                <Button variant="outline" size="sm" onClick={onRetryLoad}>
                  Retry
                </Button>
              )}
            </div>
          ) : schedules.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2 max-w-prose leading-relaxed">
              No recurring scans yet. Add a URL above to have it re-scanned on a
              schedule, so a regression shows up without anyone remembering to
              check.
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
                const status = scheduleStatus(sch);
                const isToggling = togglingScheduleId === sch.id;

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
                          {FREQUENCIES[sch.frequency as ScheduleFrequency]
                            ?.label ?? "Custom"}
                        </Badge>
                        {isPaused && (
                          <Badge
                            variant="outline"
                            className="text-[10px] px-1.5 py-0 uppercase font-semibold border-[hsl(var(--warning))]/40 text-[hsl(var(--warning))]"
                          >
                            Paused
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
                          {sch.is_public === true ? "Public" : "Private"}
                        </Badge>
                        {sch.mode === "deep" && (
                          <Badge
                            variant="outline"
                            className="px-1.5 py-0 text-[10px] font-semibold uppercase"
                          >
                            Crawls site
                          </Badge>
                        )}
                        {nextRun && (
                          <span>Next: {formatScheduleTime(nextRun)}</span>
                        )}
                        {lastRun && (
                          <span>Last: {formatScheduleTime(lastRun)}</span>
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
                            label={`Team for the scheduled scan of ${sch.url}`}
                            description="Your teammates can see and pause it."
                            onChange={(teamId) =>
                              onAssignScheduleTeam(sch.id, teamId)
                            }
                          />
                        )}
                      {isWritable && onSaveScheduleEdit && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-11 w-11 sm:h-7 sm:w-7 text-muted-foreground hover:text-foreground shrink-0"
                          onClick={() => setEditingId(sch.id)}
                          aria-label={`Edit scheduled scan for ${sch.url}`}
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
                          onClick={() => onToggleSchedule(sch.id, !isPaused)}
                          aria-label={
                            isPaused
                              ? `Resume scheduled scan for ${sch.url}`
                              : `Pause scheduled scan for ${sch.url}`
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
                          aria-label={`Delete scheduled scan for ${sch.url}`}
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
          onSave={onSaveScheduleEdit}
          onClose={() => setEditingId(null)}
        />
      )}
    </section>
  );
}
