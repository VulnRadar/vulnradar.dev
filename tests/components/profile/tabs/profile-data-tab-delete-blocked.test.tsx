// @vitest-environment jsdom
/**
 * The delete dialog while an owned team with other members holds the deletion
 * back. The confirm text and the password stay shut until the list is empty,
 * so nobody types a password for a delete the server would refuse, and a 409
 * from the delete itself (a member joined after the dialog opened) puts the
 * same list in place instead of an error line.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";

vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
  clearAuthCache: vi.fn(),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ emailConfigured: true, featureTeams: true }),
}));

const { API } = await import("@/lib/config/client-constants");
const { ProfileDataTab } =
  await import("@/components/profile/tabs/profile-data-tab");

const mockFetch = vi.fn();

function reply(body: unknown, statusCode = 200) {
  return new Response(JSON.stringify(body), {
    status: statusCode,
    headers: { "content-type": "application/json" },
  });
}

const acme = { id: 1, name: "Acme", memberCount: 4 };

function openDialog() {
  render(
    <Intl>
      <ProfileDataTab
        user={{
          userId: 7,
          email: "me@example.com",
          name: null,
          hasPassword: true,
        }}
        loading={false}
        error={null}
        success={null}
        setError={() => undefined}
        setSuccess={() => undefined}
        onTabChange={() => undefined}
        pendingChanges={{}}
        setPendingChanges={() => undefined}
        preloadedDataReqInfo={{ hasData: false, canDownloadNew: true }}
      />
    </Intl>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Delete account/ }));
}

const passwordField = () =>
  screen.getByLabelText("Current password") as HTMLInputElement;
const deleteButton = () =>
  screen.getByRole("button", {
    name: "Permanently delete account",
  }) as HTMLButtonElement;

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("deleting an account that owns a team with other members", () => {
  it("draws no confirm text or password while a team is listed", async () => {
    mockFetch.mockResolvedValue(reply({ teams: [acme] }));
    openDialog();

    expect(await screen.findByText("Acme")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Transfer ownership of Acme" }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Delete team Acme" })).toBeTruthy();
    expect(screen.queryByLabelText("Type DELETE to confirm")).toBeNull();
    expect(screen.queryByLabelText("Current password")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Permanently delete account" }),
    ).toBeNull();
  });

  it("draws none while the list is still loading", () => {
    mockFetch.mockReturnValue(new Promise(() => {}));
    openDialog();

    expect(screen.getByText("Checking which teams you own...")).toBeTruthy();
    expect(screen.queryByLabelText("Type DELETE to confirm")).toBeNull();
    expect(screen.queryByLabelText("Current password")).toBeNull();
  });

  it("draws them once the list comes back empty", async () => {
    mockFetch.mockResolvedValue(reply({ teams: [] }));
    openDialog();

    expect(await screen.findByLabelText("Type DELETE to confirm")).toBeTruthy();
    expect(passwordField().matches(":disabled")).toBe(false);
  });

  it("shows the list in place of the fields when the delete itself is refused with 409", async () => {
    mockFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? reply({ error: "team_ownership", teams: [acme] }, 409)
        : reply({ teams: [] }),
    );
    openDialog();
    fireEvent.change(await screen.findByLabelText("Type DELETE to confirm"), {
      target: { value: "DELETE" },
    });
    fireEvent.change(passwordField(), { target: { value: "pw" } });

    fireEvent.click(deleteButton());

    expect(await screen.findByText("Acme")).toBeTruthy();
    expect(screen.getByText("You still own a team")).toBeTruthy();
    expect(screen.queryByText("team_ownership")).toBeNull();
    expect(screen.queryByLabelText("Type DELETE to confirm")).toBeNull();
    expect(
      mockFetch.mock.calls.filter(
        ([url, init]) => url === API.ACCOUNT && init?.method === "POST",
      ),
    ).toHaveLength(1);
  });
});
