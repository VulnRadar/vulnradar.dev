import Link from "next/link";
import { TEAM_ROLE_PERMISSIONS } from "@/lib/config/client-constants";
import { CONFIG_TEAM_INVITE_EXPIRY_DAYS } from "@/lib/config/config-values";
import { InternalOnlyNote } from "../internal-only-note";
import { DocsTocSpy } from "../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  DocsCallout,
  DocsHero,
  DocsLimitsTable,
  DocsNextSteps,
  DocsPlanTag,
  DocsRelated,
  DocsSection,
  DocsStep,
  DocsSteps,
  DocsSubSection,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/**
 * The capability matrix, rendered from TEAM_ROLE_PERMISSIONS instead of typed
 * out. It is the same table the routes and the members UI check against, so a
 * role or a permission added there shows up here rather than leaving this page
 * describing an older permission model.
 */
const TEAM_PERMISSION_COLUMNS: { permission: string; header: string }[] = [
  { permission: "manage_team", header: "Rename team" },
  { permission: "manage_members", header: "Manage members" },
  { permission: "manage_scans", header: "Run/edit team scans" },
  { permission: "view_reports", header: "View reports" },
  { permission: "delete_team", header: "Delete team" },
];

const TEAM_ROLE_NAMES = Object.keys(TEAM_ROLE_PERMISSIONS);

