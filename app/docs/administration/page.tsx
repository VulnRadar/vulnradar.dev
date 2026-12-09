import Link from "next/link";

import { APP_NAME } from "@/lib/config/constants";
import { FROZEN } from "@/lib/api/frozen-paths";
import { STAFF_ROLES } from "@/lib/config/client-constants";
import {
  AUDIT_ACTOR_KINDS,
  AUDIT_SEVERITIES,
  type AuditActorKind,
  type AuditSeverity,
} from "@/lib/audit/events";
import {
  CONFIG_CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS,
  CONFIG_CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS,
} from "@/lib/config/config-values";
import { AUDIT_SUBSYSTEM_LABELS } from "@/components/admin/config";
import { ADMIN_NAV_GROUPS, ALL_ADMIN_NAV_ITEMS } from "@/components/admin/nav";
import { PASSWORD_GATED_ACTIONS } from "@/components/admin/config";
import type { TocItem } from "@/components/docs/docs-types";
import { DocsTocSpy } from "../docs-toc-spy";
import { ADMIN_TAB_DESCRIPTIONS } from "./admin-tab-descriptions";
import {
  DocsHero,
  DocsSection,
  DocsSubSection,
  DocsCallout,
  DocsTable,
  InlineCode,
} from "@/components/docs";

const tocItems: TocItem[] = [
  { id: "who", label: "Who gets in" },
  { id: "roles", label: "Staff roles" },
  { id: "tabs", label: "What each tab does" },
  { id: "settings", label: "The settings registry" },
  { id: "incident-switches", label: "Incident switches" },
  { id: "audit", label: "Audit log" },
  { id: "impersonation", label: "Impersonation" },
  { id: "staff-sso", label: "Staff SSO" },
  { id: "access-rules", label: "Access rules and blocked data" },
  { id: "backups", label: "Backups and restore" },
  { id: "broadcasts", label: "Broadcast email" },
  { id: "cleanup", label: "Cleanup and retention" },
];

const ACTOR_KIND_MEANING: Record<AuditActorKind, string> = {
  staff: "A staff member acting through the admin panel.",
  user: "An account acting on its own things: a team, an API key, a domain.",
  system: "The app's own workers, schedulers and boot.",
  integration:
    "An outside service whose report the app acted on, such as Stripe or an AI provider.",
};

const SEVERITY_MEANING: Record<AuditSeverity, string> = {
  info: `Routine. A system, user or integration event at this level is kept ${CONFIG_CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS} days.`,
  warning: `Something needed attention or was refused. Kept ${CONFIG_CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS} days.`,
  critical: `Something broke or was attacked. Kept ${CONFIG_CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS} days.`,
};

const AUDIT_AREAS = Object.values(AUDIT_SUBSYSTEM_LABELS);

