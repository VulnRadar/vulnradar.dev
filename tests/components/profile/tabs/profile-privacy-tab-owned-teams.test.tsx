// @vitest-environment jsdom
/**
 * ux-flows-7 (owner decision D7): deleting an account deletes every team it
 * owns, for everyone in it, and the dialog said nothing. It now names each
 * owned team with its member count, holds the deletion while one has other
 * members, and points at Transfer ownership or deleting the team. Failed
 * requests are worded so the reader knows nothing was deleted (ux-copy-16).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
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
const clientConfig = vi.hoisted(() => ({
  value: { emailConfigured: true, featureTeams: true } as Record<
    string,
    unknown
  >,
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => clientConfig.value,
}));

const { API } = await import("@/lib/config/client-constants");
const { ProfilePrivacyTab, OwnedTeamsNotice } =
  await import("@/components/profile/tabs/profile-privacy-tab");

const mockFetch = vi.fn();

function reply(body: unknown, statusCode = 200) {
  return new Response(JSON.stringify(body), {
    status: statusCode,
    headers: { "content-type": "application/json" },
  });
}

function team(id: number, name: string, members: number, role = "owner") {
  return { id, name, member_count: members, role };
}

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
  fireEvent.change(screen.getByLabelText("Type DELETE to confirm"), {
    target: { value: "DELETE" },
  });
  fireEvent.change(screen.getByLabelText("Current password"), {
    target: { value: "pw" },
  });
}

function deleteButton() {
  return screen.getByRole("button", {
    name: "Permanently delete account",
  }) as HTMLButtonElement;
}

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
  clientConfig.value = { emailConfigured: true, featureTeams: true };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OwnedTeamsNotice", () => {
  it("names a team with other members and says how to get out", () => {
    const html = renderToStaticMarkup(
      <OwnedTeamsNotice
        check={{ status: "ready", teams: [team(1, "Acme", 4)] }}
      />,
    );
    expect(html).toContain("You own Acme (4 members)");
    expect(html).toContain("Transfer ownership from the team&#x27;s menu");
    expect(html).toContain("or delete the team, first.");
    expect(html).toContain('href="/teams"');
  });

  it("only notes a team nobody else is in", () => {
    const html = renderToStaticMarkup(
      <OwnedTeamsNotice
        check={{ status: "ready", teams: [team(2, "Solo", 1)] }}
      />,
    );
    expect(html).toContain("You own Solo (1 member)");
    expect(html).toContain("they are deleted with your account");
    expect(html).not.toContain("Transfer ownership");
  });

  it("renders nothing for an account that owns no team", () => {
    expect(
      renderToStaticMarkup(
        <OwnedTeamsNotice check={{ status: "ready", teams: [] }} />,
      ),
    ).toBe("");
  });
});

describe("the delete account dialog and owned teams", () => {
  it("holds the deletion while an owned team has other members", async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === API.TEAMS
        ? reply({
            teams: [team(1, "Acme", 4), team(3, "Theirs", 9, "member")],
          })
        : reply({}, 500),
    );
    openDialog();

    expect(await screen.findByText("You own Acme (4 members)")).toBeTruthy();
    expect(screen.queryByText(/Theirs/)).toBeNull();
    expect(deleteButton().disabled).toBe(true);
  });

  it("lets a solo team go with the account", async () => {
    mockFetch.mockResolvedValue(reply({ teams: [team(2, "Solo", 1)] }));
    openDialog();

    await screen.findByText("You own Solo (1 member)");
    expect(deleteButton().disabled).toBe(false);
  });

  it("holds the deletion when it cannot tell which teams are owned", async () => {
    mockFetch.mockResolvedValue(reply({ error: "boom" }, 500));
    openDialog();

    expect(
      await screen.findByText(/Could not check which teams you own/),
    ).toBeTruthy();
    expect(deleteButton().disabled).toBe(true);
  });

  it("does not ask when teams are switched off", async () => {
    clientConfig.value = { emailConfigured: true, featureTeams: false };
    openDialog();

    await waitFor(() => expect(deleteButton().disabled).toBe(false));
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("says nothing was deleted when the request never got an answer", async () => {
    clientConfig.value = { emailConfigured: true, featureTeams: false };
    mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    openDialog();
    await waitFor(() => expect(deleteButton().disabled).toBe(false));

    fireEvent.click(deleteButton());

    expect(
      await screen.findByText(
        "Could not reach the server, so your account was not deleted. Check your connection and try again.",
      ),
    ).toBeTruthy();
  });
});
