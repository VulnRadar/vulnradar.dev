/**
 * The /teams refresh (teams.html, team.html and their state mockups): what
 * moved, what it is built from, and that nothing it talks to changed.
 *
 * Mostly source-level, the way the rest of this folder reads the page (no
 * jsdom here). The small pure helpers the refresh added are driven for real.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { roleNote } from "@/components/teams/team-detail-header";
import { ofLimit } from "@/components/teams/team-side-rail";
import { ownedTeamCount } from "@/components/teams/teams-list";
import { inviteRolesNote } from "@/components/teams/team-invite-form";
import { translatorFor } from "./_translate";
import type { Member, Team } from "@/components/teams/teams-types";

const t = await translatorFor("teams");
const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const PAGE = read("app/teams/page.tsx");
const HEADER = read("components/teams/team-detail-header.tsx");
const MEMBERS = read("components/teams/team-members-list.tsx");
const SCANS = read("components/teams/team-member-scans.tsx");
const LIST = read("components/teams/teams-list.tsx");
const SKELETON = read("components/teams/teams-skeleton.tsx");
const INVITATIONS = read("components/teams/team-invitations.tsx");
const PICKER = read("components/teams/team-avatar-picker.tsx");

/** Every request the page makes, as "ENDPOINT METHOD". */
function requests(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/sendTeamsRequest\(\s*(API\.\w+),\s*"(\w+)"/g)) {
    out.push(`${m[1]} ${m[2]}`);
  }
  for (const m of src.matchAll(
    /fetch\(\s*`?(?:\$\{)?(API\.\w+)[^,)]*(?:,\s*\{\s*method: "(\w+)")?/g,
  )) {
    out.push(`${m[1]} ${m[2] ?? "GET"}`);
  }
  return out.sort();
}

describe("the requests did not change", () => {
  it("makes the same calls with the same methods as before the refresh", () => {
    expect(requests(PAGE)).toEqual([
      "API.TEAMS DELETE",
      "API.TEAMS GET",
      "API.TEAMS PATCH",
      "API.TEAMS PATCH",
      "API.TEAMS POST",
      "API.TEAMS_ACCEPT_INVITE POST",
      // Decline moved from a hand-written fetch into sendTeamsRequest so the
      // new confirm dialog can show a refusal; same endpoint, same method.
      "API.TEAMS_INVITATIONS DELETE",
      "API.TEAMS_INVITATIONS GET",
      "API.TEAMS_MEMBERS DELETE",
      "API.TEAMS_MEMBERS DELETE",
      "API.TEAMS_MEMBERS DELETE",
      "API.TEAMS_MEMBERS GET",
      "API.TEAMS_MEMBERS PATCH",
      "API.TEAMS_MEMBERS POST",
      "API.TEAMS_MEMBERS POST",
      "API.TEAMS_MEMBER_SCANS GET",
    ]);
    expect(requests(PICKER)).toEqual(["API.TEAMS PATCH"]);
  });
});

describe("overflow menus are the shared ActionMenu (6k9)", () => {
  it.each([
    ["team actions", HEADER],
    ["member rows", MEMBERS],
  ])("%s", (_, src) => {
    expect(src).toContain('from "@/components/shared/action-menu"');
    expect(src).toContain("<ActionMenu");
    expect(src).not.toContain("@/components/ui/dropdown-menu");
  });

  it("offers the owner Transfer and Delete, everyone else Leave", () => {
    expect(HEADER).toMatch(
      /key: "transfer",[\s\S]*?hidden: !isOwner \|\| !onTransferOwnership/,
    );
    expect(HEADER).toMatch(/key: "delete",[\s\S]*?hidden: !isOwner,/);
    expect(HEADER).toMatch(/key: "leave",[\s\S]*?hidden: isOwner,/);
  });
});

describe("headings and icons", () => {
  it("centres the Invitations mail icon on its heading with LeadingIcon (6k7)", () => {
    expect(INVITATIONS).toContain(
      '<LeadingIcon icon={Mail} line="base" className="text-primary" />',
    );
  });

  it("uses no shield anywhere on the surface (6k18)", () => {
    for (const src of [HEADER, MEMBERS, LIST, INVITATIONS]) {
      expect(src).not.toMatch(/\bShield\w*\b/);
    }
    expect(read("components/teams/teams-types.ts")).not.toMatch(/\bShield\b/);
  });

  it("drops the middle dot from the header and scan rows", () => {
    for (const src of [HEADER, SCANS]) expect(src).not.toContain("·");
  });
});

describe("the team page layout", () => {
  it("splits into the people column and the rail from md, one column below (6k21)", () => {
    expect(PAGE).toContain(
      "grid grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,1fr)_320px]",
    );
    expect(PAGE).toContain("<TeamSideRail");
  });

  it("marks the primary phone actions for the QA gate", () => {
    expect(HEADER).toMatch(/onClick=\{onInvite\}\s+data-primary-action/);
    expect(LIST).toContain('t("createTeam")');
    expect(LIST).toContain("data-primary-action");
  });
});

describe("skeletons are the region's own shape", () => {
  it.each([
    ["members", MEMBERS],
    ["member-scans", SCANS],
    ["teams-list", LIST],
  ])("%s marks its loaded section with the skeleton's name", (name, src) => {
    expect(src).toContain(`data-skeleton-section="${name}"`);
  });

  it("builds every placeholder from the shared primitives", () => {
    for (const src of [MEMBERS, SCANS, SKELETON]) {
      expect(src).toContain('from "@/components/shared/skeleton"');
      expect(src).toContain("<SkeletonRegion");
      expect(src).not.toContain("@/components/ui/skeleton");
    }
    expect(SKELETON).toContain('data-skeleton-section="teams-list"');
    expect(SKELETON).toContain('data-skeleton-section="members"');
  });

  it("draws the deep-link team in the loaded page's own sections and grid", () => {
    for (const name of ["team-header", "members"]) {
      expect(SKELETON).toContain(`data-skeleton-section="${name}"`);
    }
    // The rail needs no data, so the skeleton draws the real one.
    expect(SKELETON).toContain("<TeamSideRail");
    expect(HEADER).toContain('data-skeleton-section="team-header"');
    expect(read("components/teams/team-side-rail.tsx")).toContain(
      'data-skeleton-section="team-rail"',
    );
    expect(SKELETON).toContain("md:grid-cols-[minmax(0,1fr)_320px]");
  });

  it("keeps the load error on screen while Try again runs", () => {
    expect(PAGE).toContain("onRetry={fetchTeams}");
  });

  it("keeps the title and Create team real while the list loads", () => {
    expect(LIST).toMatch(/if \(loading\) \{\s*body = <TeamsDataSkeleton \/>/);
    expect(PAGE).toContain("<TeamDetailSkeleton />");
  });
});

const member = (user_id: number, role: string, name: string): Member => ({
  user_id,
  role,
  name,
  email: `${name.toLowerCase()}@example.com`,
  joined_at: "2026-01-01T00:00:00Z",
});

describe("roleNote", () => {
  const roster = [
    member(1, "owner", "Priya"),
    member(2, "admin", "Jordan"),
    member(3, "viewer", "Sam"),
    member(4, "operator", "Alex"),
  ];

  it("says nothing to the owner", () => {
    expect(roleNote("owner", roster, 1, t)).toBe("");
  });

  it("names who can change a viewer's role, never the viewer", () => {
    expect(roleNote("viewer", roster, 3, t)).toBe(
      "As viewer you can read every report. You cannot run scans or invite people. Priya and Jordan can change your role.",
    );
  });

  it("does not name anyone for a role that manages people", () => {
    expect(roleNote("admin", roster, 2, t)).toBe(
      "As admin you can invite and remove people and run scans. Only the owner can delete the team.",
    );
  });
});

describe("plan numbers", () => {
  it("prints the bare count for an uncapped plan", () => {
    expect(ofLimit(3, 5, t)).toBe("3 of 5");
    expect(ofLimit(3, -1, t)).toBe("3");
  });

  it("counts owned teams, which is what the create cap counts", () => {
    const teams = [{ role: "owner" }, { role: "viewer" }, { role: "owner" }];
    expect(ownedTeamCount(teams as Team[])).toBe(2);
  });
});

describe("inviteRolesNote", () => {
  it("lists the grantable roles most privileged first", () => {
    expect(inviteRolesNote("manager", ["viewer", "manager"], t)).toBe(
      "Roles you can give: manager, viewer.",
    );
    expect(inviteRolesNote("owner", ["viewer", "admin"], t)).toBe(
      "Roles you can give: admin, viewer. Owner is not invitable; use Transfer ownership.",
    );
  });
});
