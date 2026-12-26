/**
 * The user detail panel and an account whose deletion the route refuses
 * because it owns a team other people are in. The Delete card says so and
 * stays shut, and the teams are listed with a way to the Teams tab, where
 * staff can transfer them.
 *
 * There is no DOM here, so the panel is called as a function (see
 * _hook-harness.ts) and the elements it returns are inspected.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("react", async (importOriginal) => {
  const { mockReact } = await import("./_hook-harness");
  return mockReact(await importOriginal<typeof import("react")>());
});

const { harness, findAll, textOf, ofType } = await import("./_hook-harness");
const { UserDetailPanel, GatedActionCard } =
  await import("@/components/admin/users/user-detail-panel");
const { InlineAlert } = await import("@/components/shared/inline-alert");

type PanelProps = Parameters<typeof UserDetailPanel>[0];

function render(blockingTeams: unknown) {
  const props = {
    detail: {
      user: {
        id: 7,
        email: "target@example.com",
        name: "Target",
        role: "user",
        plan: "free",
        gifted_plan: null,
        gift_end_date: null,
        created_at: "2026-01-01T00:00:00Z",
      },
      recentScans: [],
      apiKeys: [],
      webhooks: [],
      schedules: [],
      activeSessions: [],
      badges: [],
      notes: [],
      discordConnection: null,
      githubRepoConnection: null,
      usage: null,
      credits: null,
      blockingTeams,
    },
    detailLoading: false,
    actionLoading: null,
    onClose: () => {},
    onAction: vi.fn(async () => ({ ok: true })),
    onRefresh: vi.fn(async () => {}),
    callerRole: "admin",
    callerId: 1,
    allBadges: [],
    onBadgesChanged: () => {},
  } as unknown as PanelProps;
  return harness(UserDetailPanel).render(props);
}

function deleteCard(tree: unknown) {
  const el = findAll(tree, ofType(GatedActionCard)).find(
    (c) => c.props.action === "delete",
  )!;
  return GatedActionCard(
    el.props as unknown as Parameters<typeof GatedActionCard>[0],
  ) as unknown as { props: { disabled?: boolean; description?: string } };
}

const teamsNote = (tree: unknown) =>
  findAll(tree, ofType(InlineAlert)).find((a) =>
    textOf(a).includes("Deleting this account is refused"),
  );

describe("an account that owns a team with other members", () => {
  const tree = render([{ id: 4, name: "Kettle Labs", memberCount: 4 }]);

  it("shuts the Delete card and says why", () => {
    const card = deleteCard(tree);
    expect(card.props.disabled).toBe(true);
    expect(card.props.description).toBe(
      "Blocked: owns a team with other members",
    );
  });

  it("lists the team with a link to the Teams tab", () => {
    const note = teamsNote(tree);
    expect(note).toBeDefined();
    expect(textOf(note)).toContain("Kettle Labs, 4 members");
    const links = findAll(note, (el) => el.props.href !== undefined);
    expect(links.map((l) => l.props.href)).toEqual(["/admin?tab=teams"]);
  });
});

describe("an account with nothing in the way", () => {
  for (const blockingTeams of [[], null]) {
    it(`leaves Delete alone when the list is ${JSON.stringify(blockingTeams)}`, () => {
      const tree = render(blockingTeams);
      expect(deleteCard(tree).props.disabled).toBe(false);
      expect(teamsNote(tree)).toBeUndefined();
    });
  }
});
