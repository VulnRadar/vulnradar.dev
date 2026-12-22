// @vitest-environment jsdom
import "../../_helpers/dom";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLinkedAccount } from "@/components/admin/hooks/use-linked-account";
import {
  UPDATE_CHECK_CAP_MS,
  useUpdateAvailable,
} from "@/components/admin/hooks/use-update-available";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useLinkedAccount", () => {
  it.each(["abc", "0", "-3", "", null])(
    "does not wait for ?user=%s, which nothing fetches",
    (param) => {
      const { result } = renderHook(() => useLinkedAccount(param));
      expect(result.current[0]).toBe(false);
    },
  );

  it("waits for a real id, and stays done once it settled and closed", () => {
    const { result, rerender } = renderHook(
      ({ param }) => useLinkedAccount(param),
      { initialProps: { param: "7" as string | null } },
    );
    expect(result.current[0]).toBe(true);
    act(() => result.current[1]());
    expect(result.current[0]).toBe(false);
    // Closing clears the panel before the address bar follows.
    rerender({ param: "7" });
    expect(result.current[0]).toBe(false);
  });
});

describe("useUpdateAvailable", () => {
  it("stops waiting on a slow release check, and takes its late answer", async () => {
    vi.useFakeTimers();
    let answer!: (res: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise((resolve) => (answer = resolve))),
    );
    const { result } = renderHook(() => useUpdateAvailable());
    expect(result.current).toBeNull();
    act(() => void vi.advanceTimersByTime(UPDATE_CHECK_CAP_MS));
    expect(result.current).toBe(false);
    await act(async () => {
      answer({ ok: true, json: async () => ({ status: "behind" }) });
    });
    expect(result.current).toBe(true);
  });
});
