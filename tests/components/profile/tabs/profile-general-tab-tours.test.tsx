// @vitest-environment jsdom
/**
 * Profile > General lists every tour the account can see, with where it
 * stands, and Replay starts the chosen one on its own page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { tourSession } from "@/lib/tour/tour-session";

const auth = vi.hoisted(() => ({
  value: { me: null as unknown, isStaff: false },
}));
const push = vi.hoisted(() => vi.fn());

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => auth.value,
  refreshAuthCache: () => {},
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const { ProfileTours } = await import("@/components/shared/tour/profile-tours");
const { TOURS } = await import("@/lib/tour/steps");

function signIn(uiState: unknown, isStaff = false) {
  auth.value = { me: { userId: 7, uiState }, isStaff };
}

const EMPTY = { tours: {}, tourHints: {}, checklistDismissed: false };

beforeEach(() => {
  sessionStorage.clear();
  push.mockReset();
  signIn(EMPTY);
});
afterEach(cleanup);

describe("the tours list in Profile", () => {
  it("lists every tour a non-staff account can see, and not the admin one", () => {
    render(<ProfileTours />);
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(TOURS.filter((t) => !t.staffOnly).length);
    expect(screen.queryByText("Admin")).toBeNull();
  });

  it("lists the admin tour for staff", () => {
    signIn(EMPTY, true);
    render(<ProfileTours />);
    expect(screen.getAllByRole("listitem")).toHaveLength(TOURS.length);
    expect(screen.getByText("Admin")).toBeTruthy();
  });

  it("shows done, skipped and not started", () => {
    signIn({
      ...EMPTY,
      tours: { history: "done", compare: "dismissed" },
    });
    render(<ProfileTours />);
    const row = (title: string) =>
      screen.getByText(title).closest("li") as HTMLElement;
    expect(row("History").textContent).toContain("Done");
    expect(row("Compare").textContent).toContain("Skipped");
    expect(row("Teams").textContent).toContain("Not started");
  });

  it("counts steps from the tour itself", () => {
    render(<ProfileTours />);
    const compare = TOURS.find((t) => t.id === "compare")!;
    expect(
      (screen.getByText("Compare").closest("li") as HTMLElement).textContent,
    ).toContain(`${compare.steps.length} steps`);
  });

  it("Replay asks for that tour and goes to its page", () => {
    render(<ProfileTours />);
    fireEvent.click(
      screen.getByRole("button", { name: "Replay the History tour" }),
    );
    expect(tourSession.read()).toMatchObject({
      tour: "history",
      step: 0,
      started: false,
    });
    expect(push).toHaveBeenCalledWith("/history");
  });

  it("replays the webhooks tour on the page it moved to", () => {
    render(<ProfileTours />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Replay the Alerts and webhooks tour",
      }),
    );
    expect(tourSession.read()?.tour).toBe("webhooks");
    expect(push).toHaveBeenCalledWith("/alerts");
  });

  it("replaying a finished tour does not change what the account recorded", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    signIn({ ...EMPTY, tours: { history: "done" } });
    render(<ProfileTours />);
    fireEvent.click(
      screen.getByRole("button", { name: "Replay the History tour" }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
