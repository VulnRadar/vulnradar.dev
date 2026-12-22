"use client";

import { Fragment, useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Check, ChevronRight } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/ui/utils";
import { toggles } from "@/lib/ui/animations";
import { tourAnchor } from "@/lib/tour/anchors";
import type { Category } from "@/lib/scanner/types";
import { CHECK_FAMILIES } from "@/components/scanner/scan-target";
import {
  ACTIVE_PROBE_OPTIONS,
  type ActiveProbeId,
} from "@/lib/scanner/active-probe-catalog";
import { COMMON_PORT_COUNT, ROUTES } from "@/lib/config/client-constants";
import { useCategoryLabel } from "@/components/scanner/use-category-label";
import {
  PHONE_QUERY,
  useMediaQuery,
} from "@/components/shared/use-media-query";

const FOCUS_RING =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

/** The `scanForm` message for each family group CHECK_FAMILIES names. */
const GROUP_KEY: Record<string, string> = {
  Transport: "groupTransport",
  "Content & config": "groupContent",
  Network: "groupNetwork",
  "Code & supply chain": "groupCode",
};

/** "x-forwarded-host" and "Label" give "probeXForwardedHostLabel". */
const probeKey = (id: string, part: "Label" | "Description") =>
  `probe${id
    .split("-")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("")}${part}`;

export interface ScanOptionsPanelProps {
  /** Bulk takes the privacy choice only: no screenshot, sweep, families or login. */
  bulk?: boolean;
  /** A scan is running: every control is read-only. */
  disabled: boolean;
  keepPrivate: boolean;
  onKeepPrivate: (value: boolean) => void;
  privacyDisabled: boolean;
  /** The one sentence that says where this scan's findings end up. */
  privacyHint: string;
  screenshot: boolean;
  onScreenshot: (value: boolean) => void;
  /** A scan that signs in goes to an endpoint with no screenshot or sweep. */
  authDropsExtras: boolean;
  ports: boolean;
  onPorts: (value: boolean) => void;
  portsBlocked: boolean;
  portsHost: string | null;
  enabledFamilies: ReadonlySet<Category>;
  autoDisabledFamilies: ReadonlySet<Category>;
  effectiveFamilies: number;
  probeOnly: boolean;
  onToggleFamily: (id: Category) => void;
  onEnableAllFamilies: () => void;
  onDisableAllFamilies: () => void;
  selectedProbes: ReadonlySet<ActiveProbeId>;
  onToggleProbe: (id: ActiveProbeId) => void;
  /** Opens with the family or probe list already expanded. Tests use it. */
  defaultOpenSection?: "families" | "probes";
}

/**
 * Every optional setting of a scan, in plain language, one row each.
 *
 * Rendered inline under the form from sm up and inside a bottom sheet on a
 * phone, so it is the same list in both places and a phone loses nothing the
 * desktop has. The two lists that used to be popovers (check families and
 * active probes) expand inside their own row: a popover opened from inside a
 * sheet would be a second layer of overlay on a 390px screen.
 *
 * "Sign in first" is not a row here. It holds a typed password, and a sheet
 * unmounts its content when it closes, which would throw the login away while
 * the person believes it is attached to the scan. It stays a collapsible row
 * under this panel, and its chip sits with the others.
 */
