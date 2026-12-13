// @vitest-environment jsdom
/**
 * useGithubConnected answers whether "File as GitHub issue" can work, with one
 * request per minute and none until a caller wants the answer.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";
import {
  resetGithubConnectedCache,
  useGithubConnected,
} from "@/lib/hooks/use-github-connected";

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

function answer(body: unknown, status = 200) {
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify(body), { status }),
  );
}

beforeEach(() => {
  resetGithubConnectedCache();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useGithubConnected", () => {
  it("makes no request until it is enabled", async () => {
    answer({ connected: true });
    const { result, rerender } = renderHook(
      ({ enabled }) => useGithubConnected({ enabled }),
      { initialProps: { enabled: false } },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toBe(false);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith(API.ACCOUNT_GITHUB);
  });

  it("shares one request across callers, such as two scans' menus", async () => {
    answer({ connected: true });
    const first = renderHook(() => useGithubConnected());
    await waitFor(() => expect(first.result.current).toBe(true));
    first.unmount();
    const second = renderHook(() => useGithubConnected());
    await waitFor(() => expect(second.result.current).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is false for an account with no connection", async () => {
    answer({ connected: false });
    const { result } = renderHook(() => useGithubConnected());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBe(false);
  });

  it("is false for a refused request, and keeps that answer", async () => {
    answer({ error: "no" }, 401);
    const first = renderHook(() => useGithubConnected());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(first.result.current).toBe(false);
    first.unmount();

    renderHook(() => useGithubConnected());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks again once the answer is older than a minute, so a disconnect shows", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    answer({ connected: true });
    const first = renderHook(() => useGithubConnected());
    await waitFor(() => expect(first.result.current).toBe(true));
    first.unmount();

    now.mockReturnValue(1_000_000 + 61_000);
    answer({ connected: false });
    const second = renderHook(() => useGithubConnected());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.result.current).toBe(false);
    now.mockRestore();
  });

  it("does not keep a dropped connection as an answer", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const first = renderHook(() => useGithubConnected());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    first.unmount();

    answer({ connected: true });
    const second = renderHook(() => useGithubConnected());
    await waitFor(() => expect(second.result.current).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
