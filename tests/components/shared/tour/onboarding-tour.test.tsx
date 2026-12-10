// @vitest-environment jsdom
/**
 * The page tours, run for real in jsdom: the first-sign-in gate, a step with
 * no target, finishing and dismissing, the hint, and the keyboard.
 *
 * jsdom has no layout, so every element reports the same box. That is enough:
 * the runner only needs an anchor to be on the page with a non-empty rect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { API } from "@/lib/config/client-constants";
import { tourSession } from "@/lib/tour/tour-session";

const auth = vi.hoisted(() => ({
  value: { me: null as unknown, isStaff: false },
  refresh: vi.fn(),
}));

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => auth.value,
  refreshAuthCache: auth.refresh,
}));

const { OnboardingTour } = await import("@/components/shared/onboarding-tour");

function account(over: Record<string, unknown> = {}) {
  return {
    userId: 7,
    tosAcceptedAt: "2026-06-01T00:00:00.000Z",
    termsUpdatedAt: "2026-01-01T00:00:00.000Z",
    backupCodesInvalid: false,
    onboardingCompleted: false,
    uiState: { tours: {}, tourHints: {}, checklistDismissed: false },
    ...over,
  };
}

function signIn(over: Record<string, unknown> = {}, isStaff = false) {
  auth.value = { me: account(over), isStaff };
}

function page(path: string, anchors: string[]) {
  window.history.pushState({}, "", path);
  document.body.innerHTML = anchors
    .map((a) => `<button data-tour="${a}">${a}</button>`)
    .join("");
}

const DASHBOARD_FORM = ["scan-url-input", "scan-modes", "scan-privacy"];

let fetchMock: ReturnType<typeof vi.fn>;

function sent(): { url: string; method: string; body: unknown }[] {
  return fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    method: String(init?.method),
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  }));
}

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", fetchMock);
  const box = {
    top: 100,
    left: 100,
    width: 200,
    height: 40,
    right: 300,
    bottom: 140,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    box as DOMRect,
  );
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([
    box,
  ] as unknown as DOMRectList);
  Element.prototype.scrollIntoView = vi.fn();
  sessionStorage.clear();
  auth.refresh.mockReset();
  signIn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("the first-sign-in dashboard tour", () => {
  it("starts by itself on the dashboard while onboarding is not completed", async () => {
    page("/dashboard", DASHBOARD_FORM);
    render(<OnboardingTour />);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Type a host you are allowed to scan");
  });

  it("does not start once onboarding is completed", async () => {
    signIn({ onboardingCompleted: true });
    page("/dashboard", DASHBOARD_FORM);
    render(<OnboardingTour />);
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not start on a page that is not the dashboard", async () => {
    page("/history", ["history-tabs"]);
    render(<OnboardingTour />);
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("records done, and marks onboarding complete, when it is finished", async () => {
    page("/dashboard", DASHBOARD_FORM);
    render(<OnboardingTour />);
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog").textContent).toContain("Pick how"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog").textContent).toContain(
        "Options holds the private-scan switch",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(auth.refresh).toHaveBeenCalled());
    expect(sent()).toContainEqual({
      url: API.ACCOUNT_UI_STATE,
      method: "PATCH",
      body: { tour: "dashboard", state: "done" },
    });
    expect(
      sent().some((c) => c.url === API.AUTH.ONBOARDING && c.method === "POST"),
    ).toBe(true);
    expect(tourSession.read()).toBeNull();
  });

  it("records dismissed when Escape ends it, and gives focus back", async () => {
    page("/dashboard", DASHBOARD_FORM);
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    render(<OnboardingTour />);
    await screen.findByRole("dialog");
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent()).toContainEqual({
      url: API.ACCOUNT_UI_STATE,
      method: "PATCH",
      body: { tour: "dashboard", state: "dismissed" },
    });
    expect(document.activeElement).toBe(opener);
  });

  it("skips a step whose target is not on screen and counts only the rest", async () => {
    // No scan field on this render: an empty state, a phone layout.
    page("/dashboard", ["scan-modes", "scan-privacy"]);
    render(<OnboardingTour />);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Pick how it reaches the target");
    expect(dialog.textContent).toContain("1 of 2");
    expect(
      (screen.getByRole("button", { name: /Back/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("a tour the person asked for", () => {
  it("starts from a session request once its page is on screen", async () => {
    signIn({ onboardingCompleted: true });
    page("/history", ["history-tabs", "history-search"]);
    tourSession.request("history");
    render(<OnboardingTour />);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Several views over the same scans");
  });

  it("waits for its page rather than navigating there", async () => {
    signIn({ onboardingCompleted: true });
    page("/compare", ["compare-hosts"]);
    tourSession.request("history");
    render(<OnboardingTour />);
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.pathname).toBe("/compare");
    expect(tourSession.read()?.tour).toBe("history");
  });

  it("records a finished tour under its own id", async () => {
    signIn({ onboardingCompleted: true });
    page("/teams", ["teams-list"]);
    tourSession.request("teams");
    render(<OnboardingTour />);
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    await waitFor(() =>
      expect(sent()).toContainEqual({
        url: API.ACCOUNT_UI_STATE,
        method: "PATCH",
        body: { tour: "teams", state: "done" },
      }),
    );
    // Not the first-sign-in tour, so onboarding is left alone.
    expect(sent().some((c) => c.url === API.AUTH.ONBOARDING)).toBe(false);
  });

  it("will not run a staff tour for someone who is not staff", async () => {
    signIn({ onboardingCompleted: true }, false);
    page("/admin", ["admin-nav"]);
    tourSession.request("admin");
    render(<OnboardingTour />);
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(tourSession.read()).toBeNull();
  });

  it("ends without a word when nothing it points at is on the page", async () => {
    signIn({ onboardingCompleted: true });
    page("/history", []);
    tourSession.request("history");
    render(<OnboardingTour />);
    await waitFor(() => expect(tourSession.read()).toBeNull(), {
      timeout: 6000,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent()).toEqual([]);
  }, 10000);

  it("is ended, unrecorded, by leaving its page", async () => {
    signIn({ onboardingCompleted: true });
    page("/history", ["history-tabs"]);
    tourSession.request("history");
    render(<OnboardingTour />);
    await screen.findByRole("dialog");
    act(() => {
      window.history.pushState({}, "", "/compare");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent().filter((c) => c.url === API.ACCOUNT_UI_STATE)).toEqual([]);
  });
});

describe("the callout's keyboard", () => {
  it("keeps Tab inside the callout, both ways round", async () => {
    signIn({ onboardingCompleted: true });
    page("/teams", ["teams-list", "teams-members"]);
    tourSession.request("teams");
    render(<OnboardingTour />);
    const dialog = await screen.findByRole("dialog");
    const buttons = Array.from(dialog.querySelectorAll("button"));
    const first = buttons.find((b) => !b.disabled)!;
    const last = buttons[buttons.length - 1];

    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    document.body.querySelector<HTMLElement>("[data-tour=teams-list]")!.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("names the dialog and announces the step", async () => {
    signIn({ onboardingCompleted: true });
    page("/teams", ["teams-list", "teams-members"]);
    tourSession.request("teams");
    render(<OnboardingTour />);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    expect(dialog.querySelector("[aria-live=polite]")?.textContent).toContain(
      "Step 1 of 2.",
    );
  });
});

describe("the hint", () => {
  beforeEach(() => signIn({ onboardingCompleted: true }));

  it("offers the page's tour once, with its step count", async () => {
    page("/history", ["history-tabs", "history-search", "history-row"]);
    render(<OnboardingTour />);
    expect(
      await screen.findByText("This page has a 3-step tour."),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is retired by No thanks, which is saved on the account", async () => {
    page("/history", ["history-tabs"]);
    render(<OnboardingTour />);
    fireEvent.click(await screen.findByRole("button", { name: "No thanks" }));
    await waitFor(() => expect(screen.queryByText(/-step tour/)).toBeNull());
    expect(sent()).toContainEqual({
      url: API.ACCOUNT_UI_STATE,
      method: "PATCH",
      body: { tourHint: "history" },
    });
  });

  it("starts the tour from Start, and is retired too", async () => {
    page("/history", ["history-tabs", "history-search"]);
    render(<OnboardingTour />);
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Several views over the same scans");
    expect(screen.queryByText(/-step tour/)).toBeNull();
    expect(sent()).toContainEqual({
      url: API.ACCOUNT_UI_STATE,
      method: "PATCH",
      body: { tourHint: "history" },
    });
  });

  it("never shows again for a tour already answered or done", async () => {
    signIn({
      onboardingCompleted: true,
      uiState: {
        tours: { compare: "done" },
        tourHints: { history: true },
        checklistDismissed: false,
      },
    });
    page("/history", ["history-tabs"]);
    const first = render(<OnboardingTour />);
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryByText(/-step tour/)).toBeNull();
    first.unmount();

    page("/compare", ["compare-hosts"]);
    render(<OnboardingTour />);
    await new Promise((r) => setTimeout(r, 120));
    expect(screen.queryByText(/-step tour/)).toBeNull();
  });

  it("is not offered on a page whose every step would be skipped", async () => {
    page("/history", []);
    render(<OnboardingTour />);
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByText(/-step tour/)).toBeNull();
  });

  it("offers the scan-result tour instead when a result is on the page", async () => {
    page("/dashboard", ["scan-verdict", "scan-actions", "finding-row"]);
    render(<OnboardingTour />);
    expect(
      await screen.findByText("This page has a 3-step tour."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("A scan result");
  });

  it("says nothing over a tour that is running", async () => {
    page("/history", ["history-tabs"]);
    tourSession.request("history");
    render(<OnboardingTour />);
    await screen.findByRole("dialog");
    expect(screen.queryByText(/-step tour/)).toBeNull();
  });
});
