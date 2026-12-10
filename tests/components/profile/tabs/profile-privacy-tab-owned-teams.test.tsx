// @vitest-environment jsdom
/**
 * ux-flows-7 (owner decision D7): deleting an account deleted every team it
 * owned, for everyone in it, and the dialog said nothing. The server now
 * refuses while an owned team has other members, and the dialog reads that
 * same list (GET API.ACCOUNT_DELETE_BLOCKERS) to name each team with its
 * member count and the two ways out. Failed requests are worded so the reader
 * knows nothing was deleted (ux-copy-16).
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

function team(id: number, name: string, members: number) {
  return { id, name, memberCount: members };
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
  it("names a team with other members and links both ways out to it", () => {
    const html = renderToStaticMarkup(
      <OwnedTeamsNotice
        check={{ status: "ready", teams: [team(1, "Acme", 4)] }}
      />,
    );
    expect(html).toContain("You own 1 team with other members.");
    expect(html).toContain(
      "Transfer it or delete it before you delete your account.",
    );
    expect(html).toContain("Acme</span>, 4 members");
    expect(html.split('href="/teams?team=1"')).toHaveLength(3);
    expect(html).toContain(">Transfer ownership</a>");
    expect(html).toContain(">Delete team</a>");
  });

  it("counts several teams", () => {
    const html = renderToStaticMarkup(
      <OwnedTeamsNotice
        check={{
          status: "ready",
          teams: [team(1, "Acme", 4), team(2, "Kettle Labs", 2)],
        }}
      />,
    );
    expect(html).toContain(
      "You own 2 teams with other members. Transfer each team or delete it before you delete your account.",
    );
    expect(html).toContain('href="/teams?team=2"');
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
      url === API.ACCOUNT_DELETE_BLOCKERS
        ? reply({ teams: [team(1, "Acme", 4)] })
        : reply({}, 500),
    );
    openDialog();

    expect(await screen.findByText("Acme")).toBeTruthy();
    expect(deleteButton().disabled).toBe(true);
  });

  it("lets the deletion go when nothing holds it back", async () => {
    mockFetch.mockResolvedValue(reply({ teams: [] }));
    openDialog();

    await waitFor(() => expect(deleteButton().disabled).toBe(false));
    expect(mockFetch).toHaveBeenCalledWith(API.ACCOUNT_DELETE_BLOCKERS);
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
