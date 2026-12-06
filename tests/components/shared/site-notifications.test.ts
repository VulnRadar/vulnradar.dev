/**
 * Site toasts (ux-a11y-8, perf-client-10).
 *
 * The timer is a pure controller so it can be driven with fake timers and no
 * DOM: it pauses for hover and focus, expires without recording a dismissal,
 * ignores a new callback handed to it mid-countdown, and does not exist at all
 * for a toast the admin marked non-dismissible.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  scheduleToastExpiry,
  startToastTimer,
  toastClosers,
  toastDuration,
} from "@/components/shared/site-notifications";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const toast = {
  is_dismissible: true,
  action_url: null,
  action_url_2: null,
};

describe("toast timer", () => {
  it("expires after six seconds when nothing holds it", () => {
    const onExpire = vi.fn();
    startToastTimer(toastDuration(toast), { current: onExpire });
    vi.advanceTimersByTime(5999);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it("stays up while hovered or focus is inside, however long", () => {
    const onExpire = vi.fn();
    const timer = startToastTimer(6000, { current: onExpire });
    vi.advanceTimersByTime(2000);
    timer.pause("hover");
    vi.advanceTimersByTime(8000);
    expect(onExpire).not.toHaveBeenCalled();

    const focused = vi.fn();
    const second = startToastTimer(6000, { current: focused });
    vi.advanceTimersByTime(2000);
    second.pause("focus");
    vi.advanceTimersByTime(8000);
    expect(focused).not.toHaveBeenCalled();
  });

  it("resumes with the time it had left, not a fresh six seconds", () => {
    const onExpire = vi.fn();
    const timer = startToastTimer(6000, { current: onExpire });
    vi.advanceTimersByTime(2000);
    timer.pause("hover");
    vi.advanceTimersByTime(10000);
    timer.resume("hover");
    vi.advanceTimersByTime(3999);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it("stays held until every reason has let go", () => {
    const onExpire = vi.fn();
    const timer = startToastTimer(6000, { current: onExpire });
    timer.pause("hover");
    timer.pause("focus");
    timer.resume("hover");
    vi.advanceTimersByTime(60000);
    expect(onExpire).not.toHaveBeenCalled();
    timer.resume("focus");
    vi.advanceTimersByTime(6000);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it("does not restart when the callback is replaced mid-countdown", () => {
    const first = vi.fn();
    const second = vi.fn();
    const box = { current: first };
    startToastTimer(6000, box);
    vi.advanceTimersByTime(3000);
    box.current = second;
    vi.advanceTimersByTime(3000);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("stop() cancels it", () => {
    const onExpire = vi.fn();
    startToastTimer(6000, { current: onExpire }).stop();
    vi.advanceTimersByTime(60000);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it("gives a toast with an action link twenty seconds", () => {
    expect(toastDuration(toast)).toBe(6000);
    expect(toastDuration({ ...toast, action_url: "/pricing" })).toBe(20000);
    expect(toastDuration({ ...toast, action_url_2: "/docs" })).toBe(20000);
  });

  it("creates no timer for a non-dismissible toast", () => {
    const box = { current: vi.fn() };
    expect(scheduleToastExpiry({ ...toast, is_dismissible: false }, box)).toBe(
      null,
    );
    expect(vi.getTimerCount()).toBe(0);
    expect(scheduleToastExpiry(toast, box)).not.toBeNull();
    expect(vi.getTimerCount()).toBe(1);
  });
});

describe("how a toast goes away", () => {
  function stubDocument() {
    const writes: string[] = [];
    vi.stubGlobal("document", {
      get cookie() {
        return "";
      },
      set cookie(v: string) {
        writes.push(v);
      },
    });
    return writes;
  }

  const n = { cookie_id: "promo-7", dismiss_duration_hours: null };

  it("running out of time hides it without writing the dismissal cookie", () => {
    const writes = stubDocument();
    const finish = vi.fn();
    toastClosers(n, finish).expire();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
  });

  it("pressing the X hides it and records the dismissal", () => {
    const writes = stubDocument();
    const finish = vi.fn();
    toastClosers(n, finish).close();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^dismissed_promo-7=1; expires=/);
  });
});
