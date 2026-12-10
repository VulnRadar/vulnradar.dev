"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Bell, Check, X } from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/ui/format-date";
import { plural } from "@/lib/ui/plural";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { ROUTES } from "@/lib/config/client-constants";
import { tourAnchor } from "@/lib/tour/anchors";
import { canTakeFocus } from "@/lib/hooks/use-focus-on-mount";
import type { Category } from "@/lib/scanner/types";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import type { PartialFinding } from "@/lib/scanner/partial-findings";
import { SEVERITY_TONE } from "@/components/scanner/severity-badge";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import {
  ACTIVE_PROBES_CATEGORY,
  isActiveProbeSelector,
} from "@/lib/scanner/active-probe-catalog";

type ScanMode = "quick" | "deep" | "bulk";

/** What each check family is doing, phrased for the moment it runs. */
const FAMILY_STEP: Record<Category, string> = {
  headers: "Reading HTTP security headers",
  ssl: "Validating the SSL certificate chain",
  tls: "Negotiating TLS versions and ciphers",
  content: "Parsing page content for mixed content and inline script",
  cookies: "Inspecting cookie flags",
  configuration: "Probing server configuration",
  "information-disclosure":
    "Looking for leaked paths, versions and stack traces",
  dns: "Resolving DNS records",
  email: "Checking SPF, DKIM and DMARC",
  api: "Mapping the API surface",
  code: "Running static analysis on served source",
  "secrets-extended": "Grepping responses for keys and tokens",
  "vibe-code": "Matching AI-generated code patterns",
  "client-side": "Auditing client-side JavaScript",
  "supply-chain": "Checking supply chain artifacts",
  "host-validation": "Validating host and origin handling",
  reputation: "Checking threat-intelligence reputation",
  "active-probes": "Probing forms and endpoints for XSS, SQLi, SSTI and more",
};

const OPENING_STEP = "Connecting to the target";
const CLOSING_STEP = "Scoring and de-duplicating findings";

/** How long each step is shown before the next one lights up. */
const STEP_MS = 1200;
/** The bar never claims to be done, because the client cannot know that. */
const MAX_BAR_PERCENT = 92;
/**
 * Most real scans finish in 1-3 seconds, and the status poll only lands
 * every couple of seconds (CONFIG_SCAN_STATUS_POLL_INTERVAL_MS) -- so a
 * fast scan typically reports zero categories done on the first poll, then
 * *all* of them done on the second. Rendering that jump directly would
 * flash straight from "just started" to "finishing up" with nothing
 * legible in between. Instead, the on-screen step only ever advances one
 * family at a time, at least this often, so a scan that raced through 16
 * categories between two polls still visibly checks them off in quick
 * sequence rather than skipping past them. This never delays anything --
 * the real result still renders the instant it's ready, whether or not the
 * catch-up animation below has finished ticking through every step.
 */
const MIN_STEP_DISPLAY_MS = 120;
/**
 * A scan that finishes before the first status poll lands can make
 * `settling` go from never-true to true on the very first render with real
 * data, jumping the bar from a low simulated percent straight to
 * MAX_BAR_PERCENT in a single frame -- reads as broken, not fast. Once
 * settling starts (every category actually has finished, only
 * scoring/dedup is left), ease the bar the rest of the way to 100 over this
 * span instead of snapping, so however long the parent keeps this mounted,
 * it reads as "it worked, fast."
 */
const SETTLE_ANIMATION_MS = 500;

/**
 * How many of the findings-so-far are listed before "Show N more".
 *
 * The list is newest first, so a row moves down as newer ones arrive; capping
 * it keeps the panel's height settled after the first poll that finds
 * anything, instead of growing for the whole of a long crawl. The rest is one
 * tap away rather than gone.
 */
const PARTIAL_FINDINGS_SHOWN = 6;

const MODE_LABEL = {
  quick: "Quick scan",
  deep: "Deep crawl",
  bulk: "Bulk scan",
} as const;

