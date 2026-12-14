// @vitest-environment jsdom
/**
 * ux-flows-7 (owner decision D7) and ledger 6k15: deleting an account deleted
 * every team it owned, for everyone in it, and the dialog said nothing. The
 * server now refuses while an owned team has other members, and the Data
 * section reads that same list (GET API.ACCOUNT_DELETE_BLOCKERS) to say so on
 * the row and, in the dialog, to name each team with its member count and the
 * two ways out, with no confirm field drawn until nothing is in the way
 * (profile-data-delete.html). Failed requests are worded so the reader knows
 * nothing was deleted (ux-copy-16).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import { renderToStaticMarkup } from "react-dom/server";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";
import { sayIn } from "@/tests/components/profile/_say";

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
const { ProfileDataTab, OwnedTeamsNotice, blockedLine } =
  await import("@/components/profile/tabs/profile-data-tab");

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

function renderTab() {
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
}

function openDialog() {
  renderTab();
  fireEvent.click(screen.getByRole("button", { name: /Delete account/ }));
}

async function fillAndFindDelete() {
  fireEvent.change(await screen.findByLabelText("Type DELETE to confirm"), {
    target: { value: "DELETE" },
  });
  fireEvent.change(screen.getByLabelText("Current password"), {
    target: { value: "pw" },
  });
  return deleteButton();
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
  it("names a team with other members and gives both ways out to it", () => {
    const html = renderToStaticMarkup(
      <Intl>
        <OwnedTeamsNotice
          check={{ status: "ready", teams: [team(1, "Acme", 4)] }}
        />
      </Intl>,
    );
    expect(html).toContain(">Acme</span>");
    expect(html).toContain("4 members, you are the owner");
    expect(html.split('href="/teams?team=1"')).toHaveLength(3);
    expect(html).toContain(">Transfer ownership</a>");
    expect(html).toContain(">Delete team</a>");
  });

  it("lists several teams, each with its own way out", () => {
    const html = renderToStaticMarkup(
      <Intl>
        <OwnedTeamsNotice
          check={{
            status: "ready",
            teams: [team(1, "Acme", 4), team(2, "Kettle Labs", 2)],
          }}
        />
      </Intl>,
    );
    expect(html).toContain('href="/teams?team=1"');
    expect(html).toContain('href="/teams?team=2"');
    expect(html).toContain("2 members, you are the owner");
  });

  it("renders nothing for an account that owns no team", () => {
    expect(
      renderToStaticMarkup(
        <Intl>
          <OwnedTeamsNotice check={{ status: "ready", teams: [] }} />
        </Intl>,
      ),
    ).toBe("");
  });

  it("says on the row who is in the way, counting the others only", () => {
    expect(
      blockedLine([team(1, "Kettle Labs", 4)], sayIn("profile.data")),
    ).toBe("Blocked for now: you own Kettle Labs, which has 3 other members.");
    expect(
      blockedLine([team(1, "Acme", 2), team(2, "B", 3)], sayIn("profile.data")),
    ).toBe("Blocked for now: you own 2 teams with other members.");
  });
});

describe("the delete account dialog and owned teams", () => {
  it("holds the deletion while an owned team has other members, with no confirm fields", async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === API.ACCOUNT_DELETE_BLOCKERS
        ? reply({ teams: [team(1, "Acme", 4)] })
        : reply({}, 500),
    );
    renderTab();
    // The row says so before anything is opened.
    expect(
      await screen.findByText(
        "Blocked for now: you own Acme, which has 3 other members.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Delete account/ }));
    expect(await screen.findByText("You still own a team")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Transfer ownership of Acme" }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Delete team Acme" })).toBeTruthy();
    expect(screen.queryByLabelText("Type DELETE to confirm")).toBeNull();
    expect(screen.queryByLabelText("Current password")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Permanently delete account" }),
    ).toBeNull();
    // The footer has the one way out; the corner chip is the dialog's own.
    expect(
      screen
        .getAllByRole("button", { name: "Close" })
        .some((b) => b.hasAttribute("data-primary-action")),
    ).toBe(true);
  });

  it("lets the deletion go when nothing holds it back", async () => {
    mockFetch.mockResolvedValue(reply({ teams: [] }));
    openDialog();

    const button = await fillAndFindDelete();
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(mockFetch).toHaveBeenCalledWith(API.ACCOUNT_DELETE_BLOCKERS);
    expect(
      screen.getByText("Teams only you are in are deleted with the account."),
    ).toBeTruthy();
  });

  it("holds the deletion when it cannot tell which teams are owned", async () => {
    mockFetch.mockResolvedValue(reply({ error: "boom" }, 500));
    openDialog();

    expect(
      await screen.findByText(/Could not check which teams you own/),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Type DELETE to confirm")).toBeNull();
  });

  it("does not ask when teams are switched off", async () => {
    clientConfig.value = { emailConfigured: true, featureTeams: false };
    openDialog();

    const button = await fillAndFindDelete();
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(
      mockFetch.mock.calls.some(([url]) => url === API.ACCOUNT_DELETE_BLOCKERS),
    ).toBe(false);
  });

  it("says nothing was deleted when the request never got an answer", async () => {
    clientConfig.value = { emailConfigured: true, featureTeams: false };
    mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));
    openDialog();
    const button = await fillAndFindDelete();
    await waitFor(() => expect(button.disabled).toBe(false));

    fireEvent.click(button);

    expect(
      await screen.findByText(
        "Could not reach the server, so your account was not deleted. Check your connection and try again.",
      ),
    ).toBeTruthy();
  });
});
