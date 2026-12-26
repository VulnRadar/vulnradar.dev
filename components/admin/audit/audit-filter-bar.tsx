"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  Layers,
  ListFilter,
  ShieldAlert,
  Tag,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useAreaLabel,
  useEventLabel,
} from "@/components/admin/audit/use-audit-words";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/ui/utils";
import { FilterChips } from "@/components/admin/shared/filter-chips";
import {
  FilterSelect,
  filterTriggerClass,
  ListSearchInput,
} from "@/components/shared/list-filter-bar";
import { focusRing } from "@/components/admin/audit/audit-row";
import {
  AUDIT_AREA_GROUPS,
  AUDIT_RANGE_LABELS,
  AUDIT_WHO_LABELS,
  EMPTY_AUDIT_FILTERS,
  NEEDS_ATTENTION_SEVERITIES,
  auditEventOptions,
  auditFilterChips,
  type AuditFilterChip,
  type AuditFilters,
  type AuditPerson,
  type AuditRange,
  type AuditWho,
} from "@/components/admin/audit/audit-filters";
import { AUDIT_SEVERITIES, type AuditSeverity } from "@/lib/audit/events";
import { getAuditEventDef } from "@/lib/audit/registry";

const WHO_IDS = Object.keys(AUDIT_WHO_LABELS) as AuditWho[];

const RANGES = Object.keys(AUDIT_RANGE_LABELS) as AuditRange[];

function sameSeverities(a: AuditSeverity[], b: AuditSeverity[]): boolean {
  return a.length === b.length && a.every((s) => b.includes(s));
}

function useSeverityTriggerLabel() {
  const t = useTranslations("adminActivity");
  return (severity: AuditSeverity[]) => {
    if (severity.length === 0) return t("filter.anySeverity");
    if (sameSeverities(severity, NEEDS_ATTENTION_SEVERITIES)) {
      return t("filter.needsAttention");
    }
    return severity.map((s) => t(`severity.${s}`)).join(", ");
  };
}

/** The words of one chip, by the key auditFilterChips gives it. */
function useChipLabel() {
  const t = useTranslations("adminActivity");
  const areaLabel = useAreaLabel();
  const eventLabel = useEventLabel();
  return (chip: AuditFilterChip, filters: AuditFilters): string => {
    const person = (p: AuditPerson) =>
      p.label === `user #${p.id}`
        ? t("userNumber", { id: String(p.id) })
        : p.label;
    switch (chip.key) {
      case "who":
        return t("chip.who", { value: t(`who.${filters.who}`) });
      case "area":
        return t("chip.area", { value: areaLabel(filters.category) });
      case "severity":
        return t("chip.severity", {
          value: filters.severity.map((s) => t(`severity.${s}`)).join(", "),
        });
      case "event":
        return t("chip.event", {
          value: eventLabel(filters.event),
        });
      case "range": {
        const { range, from, to } = filters;
        if (range !== "custom") return t(`range.${range}`);
        if (from && to) return t("chip.between", { from, to });
        return from
          ? t("chip.from", { date: from })
          : t("chip.until", { date: to });
      }
      case "person":
        return t("chip.involving", { name: person(filters.person!) });
      case "admin":
        return t("chip.by", { name: person(filters.admin!) });
      case "target":
        return t("chip.on", { name: person(filters.target!) });
      case "requestId":
        return t("chip.request", { id: filters.requestId.trim() });
      case "ip":
        return t("chip.ip", { ip: filters.ip.trim() });
      default:
        return chip.label;
    }
  };
}

interface ControlsProps {
  value: AuditFilters;
  onChange: (patch: Partial<AuditFilters>) => void;
  /** Stacked and labelled, for the phone's sheet; otherwise one wrapping row. */
  stacked?: boolean;
}

