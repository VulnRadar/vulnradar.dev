"use client";

import * as React from "react";
import * as ToastPrimitives from "@radix-ui/react-toast";
import { cva, type VariantProps } from "class-variance-authority";
import { useTranslations } from "next-intl";
import { CircleCheck, CircleX, Info, TriangleAlert, X } from "lucide-react";

import {
  LAUNCHER_BOTTOM_PHONE_VAR,
  LAUNCHER_CLEAR_VAR,
  LAUNCHER_BOTTOM_VAR,
  toastViewportMetrics as metrics,
} from "@/lib/ui/overlay-offsets";
import { cn } from "@/lib/ui/utils";

const ToastProvider = ToastPrimitives.Provider;

/**
 * `default` and `destructive` are the names every call site used before the
 * variants existed. They keep compiling and map to `info` and `error`, so
 * nothing had to change for a toast to pick up the new look.
 */
export type ToastVariant = "success" | "info" | "warning" | "error";
export type LegacyToastVariant = "default" | "destructive";

export function normalizeToastVariant(
  variant?: ToastVariant | LegacyToastVariant | null,
): ToastVariant {
  if (variant === "destructive") return "error";
  if (variant === "default" || !variant) return "info";
  return variant;
}

/** Errors have no timeout: the user closes them, so a failure is never missed. */
export const TOAST_DURATION: Record<ToastVariant, number> = {
  success: 5000,
  info: 5000,
  warning: 7000,
  error: Number.POSITIVE_INFINITY,
};

const ToastViewport = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Viewport>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Viewport>
>(({ className, style, ...props }, ref) => (
  <ToastPrimitives.Viewport
    ref={ref}
    data-rides-launcher=""
    style={
      {
        "--vr-toast-bottom-phone": `calc(var(${LAUNCHER_BOTTOM_PHONE_VAR}, calc(var(--vr-tab-bar-h, 0px) + ${metrics.launcherPhoneGap}px + env(safe-area-inset-bottom, 0px) + var(--vr-cookie-h, 0px))) + var(${LAUNCHER_CLEAR_VAR}, 0px))`,
        "--vr-toast-bottom-desktop": `calc(var(${LAUNCHER_BOTTOM_VAR}, calc(${metrics.launcherInset}px + var(--vr-cookie-right-h, 0px))) + var(${LAUNCHER_CLEAR_VAR}, 0px))`,
        "--vr-toast-right": `${metrics.right}px`,
        "--vr-toast-side": `${metrics.side}px`,
        "--vr-toast-width": `${metrics.width}px`,
        ...style,
      } as React.CSSProperties
    }
    className={cn(
      // Placement comes from lib/ui/overlay-offsets.ts: phones are bottom
      // centre and desktop is bottom-right, both in the Ask AI launcher's
      // place, wherever it is now (--vr-launcher-bottom and
      // --vr-launcher-bottom-phone, which it publishes; on a phone it rides
      // above the tab bar and the safe-area inset). The closed launcher hides
      // while a toast shows; an open chat panel keeps its close button and the
      // stack clears it (--vr-launcher-clear). --vr-cookie-h is the cookie notice's measured height, added
      // to the resting offset and part of the launcher's own.
      // Bottom, not top: the app header is position:fixed at the top, so a
      // top-anchored toast painted straight over it.
      // pointer-events-none on the list and -auto on each toast, so the gap
      // between toasts and the margin around them never swallow a click.
      "pointer-events-none fixed z-100 m-0 flex max-h-[60dvh] list-none flex-col gap-2 p-0",
      "inset-x-(--vr-toast-side) bottom-(--vr-toast-bottom-phone)",
      "sm:inset-x-auto sm:right-(--vr-toast-right) sm:bottom-(--vr-toast-bottom-desktop) sm:w-(--vr-toast-width)",
      className,
    )}
    {...props}
  />
));
ToastViewport.displayName = ToastPrimitives.Viewport.displayName;

// The accent is one custom property per variant, read by the rail, the icon,
// the progress line and the action hover. Tokens only: the existing success
// token, the brand blue, and the severity tokens for warning and error.
const accent = {
  success: "[--toast-accent:var(--success)]",
  info: "[--toast-accent:var(--primary)]",
  warning: "[--toast-accent:var(--severity-medium)]",
  error: "[--toast-accent:var(--severity-critical)]",
} as const;

const toastVariants = cva(
  // rounded-lg and the card surface: a toast is a small card, one rung under
  // the panel. Entry slides in from below, but only for people who have not
  // asked for less motion; everyone else gets a plain fade.
  "group pointer-events-auto relative grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 overflow-hidden rounded-lg border border-border bg-card py-3 pl-4 pr-3 text-card-foreground shadow-lg transition-colors hover:border-foreground/30 before:absolute before:bottom-2.5 before:left-0 before:top-2.5 before:w-[3px] before:rounded-r-sm before:bg-[hsl(var(--toast-accent))] data-[swipe=cancel]:translate-x-0 data-[swipe=end]:translate-x-(--radix-toast-swipe-end-x) data-[swipe=move]:translate-x-(--radix-toast-swipe-move-x) data-[swipe=move]:transition-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[swipe=end]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 motion-safe:data-[state=open]:slide-in-from-bottom-4 motion-safe:data-[state=closed]:slide-out-to-right-full",
  {
    variants: {
      variant: {
        success: accent.success,
        info: accent.info,
        warning: accent.warning,
        error: accent.error,
        default: accent.info,
        destructive: accent.error,
      },
    },
    defaultVariants: {
      variant: "info",
    },
  },
);

