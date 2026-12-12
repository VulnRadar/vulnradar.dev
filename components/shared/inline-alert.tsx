"use client";

import { useTranslations } from "next-intl";
import { AlertTriangle, Check, Info, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { LeadingIcon } from "./leading-icon";

export type InlineAlertTone = "error" | "success" | "warning" | "info";

/**
 * How an alert reaches a screen reader.
 *
 * `assertive` is role="alert" and interrupts, `polite` is role="status" and
 * waits for a pause, `off` is no live role at all: the text is page content a
 * reader finds by moving through the page, and nothing is spoken when it
 * appears.
 */
export type InlineAlertLive = "assertive" | "polite" | "off";

/**
 * The one inline alert.
 *
 * 23 distinct geometries used to ship for this single element across 53
 * files: four radii (md / lg / xl / 2xl), three border opacities (/20, /25,
 * /30), six paddings, and background opacities including `bg-destructive/3`
 * and `bg-destructive/6`, which are not steps on Tailwind's opacity scale and
 * so were shades nobody chose deliberately. The success side additionally
 * split across two syntaxes for the same colour, `bg-[hsl(var(--success)/0.1)]`
 * and `bg-[hsl(var(--success))]/10`. Error and success feedback is the
 * highest-stakes UI in the product because it only appears when something has
 * gone wrong, and it looked different on every screen it appeared on.
 *
 * One geometry, one tone table. `role="alert"` comes free at every call site,
 * which is the other thing the hand-rolled copies kept forgetting.
 *
 * That default is right for the outcome of something the user just did (a
 * failed save, a rejected code). It is wrong for a standing notice that is
 * simply true of the page, like the limit and cancellation lines on the
 * billing tab: six of those rendered with role="alert" and were announced
 * assertively the moment the tab opened, before the user had done anything.
 * Those pass `live="off"`.
 */
const TONE_STYLES: Record<
  InlineAlertTone,
  { container: string; icon: LucideIcon; iconClass: string }
> = {
  error: {
    container: "border-destructive/30 bg-destructive/10 text-destructive",
    icon: AlertTriangle,
    iconClass: "text-destructive",
  },
  success: {
    container:
      "border-[hsl(var(--success))]/30 bg-[hsl(var(--success))]/10 text-[hsl(var(--success))]",
    icon: Check,
    iconClass: "text-[hsl(var(--success))]",
  },
  warning: {
    container:
      "border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))]",
    icon: AlertTriangle,
    iconClass: "text-[hsl(var(--warning))]",
  },
  info: {
    container: "border-primary/25 bg-primary/5 text-foreground",
    icon: Info,
    iconClass: "text-primary",
  },
};

export interface InlineAlertProps {
  tone?: InlineAlertTone;
  /** Bolded first line. Omit for a single-sentence alert. */
  title?: string;
  children?: React.ReactNode;
  /**
   * What the person can do about it (Try again, See plans), under the text.
   * Buttons in here are the alert's own actions, so they stay inside it and
   * wrap below the message on a phone.
   */
  actions?: React.ReactNode;
  /** Renders a dismiss button on the trailing edge when provided. */
  onDismiss?: () => void;
  /** Hides the leading icon, for the rare dense row that has no space. */
  hideIcon?: boolean;
  /**
   * Overrides how the alert is announced. Omitted, an error or warning is
   * assertive and a success or info line is polite. Use `off` for a notice
   * that is already on the page when the user arrives rather than the result
   * of an action.
   */
  live?: InlineAlertLive;
  className?: string;
}

/** The role an alert carries, or undefined for none. Exported for tests. */
export function alertRole(
  tone: InlineAlertTone,
  live?: InlineAlertLive,
): "alert" | "status" | undefined {
  if (live === "off") return undefined;
  if (live === "assertive") return "alert";
  if (live === "polite") return "status";
  // "error" and "warning" are the two a user needs told about immediately;
  // a success or info line is a confirmation of something they just did,
  // so it is announced politely rather than interrupting.
  return tone === "error" || tone === "warning" ? "alert" : "status";
}

export function InlineAlert({
  tone = "error",
  title,
  children,
  actions,
  onDismiss,
  hideIcon,
  live,
  className,
}: InlineAlertProps) {
  const styles = TONE_STYLES[tone];
  const Icon = styles.icon;

  return (
    <div
      role={alertRole(tone, live)}
      className={cn(
        // leading-relaxed lives HERE, not on the text child. LeadingIcon
        // aligns against the type it inherits, and inheriting text-sm with
        // Tailwind's default 20px leading while the text beside it ran at
        // 22.75px is precisely how the icon ended up sitting high in the one
        // alert component the whole app renders.
        "flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm leading-relaxed",
        styles.container,
        className,
      )}
    >
      {!hideIcon && (
        <LeadingIcon icon={Icon} line="relaxed" className={styles.iconClass} />
      )}
      <div className="min-w-0 flex-1">
        {/* font-medium against a regular body is half a step and did not read
            as a heading, so a titled alert looked like two sentences that
            happened to be stacked. The title is the part a user scans first
            when something has gone wrong; it gets a full weight step. */}
        {title && <p className="font-semibold">{title}</p>}
        {children}
        {actions && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {actions}
          </div>
        )}
      </div>
      {onDismiss && <DismissButton onDismiss={onDismiss} />}
    </div>
  );
}

/**
 * Its own component so the alert asks for the reader's language only when it
 * has a button to name: most alerts have none, and render without it.
 */
function DismissButton({ onDismiss }: { onDismiss: () => void }) {
  const t = useTranslations("common");
  return (
    <button
      type="button"
      onClick={onDismiss}
      aria-label={t("dismiss")}
      // a11y (SC 2.5.8): p-1 around a 14px icon computed to a 22x22
      // target, under the 24x24 minimum, on the dismiss control of the
      // alert component reused across teams, profile and the dashboard.
      // A fixed 24x24 box centring the same icon keeps the mark the size
      // it was and only grows the hit area.
      className="-my-px -mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <X aria-hidden="true" className="h-3.5 w-3.5" />
    </button>
  );
}
