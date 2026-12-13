"use client";

/**
 * Where a tour that is about to start, or half done, lives between page loads.
 *
 * Two jobs, one record. A reload, a middleware redirect or a browser back in
 * the middle of a tour would otherwise drop the reader on step one, so the
 * position is mirrored here on every change. And a request to start a tour
 * from somewhere that is not the tour's page (Replay in Profile, which has to
 * navigate first) is written here as not yet started, and the tour picks it up
 * when its page is on screen. The finished and dismissed state is NOT here: it
 * follows the account (users.ui_state, lib/account/ui-state.ts).
 *
 * sessionStorage rather than localStorage on purpose: a tour is a thing you
 * are doing in this tab right now. localStorage would resume it in a second
 * tab that never started one, and would still be sitting there a week later.
 */
const STORAGE_KEY = "vr_tour";

/** Fired on every write, so the mount and the running tour can react to it. */
export const TOUR_SESSION_EVENT = "vr:tour-session";

/** How long a start request that has not found its page stays good. */
export const PENDING_TOUR_MS = 60_000;

export interface TourSession {
  /** A TourId. Not narrowed here: this module stays out of the step copy. */
  tour: string;
  /** Index into the tour's steps. */
  step: number;
  /**
   * False for a request that has not reached its page yet. A started tour
   * that finds itself on another page was left, and is dropped; a request
   * waits for the page it was made for.
   */
  started: boolean;
  /** When a request was made, for the expiry above. */
  at: number;
}

function read(now: number = Date.now()): TourSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TourSession>;
    if (typeof parsed.tour !== "string" || typeof parsed.step !== "number") {
      return null;
    }
    const at = typeof parsed.at === "number" ? parsed.at : 0;
    const started = parsed.started === true;
    if (!started && now - at > PENDING_TOUR_MS) return null;
    return {
      tour: parsed.tour,
      step: Math.max(0, Math.floor(parsed.step)),
      started,
      at,
    };
  } catch {
    return null;
  }
}

function write(session: TourSession | null): void {
  try {
    if (session === null) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Private mode, a storage quota, an embedded webview with storage off.
    // The tour still works for the length of this page, which is the whole
    // point of keeping the index in React state as well.
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(TOUR_SESSION_EVENT));
  }
}

/** Ask for a tour to start on the page it belongs to. */
function request(tour: string, now: number = Date.now()): void {
  write({ tour, step: 0, started: false, at: now });
}

export const tourSession = { read, write, request };
