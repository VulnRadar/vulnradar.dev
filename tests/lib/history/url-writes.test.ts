import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  URL_WRITE_DELAY_MS,
  createDebouncedWriter,
  writePageParam,
} from "@/lib/history/url-writes";

describe("createDebouncedWriter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes once for twenty calls inside the window, with the last value", () => {
    const write = vi.fn();
    const writer = createDebouncedWriter<string>(write);
    for (let i = 1; i <= 20; i++) {
      writer.call("x".repeat(i));
      vi.advanceTimersByTime(10);
    }
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(URL_WRITE_DELAY_MS);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("x".repeat(20));
  });

  it("waits the full 250 ms", () => {
    const write = vi.fn();
    createDebouncedWriter<string>(write).call("a");
    vi.advanceTimersByTime(249);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("writes nothing once cancelled", () => {
    const write = vi.fn();
    const writer = createDebouncedWriter<string>(write);
    writer.call("a");
    writer.cancel();
    vi.advanceTimersByTime(1000);
    expect(write).not.toHaveBeenCalled();
  });
});

describe("writePageParam", () => {
  it("writes nothing when the URL already means that page", () => {
    const write = vi.fn();
    writePageParam(3, 3, write);
    writePageParam(1, null, write);
    expect(write).not.toHaveBeenCalled();
  });

  it("drops the param for page 1 and writes the number otherwise", () => {
    const write = vi.fn();
    writePageParam(1, 4, write);
    writePageParam(2, null, write);
    expect(write.mock.calls).toEqual([[null], ["2"]]);
  });
});
