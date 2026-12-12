// @vitest-environment jsdom
/**
 * Admin > Error Logs takes the Error ID a visitor read off the 500 page.
 *
 * Staff were sent that ID and had nowhere to put it: the panel filtered on
 * request and scan only. A deep link with ?errorId= now narrows the list,
 * shows the filter as a chip that removes it, and the search box says it
 * takes a pasted ID.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 1, role: "admin" }, isLoading: false }),
}));

const { ErrorLogsManager } =
  await import("@/components/admin/features/error-logs-manager");

const fetchMock = vi.fn();

function requestedParams(call: number): URLSearchParams {
  const url = String(fetchMock.mock.calls[call][0]);
  return new URLSearchParams(url.slice(url.indexOf("?") + 1));
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    new Response(
      JSON.stringify({ logs: [], page: 1, totalPages: 1, total: 0 }),
      { status: 200, headers: { "content-type": "application/json" } },
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("ErrorLogsManager: Error ID", () => {
  it("reads ?errorId= from the admin URL into the request and a removable chip", async () => {
    window.history.replaceState(
      null,
      "",
      "/admin?tab=error-logs&errorId=1234567",
    );

    render(<ErrorLogsManager />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(requestedParams(0).get("errorId")).toBe("1234567");

    const chip = await screen.findByRole("button", {
      name: "Remove the Error ID filter 1234567",
    });
    expect(chip.textContent).toContain("Error ID 1234567");

    fireEvent.click(chip);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(requestedParams(1).has("errorId")).toBe(false);
    expect(
      screen.queryByRole("button", { name: /Remove the Error ID filter/ }),
    ).toBeNull();
  });

  it("tells staff the search box takes a pasted Error ID or request ID", async () => {
    render(<ErrorLogsManager />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(requestedParams(0).has("errorId")).toBe(false);
    expect(
      screen.getByPlaceholderText(
        "Search messages, or paste an Error ID or request ID",
      ),
    ).toBeTruthy();
  });
});