const ICONS = {
  success: CircleCheck,
  info: Info,
  warning: TriangleAlert,
  error: CircleX,
} as const;

interface TimerState {
  paused: boolean;
  duration: number;
}
const ToastTimerContext = React.createContext<TimerState>({
  paused: false,
  duration: Number.POSITIVE_INFINITY,
});

type ToastRootProps = React.ComponentPropsWithoutRef<
  typeof ToastPrimitives.Root
>;

const Toast = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Root>,
  ToastRootProps & VariantProps<typeof toastVariants>
>(
  (
    {
      className,
      variant,
      duration,
      role,
      type,
      onPause,
      onResume,
      children,
      ...props
    },
    ref,
  ) => {
    const kind = normalizeToastVariant(variant);
    const isError = kind === "error";
    const total = duration ?? TOAST_DURATION[kind];
    const [paused, setPaused] = React.useState(false);
    const Icon = ICONS[kind];

    return (
      <ToastPrimitives.Root
        ref={ref}
        // Errors are role=alert and announced assertively; the rest are
        // role=status and announced politely. Radix speaks through its own
        // live region (type), so these set what the element is, not a second
        // announcement.
        role={role ?? (isError ? "alert" : "status")}
        type={type ?? (isError ? "foreground" : "background")}
        duration={total}
        data-variant={kind}
        data-paused={paused ? "" : undefined}
        onPause={() => {
          setPaused(true);
          onPause?.();
        }}
        onResume={() => {
          setPaused(false);
          onResume?.();
        }}
        className={cn(toastVariants({ variant: kind }), className)}
        {...props}
      >
        <ToastTimerContext.Provider value={{ paused, duration: total }}>
          <Icon
            aria-hidden="true"
            className="mt-px size-5 text-[hsl(var(--toast-accent))]"
          />
          {children}
          <ToastProgress />
        </ToastTimerContext.Provider>
      </ToastPrimitives.Root>
    );
  },
);
Toast.displayName = ToastPrimitives.Root.displayName;

/**
 * The thin time-left line along the bottom edge. It runs on the Web Animations
 * API rather than a CSS keyframe so the duration is the toast's own and
 * pausing it is one call; Radix pauses and resumes the real close timer on the
 * same events, so the line and the timer cannot drift apart. Errors have no
 * timer and so no line. Hidden for reduced motion: it is decoration, the close
 * control is how a toast is dismissed.
 */
function ToastProgress() {
  const { paused, duration } = React.useContext(ToastTimerContext);
  const ref = React.useRef<HTMLSpanElement>(null);
  const animation = React.useRef<Animation | null>(null);
  const timed = Number.isFinite(duration);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof el.animate !== "function") return;
    const anim = el.animate(
      [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
      { duration, easing: "linear", fill: "forwards" },
    );
    animation.current = anim;
    return () => anim.cancel();
  }, [duration]);

  React.useEffect(() => {
    if (paused) animation.current?.pause();
    else animation.current?.play();
  }, [paused]);

  if (!timed) return null;
  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-toast-progress=""
      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left bg-[hsl(var(--toast-accent)/0.7)] motion-reduce:hidden"
    />
  );
}

const ToastAction = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Action>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Action>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Action
    ref={ref}
    className={cn(
      // Colour is the only state: no movement on a control. 44px tall on a
      // phone, the compact 32px from sm up.
      "inline-flex h-11 shrink-0 items-center justify-center rounded-md border border-input bg-background px-3 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:h-8",
      className,
    )}
    {...props}
  />
));
ToastAction.displayName = ToastPrimitives.Action.displayName;

const ToastClose = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Close>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Close>
>(({ className, ...props }, ref) => {
  const t = useTranslations("common");
  return (
    <ToastPrimitives.Close
      ref={ref}
      aria-label={t("dismissToast")}
      className={cn(
        // Always visible: a touch device never produces hover, so a hover-only
        // close left phones with no way to dismiss. 44px target on a phone
        // (pulled back into the toast's padding so the row height does not
        // grow), 28px from sm up, both over the 24px floor in WCAG 2.5.8.
        "-mr-2 -mt-3 flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:-mr-1 sm:-mt-1.5 sm:size-7",
        className,
      )}
      toast-close=""
      {...props}
    >
      <X aria-hidden="true" className="size-4" />
    </ToastPrimitives.Close>
  );
});
ToastClose.displayName = ToastPrimitives.Close.displayName;

const ToastTitle = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Title>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Title>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Title
    ref={ref}
    className={cn(
      "text-sm font-semibold leading-snug text-foreground",
      className,
    )}
    {...props}
  />
));
ToastTitle.displayName = ToastPrimitives.Title.displayName;

const ToastDescription = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Description>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Description>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Description
    ref={ref}
    className={cn(
      "mt-0.5 max-h-[200px] overflow-y-auto break-words text-sm leading-snug text-muted-foreground",
      className,
    )}
    {...props}
  />
));
ToastDescription.displayName = ToastPrimitives.Description.displayName;

type ToastProps = React.ComponentPropsWithoutRef<typeof Toast>;

type ToastActionElement = React.ReactElement<typeof ToastAction>;

export {
  type ToastProps,
  type ToastActionElement,
  ToastProvider,
  ToastViewport,
  Toast,
  ToastTitle,
  ToastDescription,
  ToastClose,
  ToastAction,
};
