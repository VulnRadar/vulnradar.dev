"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  ChevronDown,
  Layers,
  ListFilter,
  ShieldAlert,
  Tag,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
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
  filterTriggerClass,
  ListSearchInput,
} from "@/components/shared/list-filter-bar";
import { focusRing } from "@/components/admin/audit/audit-row";
import { AUDIT_SUBSYSTEM_LABELS } from "@/components/admin/config";
import {
  AUDIT_AREA_GROUPS,
  AUDIT_RANGE_LABELS,
  AUDIT_SEVERITY_LABELS,
  AUDIT_WHO_LABELS,
  EMPTY_AUDIT_FILTERS,
  NEEDS_ATTENTION_SEVERITIES,
  auditEventOptions,
  auditFilterChips,
  type AuditFilters,
  type AuditRange,
  type AuditWho,
} from "@/components/admin/audit/audit-filters";
import { AUDIT_SEVERITIES, type AuditSeverity } from "@/lib/audit/events";
import { getAuditEventDef } from "@/lib/audit/registry";

const WHO_OPTIONS = (Object.keys(AUDIT_WHO_LABELS) as AuditWho[]).map((id) => ({
  id,
  label: AUDIT_WHO_LABELS[id],
}));

const RANGES = Object.keys(AUDIT_RANGE_LABELS) as AuditRange[];

function areaLabel(id: string): string {
  return (
    AUDIT_SUBSYSTEM_LABELS[id as keyof typeof AUDIT_SUBSYSTEM_LABELS] ?? id
  );
}

function sameSeverities(a: AuditSeverity[], b: AuditSeverity[]): boolean {
  return a.length === b.length && a.every((s) => b.includes(s));
}