export function ScanOptionsPanel(props: ScanOptionsPanelProps) {
  const t = useTranslations("scan");
  // The sheet has the room for the reason in full; the inline panel keeps the
  // short sentence, as the row used to.
  const phone = useMediaQuery(PHONE_QUERY);
  const tf = useTranslations("scanForm");
  const categoryLabel = useCategoryLabel();
  const [open, setOpen] = useState<"families" | "probes" | null>(
    props.defaultOpenSection ?? null,
  );
  const toggle = (which: "families" | "probes") =>
    setOpen((cur) => (cur === which ? null : which));

  const familiesTotal = CHECK_FAMILIES.length;
  const probesTotal = ACTIVE_PROBE_OPTIONS.length;
  // Only the probes listed here: one named by link (the API quality pass's
  // two) has no row to untick, so counting it read as "1 of 9" with none on.
  const probesOn = ACTIVE_PROBE_OPTIONS.filter((o) =>
    props.selectedProbes.has(o.id),
  ).length;

  const portsReason: ReactNode = props.authDropsExtras ? (
    tf("notWithLogin")
  ) : props.portsBlocked ? (
    <>
      {tf.rich(phone ? "portBlockedLong" : "portBlocked", {
        host: (chunks) => <span className="font-mono">{chunks}</span>,
        name: props.portsHost ?? "",
      })}{" "}
      <Link
        href={ROUTES.ATTACK_SURFACE}
        className={cn(
          "rounded-sm underline underline-offset-2 hover:text-foreground",
          FOCUS_RING,
        )}
      >
        {tf("portVerify")}
      </Link>
    </>
  ) : (
    tf("portSweepHint", { count: COMMON_PORT_COUNT })
  );

  return (
    <div className="divide-y divide-border/60" role="group">
      <SwitchRow
        id="scan-keep-private"
        title={t("keepPrivate")}
        description={props.privacyHint}
        checked={props.keepPrivate}
        onChange={props.onKeepPrivate}
        disabled={props.disabled || props.privacyDisabled}
      />
      {!props.bulk && (
        <>
          <SwitchRow
            id="scan-capture-screenshot"
            title={t("captureScreenshot")}
            description={
              props.authDropsExtras
                ? tf("notWithLogin")
                : t("captureScreenshotHint")
            }
            checked={props.screenshot && !props.authDropsExtras}
            onChange={props.onScreenshot}
            disabled={props.disabled || props.authDropsExtras}
          />
          <SwitchRow
            id="scan-port-scan"
            title={t("scanPorts")}
            description={portsReason}
            descriptionId="scan-port-scan-blocked"
            checked={props.ports && !props.portsBlocked}
            onChange={props.onPorts}
            disabled={props.disabled || props.portsBlocked}
            muted={props.portsBlocked}
          />

          <div>
            <ExpandRow
              title={tf("familiesHeading")}
              description={tf("optFamiliesBlurb")}
              value={tf("optOf", {
                enabled: props.effectiveFamilies,
                total: familiesTotal,
              })}
              open={open === "families"}
              onToggle={() => toggle("families")}
              ariaLabel={tf("familiesAria", {
                enabled: props.effectiveFamilies,
                total: familiesTotal,
              })}
              anchor
            >
              <div className="mb-1 flex items-center justify-between gap-2 px-1">
                <p className="text-xs text-muted-foreground">
                  {tf("familiesCount", {
                    enabled: props.effectiveFamilies,
                    total: familiesTotal,
                  })}
                  {props.probeOnly && `. ${tf("familiesRawIp")}`}
                </p>
                <button
                  type="button"
                  disabled={props.disabled}
                  onClick={
                    props.effectiveFamilies === 0
                      ? props.onEnableAllFamilies
                      : props.onDisableAllFamilies
                  }
                  className={cn(
                    "min-h-8 rounded-md px-2 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:opacity-50",
                    FOCUS_RING,
                  )}
                >
                  {props.effectiveFamilies === 0
                    ? tf("enableAll")
                    : tf("disableAll")}
                </button>
              </div>
              <div className="grid gap-x-3 sm:grid-cols-2">
                {CHECK_FAMILIES.map(({ id, group, requiresTls }, i) => {
                  const autoOff =
                    !!requiresTls && props.autoDisabledFamilies.has(id);
                  const active = !autoOff && props.enabledFamilies.has(id);
                  const blurb = t.has(`category.${id}.blurb`)
                    ? t(`category.${id}.blurb`)
                    : "";
                  const newGroup =
                    i === 0 || CHECK_FAMILIES[i - 1].group !== group;
                  return (
                    <Fragment key={id}>
                      {newGroup && (
                        <p
                          className={cn(
                            "px-2 pb-1 text-xs font-semibold text-muted-foreground sm:col-span-2",
                            i > 0 ? "pt-3" : "pt-1",
                          )}
                        >
                          {tf(GROUP_KEY[group] ?? "groupNetwork")}
                        </p>
                      )}
                      <CheckRow
                        label={categoryLabel(id)}
                        blurb={blurb}
                        active={active}
                        off={autoOff}
                        disabled={props.disabled || autoOff}
                        onClick={() => props.onToggleFamily(id)}
                      />
                    </Fragment>
                  );
                })}
              </div>
            </ExpandRow>
          </div>

          <div>
            <ExpandRow
              title={tf("probesHeading")}
              description={tf("probesNote")}
              value={tf("optOf", {
                enabled: probesOn,
                total: probesTotal,
              })}
              open={open === "probes"}
              onToggle={() => toggle("probes")}
              ariaLabel={tf("probesAria", {
                enabled: probesOn,
                total: probesTotal,
              })}
            >
              <div className="grid gap-x-3 sm:grid-cols-2">
                {ACTIVE_PROBE_OPTIONS.map(({ id }) => (
                  <CheckRow
                    key={id}
                    label={tf(probeKey(id, "Label"))}
                    blurb={tf(probeKey(id, "Description"))}
                    active={props.selectedProbes.has(id)}
                    off={false}
                    disabled={props.disabled}
                    onClick={() => props.onToggleProbe(id)}
                  />
                ))}
              </div>
            </ExpandRow>
          </div>
        </>
      )}
    </div>
  );
}

