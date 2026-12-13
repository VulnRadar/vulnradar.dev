/**
 * The tour's session record.
 *
 * It carries a tour that was interrupted by a reload and a request to start
 * one on a page that is not on screen yet (Replay in Profile). Both are read
 * straight into the runner, so a record that cannot be trusted has to come
 * back as null rather than as something half valid. And storage can be
 * unavailable for real: a private window, a locked-down webview, or a browser
 * configured to refuse site data all throw on the first read.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  PENDING_TOUR_MS,
  TOUR_SESSION_EVENT,
  tourSession,
} from "@/lib/tour/tour-session";

const KEY = "vr_tour";

function installStorage(): Map<string, string> {
  const backing = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => void backing.set(k, v),
      removeItem: (k: string) => void backing.delete(k),
    },
  });
  return backing;
}

describe("tourSession", () => {
  let backing: Map<string, string>;

  beforeEach(() => {
    backing = installStorage();
  });

  it("round-trips a started tour", () => {
    tourSession.write({ tour: "history", step: 2, started: true, at: 5 });
    expect(tourSession.read()).toEqual({
      tour: "history",
      step: 2,
      started: true,
      at: 5,
    });
  });

  it("clears the record on write(null)", () => {
    tourSession.write({ tour: "history", step: 0, started: true, at: 1 });
    tourSession.write(null);
    expect(tourSession.read()).toBeNull();
    expect(backing.has(KEY)).toBe(false);
  });

  it("writes a request as not started, at step zero", () => {
    tourSession.request("compare", 1000);
    expect(tourSession.read(1000)).toEqual({
      tour: "compare",
      step: 0,
      started: false,
      at: 1000,
    });
  });

  it("lets a request go stale, so one never starts out of the blue", () => {
    tourSession.request("compare", 1000);
    expect(tourSession.read(1000 + PENDING_TOUR_MS)).not.toBeNull();
    expect(tourSession.read(1000 + PENDING_TOUR_MS + 1)).toBeNull();
  });

  it("does not expire a tour that is under way", () => {
    tourSession.write({ tour: "history", step: 1, started: true, at: 1 });
    expect(tourSession.read(1 + PENDING_TOUR_MS * 10)).not.toBeNull();
  });

  it("floors a negative or fractional step at a whole index", () => {
    backing.set(
      KEY,
      JSON.stringify({ tour: "history", step: -3.7, started: true, at: 1 }),
    );
    expect(tourSession.read()?.step).toBe(0);
    backing.set(
      KEY,
      JSON.stringify({ tour: "history", step: 2.9, started: true, at: 1 }),
    );
    expect(tourSession.read()?.step).toBe(2);
  });

  it("ignores the shape the old single tour wrote", () => {
    backing.set(KEY, JSON.stringify({ step: 4, paused: false, replay: false }));
    expect(tourSession.read()).toBeNull();
  });

  it("returns null for garbage rather than throwing", () => {
    backing.set(KEY, "{not json");
    expect(tourSession.read()).toBeNull();
    backing.set(KEY, JSON.stringify({ tour: 7, step: "x" }));
    expect(tourSession.read()).toBeNull();
  });

  it("survives storage that throws", () => {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error("denied");
        },
        setItem: () => {
          throw new Error("denied");
        },
        removeItem: () => {
          throw new Error("denied");
        },
      },
    });
    expect(tourSession.read()).toBeNull();
    expect(() =>
      tourSession.write({ tour: "history", step: 1, started: true, at: 1 }),
    ).not.toThrow();
    expect(() => tourSession.write(null)).not.toThrow();
  });

  it("tells the page a write happened", () => {
    const dispatch = vi.fn();
    vi.stubGlobal("window", { dispatchEvent: dispatch });
    tourSession.request("teams");
    const event = dispatch.mock.calls[0][0] as Event;
    expect(event.type).toBe(TOUR_SESSION_EVENT);
    vi.unstubAllGlobals();
  });
});