function severityTriggerLabel(severity: AuditSeverity[]): string {
  if (severity.length === 0) return "Any severity";
  if (sameSeverities(severity, NEEDS_ATTENTION_SEVERITIES)) {
    return "Needs attention";
  }
  return severity.map((s) => AUDIT_SEVERITY_LABELS[s]).join(", ");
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
  const active = value.category !== "all";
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
            <Layers aria-hidden className="h-4 w-4" />
            <span className="sr-only">Filter by area: </span>
            <span>{active ? areaLabel(value.category) : "Any area"}</span>
          </span>
          <ChevronDown aria-hidden className="h-4 w-4 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-56">
        <DropdownMenuRadioGroup
          value={value.category}
          onValueChange={(category) => {
            // An exact event wins over an area on the server, so an event
            // from another area has to go or the area would do nothing.
            const keep =
              category === "all" ||
              getAuditEventDef(value.event)?.subsystem === category;
            onChange({ category, ...(keep ? {} : { event: "" }) });
          }}
        >
          <DropdownMenuRadioItem value="all">Any area</DropdownMenuRadioItem>
          {AUDIT_AREA_GROUPS.map((group) => (
            <div key={group.label}>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                {group.label}
              </DropdownMenuLabel>
              {group.areas.map((id) => (
                <DropdownMenuRadioItem key={id} value={id}>
                  {areaLabel(id)}
                </DropdownMenuRadioItem>
              ))}
            </div>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SeverityPicker({ value, onChange, stacked }: ControlsProps) {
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
            <span className="sr-only">Filter by severity: </span>
            <span>{severityTriggerLabel(value.severity)}</span>
          </span>
          <ChevronDown aria-hidden className="h-4 w-4 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuItem
          onSelect={() => onChange({ severity: NEEDS_ATTENTION_SEVERITIES })}
        >
          Needs attention
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onChange({ severity: [] })}>
          Any severity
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
            {AUDIT_SEVERITY_LABELS[severity]}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function EventPicker({ value, onChange, stacked }: ControlsProps) {
  const [open, setOpen] = useState(false);
  const options = auditEventOptions(value.category);
  const active = value.event !== "";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            filterTriggerClass(active),
            "max-w-full",
            stacked && "w-full justify-between",
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Tag aria-hidden className="h-4 w-4 shrink-0" />
            <span className="sr-only">Filter by event: </span>
            <span className="truncate">
              {active
                ? (getAuditEventDef(value.event)?.label ?? value.event)
                : "Any event"}
            </span>
          </span>
          <ChevronDown aria-hidden className="h-4 w-4 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[90vw] p-0">
        <Command>
          <CommandInput
            placeholder="Search events"
            aria-label="Search events"
          />
          <CommandList className="max-h-64">
            <CommandEmpty>No event matches.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="any event"
                onSelect={() => {
                  onChange({ event: "" });
                  setOpen(false);
                }}
              >
                Any event
                {!active && <Check aria-hidden className="ml-auto h-4 w-4" />}
              </CommandItem>
              {options.map((option) => (
                <CommandItem
                  key={option.name}
                  value={`${option.label} ${option.name}`}
                  onSelect={() => {
                    onChange({ event: option.name });
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0 flex-1 break-words">
                    {option.label}
                  </span>
                  {value.event === option.name && (
                    <Check aria-hidden className="h-4 w-4 shrink-0" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function RangePicker({ value, onChange, stacked }: ControlsProps) {
  const active = value.range !== "all";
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
            <CalendarDays aria-hidden className="h-4 w-4" />
            <span className="sr-only">Filter by date: </span>
            <span>{AUDIT_RANGE_LABELS[value.range]}</span>
          </span>
          <ChevronDown aria-hidden className="h-4 w-4 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={value.range}
          onValueChange={(range) => {
            const next = range as AuditRange;
            onChange(
              next === "custom"
                ? { range: next }
                : { range: next, from: "", to: "" },
            );
          }}
        >
          {RANGES.map((range) => (
            <DropdownMenuRadioItem key={range} value={range}>
              {AUDIT_RANGE_LABELS[range]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Two day pickers, shown once the range is custom. Days are UTC, which the labels say. */
function CustomRange({ value, onChange, stacked }: ControlsProps) {
  const id = useId();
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
          From (UTC day)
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
          To (UTC day)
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
  const props = { value, onChange, stacked };
  return (
    <div className={cn(stacked ? "space-y-4" : "flex flex-col gap-3")}>
      <Field label="Who" stacked={stacked}>
        <FilterChips
          options={WHO_OPTIONS}
          value={value.who}
          onChange={(who) => onChange({ who })}
          label="Filter the audit log by who acted"
        />
      </Field>
      <div
        className={cn(
          stacked ? "space-y-4" : "flex flex-wrap items-center gap-2",
        )}
      >
        <Field label="Area" stacked={stacked}>
          <AreaPicker {...props} />
        </Field>
        <Field label="Severity" stacked={stacked}>
          <SeverityPicker {...props} />
        </Field>
        <Field label="Event" stacked={stacked}>
          <EventPicker {...props} />
        </Field>
        <Field label="Date" stacked={stacked}>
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
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 py-1 pl-3 pr-1 text-xs font-medium text-primary">
      <span className="break-words">{label}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Remove the filter: ${label}`}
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
  return (
    <>
      <SheetHeader>
        <SheetTitle>Filters</SheetTitle>
        <SheetDescription>
          Choose what the audit log shows, then apply.
        </SheetDescription>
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
          Clear filters
        </Button>
        <Button
          type="button"
          className="h-11"
          onClick={() => {
            onApply(draft);
            onClose();
          }}
        >
          Apply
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
          placeholder="Search details, event, IP, staff or user"
          label="Search the audit log by details, event, IP, staff or user"
          className="min-w-0"
        />
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0 gap-2 sm:hidden"
          onClick={() => setSheetOpen(true)}
        >
          <ListFilter aria-hidden className="h-4 w-4" />
          Filters{chips.length > 0 ? ` (${chips.length})` : ""}
        </Button>
      </div>
      {searchNote && (
        <p className="text-xs text-muted-foreground">
          Search reads recent entries only. Pick a date range to look further
          back.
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
              label={chip.label}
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
            Clear filters
          </Button>
        </div>
      )}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[92dvh] max-sm:rounded-t-xl"
        >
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