function SwitchRow({
  id,
  title,
  description,
  descriptionId,
  checked,
  onChange,
  disabled,
  muted,
}: {
  id: string;
  title: string;
  description: ReactNode;
  descriptionId?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
  muted?: boolean;
}) {
  const autoId = useId();
  const descId = descriptionId ?? `${autoId}-desc`;
  return (
    <div className="flex items-start gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <label
          htmlFor={id}
          className={cn(
            "block text-sm font-medium",
            muted ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {title}
        </label>
        <p
          id={descId}
          className="mt-0.5 text-xs leading-relaxed text-muted-foreground"
        >
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-describedby={descId}
        className="mt-0.5"
      />
    </div>
  );
}

function ExpandRow({
  title,
  description,
  value,
  open,
  onToggle,
  ariaLabel,
  anchor,
  children,
}: {
  title: string;
  description: string;
  value: string;
  open: boolean;
  onToggle: () => void;
  ariaLabel: string;
  anchor?: boolean;
  children: ReactNode;
}) {
  const panelId = useId();
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={ariaLabel}
        {...(anchor ? tourAnchor("scanFamilies") : {})}
        className={cn(
          "flex min-h-11 w-full items-start gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/30",
          FOCUS_RING,
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-foreground">
            {title}
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
            {description}
          </span>
        </span>
        <span className="mt-0.5 flex shrink-0 items-center gap-1 text-sm tabular-nums text-muted-foreground">
          {value}
          <ChevronRight
            aria-hidden
            className={cn(
              "h-4 w-4 transition-transform duration-150 motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
        </span>
      </button>
      {open && (
        <div id={panelId} className="px-3 pb-3">
          {children}
        </div>
      )}
    </>
  );
}

function CheckRow({
  label,
  blurb,
  active,
  off,
  disabled,
  onClick,
}: {
  label: string;
  blurb: string;
  active: boolean;
  off: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        `group relative flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left ${toggles.control}`,
        active && "bg-primary/5 hover:bg-primary/10",
        !active && !off && "hover:bg-muted/60",
        off && "cursor-not-allowed opacity-40",
        disabled && !off && "cursor-not-allowed opacity-50",
        FOCUS_RING,
      )}
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span
          className={cn(
            "text-sm font-medium",
            active ? "text-foreground" : "text-muted-foreground",
            off && "line-through",
          )}
        >
          {label}
        </span>
        {blurb && (
          <span className="text-xs font-normal leading-snug text-muted-foreground">
            {blurb}
          </span>
        )}
      </span>
      <span
        aria-hidden
        className={cn(
          `ml-auto mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-md border ${toggles.control}`,
          active
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-transparent group-hover:border-muted-foreground/50",
          off && "opacity-30",
        )}
      >
        {active && <Check className="h-3 w-3" strokeWidth={3} />}
      </span>
    </button>
  );
}
