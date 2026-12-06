// @vitest-environment jsdom
/**
 * useAssignableTeams asks for the caller's teams once, when a caller wants the
 * answer, and shares it. The scan actions menu used to ask on every result it
 * mounted, so browsing ten scans cost ten identical requests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";

const config = vi.hoisted(() => ({
  value: { featureTeams: true, loaded: true },
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => config.value,
}));

const { useAssignableTeams, resetAssignableTeamsCache } =
  await import("@/lib/hooks/use-assignable-teams");

const TEAMS = [
  { id: 1, name: "Platform", role: "admin", member_count: 4 },
  { id: 2, name: "Readers", role: "viewer", member_count: 9 },
];

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

beforeEach(() => {
  resetAssignableTeamsCache();
  config.value = { featureTeams: true, loaded: true };
  fetchMock.mockReset();
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ teams: TEAMS })),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useAssignableTeams", () => {
  it("asks on mount by default, as every existing caller expects", async () => {
    const { result } = renderHook(() => useAssignableTeams());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(API.TEAMS);
  });

  it("asks for nothing while it is not enabled, and once it is", async () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useAssignableTeams({ enabled }),
      { initialProps: { enabled: false } },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.loaded).toBe(false);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("splits the teams the caller may assign to from the ones they only belong to, and keeps the member count", async () => {
    const { result } = renderHook(() => useAssignableTeams());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.all.map((t) => t.id)).toEqual([1, 2]);
    expect(result.current.assignable).toEqual([
      { id: 1, name: "Platform", role: "admin", memberCount: 4 },
    ]);
  });

  it("shares one request across two callers, such as two scans' menus", async () => {
    const first = renderHook(() => useAssignableTeams({ share: true }));
    await waitFor(() => expect(first.result.current.loaded).toBe(true));
    first.unmount();

    const second = renderHook(() => useAssignableTeams({ share: true }));
    await waitFor(() => expect(second.result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks fresh on every mount unless a caller opts in to sharing", async () => {
    const first = renderHook(() => useAssignableTeams());
    await waitFor(() => expect(first.result.current.loaded).toBe(true));
    first.unmount();

    const second = renderHook(() => useAssignableTeams());
    await waitFor(() => expect(second.result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not remember a refused answer as 'no teams'", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    const first = renderHook(() => useAssignableTeams({ share: true }));
    await waitFor(() => expect(first.result.current.loaded).toBe(true));
    expect(first.result.current.assignable).toEqual([]);
    first.unmount();

    const second = renderHook(() => useAssignableTeams({ share: true }));
    await waitFor(() =>
      expect(second.result.current.assignable).toHaveLength(1),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("asks again once the shared answer is a minute old", async () => {
    const first = renderHook(() => useAssignableTeams({ share: true }));
    await waitFor(() => expect(first.result.current.loaded).toBe(true));
    first.unmount();

    const realNow = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(realNow + 61_000);
    const second = renderHook(() => useAssignableTeams({ share: true }));
    await waitFor(() => expect(second.result.current.loaded).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it("does not remember a failed request", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const first = renderHook(() => useAssignableTeams());
    await waitFor(() => expect(first.result.current.loaded).toBe(true));
    expect(first.result.current.assignable).toEqual([]);
    first.unmount();

    const second = renderHook(() => useAssignableTeams());
    await waitFor(() =>
      expect(second.result.current.assignable).toHaveLength(1),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("makes no request when teams are switched off, and says the answer is known", async () => {
    config.value = { featureTeams: false, loaded: true };
    const { result } = renderHook(() => useAssignableTeams());
    expect(result.current.loaded).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