export default function TeamsPage() {
  return (
    <DocsBody page="teams">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Teams"
        description="A team lets several accounts share scan reports and the things attached to them. One account owns the team, everyone else joins by invitation, and a role decides what each person can do."
      />

      <DocsRelated
        app={
          <>
            <DocsUiPath to="teams" /> <DocsPlanTag min="team" />
          </>
        }
        api="Manage this in the app. There is no public API for it yet."
        settings={
          <Link href="/docs/config#feature-flags" className={LINK}>
            Feature flags
          </Link>
        }
      />

      <DocsSection id="creating" title="Set up a team">
        <DocsSteps>
          <DocsStep title="Open Teams and press New team">
            <p>
              Go to <DocsUiPath to="teams" />. Teams need a plan that includes
              them, which the limits further down list. On a plan without teams
              the create step is refused with the plan limit.
            </p>
          </DocsStep>
          <DocsStep title="Name it and invite the first people">
            <p>
              In Create a team, fill in Team name. Invite people (optional)
              takes an email and a role per row, with Add another for more. You
              can always invite more later, and each invite is sent on its own,
              so the team is still made if one address fails. Press Create team.
            </p>
          </DocsStep>
          <DocsStep title="Invite someone later, and choose a role">
            <p>
              On the team&apos;s page press Invite, enter an email address and
              pick a role, then press Send invite. You cannot give anyone a role
              above your own, and the table under{" "}
              <a href="#roles" className={LINK}>
                Roles and permissions
              </a>{" "}
              says what each role can do. The default is Viewer.
            </p>
          </DocsStep>
          <DocsStep title="Check they can join">
            <p>
              The invite appears under Pending invites with its expiry. After
              you send it, a copy-once link is shown too, which is the only way
              to deliver it on a self-hosted instance with no email set up.
              Invites expire after {CONFIG_TEAM_INVITE_EXPIRY_DAYS} days.
            </p>
          </DocsStep>
        </DocsSteps>
        <p>
          The pencil beside the team&apos;s name renames it, for anyone whose
          role can manage the team. Delete team and Transfer ownership are in
          the Team actions menu, for the owner only.
        </p>
      </DocsSection>

      <DocsSection id="plan-limits" title="Plan limits">
        <p>
          Two independent caps apply, and both are read from the{" "}
          <strong className="text-foreground">owner&apos;s</strong> plan, not
          the plan of whoever is doing the inviting: how many teams an account
          may own, and how many seats a team may hold. A seat is one member{" "}
          <em>plus</em> one pending, unexpired invite, so outstanding invites
          count against the cap until they are accepted, declined, or expire.
          The rest of each plan is on{" "}
          <Link href="/docs/billing#plans" className={LINK}>
            Plans and Billing
          </Link>
          .
        </p>
        <DocsLimitsTable
          caption="Team ownership and seat limits per plan"
          rows={[
            { label: "Teams you can own", limit: "teams" },
            { label: "Seats per team", limit: "teamMembers" },
          ]}
        />
        <ul>
          <li>
            Not included means the plan cannot use teams at all. With billing
            off entirely, as on a self-hosted instance, both caps are lifted.
          </li>
          <li>
            Staff accounts get at least the Pro plan here, which has no teams,
            not unlimited; a higher paid or gifted plan is kept.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="roles" title="Roles and permissions">
        <p>
          There are {TEAM_ROLE_NAMES.length} team roles, built from four
          capabilities: rename the team, manage members (invite, remove, change
          roles), manage scans (create and edit team scans), and view reports,
          plus the owner-only delete team. Every role can view reports.
        </p>
        <DocsTable
          caption="Team role capability matrix"
          columns={[
            { key: "role", header: "Role" },
            ...TEAM_PERMISSION_COLUMNS.map((column) => ({
              key: column.permission,
              header: column.header,
            })),
          ]}
          data={TEAM_ROLE_NAMES.map((role) => {
            const held = TEAM_ROLE_PERMISSIONS[role] as string[];
            const cells: Record<string, string> = { role };
            for (const column of TEAM_PERMISSION_COLUMNS) {
              cells[column.permission] = held.includes(column.permission)
                ? "Yes"
                : "No";
            }
            return cells;
          })}
        />
        <p>
          Manager and operator are deliberate opposites: a manager handles
          people and settings but does not run scans, while an operator runs
          scans and adjusts settings but does not handle onboarding. That is why
          the roles are not a single ladder.
        </p>
        <DocsCallout variant="info" title="Team roles are not staff roles">
          A member&apos;s team role (owner, admin, manager, operator, member,
          viewer) is completely separate from their account-level staff role (
          <InlineCode>user</InlineCode>, <InlineCode>support</InlineCode>,{" "}
          <InlineCode>moderator</InlineCode>, <InlineCode>admin</InlineCode>,{" "}
          <InlineCode>super_admin</InlineCode>, and the specialist tiers) that
          governs the <InlineCode>/admin</InlineCode> panel. The members list
          surfaces a person&apos;s staff role as a badge, but it grants no team
          capability: being a site admin does not make you a team admin, and
          vice versa.
        </DocsCallout>

        <DocsSubSection id="role-ceiling" title="Role ceiling">
          <p>
            Because the roles are a partial order rather than a strict ranking,
            you may only invite, promote, demote, or remove someone at a role
            whose permissions are a{" "}
            <strong className="text-foreground">subset</strong> of your own.
            Without that, a manager (who can manage members but not scans) could
            promote someone to admin and hand out a capability the manager
            itself lacks, or evict a higher-privileged admin. The owner holds
            every permission, so the owner can act on any role; the owner&apos;s
            own role can never be changed or removed through the member
            controls.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="invitations" title="Invitations">
        <ul>
          <li>
            The invite is refused if the address is already a member, if an
            unexpired invite is already pending for it, or if adding a seat
            would go over the owner&apos;s plan cap. Invites are rate limited
            per person, to stop invite spam from a compromised account.
          </li>
          <li>
            The link in the email, and the one shown once after sending, carries
            a random token. Only a hash of it is stored, so it cannot be read
            back later; to re-send, withdraw the invite and make a new one.
          </li>
          <li>
            The email is sent either way. If the invited address belongs to an
            account that has verified it, an in-app bell notification is created
            too. Invites expire after {CONFIG_TEAM_INVITE_EXPIRY_DAYS} days.
          </li>
          <li>
            <strong className="text-foreground">Manage members:</strong> Change
            role... and Remove are in each member&apos;s Actions menu (you
            cannot change your own role), and Withdraw cancels a pending invite.
            A member who is not the owner can leave from the Team actions menu.
            Leaving or being removed stops sharing that member&apos;s verified
            domains, scheduled scans, webhooks and scans with the team in the
            same step. Nothing is deleted: the scans stay in that member&apos;s
            own History.
          </li>
        </ul>

        <DocsSubSection id="accepting" title="Accepting an invite">
          <p>Both ways in need a signed-in session:</p>
          <ul>
            <li>
              <strong className="text-foreground">Emailed link:</strong> the
              link opens the join page. If the visitor is not signed in, it
              sends them to sign in and back.
            </li>
            <li>
              <strong className="text-foreground">In-app:</strong> the
              notification bell and the invitations panel at the top of{" "}
              <DocsUiPath to="teams" /> show invitations addressed to you, each
              with Accept and Decline.
            </li>
          </ul>
          <p>
            Either way, the signed-in account&apos;s email has to match the
            invite&apos;s email, so a guessed invite is useless. An expired
            invite is refused, and so is joining a team you are already on.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="transfer" title="Transfer ownership">
        <DocsSteps>
          <DocsStep title="Open the team's actions menu">
            <p>
              On the team&apos;s page, open Team actions and choose Transfer
              ownership. Only the owner sees it.
            </p>
          </DocsStep>
          <DocsStep title="Pick the new owner">
            <p>
              The list is everyone else on the team, so the person has to have
              joined first. Their plan has to allow owning another team and
              cover the team&apos;s members and pending invites.
            </p>
          </DocsStep>
          <DocsStep title="Confirm">
            <p>
              Press Transfer ownership. You stay on as an admin, both of you get
              an email, and only the new owner can transfer it back or delete
              the team.
            </p>
          </DocsStep>
        </DocsSteps>
        <p>
          The owner cannot leave a team until they hand it over. The same goes
          for deleting your account: one that owns a team with other people in
          it is held back until you transfer ownership or delete the team first.
          The deletion steps are on{" "}
          <Link href="/docs/account-security#deletion" className={LINK}>
            Account and sign-in
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="sharing" title="Share scans with a team">
        <DocsSteps>
          <DocsStep title="Open the scan's menu">
            <p>
              On one of your own scans, open its actions menu and choose Share
              with a team.
            </p>
          </DocsStep>
          <DocsStep title="Tick the teams">
            <p>
              Pick as many teams as you like. Only teams where your role can
              manage scans are listed. Just me stops sharing with every team.
            </p>
          </DocsStep>
          <DocsStep title="Check teammates can open it">
            <p>
              Everyone on a team you ticked can open the scan from their own
              history. A scan is personal by default: it belongs to no team and
              only its owner sees it, even between teammates.
            </p>
          </DocsStep>
        </DocsSteps>
        <p>
          Once a scan is shared, what a teammate can do with it follows one
          rule:
        </p>
        <ul>
          <li>
            Any co-member can read it, because all {TEAM_ROLE_NAMES.length}{" "}
            roles can view reports.
          </li>
          <li>
            Co-members who can manage scans (owner, admin, operator, member) can
            also edit its notes and visibility. Managers and viewers are
            read-only on shared scans.
          </li>
          <li>
            Personal scans stay owner-only regardless of shared team membership.
          </li>
          <li>
            <strong className="text-foreground">Super-admin exception:</strong>{" "}
            if a shared resource&apos;s owner is a super-admin, team roles grant
            read but never write, so team sharing can never become a side
            channel for editing a super-admin&apos;s own data.
          </li>
          <li>
            View scans, in a member&apos;s Actions menu, lists that
            member&apos;s scans assigned to that team only, never their personal
            ones.
          </li>
        </ul>
        <p>
          The assignee field on a finding suggests your teammates&apos; names as
          a convenience. It is a private label: only you see it, and teammates
          are not notified. The status and note are private too, unless you
          switch on Show on shared pages for that note. See{" "}
          <Link href="/docs/triage#tracking-fields" className={LINK}>
            Fixing and tracking findings
          </Link>
          . A teammate reading a shared report can look up any finding on its
          own page in the{" "}
          <Link href="/checks" className={LINK}>
            check catalogue
          </Link>
          , which has the explanation and the fix steps.
        </p>
      </DocsSection>

      <DocsSection id="team-resources" title="Webhooks and domains">
        <p>
          Scans are not the only thing a team shares. Webhooks, scheduled scans
          and verified domains can each be given to a team from the picker on
          their row, and they follow the same rule: a team-scoped one is visible
          to every co-member and changeable by those who can manage scans. The
          lists union your own with any whose team you belong to, so shared and
          personal ones come back together. A teammate with read-only access
          sees a team-scoped webhook&apos;s host, never its full address.
          Webhooks are on{" "}
          <Link href="/docs/webhooks" className={LINK}>
            Webhooks
          </Link>{" "}
          and{" "}
          <Link href="/docs/alerts" className={LINK}>
            Alerts
          </Link>
          , and the assets and verified domains are under{" "}
          <Link href="/docs/sharing#assets" className={LINK}>
            Assets and attack surface
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="limits" title="Limits and gotchas">
        <DocsTable
          caption="Team limits and what happens when you reach one"
          columns={[
            { key: "limit", header: "Limit" },
            { key: "value", header: "Value" },
            { key: "happens", header: "What happens", className: "w-[50%]" },
          ]}
          data={[
            {
              limit: "Seats",
              value: "Members plus pending invites",
              happens:
                "An invite that would go over the owner's cap is refused. Withdraw one or wait for it to expire.",
            },
            {
              limit: "Invite lifetime",
              value: `${CONFIG_TEAM_INVITE_EXPIRY_DAYS} days`,
              happens: "An expired invite cannot be accepted. Send a new one.",
            },
            {
              limit: "The owner",
              value: "Exactly one",
              happens:
                "They cannot leave or be removed. Transfer ownership first.",
            },
            {
              limit: "Roles you can hand out",
              value: "Subsets of your own",
              happens: "Roles above your own are not offered.",
            },
            {
              limit: "The feature switch",
              value: "FEATURE_TEAMS",
              happens:
                "An operator can turn teams off. Creating a team is then refused.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="endpoints" title="API Endpoints">
        <InternalOnlyNote />
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/sharing",
              label: "Sharing and public pages",
              reason: "Links, the public directory, host reports and badges.",
            },
            {
              href: "/docs/scheduled-scans",
              label: "Scheduled Scans",
              reason: "Give a schedule to a team so the whole team sees it.",
            },
            {
              href: "/docs/alerts",
              label: "Alerts: email, Discord, Slack, Teams",
              reason: "Point a team webhook at the channel the team reads.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
