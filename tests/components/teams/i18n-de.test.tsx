// @vitest-environment jsdom
/**
 * The teams surface reads its words from the catalog: rendered in German, the
 * empty list says what teams.json says in German and nothing in English.
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import "../../_helpers/dom";
import { TeamsList } from "@/components/teams/teams-list";
import { getMessages } from "@/lib/i18n/messages";
import { intlWrapperFor } from "./_translate";

const wrapper = await intlWrapperFor("de");
const de = (await getMessages("de")) as unknown as {
  teams: Record<string, string>;
};

describe("TeamsList in German", () => {
  it("prints the German empty state, not the English one", () => {
    const { container } = render(
      <TeamsList
        teams={[]}
        searchQuery=""
        teamLimit={3}
        onSearchChange={() => {}}
        onOpenTeam={() => {}}
        onShowCreate={() => {}}
      />,
      { wrapper },
    );
    const text = container.textContent ?? "";
    expect(text).toContain(de.teams.notInTeamTitle);
    expect(text).toContain(de.teams.createTeam);
    expect(text).not.toContain("You are not in a team");
    expect(text).not.toContain("Create team");
  });
});
