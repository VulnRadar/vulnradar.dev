import { afterEach, describe, expect, it, vi } from "vitest";
import { firstPaint } from "@/lib/database/first-paint";

const turn = () => new Promise((resolve) => setImmediate(resolve));

describe("firstPaint", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("gives up on a stalled read after a second, and says so", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = firstPaint("x", () => new Promise(() => {}), "fallback");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toBe("fallback");
    expect(log).toHaveBeenCalledWith("[FirstPaint] x took over 1000ms");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not count time the server was blocked", async () => {
    const result = firstPaint(
      "x",
      async () => {
        const end = performance.now() + 1100;
        while (performance.now() < end);
        for (let i = 0; i < 3; i++) await turn();
        return "read";
      },
      "fallback",
    );
    expect(await result).toBe("read");
  });

  it("falls back when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await firstPaint("x", () => Promise.reject(new Error("down")), null),
    ).toBeNull();
  });
});