export default function AdministrationPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
      <DocsTocSpy items={tocItems} />
      <DocsHero
        id="top"
        badge="Running your own"
        title="Administration"
        description={`The operator's side of ${APP_NAME}: who can reach the admin panel, what each tab is for, how a runtime setting resolves, and how the operations you would otherwise reach for a shell to do (backups, blocklists, retention, mass email) work from inside the app.`}
        stats={[
          {
            // Every role except `user`, counted from the role table itself so
            // adding a role does not leave this number behind.
            value: String(
              Object.values(STAFF_ROLES).filter((role) => role !== "user")
                .length,
            ),
            label: "Staff roles",
          },
          {
            // Counted from components/admin/nav.ts, the panel's own
            // destination table, so a tab added or removed there cannot leave
            // this number behind.
            value: String(ALL_ADMIN_NAV_ITEMS.length),
            label: "Admin destinations",
          },
          { value: "Every change", label: "Written to the audit log" },
        ]}
      />

      <DocsSection id="who" title="Who gets in">
        <p className="text-sm leading-relaxed text-muted-foreground">
          The very first account created on a fresh instance becomes the super
          admin. That role cannot be granted through the panel afterwards, which
          is what stops an escalation path existing at all: there is exactly one
          way to become super admin, and it is being first. The one safety net
          is on boot: if no account holds the role at all, the server promotes
          the lowest-id account that is verified and not disabled, and records
          it in the audit log as a critical system event. That row is kept for
          the critical window below and is not archived, so it is not a
          permanent record. That is how a first account demoted by mistake comes
          back, and it means a restart, not a screen, is what restores the role.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Everyone else is invited. An admin sends a staff invite for a specific
          email and a specific role; the link expires in seven days, the token
          is stored hashed rather than in plain text, and a pending invite can
          be revoked by deleting it. Sending an invite requires re-entering your
          password, as do the other {PASSWORD_GATED_ACTIONS.size - 1}{" "}
          destructive admin actions.
        </p>
        <DocsCallout
          variant="warning"
          title="Staff need two-factor to use the panel"
        >
          <p>
            <InlineCode>ENFORCE_STAFF_2FA</InlineCode> is on by default for new
            installs. It gates every admin-panel page and admin API, not just
            the login: a staff account without two-factor is refused there until
            it enrols. It can still reach Profile, Security to turn two-factor
            on and get back in, so it is a detour rather than a lockout.
          </p>
          <p>
            An upgrade from before 4.0.0 is not switched on underneath your
            staff. If any active staff account had no two-factor on the first
            boot of 4.0.0, the server saves the setting as off, logs how many
            accounts that was (never who), and says so again on every boot while
            it stays off and a staff account still has none. The Staff page of
            the admin panel names them. Turn the setting on once they have
            enrolled. An <InlineCode>ENFORCE_STAFF_2FA</InlineCode> environment
            variable, if you set one, is left to decide instead.
          </p>
        </DocsCallout>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Two actions ask for a second factor whatever this setting says,
          because they reach furthest: applying an update, which runs code on
          the host, and starting an impersonation, which signs you in as a
          customer. After the password, an account with an authenticator app
          enters a current code from it (backup codes are not accepted here),
          and an account that uses email codes confirms with a freshly emailed
          one, on a server that can send mail. An account with no password needs
          an authenticator app for these two, since its mailbox would otherwise
          be both factors.
        </p>
      </DocsSection>

      <DocsSection id="roles" title="Staff roles">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Roles are not a single ladder. Four of them sit at the same rank as
          each other and differ only in what they are for, so you can give
          someone billing access without giving them session and 2FA controls.
        </p>
        <DocsTable
          caption="Every staff role and what it is for"
          columns={[
            { key: "role", header: "Role", className: "font-mono" },
            { key: "scope", header: "Scope", className: "w-full" },
          ]}
          data={[
            {
              role: "support",
              scope:
                "Read-only. The user directory, scans and subscriptions, plus the support ticket inbox. No audit log and no mutations.",
            },
            {
              role: "billing",
              scope:
                "Plans, subscriptions and the billing overview. Cannot see sessions, the audit log or error logs.",
            },
            {
              role: "security_analyst",
              scope:
                "Sessions, 2FA resets, moderation and the audit log. No billing, settings or backups.",
            },
            {
              role: "content_manager",
              scope:
                "Moderation, announcements and notifications. No sessions and no audit log.",
            },
            {
              role: "ops",
              scope:
                "System stats, error logs, scans and engine feedback, and the system events in the audit log. Deliberately has no access to the user directory or to staff actions on accounts.",
            },
            {
              role: "moderator",
              scope:
                "Everything the specialists cover for user management: edit, disable, sessions, 2FA reset, delete any scan, audit log. Not impersonation, not settings, not backups, not deleting users.",
            },
            {
              role: "admin",
              scope:
                "Everything except the super-admin-only reserve. Settings, backups, broadcasts, invites, impersonation.",
            },
            {
              role: "super_admin",
              scope:
                "Everything, plus the sole ability to apply an in-place update. Cannot be modified by anyone else.",
            },
          ]}
        />
        <DocsCallout
          variant="info"
          title="An admin cannot act on another admin"
        >
          <p>
            Every action on a user account requires the target to be strictly
            lower-ranked than you, with the super admin the only exception and
            your own account exempt for benign actions. That is what stops one
            admin disabling, demoting or deleting a peer. It also means two
            same-rank specialists cannot act on each other, which is
            intentional.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="tabs" title="What each tab does">
        <p className="text-sm leading-relaxed text-muted-foreground">
          The panel has {ALL_ADMIN_NAV_ITEMS.length} destinations in{" "}
          {ADMIN_NAV_GROUPS.length} groups, and each one is filtered by your
          role, so what you see depends on what you hold. Groups are the
          question an operator is trying to answer, not the kind of row the data
          is, and they are ordered by how often that question gets asked. The
          Overview tab is the one to check first: it is a worst-first health
          list covering the scanner queue, failed scans in the last day, when
          the last backup ran, errors logged in the last hour, failed emails,
          unresolved security alerts, tickets waiting on staff, and pending
          staff invites.
        </p>
        {/* Group and tab are rendered from components/admin/nav.ts. This
            table used to be a hand-written copy and it documented the
            grouping from BEFORE that file's regrouping: "User Management",
            "Communications", "Content" and a seven-item "System" bucket are
            all gone, so every group name an operator was told to look under
            was wrong. The third column is docs-only text in
            admin-tab-descriptions.ts, typed to cover every tab key, so a new
            tab cannot appear here with an empty cell. */}
        <DocsTable
          caption="Every admin tab, its group, and what it is for"
          columns={[
            { key: "tab", header: "Tab" },
            { key: "group", header: "Group" },
            { key: "purpose", header: "What it is for", className: "w-3/5" },
          ]}
          data={ADMIN_NAV_GROUPS.flatMap((group) =>
            group.items.map((item) => ({
              tab: item.label,
              group: group.label,
              purpose: ADMIN_TAB_DESCRIPTIONS[item.key],
            })),
          )}
        />
        <p className="text-sm leading-relaxed text-muted-foreground">
          Two are worth knowing about before you need them.{" "}
          <strong className="text-foreground">Error Logs</strong> captures every{" "}
          <InlineCode>console.error</InlineCode> the application emits, with
          credentials, API keys, tokens and email addresses scrubbed before
          storage, so you can diagnose a production failure without shell
          access. <strong className="text-foreground">Email Logs</strong>{" "}
          records every outbound send attempt with a redacted preview that never
          contains a working link or code; its status is the mail server&rsquo;s
          accept or reject, which is not the same as delivered.
        </p>
      </DocsSection>

      <DocsSection id="settings" title="The settings registry">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Almost everything configurable is a typed entry in one registry rather
          than an environment variable you have to redeploy to change. Each
          entry declares its type, its bounds, the group it belongs to, and help
          text, and its default is the same constant the code ships with, so the
          form cannot drift from what the application actually does.
        </p>

        <DocsSubSection title="How a value resolves">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Database value, then environment variable, then the shipped default.
            The database wins because that is the layer the admin panel edits.
            Values are cached for 30 seconds, and saving invalidates the cache
            for the process handling the save, so you see your own change
            immediately while other processes converge within the window.
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            If a read of the table fails, the process keeps the values it last
            loaded and tries again a few seconds later, so a database blip does
            not switch off a setting an admin turned on. A process that has not
            managed to read the table at all{" "}
            <strong className="text-foreground">fails open</strong>: every key
            falls back to its environment or shipped value rather than
            everything reading as off.
          </p>
        </DocsSubSection>

        <DocsSubSection title="Runtime settings and build settings">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Most settings take effect within the cache window. A minority are
            build-tier, meaning the running application uses the value compiled
            into the build and never reads the saved row. The panel shows those
            read-only, names the constant (and the environment variable, where
            there is one) to change, and the admin API refuses to save them.
            Changing one means editing{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode> and rebuilding.{" "}
            <InlineCode>APP_URL</InlineCode> is the one exception: it is saved,
            and used live when the app builds an OAuth redirect URI. Only the
            super admin can save or reset it, and links that carry a token, such
            as password resets and invites, never use the saved value.
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Resetting a setting deletes its row rather than writing the current
            default back into it. That matters on upgrade: a reset key keeps
            following the shipped default, while a key you explicitly set stays
            pinned to your value across releases.
          </p>
        </DocsSubSection>

        <DocsCallout
          variant="info"
          title="Some values are deliberately not editable"
        >
          <p>
            A separate list names the constants that are intentionally never
            exposed, each with a reason: cookie names, connection-pool sizing,
            interval timers that are read once when the timer is registered, and
            security constants where a wrong value is a vulnerability rather
            than a preference. Several keys were also removed from the registry
            because nothing read them, on the principle that an editable field
            that does nothing is worse than no field at all.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="incident-switches" title="Incident switches">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Four switches under Settings, Operations answer one question: is the
          service open right now. They are enforced where a request arrives, not
          by greying out a button, and each flip is written to the audit log as
          a settings change. Each has a companion message that is shown, or
          returned with the refusal, in place of the built-in wording. A refused
          request is a 503 with a <InlineCode>Retry-After</InlineCode> of five
          minutes, not a 403, so a client knows to come back.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          In the order you would reach for them, least disruptive first:
        </p>
        <DocsTable
          caption="The four incident switches, what each refuses and who it spares"
          columns={[
            { key: "switch", header: "Switch" },
            { key: "refuses", header: "What it refuses", className: "w-2/5" },
            { key: "spares", header: "Who it spares", className: "w-2/5" },
          ]}
          data={[
            {
              switch: "Pause scanning",
              refuses:
                "Every new scan: single, crawl, bulk, authenticated, GitHub repository, the signed-out demo, subdomain and crawl discovery, the live port sweep and the scheduled-scan worker. Scans already running finish.",
              spares:
                "Nobody. It is checked before the caller is identified, so staff are refused as well.",
            },
            {
              switch: "Pause new signups",
              refuses:
                "New account creation, including a first-time OAuth sign-in that would create one silently.",
              spares:
                "Existing users, who sign in as usual, and staff invitations, which are an operator action.",
            },
            {
              switch: "Pause new logins",
              refuses:
                "Non-staff accounts starting a session: password sign-in, the second-factor step and the Google, GitHub and Discord callbacks. Sessions that already exist keep working.",
              spares:
                "Staff accounts, so you can always get back in. The check runs after credentials are verified, so the pause does not reveal which emails are staff.",
            },
            {
              switch: "Maintenance mode",
              refuses:
                "Shows a maintenance page instead of the app, and turns on the other three.",
              spares:
                "Staff, who still get the pages and the panel (a scan is still refused for them, see below), and the login page, which stays reachable for everyone.",
            },
          ]}
        />
        <DocsCallout variant="warning" title="Staff are exempt only from some">
          <p>
            The login pause and the maintenance page spare staff. The scanning
            and signup pauses do not, and maintenance turns both on, so during
            maintenance a staff member can use the panel and the rest of the app
            but a scan is still refused for them. Pausing logins does not sign
            anyone out. Revoke sessions from the user panel if that is what you
            mean.
          </p>
        </DocsCallout>
        <DocsSubSection title="When the database is down">
          <p className="text-sm leading-relaxed text-muted-foreground">
            The panel is unreachable then, so no switch can be flipped. Set{" "}
            <InlineCode>MAINTENANCE_MODE=true</InlineCode> in the environment
            and restart. The middleware answers 503 on every path except{" "}
            <InlineCode>{FROZEN.HEALTH}</InlineCode> (so an orchestrator does
            not restart the container in a loop for as long as it lasts),{" "}
            <InlineCode>security.txt</InlineCode>,{" "}
            <InlineCode>robots.txt</InlineCode>, the web manifest,{" "}
            <InlineCode>/login</InlineCode>, <InlineCode>/admin</InlineCode>,
            the auth and admin APIs, and the static files those pages are built
            from. That is a way back in for staff, and nothing more: this form
            cannot tell staff from anyone else, so every other page stays a 503
            for them too. Only the exact value <InlineCode>true</InlineCode>{" "}
            counts, so the two ways of turning it on agree. Remove the variable
            and restart to end it.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="audit" title="Audit log">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Every row records who or what acted, on what, from which address when
          there is one, and when. Staff actions are the part everyone expects:
          settings changes and resets, user actions, broadcasts, blocked-data
          operations, backups, staff invites and revocations, impersonation
          start and stop, and exporting the audit log itself. The log also
          records what the platform did on its own, so a worker that stopped, a
          payment that failed, a lockout or an API key that changed has a row
          too. A healthy worker pass writes nothing: rows record changes of
          state and decisions, not ticks.
        </p>
        <DocsTable
          caption="The four kinds of actor an audit row can name"
          columns={[
            { key: "kind", header: "Actor", className: "font-mono" },
            { key: "meaning", header: "What it means", className: "w-full" },
          ]}
          data={AUDIT_ACTOR_KINDS.map((kind) => ({
            kind,
            meaning: ACTOR_KIND_MEANING[kind],
          }))}
        />
        <DocsTable
          caption="The three severities and how long each is kept"
          columns={[
            { key: "severity", header: "Severity", className: "font-mono" },
            { key: "meaning", header: "What it means", className: "w-full" },
          ]}
          data={AUDIT_SEVERITIES.map((severity) => ({
            severity,
            meaning: SEVERITY_MEANING[severity],
          }))}
        />
        <p className="text-sm leading-relaxed text-muted-foreground">
          Each row also carries an area, which is what the Area filter in the
          panel lists: {AUDIT_AREAS.join(", ")}. An event can raise its severity
          when it happens and never lower it.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Email addresses in the free-text detail are masked before the row is
          written, so a log kept for a year does not become a store of addresses
          belonging to deleted accounts. Reading the whole log needs the audit
          permission, which the security analyst and moderator roles have.
          Exporting the whole table as CSV or JSON requires full admin, and the
          export is itself logged.
        </p>
        <DocsSubSection title="Who can read what">
          <p className="text-sm leading-relaxed text-muted-foreground">
            The <InlineCode>ops</InlineCode> role reads the system, user and
            integration events (workers, boot, payments, key and domain changes)
            because it runs the servers. It does not read staff actions on
            accounts, and it still has no access to the user directory: an
            account those rows name shows as a masked address with no name, and
            its search does not match an address or a name. Every role that
            reads the whole audit log reads the system events too.
          </p>
        </DocsSubSection>
        <DocsSubSection title="Two retention classes">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Staff actions and system events are not kept the same way. The
            windows are runtime settings in Settings, under Advanced; the
            defaults below are the shipped ones.
          </p>
          <DocsTable
            caption="How long audit rows are kept, by class"
            columns={[
              { key: "rows", header: "Rows" },
              { key: "window", header: "Kept for" },
              { key: "setting", header: "Setting", className: "font-mono" },
              { key: "archived", header: "Archived first" },
            ]}
            data={[
              {
                rows: "Staff actions on accounts",
                window: `${CONFIG_CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS} days`,
                setting: "CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS",
                archived: "Yes, into the compliance archive",
              },
              {
                rows: "System, user and integration events, severity info",
                window: `${CONFIG_CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS} days`,
                setting: "CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS",
                archived: "No, deleted",
              },
              {
                rows: "System, user and integration events, severity warning or critical",
                window: `${CONFIG_CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS} days`,
                setting: "CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS",
                archived: "No, deleted",
              },
            ]}
          />
          <p className="text-sm leading-relaxed text-muted-foreground">
            The cleanup deletes the second and third class in batches and never
            copies them anywhere: some of them hold the address of whoever
            tripped a rate limit or sent a forged webhook, which is not a record
            worth keeping indefinitely. The first class is the one the{" "}
            <Link
              href="/legal/privacy#data-retention"
              className="text-primary underline-offset-2 hover:underline"
            >
              Privacy Policy
            </Link>{" "}
            promises a lasting record of.
          </p>
        </DocsSubSection>
        <DocsCallout
          variant="success"
          title="Staff actions are archived, not just deleted"
        >
          <p>
            When a staff action passes its retention window, the cleanup copies
            the about-to-be-deleted rows into an archive table in the same
            transaction as the delete, a batch at a time. A purge cannot run
            without the rows landing in the archive first, so the retention
            setting bounds what is queryable rather than destroying the record.
          </p>
        </DocsCallout>
        <DocsSubSection title="When a staff account is deleted">
          <p className="text-sm leading-relaxed text-muted-foreground">
            What that person did as staff stays, because it is the record of
            what was done to other people&apos;s accounts. Their rows are
            relabelled <InlineCode>Former staff member</InlineCode>, with no
            name, address or id. What they did as an ordinary user (a team
            invite, a key change of their own) is their own data and is deleted
            with the account, as it always was.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="impersonation" title="Impersonation">
        <p className="text-sm leading-relaxed text-muted-foreground">
          An admin or super admin can sign in as a user to reproduce a problem.
          It is deliberately narrow: only plain user accounts can be targeted,
          never staff; it requires re-entering your password; the impersonated
          session is capped at one hour regardless of your normal session
          length; and a banner is visible across the whole application for the
          entire time.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Your own session is held in a separate cookie and restored when you
          stop. Both the start and the stop are written to the audit log, and
          the stop is attributed to you rather than to the account you were
          inside. If your original session expired while you were impersonating,
          stopping ends the impersonated session anyway and asks you to log in
          again, so you cannot get stranded inside someone else&rsquo;s account.
        </p>
      </DocsSection>

      <DocsSection id="staff-sso" title="Staff SSO">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Staff can sign in through your own OpenID Connect provider instead of,
          or as well as, a password. Any provider that serves a standard{" "}
          <InlineCode>/.well-known/openid-configuration</InlineCode> document
          works: Okta, Microsoft Entra, Keycloak and the like. Nothing is
          vendor-specific, and the sign-in link on the login page appears only
          once SSO is configured.
        </p>
        <DocsTable
          caption="Setting up staff SSO"
          columns={[
            { key: "step", header: "Step" },
            { key: "detail", header: "Detail", className: "w-3/4" },
          ]}
          data={[
            {
              step: "Register the app",
              detail: `With your provider, add this redirect URI: your app URL followed by ${FROZEN.STAFF_OIDC_CALLBACK}. It is fixed; releases do not move it. The app URL is resolved the way the Configuration page describes for OAuth redirect URIs, so behind a proxy set NEXT_PUBLIC_APP_URL.`,
            },
            {
              step: "Enter three settings",
              detail:
                "In Settings, Advanced: the issuer URL, the client ID and the client secret (STAFF_OIDC_ISSUER_URL, STAFF_OIDC_CLIENT_ID, STAFF_OIDC_CLIENT_SECRET). All three are needed, and any empty one leaves SSO off. Only the super admin can save them. The secret is write-only, so it is not shown again once saved. The app asks for the openid, email and profile scopes.",
            },
            {
              step: "Check the email_verified claim",
              detail:
                'Sign-in needs the ID token to say email_verified: true (the string "true" also counts). Microsoft Entra ID leaves the claim out unless you configure it, and without it every SSO sign-in is refused. Add the claim at your provider, or have the super admin turn on STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED in the same tab, which lets a token without the claim count as verified. A token that says false is refused either way.',
            },
            {
              step: "Sign in",
              detail:
                "The login page offers the SSO link. A successful sign-in lands on /admin.",
            },
          ]}
        />
        <p className="text-sm leading-relaxed text-muted-foreground">
          What a sign-in can do is deliberately narrow. It signs into an account
          that already exists with the email the provider returned, only if that
          account already holds a staff role of support or above, only if the
          provider says the email is verified, only if the account has verified
          that same address here too, and not if the account is disabled. The
          provider counts as saying so only when the ID token&rsquo;s{" "}
          <InlineCode>email_verified</InlineCode> claim is true; a missing claim
          is a no unless{" "}
          <InlineCode>STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED</InlineCode> is
          on, and a false one is a no whatever that setting says. It never
          creates an account and never changes a role, so a misconfigured or
          compromised provider can at worst authenticate as an account you
          already provisioned. An unknown email, an account that is not staff
          and a staff account that has not verified its address here all get the
          same generic refusal, so the sign-in cannot be used to find out which
          addresses are staff. The last of those also files a high-severity
          security alert against the account: either someone set that address on
          it without owning it, or its owner never verified it. An address the
          provider does not vouch for gets its own refusal, the same for every
          account, and files the same alert when the address belongs to staff:
          either someone holds a staff member&rsquo;s address at the provider
          without having proved it, or the provider does not send the claim. An
          account has one open alert of this kind at a time.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Only the super admin can change the four staff SSO settings, the three
          connection settings and{" "}
          <InlineCode>STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED</InlineCode>, and
          each change is written to the audit log, as is an attempt by anyone
          else. Whoever chooses the provider decides which staff account its ID
          tokens sign into, so an admin who could set the issuer could sign in
          as the super admin.
        </p>
        <DocsCallout
          variant="warning"
          title="SSO skips the two-factor prompt, and ENFORCE_STAFF_2FA still applies"
        >
          <p>
            Signing in this way does not ask for this app&rsquo;s second factor:
            your provider&rsquo;s own MFA is the control. But{" "}
            <InlineCode>ENFORCE_STAFF_2FA</InlineCode> looks at whether the
            account has two-factor enabled here, not at how it signed in. With
            it on, which is the default on a new install, a staff member who
            only ever uses SSO and never enrolled a second factor lands on
            /admin and is refused until they turn it on under Profile, Security.
            They can reach that page, so it is a detour rather than a lockout,
            but have staff enrol before you switch SSO on. One whose account has
            no password needs an authenticator app rather than email codes to
            apply an update or impersonate.
          </p>
        </DocsCallout>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Each SSO sign-in writes an audit row, shown as{" "}
          <strong className="text-foreground">Staff SSO Sign-in</strong>(
          <InlineCode>staff_oidc_login</InlineCode>), recording who signed in,
          the address they came from and the hostname of your provider. If the
          token carried no <InlineCode>email_verified</InlineCode> claim and{" "}
          <InlineCode>STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED</InlineCode>{" "}
          allowed it, the row says so.
        </p>
      </DocsSection>

      <DocsSection id="access-rules" title="Access rules and blocked data">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Access rules control{" "}
          <strong className="text-foreground">what can be scanned</strong>, not
          who can use the site. A rule is a blacklist or whitelist entry for
          either an IP (CIDR ranges work) or a URL, optionally with an expiry.
          URL rules match the host and all of its subdomains.
        </p>
        <ul className="list-disc space-y-2 pl-6 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">
              Blacklist beats whitelist.
            </strong>{" "}
            A target matching both is refused.
          </li>
          <li>
            <strong className="text-foreground">
              One whitelist rule turns on allowlist mode.
            </strong>{" "}
            As soon as any active whitelist rule exists, a target must match one
            of them or it is refused. That is the switch for a locked-down
            internal deployment, and it is easy to trigger by accident with a
            single test rule.
          </li>
          <li>
            <strong className="text-foreground">It fails closed.</strong> If the
            rules cannot be read, scans are refused rather than allowed. A
            database problem must not silently disable the blocklist.
          </li>
          <li>
            Decisions are cached for 30 seconds per host, but hit counts still
            increment on a cached decision, so the panel&rsquo;s counters stay
            honest.
          </li>
        </ul>
        <p className="text-sm leading-relaxed text-muted-foreground">
          <strong className="text-foreground">Blocked Data</strong> is the
          cleanup half, and it is admin-only because it deletes across every
          user&rsquo;s account. It finds scans for a domain and its subdomains,
          deletes them in bulk, and purges the cached public host-reputation row
          for a host. That last one is the takedown escape hatch: normal
          retention and user-initiated deletion never touch that table.
        </p>
      </DocsSection>

      <DocsSection id="backups" title="Backups and restore">
        <p className="text-sm leading-relaxed text-muted-foreground">
          The Backups tab runs the same script you would run by hand, so a
          scheduled run and a button press show up in one history. Only one
          backup runs at a time; a second request while one is in progress is
          refused rather than queued. Taking, scheduling, restoring and rolling
          back are described once, in{" "}
          <Link
            href="/docs/self-hosting/upgrades#backups"
            className="text-primary underline-offset-2 hover:underline"
          >
            Backups, upgrades and rollback
          </Link>
          .
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          A backup is a full logical dump of the database, gzipped and then{" "}
          <strong className="text-foreground">encrypted by default</strong> with
          AES-256-GCM. Old files are pruned past the retention window, and an
          optional pre-signed upload URL sends each one offsite without the
          application ever holding long-lived cloud credentials.
        </p>
        <DocsTable
          caption="Backup environment variables"
          columns={[
            { key: "name", header: "Variable", className: "font-mono" },
            { key: "meaning", header: "What it does", className: "w-full" },
          ]}
          data={[
            {
              name: "BACKUP_DIR",
              meaning: "Where backups are written. Defaults to ./backups.",
            },
            {
              name: "BACKUP_RETENTION_DAYS",
              meaning:
                "How long to keep files. Default 14. Set 0 to keep everything.",
            },
            {
              name: "BACKUP_ENCRYPTION_KEY",
              meaning:
                "64 hex characters. Falls back to the API key encryption key so backups are never silently plaintext. Deliberately env-only: storing the key that decrypts the database's backups inside that database solves nothing.",
            },
            {
              name: "BACKUP_OFFSITE_UPLOAD_URL",
              meaning:
                "A pre-signed PUT endpoint. Works with any S3-compatible or plain HTTP receiver.",
            },
          ]}
        />
        <DocsCallout variant="warning" title="Older backups need their sidecar">
          <p>
            A backup carries the values needed to decrypt it in a header at the
            start of the file, so that one file is all a restore needs and the
            only thing an offsite upload sends. A backup written before the
            header existed, and a dump{" "}
            <InlineCode>npm run db:migrate</InlineCode> takes before changing
            the schema, has no header: its values are in a small{" "}
            <InlineCode>.json</InlineCode> file beside it, and it cannot be
            restored without that file, so copy the two together.
          </p>
        </DocsCallout>
        <DocsSubSection title="Restoring">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Restore is a command-line operation and it is destructive, so it
            refuses to do anything without an explicit confirmation flag and
            refuses to restore into a database that already has tables unless
            you force it. An encrypted file is fully decrypted and its
            authentication tag verified before a single byte reaches the
            database. Afterwards it prints row counts for the main tables so you
            have evidence the restore actually landed rather than a silent
            zero-row success. The command and its flags are under{" "}
            <Link
              href="/docs/self-hosting/upgrades#restore"
              className="text-primary underline-offset-2 hover:underline"
            >
              Restore a backup
            </Link>
            .
          </p>
        </DocsSubSection>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Scheduled backups are off by default and run daily when enabled. A
          dump holds everything the app stores, uploaded avatars and scan
          screenshots included, because those live in the database. It does not
          hold your environment file or any edits you made to{" "}
          <InlineCode>lib/config/config-values.ts</InlineCode>, so keep those
          somewhere safe as well. The same goes for the encryption key: an
          encrypted backup is useless without the key that wrote it.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Migrations take their own dump before they change the schema, into a{" "}
          <InlineCode>pre-migration</InlineCode> folder under the backup
          directory, and prune those on a separate clock (
          <InlineCode>MIGRATION_BACKUP_RETENTION_DAYS</InlineCode>, 90 days by
          default). Rotating the encryption key is its own procedure; see{" "}
          <Link
            href="/docs/self-hosting/upgrades#key-rotation"
            className="text-primary underline-offset-2 hover:underline"
          >
            Backups, upgrades and rollback, Rotating the encryption key
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="broadcasts" title="Broadcast email">
        <p className="text-sm leading-relaxed text-muted-foreground">
          Broadcasts go to verified accounts only, never to unverified ones, and
          never to a disabled account, even one named as the single address. You
          can target everyone, a specific plan, all paid users, or a single
          address. Each broadcast also has a category, and only people who have
          that notification preference switched on receive it. General
          announcement uses Product Updates, so unsubscribing from one
          announcement stops the next. The one exception is a single address
          sent as a General announcement, which reaches that person whatever
          their preferences.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Delivery walks the user list in pages with a small number of sends in
          flight at a time, and each recipient is claimed atomically before
          their email is sent. A double-click on Send, or a resend racing an
          in-flight send, cannot deliver twice. Failed recipients are recorded
          as failed so a later resend picks up exactly those.
        </p>
        <DocsCallout
          variant="warning"
          title="Sending happens in-process, not in a durable queue"
        >
          <p>
            If the process restarts mid-send the broadcast stays a draft and
            needs re-triggering. Already-delivered recipients are not re-mailed
            when you do, but the send does not resume on its own. Avoid starting
            a large broadcast immediately before a deploy.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="cleanup" title="Cleanup and retention">
        <p className="text-sm leading-relaxed text-muted-foreground">
          A cleanup job runs automatically every few minutes, pruning expired
          sessions, spent tokens, expired invites and each table past its
          retention window. Retention is a setting per table: API usage, revoked
          API keys, data requests, audit log, security alerts, error logs, email
          logs, finding feedback, notifications and cache tables each have their
          own.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          The Settings tab also has a manual trigger behind a confirmation
          dialog. It is admin-only and it is not undoable: it permanently
          deletes scan history, audit rows, sessions and tokens that are past
          their windows. Use it when you have just lowered a retention value and
          want the effect now rather than at the next tick.
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          For the deployment side of running an instance, see{" "}
          <Link
            href="/docs/self-hosting"
            className="text-primary underline-offset-2 hover:underline"
          >
            Self-Hosting
          </Link>
          , and for the values themselves,{" "}
          <Link
            href="/docs/config"
            className="text-primary underline-offset-2 hover:underline"
          >
            Configuration
          </Link>
          .
        </p>
      </DocsSection>
    </div>
  );
}