/**
 * "4 of 20 check families". The visible counter and the screen reader status
 * print this same string: the card said "checks" for a number that counts
 * families, so one word meant 855+ on the landing page and 20 here.
 */
export function familiesProgressText(done: number, total: number): string {
  return `${Math.min(done, total)} of ${total} check families`;
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** "0:42", "12:05": the scan's age as a clock, so it reads the same at a glance. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/** How long ago something turned up, in the words the page's other lists use. */
function agoLabel(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  return `${Math.floor(seconds / 60)} min ago`;
}

interface ScanningIndicatorProps {
  url?: string;
  mode?: ScanMode;
  /** The families this scan actually requested (category ids, plus any
   *  `active-probes:<id>` selectors). Omitted means every family. */
  categories?: string[];
  onCancel?: () => void;
  /**
   * Real, server-reported progress from GET /api/v4/scan/status/[id]
   * (see lib/scanner/scan-jobs.ts). When categoriesTotal is a positive
   * number, the bar and step counter are driven by these instead of the
   * elapsed-time simulation below, because the server actually knows.
   */
  currentCategory?: string | null;
  categoriesCompleted?: number;
  categoriesTotal?: number;
  /**
   * What the scan has turned up so far, as the server reports each family
   * finishing. Already validated and de-duplicated by
   * normalizePartialFindings in app/dashboard/poll-scan-status.ts.
   *
   * This is a live readout, not a result: dedupe runs after the last
   * family, so the final list can be shorter than this one, and the copy
   * below says "so far" for exactly that reason.
   */
  partialFindings?: PartialFinding[];
}

export function ScanningIndicator({
  url,
  mode = "quick",
  categories,
  onCancel,
  currentCategory = null,
  categoriesCompleted = 0,
  categoriesTotal = 0,
  partialFindings,
}: ScanningIndicatorProps) {
  const [startedAt] = useState(() => Date.now());
  const [elapsed, setElapsed] = useState(0);

  // Submitting the form unmounts the control that had focus, which drops it on
  // <body>. Cancel is the useful place to put it back, but the page only has
  // the scan's id (and so only offers Cancel) once the POST has answered, a
  // moment after this card mounts. So: the heading first, then Cancel as soon
  // as it exists. Neither move takes focus from a person who has gone
  // somewhere else in the meantime.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const hasCancel = Boolean(onCancel);
  useEffect(() => {
    const active = document.activeElement;
    if (!canTakeFocus(active, document.body) && active !== headingRef.current) {
      return;
    }
    (hasCancel ? cancelRef.current : headingRef.current)?.focus();
  }, [hasCancel]);

  const { families, steps } = useMemo(() => {
    const raw =
      categories && categories.length > 0 ? categories : ALL_CATEGORIES;
    // Every selected active probe (an `active-probes:<id>` selector) collapses
    // to the single "active-probes" step: the engine runs them all under one
    // labeled async branch and reports its progress once, so showing one row
    // per probe would over-count a stage that finishes together.
    const families: Category[] = [];
    let addedActive = false;
    for (const c of raw) {
      if (isActiveProbeSelector(c)) {
        if (!addedActive) {
          families.push(ACTIVE_PROBES_CATEGORY as Category);
          addedActive = true;
        }
        continue;
      }
      families.push(c as Category);
    }
    const steps = [
      OPENING_STEP,
      ...families.map((c) => FAMILY_STEP[c] ?? c),
      CLOSING_STEP,
    ];
    return { families, steps };
  }, [categories]);

  const hasRealProgress = categoriesTotal > 0;
  const familiesProgress = familiesProgressText(
    categoriesCompleted,
    categoriesTotal,
  );

  // The elapsed clock drives the visible "elapsed" readout and, until the
  // first status poll lands, the simulated fallback below. Real progress
  // needs only a whole second, so the tick slows once the server is
  // reporting it; the readout never claims more precision than that.
  useEffect(() => {
    const tick = setInterval(
      () => setElapsed(Date.now() - startedAt),
      hasRealProgress ? 1000 : 500,
    );
    return () => clearInterval(tick);
  }, [startedAt, hasRealProgress]);

  // Timer-based fallback for the brief window before the first status poll
  // lands (or for callers that never pass real progress at all).
  const simulatedStep = Math.min(
    Math.floor(elapsed / STEP_MS),
    steps.length - 1,
  );
  const simulatedSettling = elapsed / STEP_MS >= steps.length;

  // `targetStep`/`settling` are the real (or simulated-fallback) truth,
  // computed fresh every render. They can jump several steps between two
  // polls of a fast scan -- `displayStep` below is what's actually shown,
  // and only ever catches up to this target gradually.
  let targetStep: number;
  let settling: boolean;

  if (hasRealProgress) {
    // The server has already finished every category but hasn't flipped to
    // "completed" yet (still scoring/deduplicating). Real, not guessed.
    settling = categoriesCompleted >= categoriesTotal;
    const familyIndex = currentCategory
      ? families.indexOf(currentCategory as Category)
      : -1;
    if (settling) {
      targetStep = steps.length - 1;
    } else if (familyIndex !== -1) {
      targetStep = familyIndex + 1; // offset for OPENING_STEP at index 0
    } else if (categoriesCompleted === 0) {
      targetStep = 0;
    } else {
      // The category isn't one this scan's checklist happens to display
      // (e.g. a service probe) -- place the marker at how much real work
      // has landed rather than guessing which checklist row is "current".
      targetStep = Math.min(categoriesCompleted, steps.length - 2);
    }
  } else {
    // Monotonic: the step index only ever moves forward and stops at the end.
    targetStep = simulatedStep;
    settling = simulatedSettling;
  }

  // The visible, paced step: ratchets up toward `targetStep` at most one
  // step per MIN_STEP_DISPLAY_MS, and never regresses even if `targetStep`
  // itself isn't perfectly monotonic (server category order can differ
  // from the checklist's display order).
  const targetStepRef = useRef(targetStep);
  useEffect(() => {
    targetStepRef.current = targetStep;
  });
  const [displayStep, setDisplayStep] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setDisplayStep((current) =>
        current < targetStepRef.current ? current + 1 : current,
      );
    }, MIN_STEP_DISPLAY_MS);
    return () => clearInterval(id);
  }, []);

  // Only actually claim "settling" once the visible checklist has caught
  // up to the last step -- otherwise a scan that completes between two
  // polls would still snap straight to "waiting on the slowest checks"
  // without ever showing the categories in between finish.
  const displaySettling = settling && displayStep >= steps.length - 1;
  const displayBarPercent = Math.min(
    MAX_BAR_PERCENT,
    Math.round(((displayStep + 1) / steps.length) * MAX_BAR_PERCENT),
  );

  const [settlePercent, setSettlePercent] = useState<number | null>(null);
  const settleFrame = useRef<number | null>(null);

  useEffect(() => {
    if (!displaySettling) return;
    const from = settlePercent ?? displayBarPercent;
    // globals.css caps CSS animation and transition durations under
    // prefers-reduced-motion, but this ramp writes style.width from JS on
    // every frame, so the global reset could not reach it: the one piece of
    // motion in the product that ignored the user's setting. Jump to the end
    // instead of animating there.
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      // oxlint-disable-next-line react/set-state-in-effect -- reads a media query (an external system, unavailable during SSR) and writes the end state once, in place of the animation this effect otherwise starts
      setSettlePercent(100);
      return;
    }
    const animStartedAt = performance.now();
    function tick(now: number) {
      const t = Math.min(1, (now - animStartedAt) / SETTLE_ANIMATION_MS);
      setSettlePercent(from + (100 - from) * t);
      if (t < 1) {
        settleFrame.current = requestAnimationFrame(tick);
      }
    }
    settleFrame.current = requestAnimationFrame(tick);
    return () => {
      if (settleFrame.current !== null) {
        cancelAnimationFrame(settleFrame.current);
      }
    };
    // Intentionally only restarts when `displaySettling` flips on;
    // `displayBarPercent` and `settlePercent` are read once for their value
    // at that instant, not tracked as re-trigger sources for the ramp itself.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [displaySettling]);

  const displayPercent =
    displaySettling && settlePercent !== null
      ? settlePercent
      : displayBarPercent;

  const foundSoFar = partialFindings ?? [];

  // When each finding first showed up, in ms since the scan started. The list
  // the server sends carries no time, so the page notes it the first time it
  // sees a finding and counts from there.
  const [firstSeen, setFirstSeen] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!partialFindings || partialFindings.length === 0) return;
    const at = Date.now() - startedAt;
    // oxlint-disable-next-line react/set-state-in-effect -- records the arrival time of findings that came in from the poll loop, which React cannot see; it only writes when something new arrived
    setFirstSeen((prev) => {
      let next: Record<string, number> | null = null;
      for (const f of partialFindings) {
        const key = `${f.severity}:${f.title}`;
        if (!(key in prev)) {
          next ??= { ...prev };
          next[key] = at;
        }
      }
      return next ?? prev;
    });
  }, [partialFindings, startedAt]);

  const [showAllFound, setShowAllFound] = useState(false);
  const newestFirst = [...foundSoFar].reverse();
  const shownFindings = showAllFound
    ? newestFirst
    : newestFirst.slice(0, PARTIAL_FINDINGS_SHOWN);
  const hiddenCount = newestFirst.length - shownFindings.length;
  const tally = (["critical", "high", "medium", "low", "info"] as const).map(
    (severity) => ({
      severity,
      count: foundSoFar.filter((f) => f.severity === severity).length,
    }),
  );

  // A family index k is checklist step k + 1: step 0 is the opening one and
  // the last is the scoring pass, and neither is a check family.
  const familyStates = families.map((_, k) => {
    const step = k + 1;
    if (displaySettling || step < displayStep) return "done" as const;
    if (step === displayStep) return "running" as const;
    return "queued" as const;
  });
  const familiesDone = familyStates.filter((s) => s === "done").length;
  const familiesRunning = familyStates.filter((s) => s === "running").length;
  const familiesQueued = familyStates.length - familiesDone - familiesRunning;
  const startedLabel = formatTime(new Date(startedAt));
  const host = url ? getHostname(url) : null;

  return (
    // No aria-busy here. It sat on this wrapper, which is an ancestor of the
    // status region below and was never set back to false, so assistive tech
    // was free to hold that region's updates until the busy state cleared,
    // which only happened when the whole card unmounted. The bar and the
    // status already say a scan is in progress.
    <div className="w-full">
      {/* The page's h1 while a scan runs: the scanning view replaces ScanHero,
          which owns it otherwise. tabIndex={-1} lets it hold focus until
          Cancel exists. */}
      <div className="flex flex-col gap-3 pb-4 pt-5 sm:flex-row sm:items-start sm:justify-between sm:pt-7">
        <div className="min-w-0 flex-1">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-balance text-xl font-semibold tracking-tight text-foreground focus-visible:outline-hidden sm:text-2xl"
          >
            Scanning{" "}
            {host ? (
              <span className="break-all font-mono">{host}</span>
            ) : (
              "your target"
            )}
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {MODE_LABEL[mode]}, {families.length} check{" "}
            {plural(families.length, "family", "families")}. Started{" "}
            {startedLabel}.
          </p>
        </div>
        {onCancel && (
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            data-primary-action
            className="h-10 shrink-0 gap-1.5 border-destructive/40 bg-transparent text-destructive hover:text-destructive sm:h-9"
          >
            <X aria-hidden className="h-4 w-4" />
            Cancel scan
          </Button>
        )}
      </div>

      {/* One status region for the whole page. The per-step paragraph below
          used to carry aria-live itself, so every one of the twenty check
          families interrupted the reader with its own announcement as the
          bar moved. This says the same thing once per completed family, in
          a form that makes sense out of context. */}
      <p className="sr-only" role="status">
        {hasRealProgress ? `${familiesProgress} complete.` : "Scan starting."}
        {/* Same region, not a second live one: the findings list below is not
            announced on its own, so a reader hears one sentence per poll
            instead of one per finding. */}
        {foundSoFar.length > 0 &&
          ` ${foundSoFar.length} ${foundSoFar.length === 1 ? "finding" : "findings"} so far.`}
      </p>

      <section
        {...tourAnchor("scanProgress")}
        aria-label="Scan progress"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="px-4 py-4 sm:px-5">
          <div className="flex items-baseline justify-between gap-3">
            {/* aria-hidden, not aria-live: the sr-only status region above is
                the one that speaks. text-pretty rather than truncate: this is
                the one place the full FAMILY_STEP sentence is shown, and it
                has a whole row. */}
            <p
              aria-hidden="true"
              className="min-w-0 text-pretty text-base font-semibold tracking-tight text-foreground"
            >
              {displaySettling
                ? "Waiting on the slowest checks"
                : steps[displayStep]}
            </p>
            <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
              {displayStep + 1} of {steps.length} steps
            </span>
          </div>
          <div
            className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuemin={0}
            // The bar's width is driven by displayPercent, and the value
            // announced used to be a step index against a step count, so the
            // number a screen reader heard and the fill a sighted user saw
            // could be a long way apart during the settle ramp. Both read
            // the same source now.
            aria-valuemax={100}
            aria-valuenow={Math.round(displayPercent)}
            aria-label="Scan progress"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${displayPercent}%` }}
            />
          </div>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
            {hasRealProgress && (
              <span>
                <b className="font-semibold tabular-nums text-foreground">
                  {Math.min(categoriesCompleted, categoriesTotal)} of{" "}
                  {categoriesTotal}
                </b>{" "}
                check families done
              </span>
            )}
            <span>
              <b className="font-semibold tabular-nums text-foreground">
                {formatElapsed(elapsed)}
              </b>{" "}
              elapsed
            </span>
            <span>
              <b className="font-semibold tabular-nums text-foreground">
                {foundSoFar.length}
              </b>{" "}
              found so far
            </span>
          </p>
        </div>
        <div className="flex items-start gap-2.5 border-t border-border px-4 py-3 text-sm text-muted-foreground sm:px-5">
          <LeadingIcon
            icon={Bell}
            line="sm"
            className="text-[hsl(var(--primary-text))]"
          />
          <p>
            You can leave this page. The scan keeps running on our servers,
            lands in History when it is done, and can email you when it
            finishes.{" "}
            <a
              href={`${ROUTES.PROFILE}?tab=notifications`}
              className="whitespace-nowrap rounded-sm font-medium text-[hsl(var(--primary-text))] hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              Notification settings
            </a>
          </p>
        </div>
      </section>

      <div className="mt-5 grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* Findings so far. The engine has reported these per finished family
            all along and nothing read them, so a three-minute crawl showed a
            counter and nothing else while the server already knew what it had
            found. "So far" is literal: dedupe runs after the last family, so
            this list can be longer than the final result, and the completed
            result replaces it wholesale rather than adding to it. */}
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border bg-muted/30 px-4 py-2.5">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Found so far
            </h2>
            <ul className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
              {tally.map(({ severity, count }) => {
                const tone = SEVERITY_TONE[severity];
                return (
                  <li
                    key={severity}
                    className="inline-flex items-center gap-1.5"
                  >
                    <span
                      aria-hidden
                      className={cn("h-2 w-2 rounded-full", tone.solid)}
                    />
                    <b className="font-semibold tabular-nums text-foreground">
                      {count}
                    </b>
                    <span className="sr-only">{tone.label}</span>
                  </li>
                );
              })}
            </ul>
          </div>
          <p className="border-b border-border px-4 py-2.5 text-xs text-muted-foreground">
            Newest first. These are raw: duplicates are merged when the last
            family finishes, so the final list can be shorter. The result has
            the evidence and the fixes.
          </p>
          {foundSoFar.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              Nothing yet. Findings show up here as each family finishes.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {shownFindings.map((finding) => {
                const key = `${finding.severity}:${finding.title}`;
                const tone =
                  SEVERITY_TONE[finding.severity] ?? SEVERITY_TONE.info;
                const seen = firstSeen[key];
                const fresh = seen !== undefined && elapsed - seen < 5000;
                return (
                  <li
                    key={key}
                    className={cn(
                      "flex items-center gap-3 px-4 py-2.5",
                      fresh && "bg-primary/5",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        tone.solid,
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-foreground">
                        {finding.title}
                      </span>
                      <span className={cn("text-xs", tone.text)}>
                        {tone.label}
                      </span>
                    </span>
                    {seen !== undefined && (
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {agoLabel(elapsed - seen)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {(hiddenCount > 0 || showAllFound) &&
            foundSoFar.length > PARTIAL_FINDINGS_SHOWN && (
              <button
                type="button"
                onClick={() => setShowAllFound((v) => !v)}
                aria-expanded={showAllFound}
                className="block min-h-11 w-full border-t border-border px-4 py-2.5 text-left text-sm font-medium text-[hsl(var(--primary-text))] transition-colors hover:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {showAllFound ? "Show fewer" : `Show ${hiddenCount} more`}
              </button>
            )}
        </section>

        <aside
          aria-label="Check families"
          className="overflow-hidden rounded-xl border border-border bg-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border bg-muted/30 px-4 py-2.5">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Check families
            </h2>
            <span className="text-xs text-muted-foreground">
              {familiesDone} done, {familiesRunning} running, {familiesQueued}{" "}
              queued
            </span>
          </div>
          <ul className="grid grid-cols-2 py-1.5 sm:grid-cols-3 lg:grid-cols-1">
            {(["running", "queued", "done"] as const).map((group) => {
              const rows = families
                .map((family, k) => ({ family, state: familyStates[k] }))
                .filter((row) => row.state === group);
              if (rows.length === 0) return null;
              return (
                <Fragment key={group}>
                  <li className="col-span-full px-4 pb-1 pt-2.5 text-xs font-semibold text-muted-foreground first:pt-1">
                    {group === "running"
                      ? "Running"
                      : group === "queued"
                        ? "Queued"
                        : "Done"}
                  </li>
                  {rows.map(({ family, state }) => (
                    <li
                      key={family}
                      className={cn(
                        "flex items-center gap-2.5 px-4 py-1.5 text-sm",
                        state === "running" &&
                          "bg-primary/5 font-semibold text-foreground",
                        state === "done" && "text-muted-foreground",
                        state === "queued" && "text-muted-foreground/80",
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "relative grid h-4 w-4 shrink-0 place-items-center rounded-full border-[1.5px]",
                          state === "done" &&
                            "border-primary/45 bg-primary/15 text-[hsl(var(--primary-text))]",
                          state === "running" && "border-primary bg-primary",
                          state === "queued" && "border-border",
                        )}
                      >
                        {state === "done" && (
                          <Check className="h-2.5 w-2.5" strokeWidth={3.2} />
                        )}
                        {state === "running" && (
                          <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />
                        )}
                      </span>
                      <span className="min-w-0">
                        {CATEGORY_META[family]?.label ?? family}
                      </span>
                    </li>
                  ))}
                </Fragment>
              );
            })}
          </ul>
        </aside>
      </div>
    </div>
  );
}
