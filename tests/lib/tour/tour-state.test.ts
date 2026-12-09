import { afterEach, describe, expect, it, vi } from "vitest";
import { API } from "@/lib/config/client-constants";
import { parseUiStateChange } from "@/lib/account/ui-state";
import {
  hintPending,
  saveUiState,
  startsByItself,
  tourStatus,
} from "@/lib/tour/tour-state";
import { tourRouteById } from "@/lib/tour/tour-routes";

const ui = (over: {
  tours?: Record<string, "done" | "dismissed">;
  tourHints?: Record<string, true>;
}) => ({ tours: {}, tourHints: {}, ...over });

describe("tourStatus", () => {
  it("reads done, dismissed and not started from the account", () => {
    const state = ui({ tours: { history: "done", compare: "dismissed" } });
    expect(tourStatus(state, "history")).toBe("done");
    expect(tourStatus(state, "compare")).toBe("dismissed");
    expect(tourStatus(state, "teams")).toBe("not-started");
  });

  it("treats a missing ui state as nothing recorded", () => {
    expect(tourStatus(undefined, "history")).toBe("not-started");
    expect(tourStatus(null, "history")).toBe("not-started");
  });
});

describe("hintPending", () => {
  it("is owed until the hint is answered", () => {
    expect(hintPending(ui({}), "history")).toBe(true);
    expect(hintPending(ui({ tourHints: { history: true } }), "history")).toBe(
      false,
    );
  });

  it("is not owed once the tour itself is done or dismissed", () => {
    expect(hintPending(ui({ tours: { history: "done" } }), "history")).toBe(
      false,
    );
    expect(
      hintPending(ui({ tours: { history: "dismissed" } }), "history"),
    ).toBe(false);
  });

  it("is per tour", () => {
    const state = ui({ tourHints: { history: true } });
    expect(hintPending(state, "compare")).toBe(true);
  });
});

describe("startsByItself", () => {
  const dashboard = tourRouteById("dashboard")!;
  const history = tourRouteById("history")!;

  it("starts the dashboard tour only while onboarding is not completed", () => {
    expect(startsByItself(dashboard, false, ui({}))).toBe(true);
    expect(startsByItself(dashboard, true, ui({}))).toBe(false);
  });

  it("does not start one the account already finished", () => {
    expect(
      startsByItself(dashboard, false, ui({ tours: { dashboard: "done" } })),
    ).toBe(false);
  });

  it("never starts any other tour by itself", () => {
    expect(startsByItself(history, false, ui({}))).toBe(false);
  });
});

describe("saveUiState", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("PATCHes one change that the route accepts", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    expect(await saveUiState({ tour: "history", state: "done" })).toBe(true);
    expect(await saveUiState({ tourHint: "history" })).toBe(true);

    for (const call of fetchMock.mock.calls) {
      expect(call[0]).toBe(API.ACCOUNT_UI_STATE);
      expect(call[1].method).toBe("PATCH");
      const parsed = parseUiStateChange(JSON.parse(call[1].body));
      expect(parsed.ok).toBe(true);
    }
  });

  it("reports a refusal or a network failure as false, never a throw", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    expect(await saveUiState({ tourHint: "history" })).toBe(false);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await saveUiState({ tourHint: "history" })).toBe(false);
  });
});
