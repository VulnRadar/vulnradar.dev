"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API } from "@/lib/config/client-constants";
import { LOCATION_CHANGE_EVENT } from "@/lib/ui/url-state";
import {
  refreshAuthCache,
  type MeResponse,
  useAuth,
} from "@/components/providers/auth-provider";
import { resolveAnchor } from "@/lib/tour/anchors";
import { padRect } from "@/lib/tour/placement";
import {
  liveSteps,
  nextLiveStep,
  pickTour,
  tourById,
  type TourDef,
} from "@/lib/tour/steps";
import { matchesRoute, tourVisibleTo } from "@/lib/tour/tour-routes";
import { TOUR_SESSION_EVENT, tourSession } from "@/lib/tour/tour-session";
import {
  hintPending,
  saveUiState,
  startsByItself,
} from "@/lib/tour/tour-state";
import { setTourChromeSuppressed } from "@/lib/tour/tour-chrome";
import { useAnchorRect } from "@/lib/tour/use-anchor-rect";
import {
  autoStartTour,
  tourMayShow,
} from "@/components/shared/tour/tour-gating";
import { TourCallout } from "./tour/tour-callout";
import { TourHint } from "./tour/tour-hint";
import { TourSpotlight } from "./tour/tour-spotlight";

/**
 * The page tours: the runner, and the one hint a page offers.
 *
 * Four things are load bearing.
 *
 * MOUNTED IN THE ROOT LAYOUT, NOT ON A PAGE. A tour asked for from Profile
 * has to navigate to its page and start there, and a reload in the middle of
 * one must not drop the reader on step one. Mounted per page it would unmount
 * on every navigation; in the layout it survives them, and
 * lib/tour/tour-session.ts mirrors the position to sessionStorage for the
 * cases where even the layout remounts. A tour never navigates anywhere
 * itself: it belongs to a route, and leaving that route ends it.
 *
 * ONLY ONE TOUR STARTS BY ITSELF. The dashboard tour, on first sign-in, gated
 * on users.onboarding_completed. Every other tour is started by a person: the
 * Tour this page control in the header, Replay in Profile, or the Start button
 * on the hint. What a person finished or dismissed, and which hints they have
 * answered, is users.ui_state, read from me.uiState with no request of its
 * own, so it follows the account to another device.
 *
 * A STEP WITH NO TARGET IS SKIPPED. An empty state, a plan-gated control, the
 * phone layout and a staff-only control all leave a step with nothing to point
 * at. It is never landed on, so the callout never describes a control that is
 * not there, and a tour with nothing on screen ends without being recorded or
 * shown.
 *
 * THE CALLOUT HOLDS FOCUS. Focus moves into it, Tab stays inside it, Escape
 * ends the tour (recorded as dismissed) and focus goes back to where it was.
 * The scrim already blocks every pointer, so a keyboard that could reach the
 * page behind would reach what a mouse cannot. Nothing in a tour asks the
 * reader to operate the page, which is what made the old design's open
 * keyboard path necessary.
 */

type End = "done" | "dismissed" | null;

/** How much room the spotlight leaves around the element it highlights. */
const SPOTLIGHT_PAD = 6;

/** How long, and how often, the hint looks for something on the page to offer. */
const HINT_POLL_MS = 350;
const HINT_POLL_TRIES = 12;

interface Run {
  def: TourDef;
  index: number;
}

