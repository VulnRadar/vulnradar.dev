// @vitest-environment jsdom
/**
 * The delete dialog while an owned team with other members holds the deletion
 * back. The confirm text and the password stay shut until the list is empty,
 * so nobody types a password for a delete the server would refuse, and a 409
 * from the delete itself (a member joined after the dialog opened) puts the
 * same list in place instead of an error line.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
  clearAuthCache: vi.fn(),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ emailConfigured: true, featureTeams: true }),
}));

const { API } = await import("@/lib/config/client-constants");
const { ProfilePrivacyTab } =
  await import("@/components/profile/tabs/profile-privacy-tab");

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
    <ProfilePrivacyTab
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
      preloadedScansPrivateByDefault={false}
      preloadedSharePubliclyListedByDefault={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Delete account/ }));
}

const confirmField = () =>
  screen.getByLabelText("Type DELETE to confirm") as HTMLInputElement;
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
  it("shuts the confirm text and the password while a team is listed", async () => {
    mockFetch.mockResolvedValue(reply({ teams: [acme] }));
    openDialog();

    expect(await screen.findByText("Acme")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Transfer ownership of Acme" }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Delete team Acme" })).toBeTruthy();
    expect(confirmField().matches(":disabled")).toBe(true);
    expect(passwordField().matches(":disabled")).toBe(true);
    expect(deleteButton().disabled).toBe(true);
  });

  it("keeps them shut while the list is still loading", () => {
    mockFetch.mockReturnValue(new Promise(() => {}));
    openDialog();

    expect(confirmField().matches(":disabled")).toBe(true);
    expect(passwordField().matches(":disabled")).toBe(true);
  });

  it("opens them once the list comes back empty", async () => {
    mockFetch.mockResolvedValue(reply({ teams: [] }));
    openDialog();

    await waitFor(() =>
      expect(confirmField().matches(":disabled")).toBe(false),
    );
    expect(passwordField().matches(":disabled")).toBe(false);
  });

  it("shows the list in place when the delete itself is refused with 409", async () => {
    mockFetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? reply({ error: "team_ownership", teams: [acme] }, 409)
        : reply({ teams: [] }),
    );
    openDialog();
    await waitFor(() =>
      expect(confirmField().matches(":disabled")).toBe(false),
    );
    fireEvent.change(confirmField(), { target: { value: "DELETE" } });
    fireEvent.change(passwordField(), { target: { value: "pw" } });

    fireEvent.click(deleteButton());

    expect(await screen.findByText("Acme")).toBeTruthy();
    expect(screen.queryByText("team_ownership")).toBeNull();
    expect(confirmField().matches(":disabled")).toBe(true);
    expect(deleteButton().disabled).toBe(true);
    expect(
      mockFetch.mock.calls.filter(
        ([url, init]) => url === API.ACCOUNT && init?.method === "POST",
      ),
    ).toHaveLength(1);
  });
});