function Field({
  label,
  stacked,
  children,
}: {
  label: string;
  stacked: boolean;
  children: React.ReactNode;
}) {
  if (!stacked) return <>{children}</>;
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function AreaPicker({ value, onChange, stacked }: ControlsProps) {
  const t = useTranslations("adminActivity");
  const areaLabel = useAreaLabel();
  return (
    <FilterSelect
      icon={Layers}
      label={t("filter.byArea")}
      value={value.category}
      active={value.category !== "all"}
      className={stacked ? "w-full" : undefined}
      onChange={(category) => {
        // An exact event wins over an area on the server, so an event
        // from another area has to go or the area would do nothing.
        const keep =
          category === "all" ||
          getAuditEventDef(value.event)?.subsystem === category;
        onChange({ category, ...(keep ? {} : { event: "" }) });
      }}
    >
      <option value="all">{t("filter.anyArea")}</option>
      {AUDIT_AREA_GROUPS.map((group) => (
        <optgroup key={group.id} label={t(`areaGroups.${group.id}`)}>
          {group.areas.map((id) => (
            <option key={id} value={id}>
              {areaLabel(id)}
            </option>
          ))}
        </optgroup>
      ))}
    </FilterSelect>
  );
}

function SeverityPicker({ value, onChange, stacked }: ControlsProps) {
  const t = useTranslations("adminActivity");
  const severityTriggerLabel = useSeverityTriggerLabel();
  const active = value.severity.length > 0;
  const toggle = (severity: AuditSeverity, on: boolean) => {
    const next = on
      ? [...value.severity, severity]
      : value.severity.filter((s) => s !== severity);
    // Keep the closed list's order so the same choice is always the same URL.
    onChange({ severity: AUDIT_SEVERITIES.filter((s) => next.includes(s)) });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            filterTriggerClass(active),
            stacked && "w-full justify-between",
          )}
        >
          <span className="flex items-center gap-2">
            <ShieldAlert aria-hidden className="h-4 w-4" />
            <span className="sr-only">{t("filter.bySeverity")} </span>
            <span>{severityTriggerLabel(value.severity)}</span>
          </span>
          <ChevronDown aria-hidden className="h-4 w-4 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuItem
          onSelect={() => onChange({ severity: NEEDS_ATTENTION_SEVERITIES })}
        >
          {t("filter.needsAttention")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onChange({ severity: [] })}>
          {t("filter.anySeverity")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {AUDIT_SEVERITIES.map((severity) => (
          <DropdownMenuCheckboxItem
            key={severity}
            checked={value.severity.includes(severity)}
            // Stay open: choosing two severities is two clicks, not two openings.
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) => toggle(severity, on === true)}
          >
            {t(`severity.${severity}`)}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EventPicker({ value, onChange, stacked }: ControlsProps) {
  const t = useTranslations("adminActivity");
  const eventLabel = useEventLabel();
  const locale = useLocale();
  const options = auditEventOptions(value.category)
    .map((option) => ({ ...option, label: eventLabel(option.name) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
  // An event outside the current area still has to show, or the select would
  // read as "Any event" while filtering on it.
  const known = options.some((o) => o.name === value.event);
  return (
    <FilterSelect
      icon={Tag}
      label={t("filter.byEvent")}
      value={value.event}
      active={value.event !== ""}
      className={cn("max-w-full", stacked && "w-full")}
      onChange={(event) => onChange({ event })}
    >
      <option value="">{t("filter.anyEvent")}</option>
      {value.event !== "" && !known && (
        <option value={value.event}>{eventLabel(value.event)}</option>
      )}
      {options.map((option) => (
        <option key={option.name} value={option.name}>
          {option.label}
        </option>
      ))}
    </FilterSelect>
  );
}

function RangePicker({ value, onChange, stacked }: ControlsProps) {
  const t = useTranslations("adminActivity");
  return (
    <FilterSelect
      icon={CalendarDays}
      label={t("filter.byDate")}
      value={value.range}
      active={value.range !== "all"}
      className={stacked ? "w-full" : undefined}
      onChange={(range) => {
        const next = range as AuditRange;
        onChange(
          next === "custom"
            ? { range: next }
            : { range: next, from: "", to: "" },
        );
      }}
    >
      {RANGES.map((range) => (
        <option key={range} value={range}>
          {t(`range.${range}`)}
        </option>
      ))}
    </FilterSelect>
  );
}

/** Two day pickers, shown once the range is custom. Days are UTC, which the labels say. */
function CustomRange({ value, onChange, stacked }: ControlsProps) {
  const id = useId();
  const t = useTranslations("adminActivity");
  if (value.range !== "custom") return null;
  return (
    <div
      className={cn(
        "flex gap-3",
        stacked ? "flex-col" : "flex-row flex-wrap items-end",
      )}
    >
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-from`} className="text-xs text-muted-foreground">
          {t("filter.fromDay")}
        </Label>
        <Input
          id={`${id}-from`}
          type="date"
          value={value.from}
          max={value.to || undefined}
          onChange={(e) => onChange({ from: e.target.value })}
          className="h-11 sm:h-10 sm:w-40"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-to`} className="text-xs text-muted-foreground">
          {t("filter.toDay")}
        </Label>
        <Input
          id={`${id}-to`}
          type="date"
          value={value.to}
          min={value.from || undefined}
          onChange={(e) => onChange({ to: e.target.value })}
          className="h-11 sm:h-10 sm:w-40"
        />
      </div>
    </div>
  );
}

/**
 * Every control but the search box, which is always on screen. Used twice:
 * as one wrapping row from sm up, and stacked inside the phone's sheet.
 */
export function AuditFilterControls({
  value,
  onChange,
  stacked = false,
}: ControlsProps) {
  const t = useTranslations("adminActivity");
  const props = { value, onChange, stacked };
  return (
    <div className={cn(stacked ? "space-y-4" : "flex flex-col gap-3")}>
      <Field label={t("filter.who")} stacked={stacked}>
        <FilterChips
          options={WHO_IDS.map((id) => ({ id, label: t(`who.${id}`) }))}
          value={value.who}
          onChange={(who) => onChange({ who })}
          label={t("filter.whoLabel")}
        />
      </Field>
      <div
        className={cn(
          stacked ? "space-y-4" : "flex flex-wrap items-center gap-2",
        )}
      >
        <Field label={t("filter.area")} stacked={stacked}>
          <AreaPicker {...props} />
        </Field>
        <Field label={t("filter.severity")} stacked={stacked}>
          <SeverityPicker {...props} />
        </Field>
        <Field label={t("filter.event")} stacked={stacked}>
          <EventPicker {...props} />
        </Field>
        <Field label={t("filter.date")} stacked={stacked}>
          <RangePicker {...props} />
        </Field>
      </div>
      <CustomRange {...props} />
    </div>
  );
}

function FilterChip({
  label,
  onClear,
}: {
  label: string;
  onClear: () => void;
}) {
  const t = useTranslations("adminActivity");
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 py-1 pl-3 pr-1 text-xs font-medium text-primary">
      <span className="break-words">{label}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={t("filter.remove", { label })}
        className={cn(
          "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-primary/15",
          focusRing,
        )}
      >
        <X className="h-3 w-3" aria-hidden="true" />
      </button>
    </span>
  );
}

/** The phone's filters: a draft that only reaches the log when Apply is pressed. */
function FilterSheetBody({
  initial,
  onApply,
  onClose,
}: {
  initial: AuditFilters;
  onApply: (next: AuditFilters) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const t = useTranslations("adminActivity");
  return (
    <>
      <SheetHeader>
        <SheetTitle>{t("filter.title")}</SheetTitle>
        <SheetDescription>{t("filter.sheetDescription")}</SheetDescription>
      </SheetHeader>
      <SheetBody className="overflow-y-auto">
        <AuditFilterControls
          stacked
          value={draft}
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        />
      </SheetBody>
      <SheetFooter>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          onClick={() => setDraft((d) => ({ ...EMPTY_AUDIT_FILTERS, q: d.q }))}
        >
          {t("filter.clear")}
        </Button>
        <Button
          type="button"
          className="h-11"
          onClick={() => {
            onApply(draft);
            onClose();
          }}
        >
          {t("filter.apply")}
        </Button>
      </SheetFooter>
    </>
  );
}

/**
 * The audit log's filter bar, for AuditLog's `filterBar` slot. One search box
 * always; from sm the controls sit under it, and on a phone they live behind a
 * "Filters (n)" button that opens a bottom sheet with an Apply button.
 */
export function AuditFilterBar({
  filters,
  onChange,
}: {
  filters: AuditFilters;
  onChange: (next: AuditFilters) => void;
}) {
  const t = useTranslations("adminActivity");
  const chipLabel = useChipLabel();
  const [searchInput, setSearchInput] = useState(filters.q);
  const [appliedQ, setAppliedQ] = useState(filters.q);
  const [sheetOpen, setSheetOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(filters);
  useEffect(() => {
    latest.current = filters;
  });
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  // A search cleared from outside (Clear filters, a chip) clears the box too.
  if (filters.q !== appliedQ) {
    setAppliedQ(filters.q);
    setSearchInput(filters.q);
  }

  const onSearch = (q: string) => {
    setSearchInput(q);
    if (timer.current) clearTimeout(timer.current);
    // A request per keystroke is a query per keystroke against the whole log.
    timer.current = setTimeout(() => onChange({ ...latest.current, q }), 300);
  };
  // A pending search goes out with whatever else changed, so a click a moment
  // after typing does not throw the typed text away.
  const commit = (patch: Partial<AuditFilters>) => {
    if (timer.current) clearTimeout(timer.current);
    onChange({ ...filters, q: searchInput, ...patch });
  };

  const clearAll = () => {
    if (timer.current) clearTimeout(timer.current);
    onChange(EMPTY_AUDIT_FILTERS);
  };

  const chips = auditFilterChips(filters);
  const searchNote = filters.q.trim() !== "" && filters.range === "all";

  return (
    <div className="space-y-3" id="audit-filter-bar">
      <div className="flex items-center gap-2">
        <ListSearchInput
          value={searchInput}
          onChange={onSearch}
          placeholder={t("filter.searchPlaceholder")}
          label={t("filter.searchLabel")}
          className="min-w-0"
        />
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0 gap-2 sm:hidden"
          onClick={() => setSheetOpen(true)}
        >
          <ListFilter aria-hidden className="h-4 w-4" />
          {chips.length > 0
            ? t("filter.titleCount", { count: String(chips.length) })
            : t("filter.title")}
        </Button>
      </div>
      {searchNote && (
        <p className="text-xs text-muted-foreground">
          {t("filter.searchNote")}
        </p>
      )}

      <div className="hidden sm:block">
        <AuditFilterControls value={filters} onChange={commit} />
      </div>

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <FilterChip
              key={chip.key}
              label={chipLabel(chip, filters)}
              onClear={() => commit(chip.clear)}
            />
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8"
            onClick={clearAll}
          >
            {t("filter.clear")}
          </Button>
        </div>
      )}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className="max-sm:rounded-t-xl">
          <FilterSheetBody
            initial={filters}
            onApply={(next) => commit({ ...next, q: searchInput })}
            onClose={() => setSheetOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
