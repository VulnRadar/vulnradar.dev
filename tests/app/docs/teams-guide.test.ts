import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { resolveMovedAnchor } from "@/lib/docs/moved-anchors";

const read = (file: string) => readFileSync(file, "utf8");
const page = read("app/docs/teams/page.tsx");
const flat = page.replace(/\s+/g, " ");
const toc = DOCS_PAGES.find((item) => item.href === "/docs/teams")!.toc;

describe("/docs/teams as a guide", () => {
  it("opens with the steps to set a team up, through the Teams deep link", () => {
    expect(toc[0].id).toBe("creating");
    expect(toc[0].label).toBe("Set up a team");
    const steps = page.slice(
      page.indexOf('id="creating"'),
      page.indexOf('id="plan-limits"'),
    );
    expect(steps).toContain('<DocsUiPath to="teams" />');
    expect(steps.match(/<DocsStep\b/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("puts the roles table after the invite step, still at #roles", () => {
    expect(page.indexOf("Invite someone later")).toBeLessThan(
      page.indexOf('id="roles"'),
    );
    expect(page).toContain("TEAM_ROLE_PERMISSIONS");
  });

  it("has a Transfer ownership section at #transfer that matches the dialog", () => {
    expect(toc.map((item) => item.id)).toContain("transfer");
    const dialog = read("components/teams/transfer-ownership-dialog.tsx");
    const header = read("components/teams/team-detail-header.tsx");
    const en = JSON.parse(read("lib/i18n/messages/en/teams.json")) as Record<
      string,
      string
    >;
    expect(header).toContain('t("transferOwnership")');
    expect(en.transferOwnership).toBe("Transfer ownership");
    expect(dialog).toContain('t("transferNewOwner")');
    expect(en.transferNewOwner).toBe("New owner");
    expect(en.transferDescription).toContain("You become an admin.");
    const section = page.slice(
      page.indexOf('id="transfer"'),
      page.indexOf('id="sharing"'),
    );
    expect(section).toContain("Transfer ownership");
    expect(section).toContain("stay on as an admin");
    expect(section).toContain("both of you get");
  });

  it("links the owned-teams deletion rule to Account Security", () => {
    expect(flat).toContain("/docs/account-security#deletion");
    expect(read("app/docs/account-security/page.tsx")).toContain(
      'id="deletion"',
    );
    expect(read("components/profile/tabs/profile-data-tab.tsx")).toContain(
      "deletionUnblocked",
    );
  });

  it("cross-links plan limits to billing and team resources to webhooks and assets", () => {
    expect(flat).toContain('href="/docs/billing#plans"');
    expect(flat).toContain('href="/docs/webhooks"');
    expect(flat).toContain('href="/docs/sharing#assets"');
    expect(read("app/docs/sharing/page.tsx")).toContain('id="assets"');
    expect(read("app/docs/billing/page.tsx")).toContain('id="plans"');
  });

  it("reads seats and team counts from the plans, not from a typed table", () => {
    expect(page).toContain("<DocsLimitsTable");
    expect(page).toContain('limit: "teamMembers"');
    expect(page).not.toMatch(/(Pro|Elite|Core) Supporter",\s*teams:/);
  });

  it("keeps the endpoints heading with only the sentence, and the assignee note", () => {
    const at = page.indexOf('id="endpoints"');
    expect(page.slice(at, page.indexOf("</DocsSection>", at))).toContain(
      "<InternalOnlyNote />",
    );
    expect(page).not.toContain("internalPath");
    expect(flat).toContain("It is a private label");
  });

  it("forwards the removed overview anchor to the first section", () => {
    expect(resolveMovedAnchor("/docs/teams", "#overview")).toBe(
      "/docs/teams#creating",
    );
  });
});
