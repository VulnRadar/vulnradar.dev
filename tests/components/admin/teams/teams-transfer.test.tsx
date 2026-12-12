// @vitest-environment jsdom
/**
 * Transfer ownership from the admin Teams tab. Deleting an account is refused
 * while it owns a team other people are in, and this is how staff clear that
 * when the owner cannot. It changes who can delete the team and manage
 * everyone in it, so picking the member is not enough: the send asks first
 * (CLAUDE.md, "Confirm before changing data").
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

const { API } = await import("@/lib/config/client-constants");
const { TeamsList } = await import("@/components/admin/teams/teams-list");
const { TransferTeamDialog } =
  await import("@/components/admin/teams/transfer-team-dialog");

const mockFetch = vi.fn();

function reply(body: unknown, statusCode = 200) {
  return new Response(JSON.stringify(body), {
    status: statusCode,
    headers: { "content-type": "application/json" },
  });
}

const members = [
  { user_id: 1, email: "owner@example.com", name: "Owner", role: "owner" },
  { user_id: 9, email: "sam@example.com", name: "Sam", role: "admin" },
];

function answer(transfer: Response) {
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) =>
    init?.method === "POST" ? transfer : reply({ team: {}, members }),
  );
}

function posts() {
  return mockFetch.mock.calls.filter(([, init]) => init?.method === "POST");
}

function openAndPick() {
  const onTransferred = vi.fn();
  const onClose = vi.fn();
  render(
    <TransferTeamDialog
      team={{ id: 4, name: "Kettle Labs" }}
      onClose={onClose}
      onTransferred={onTransferred}
    />,
  );
  return { onTransferred, onClose };
}

async function pickSam() {
  const select = (await screen.findByLabelText(
    "New owner",
  )) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: "9" } });
}

beforeEach(() => {
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TransferTeamDialog", () => {
  it("offers every member but the current owner", async () => {
    answer(reply({ success: true }));
    openAndPick();
    const select = (await screen.findByLabelText(
      "New owner",
    )) as HTMLSelectElement;
    const options = [...select.options].map((o) => o.textContent);
    expect(options).toEqual(["Choose a member", "Sam (sam@example.com)"]);
    expect(mockFetch).toHaveBeenCalledWith(API.ADMIN_TEAM(4));
  });

  it("asks before it sends, and sends only once confirmed", async () => {
    answer(reply({ success: true, ownerId: 9, previousOwnerId: 1 }));
    const { onTransferred } = openAndPick();
    await pickSam();

    fireEvent.click(screen.getByRole("button", { name: "Transfer ownership" }));

    expect(
      await screen.findByText("Make Sam (sam@example.com) the owner?"),
    ).toBeTruthy();
    expect(posts()).toHaveLength(0);

    const confirmButtons = screen.getAllByRole("button", {
      name: "Transfer ownership",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => expect(onTransferred).toHaveBeenCalledTimes(1));
    expect(posts()).toHaveLength(1);
    const [url, init] = posts()[0];
    expect(url).toBe(API.ADMIN_TEAM_TRANSFER(4));
    expect(JSON.parse(String(init.body))).toEqual({ newOwnerId: 9 });
  });

  it("keeps the confirmation open with the server's reason when it is refused", async () => {
    answer(
      reply({ error: "That person is no longer a member of this team." }, 400),
    );
    const { onTransferred } = openAndPick();
    await pickSam();
    fireEvent.click(screen.getByRole("button", { name: "Transfer ownership" }));
    await screen.findByText("Make Sam (sam@example.com) the owner?");
    const confirmButtons = screen.getAllByRole("button", {
      name: "Transfer ownership",
    });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(
      await screen.findByText(
        "That person is no longer a member of this team.",
      ),
    ).toBeTruthy();
    expect(onTransferred).not.toHaveBeenCalled();
  });

  it("holds Save until a member is chosen", async () => {
    answer(reply({ success: true }));
    openAndPick();
    await screen.findByLabelText("New owner");
    const save = screen.getByRole("button", {
      name: "Transfer ownership",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });
});

describe("the Teams list", () => {
  const team = {
    id: 4,
    name: "Kettle Labs",
    slug: "kettle-labs",
    owner_id: 1,
    owner_email: "owner@example.com",
    owner_name: "Owner",
    owner_avatar_url: null,
    member_count: 2,
    created_at: "2026-01-01T00:00:00Z",
  };
  const props = (callerRole: string) => ({
    teams: [team],
    teamsLoading: false,
    teamsSearch: "",
    setTeamsSearch: () => {},
    fetchTeams: () => {},
    teamsTotalPages: 1,
    teamsPage: 1,
    teamsPageSize: 10,
    setTeamsPageSize: () => {},
    handleTeamRename: async () => ({ ok: true }),
    handleTeamDelete: () => {},
    fetchTeamMembers: () => {},
    teamMembers: null,
    setTeamMembers: () => {},
    teamMembersLoading: false,
    actionLoading: null,
    callerRole,
  });

  it("opens the transfer dialog from the row for a role that manages teams", async () => {
    answer(reply({ success: true }));
    render(<TeamsList {...props("admin")} />);
    const buttons = screen.getAllByRole("button", {
      name: "Transfer ownership of Kettle Labs",
    });
    // One in the desktop table, one in the phone list.
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]);
    expect(await screen.findByLabelText("New owner")).toBeTruthy();
  });

  it("shows no transfer to a role that cannot manage other people's teams", () => {
    render(<TeamsList {...props("moderator")} />);
    expect(
      screen.queryByRole("button", {
        name: "Transfer ownership of Kettle Labs",
      }),
    ).toBeNull();
  });
});