export function OnboardingTour() {
  const { me, isStaff } = useAuth();
  const [run, setRun] = useState<Run | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [loc, setLoc] = useState({ pathname: "", search: "" });
  const [sessionTick, setSessionTick] = useState(0);
  // Tours and hints answered in this tab, so they stay gone in the window
  // between the PATCH and the auth cache catching up with it.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const shownRef = useRef(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const active = run !== null;
  const step = run ? run.def.steps[run.index] : undefined;

  // The location, read from the URL rather than from useSearchParams. The
  // bridge in lib/ui/url-state.ts already patches pushState/replaceState and
  // popstate into one event, so this catches a Link, a programmatic navigation, the back
  // button, and the profile page writing its own ?tab= and ?dtab= params. It
  // also keeps this component out of the Suspense boundary useSearchParams
  // would require of every route in the layout.
  useEffect(() => {
    function sync() {
      setLoc({
        pathname: window.location.pathname,
        search: window.location.search,
      });
    }
    sync();
    window.addEventListener(LOCATION_CHANGE_EVENT, sync);
    return () => window.removeEventListener(LOCATION_CHANGE_EVENT, sync);
  }, []);

  useEffect(() => {
    const bump = () => setSessionTick((n) => n + 1);
    window.addEventListener(TOUR_SESSION_EVENT, bump);
    return () => window.removeEventListener(TOUR_SESSION_EVENT, bump);
  }, []);

  useEffect(() => {
    function measure() {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    }
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const begin = useCallback((def: TourDef, from: number) => {
    const start = Math.min(Math.max(0, from), def.steps.length - 1);
    // The first step that is on screen, so a tour that opens on a page with an
    // empty first section does not sit looking for it.
    const index = resolveAnchor(def.steps[start].anchor)
      ? start
      : Math.max(nextLiveStep(def, start, 1), start);
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    shownRef.current = false;
    setRun({ def, index });
    tourSession.write({
      tour: def.id,
      step: index,
      started: true,
      at: Date.now(),
    });
  }, []);

  // Decide whether a tour should be running. Two sources: a session record
  // (a request from the header, Profile or the hint, or a tour a reload
  // interrupted) and the first-sign-in tour, which asks for nothing.
  useEffect(() => {
    if (run || !loc.pathname || !tourMayShow(me)) return;
    const params = new URLSearchParams(loc.search);
    const saved = tourSession.read();
    if (saved) {
      const def = tourById(saved.tour);
      if (!def || !tourVisibleTo(def, isStaff)) {
        tourSession.write(null);
        return;
      }
      if (def.routes.some((r) => matchesRoute(r, loc.pathname, params))) {
        // oxlint-disable-next-line react/set-state-in-effect -- boots from two external stores (the auth cache and the session record) and writes one back, so it cannot be derived during render
        begin(def, saved.started ? saved.step : 0);
      } else if (saved.started) {
        // A tour that was running and found itself elsewhere was left.
        tourSession.write(null);
      }
      return;
    }
    const auto = autoStartTour(me, loc.pathname, loc.search, isStaff);
    const def = auto ? tourById(auto.id) : undefined;
    if (def && !answered.has(def.id)) begin(def, 0);
  }, [run, me, isStaff, loc, sessionTick, answered, begin]);

  const finish = useCallback(
    (end: End) => {
      if (!run) return;
      const { def } = run;
      setRun(null);
      setAnswered((prev) => new Set(prev).add(def.id));
      tourSession.write(null);
      const back = returnFocusRef.current;
      returnFocusRef.current = null;
      if (back?.isConnected) back.focus({ preventScroll: true });
      if (end === null) return;
      // Fire and forget. A failed write means the tour offers itself again on
      // the next visit, which is a far better failure than a reader who cannot
      // get out of it because the network blipped.
      void Promise.all([
        saveUiState({ tour: def.id, state: end }),
        def.autoStart
          ? fetch(API.AUTH.ONBOARDING, { method: "POST" }).catch(() => null)
          : null,
      ]).then(() => refreshAuthCache());
    },
    [run],
  );

  const goTo = useCallback(
    (index: number) => {
      if (!run) return;
      setRun({ def: run.def, index });
      tourSession.write({
        tour: run.def.id,
        step: index,
        started: true,
        at: Date.now(),
      });
    },
    [run],
  );

  const advance = useCallback(() => {
    if (!run) return;
    const next = nextLiveStep(run.def, run.index, 1);
    if (next < 0) finish(shownRef.current ? "done" : null);
    else goTo(next);
  }, [run, finish, goTo]);

  const back = useCallback(() => {
    if (!run) return;
    const prev = nextLiveStep(run.def, run.index, -1);
    if (prev >= 0) goTo(prev);
  }, [run, goTo]);

  const {
    rect,
    state: anchorState,
    element,
  } = useAnchorRect(step?.anchor, active);
  const found = anchorState === "found" && rect !== null;

  useEffect(() => {
    if (found) shownRef.current = true;
  }, [found]);

  // The anchor never turned up, or went away while the step was on screen (a
  // finding closed, a section collapsed): move on rather than describe nothing.
  useEffect(() => {
    if (!active || anchorState !== "missing") return;
    // oxlint-disable-next-line react/set-state-in-effect -- advance() writes sessionStorage and the verdict comes from useAnchorRect's frame poll rather than an event this component owns
    advance();
  }, [active, anchorState, advance]);

  // Leaving the tour's page ends it without recording anything: the person
  // went somewhere else, which is not an answer.
  useEffect(() => {
    if (!run || !loc.pathname) return;
    const params = new URLSearchParams(loc.search);
    if (!run.def.routes.some((r) => matchesRoute(r, loc.pathname, params))) {
      // oxlint-disable-next-line react/set-state-in-effect -- reacts to the URL, an external store, and has to clear the session record with it
      finish(null);
    }
  }, [run, loc, finish]);

  // Escape ends the tour and says so: dismissed, not done.
  useEffect(() => {
    if (!found) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      finish("dismissed");
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [found, finish]);

  // Hide the app's own floating chrome while a tour is on screen: a filled
  // circle fixed to the corner glows through the scrim beside a callout that
  // is pointing somewhere else and reads as a rendering fault. Cleared on
  // unmount too, so the tour cannot hide a control it does not own for longer
  // than it is on screen.
  useEffect(() => {
    setTourChromeSuppressed(found);
  }, [found]);
  useEffect(() => () => setTourChromeSuppressed(false), []);

  // Match the hole to the shape of the thing in it. A pill-shaped button
  // inside a square hole looks like a rendering fault, and every radius in the
  // app is on the ladder in CLAUDE.md, so copying the computed value lands on
  // one of four sane numbers rather than an arbitrary one.
  const radius = useMemo(() => {
    if (!element) return 8;
    const raw = parseFloat(
      window.getComputedStyle(element).borderTopLeftRadius,
    );
    return Number.isFinite(raw) ? Math.min(raw + SPOTLIGHT_PAD, 28) : 8;
  }, [element]);

  const startFromHint = useCallback(
    (def: TourDef) => {
      setAnswered((prev) => new Set(prev).add(`hint:${def.id}`));
      void saveUiState({ tourHint: def.id }).then(() => refreshAuthCache());
      begin(def, 0);
    },
    [begin],
  );

  const dismissHint = useCallback((def: TourDef) => {
    setAnswered((prev) => new Set(prev).add(`hint:${def.id}`));
    void saveUiState({ tourHint: def.id }).then(() => refreshAuthCache());
  }, []);

  if (!run || !step) {
    return me && tourMayShow(me) && loc.pathname ? (
      <HintHost
        me={me}
        isStaff={isStaff}
        loc={loc}
        answered={answered}
        holdBack={tourSession.read() !== null}
        onStart={startFromHint}
        onDismiss={dismissHint}
      />
    ) : null;
  }

  if (!found || viewport.width === 0) return null;

  const padded = padRect(rect, SPOTLIGHT_PAD, viewport);
  const live = liveSteps(run.def, run.index);
  const position = live.indexOf(run.index) + 1;

  return (
    <>
      <TourSpotlight
        rect={padded}
        radius={radius}
        waiting={false}
        viewport={viewport}
      />
      <TourCallout
        rect={padded}
        viewport={viewport}
        placement={step.placement ?? "auto"}
        position={position}
        total={live.length}
        tourTitle={run.def.title}
        title={step.title}
        body={step.body}
        stepKey={`${run.def.id}:${run.index}`}
        canGoBack={nextLiveStep(run.def, run.index, -1) >= 0}
        isLast={nextLiveStep(run.def, run.index, 1) < 0}
        onBack={back}
        onAdvance={advance}
        onEnd={() => finish("dismissed")}
      />
    </>
  );
}

/**
 * Offers the page's tour once. Looks at the page and not only at the URL: the
 * content a tour points at often arrives after the route does, and a page
 * whose every step would be skipped has nothing to offer. Gives up after a few
 * seconds so a page that never has anything stops being polled.
 */
function HintHost({
  me,
  isStaff,
  loc,
  answered,
  holdBack,
  onStart,
  onDismiss,
}: {
  me: MeResponse;
  isStaff: boolean;
  loc: { pathname: string; search: string };
  answered: ReadonlySet<string>;
  /** A tour is about to start or running: say nothing over it. */
  holdBack: boolean;
  onStart: (def: TourDef) => void;
  onDismiss: (def: TourDef) => void;
}) {
  const [offer, setOffer] = useState<{ def: TourDef; steps: number } | null>(
    null,
  );

  useEffect(() => {
    if (holdBack) {
      // oxlint-disable-next-line react/set-state-in-effect -- the offer is derived from the live DOM, an external system, so it can only be set from here
      setOffer(null);
      return;
    }
    let tries = 0;
    const look = () => {
      const def = pickTour(loc.pathname, loc.search, isStaff, true);
      const owed =
        def !== null &&
        hintPending(me.uiState, def.id) &&
        !startsByItself(def, me.onboardingCompleted, me.uiState) &&
        !answered.has(`hint:${def.id}`) &&
        !answered.has(def.id);
      setOffer(def && owed ? { def, steps: liveSteps(def).length } : null);
    };
    look();
    const timer = window.setInterval(() => {
      look();
      tries += 1;
      if (tries >= HINT_POLL_TRIES) window.clearInterval(timer);
    }, HINT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [holdBack, loc, isStaff, me, answered]);

  if (!offer) return null;
  return (
    <TourHint
      steps={offer.steps}
      onStart={() => onStart(offer.def)}
      onDismiss={() => onDismiss(offer.def)}
    />
  );
}
