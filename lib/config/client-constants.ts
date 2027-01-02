// CLIENT-ONLY CONSTANTS (Source of Truth for Client-Safe Values)

// These constants are safe to use in client components and don't depend
// on server-only config loading. Role definitions, routes, UI styles, and
// every compiled config value a browser is allowed to see.
//
// THIS IS THE ONLY CONFIG MODULE A `"use client"` FILE MAY IMPORT.
// lib/config/constants.ts is its server-side superset: it re-exports
// everything here and adds the values that read non-public environment
// variables (SMTP_*, the server-resolved LOGO_URL override).
// A client component that imports constants.ts drags those reads into the
// browser bundle, which is exactly what AUDIT-012#fe-15 measured: the
// committed build had `i.env.SMTP_PASS` and `i.env.BROWSERBASE_API_KEY` as
// bare expression statements in the /layout chunk, on all 311 routes. No
// secret leaked (Next only inlines NEXT_PUBLIC_*, so they evaluate to
// undefined) but the read sites shipped, one careless rename away from
// being real.
//
// The rule for adding something here: it may read `process.env.NEXT_PUBLIC_*`
// and nothing else. Anything that consults a bare server variable belongs in
// constants.ts or lib/config/server-constants.ts instead.
//
// The CONFIG_* values below come from lib/config/config-values.ts, which is
// pure data with no environment reads of its own. config-values.ts must not
// import from this file (see CONFIG_API_VERSION there): the dependency runs
// one way only, or the two deadlock at module init.

import {
  CONFIG_API_VERSION,
  CONFIG_API_INTERNAL_PREFIX,
  CONFIG_AI_BOT_NAME,
  CONFIG_APP_NAME,
  CONFIG_APP_SLUG,
  CONFIG_APP_VERSION,
  CONFIG_APP_URL,
  CONFIG_APP_REPO,
  CONFIG_EXTENSION_REPO,
  CONFIG_CLI_REPO,
  CONFIG_ENGINE_VERSION,
  CONFIG_TOTAL_CHECKS_LABEL,
  CONFIG_CHECKS_SPLIT_LABEL,
  CONFIG_ACTIVE_PROBE_COUNT,
  CONFIG_LOGO_URL,
  CONFIG_DISCORD_INVITE_URL,
  CONFIG_SOCIAL_YOUTUBE_URL,
  CONFIG_SOCIAL_TIKTOK_URL,
  CONFIG_SOCIAL_INSTAGRAM_URL,
  CONFIG_SOCIAL_X_URL,
  CONFIG_SOCIAL_MASTODON_URL,
  CONFIG_SOCIAL_BLUESKY_URL,
  CONFIG_SOCIAL_LINKEDIN_URL,
  CONFIG_SOCIAL_REDDIT_URL,
  CONFIG_SOCIAL_RSS_URL,
  CONFIG_HOSTING_PROVIDER_NAME,
  CONFIG_HOSTING_PROVIDER_URL,
  CONFIG_OPERATOR_NAME,
  CONFIG_OPERATOR_TRADE_NAME,
  CONFIG_OPERATOR_GOVERNING_STATE,
  CONFIG_VERSION_COOKIE_NAME,
  CONFIG_VERSION_COOKIE_MAX_AGE_DAYS,
  CONFIG_TOTP_VALIDITY_SECONDS,
  CONFIG_PASSWORD_MIN_LENGTH,
  CONFIG_PASSWORD_RESET_HOURS,
  CONFIG_EMAIL_VERIFICATION_HOURS,
  CONFIG_DEVICE_TRUST_DAYS,
  CONFIG_NOTIFICATION_POLL_INTERVAL_MS,
  CONFIG_NOTIFICATION_DEFAULT_DISMISS_DAYS,
  CONFIG_MAX_URL_LENGTH,
  CONFIG_MAX_URLS_BULK,
  CONFIG_SCAN_TIMEOUT_SECONDS,
  CONFIG_BULK_SCAN_TIMEOUT_SECONDS,
  CONFIG_CRAWL_SCAN_TIMEOUT_SECONDS,
  CONFIG_SCAN_STATUS_POLL_INTERVAL_MS,
  CONFIG_DEFAULT_SEVERITY_THRESHOLD,
  CONFIG_BILLING_ENABLED,
  CONFIG_BILLING_FREE_LIMIT,
  CONFIG_BILLING_PRO_LIMIT,
  CONFIG_BILLING_TEAM_LIMIT,
  CONFIG_BILLING_BUSINESS_LIMIT,
  CONFIG_BILLING_FREE_RETENTION,
  CONFIG_BILLING_PRO_RETENTION,
  CONFIG_BILLING_TEAM_RETENTION,
  CONFIG_BILLING_BUSINESS_RETENTION,
  CONFIG_API_CURRENT_VERSION,
  CONFIG_BROWSERBASE_LOGS_POLL_INTERVAL_MS,
  CONFIG_BROWSERBASE_VIEWPORT_WIDTH,
  CONFIG_BROWSERBASE_VIEWPORT_HEIGHT,
  CONFIG_DEMO_SCAN_LIMIT,
  CONFIG_AI_CHAT_HISTORY_DAYS,
  CONFIG_AI_CHAT_MAX_INPUT_LENGTH,
  CONFIG_AI_USAGE_WINDOW_HOURS,
  CONFIG_GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS,
  CONFIG_MAX_AVATAR_UPLOAD_BYTES,
  CONFIG_BULK_SCAN_CLIENT_URL_LIMIT,
  CONFIG_SCAN_AUTH_ENABLED,
  CONFIG_SCAN_AUTH_MAX_SECRET_LENGTH,
  CONFIG_SCAN_AUTH_MAX_COOKIES,
  CONFIG_SCAN_AUTH_VERIFY_TIMEOUT_MS,
  CONFIG_SCAN_AUTH_MAX_LOGIN_BODY_BYTES,
  CONFIG_SCAN_AUTH_MAX_COOKIE_AGE_SECONDS,
  CONFIG_SCAN_AUTH_BASELINE_DIFF_BYTES,
  CONFIG_SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS,
  CONFIG_SCAN_AUTH_BROWSER_SETTLE_MS,
  CONFIG_SCAN_AUTH_BROWSER_MAX_WAIT_MS,
  CONFIG_SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS,
  CONFIG_SCAN_AUTH_BROWSER_MAX_HTML_CHARS,
  CONFIG_FEATURE_DEMO_MODE,
  CONFIG_FEATURE_TEAMS,
  CONFIG_FEATURE_API_KEYS,
  CONFIG_FEATURE_WEBHOOKS,
  CONFIG_FEATURE_SCHEDULED_SCANS,
  CONFIG_FEATURE_BULK_SCANS,
  CONFIG_FEATURE_PDF_REPORTS,
  CONFIG_FEATURE_EMAIL_NOTIFICATIONS,
} from "./config-values";
import { FROZEN, V3_ADDRESSES } from "../api/frozen-paths";
import { publicAppUrl } from "./app-url";
import { operatorSettings } from "./operator-env";

// STAFF / ADMIN ROLES

export const STAFF_ROLES = {
  USER: "user",
  SUPPORT: "support",
  // The four roles below all sit at the same hierarchy tier (between
  // SUPPORT and MODERATOR) -- lateral specialists scoped to one nav
  // section each via STAFF_PERMISSIONS, not a step up the same ladder.
  // See lib/auth/permissions-client.ts's ROLE_PERMISSION_MAP for what
  // each actually grants.
  BILLING: "billing",
  SECURITY_ANALYST: "security_analyst",
  CONTENT_MANAGER: "content_manager",
  OPS: "ops",
  MODERATOR: "moderator",
  ADMIN: "admin",
  // super-admin: automatically assigned to the first user ever created
  // (see lib/auth/auth.ts::createUser and the 5.5.0-to-5.6.0 migration).
  // Sits above ADMIN in the hierarchy and is un-assignable through the
  // admin panel, see app/api/internal/admin/route.ts's set_role handler.
  SUPER_ADMIN: "super_admin",
} as const;

export type StaffRole = (typeof STAFF_ROLES)[keyof typeof STAFF_ROLES];

// Gaps of 10 between tiers leave room to insert future roles without
// renumbering everything else -- every comparison against this table goes
// through a named key (STAFF_ROLE_HIERARCHY.support, .moderator, etc.),
// never a hardcoded number, so the actual values here are free to shift.
export const STAFF_ROLE_HIERARCHY: Record<string, number> = {
  user: 0,
  support: 10,
  billing: 20,
  security_analyst: 20,
  content_manager: 20,
  ops: 20,
  moderator: 30,
  admin: 40,
  super_admin: 50,
};

export const STAFF_ROLE_LABELS: Record<string, string> = {
  user: "User",
  support: "Support",
  billing: "Billing",
  security_analyst: "Security Analyst",
  content_manager: "Content Manager",
  ops: "Ops",
  moderator: "Moderator",
  admin: "Admin",
  super_admin: "Super Admin",
  // What public pages show for any staff role (publicRole in
  // lib/auth/permissions-client.ts).
  staff: "Staff",
};

// ROLE BADGE STYLES (used across admin, shared, staff pages)
//
// WARNING, and this has already cost three badges: THIS FILE IS NOT SCANNED
// BY TAILWIND. tailwind.config.mjs's `content` globs cover pages/,
// components/, app/ and root-level files only, not lib/, so a utility class
// that appears ONLY in this object generates no CSS at all. The failure is
// silent in every direction: the class name is still in the DOM, the build
// succeeds, nothing warns, and the badge simply renders with no background,
// no text colour and no border. That is exactly what happened to
// super_admin (violet-500), security_analyst (rose-500) and content_manager
// (indigo-500), none of which appear anywhere under app/ or components/.
//
// So: any class string added or changed here must also be listed in the
// `@source inline(...)` safelist at the top of app/globals.css. Classes
// built from CSS variables (bg-primary, text-muted-foreground, the
// hsl(var(--severity-*)) forms) are exempt only because they are used
// elsewhere in scanned files; do not assume a new one is.
export const ROLE_BADGE_STYLES: Record<string, string> = {
  // super-admin: a distinct color from admin's (not a reuse) so the badge
  // stands out at a glance in the users list, user detail panel, and the
  // active-staff panel.
  super_admin:
    "bg-violet-500/10 text-violet-800 dark:text-violet-400 border-violet-500/20",
  admin: "bg-primary/10 text-primary border-primary/20",
  // The public label for every staff role. Same classes as admin, which are
  // built from --primary and used in scanned files, so no safelist entry.
  staff: "bg-primary/10 text-primary border-primary/20",
  moderator:
    "bg-[hsl(var(--severity-medium))]/10 text-[hsl(var(--severity-medium))] border-[hsl(var(--severity-medium))]/20",
  billing:
    "bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border-emerald-500/20",
  security_analyst:
    "bg-rose-500/10 text-rose-800 dark:text-rose-400 border-rose-500/20",
  content_manager:
    "bg-indigo-500/10 text-indigo-800 dark:text-indigo-400 border-indigo-500/20",
  ops: "bg-orange-500/10 text-orange-800 dark:text-orange-400 border-orange-500/20",
  support: "bg-blue-500/10 text-blue-800 dark:text-blue-400 border-blue-500/20",
  user: "bg-muted text-muted-foreground border-border",
};

// API VERSION
//
// The version of the public API this build advertises. The route files live
// in three spaces (lib/api/route-registry.ts), and every entry of the map
// below is built by the helper for its space, which tests/lib/config/
// api-map-classes.test.ts checks against the registry:
//
//   pub()      a public operation at the advertised version, /api/v4 once
//              v4 is live;
//   int()      the web app's own routes under /api/internal, no contract;
//   FROZEN     URLs held outside this repository, which never move and
//              carry no API version.

export const API_VERSION = CONFIG_API_VERSION;

const pub = (path: string) => `/api/${API_VERSION}${path}`;
const int = (path: string) => `${CONFIG_API_INTERNAL_PREFIX}${path}`;

// An id, a token or a hostname in a request path often comes from a URL the
// visitor followed (/history?scan=, /host/[hostname], /staff-invite/[token]),
// and the browser resolves the path before it sends the request. Encoded, a
// slash, question mark or hash in it cannot open another segment, a query
// string or a fragment and reach a different route.
//
// encodeURIComponent leaves dots alone, and "." or ".." on its own is a dot
// segment the browser folds away together with the segment before it.
// Escaping those dots once is not enough, because the URL standard treats
// "%2e" and "%2e%2e" as dot segments too. A value made only of dots is escaped
// twice instead, so the route receives the literal text "%2E%2E", which is
// nothing's id.
function segment(value: string | number): string {
  const text = String(value);
  return encodeURIComponent(
    /^\.+$/.test(text) ? text.replace(/\./g, "%2E") : text,
  );
}

/** The formats GET /history/[id]/report serves. */
export type HistoryReportFormat =
  "sarif" | "pdf" | "md" | "compliance" | "csv" | "json";

// API ENDPOINTS (dynamically versioned)

export const API = {
  AUTH: {
    ME: int("/auth/me"),
    LOGIN: int("/auth/login"),
    SIGNUP: int("/auth/signup"),
    LOGOUT: int("/auth/logout"),
    UPDATE: int("/auth/update"),
    FORGOT_PASSWORD: int("/auth/forgot-password"),
    RESET_PASSWORD: int("/auth/reset-password"),
    VERIFY_EMAIL: int("/auth/verify-email"),
    RESEND_VERIFICATION: int("/auth/resend-verification"),
    ACCEPT_TOS: int("/auth/accept-tos"),
    ONBOARDING: int("/auth/onboarding"),
    OAUTH_INFO: int("/auth/oauth/info"),
    OAUTH_START: (provider: string) => int(`/auth/oauth/${segment(provider)}`),
    /** Start (or restart) the Discord sign-in/link flow. Discord is not a
     *  GitHub-style OAUTH_START provider: it has its own route rather
     *  than living under /auth/oauth/. */
    DISCORD_CONNECT: int("/auth/discord?action=connect"),
    /** One staff invite, addressed by its token: GET reads the invite back
     *  (role, inviter, expiry) so the page can render it, POST accepts it and
     *  creates the account. Token-authenticated, no session: the invitee does
     *  not have an account yet, which is why "/staff-invite" and this route
     *  are both in lib/config/public-paths.ts. */
    STAFF_INVITE: (token: string) =>
      int(`/auth/staff-invite/${segment(token)}`),
    STAFF_OIDC_INFO: int("/auth/staff-oidc/info"),
    STAFF_OIDC_START: int("/auth/staff-oidc"),
    IMPERSONATION_STOP: int("/auth/impersonation-stop"),
    TWO_FA: {
      SETUP: int("/auth/2fa/setup"),
      VERIFY: int("/auth/2fa/verify"),
      DISABLE: int("/auth/2fa/disable"),
      EMAIL_SETUP: int("/auth/2fa/email-setup"),
      /** Mail a fresh sign-in code to an account whose second factor is
       *  email (the "Send a new code" button on the 2FA step of login). */
      EMAIL_SEND: int("/auth/2fa/email-send"),
      BACKUP_CODES: int("/auth/2fa/backup-codes"),
    },
    SESSIONS: int("/auth/sessions"),
    SESSION_REVOKE: (id: string) => int(`/auth/sessions/${segment(id)}`),
    /** Record the IPv4 the IPv4-only echo host observed onto the current
     *  session (POST { token }). See components/shared/ipv4-capture.tsx. */
    SESSION_IPV4: int("/auth/sessions/ipv4"),
    TRUSTED_DEVICES: int("/auth/trusted-devices"),
    TRUSTED_DEVICE_REVOKE: (id: number | string) =>
      int(`/auth/trusted-devices/${segment(id)}`),
  },
  SCAN: pub("/scan"),
  SCAN_STATUS: (id: string | number) => pub(`/scan/status/${segment(id)}`),
  /** Opt-in page screenshot bytes for one scan (owner/team/public gate). */
  SCAN_SCREENSHOT: (id: string | number) =>
    int(`/scan/screenshot/${segment(id)}`),
  /** Owner-only: re-run just the DNS capture for one scan and update its
   *  result_meta, returning the fresh records (cheap, best-effort). */
  SCAN_REFRESH_DNS: (id: string | number) => int(`/history/${segment(id)}/dns`),
  /** Owner-only: re-run the curated port sweep for one scan (enforces the same
   *  verified-domain ownership gate the scan-time sweep uses). */
  SCAN_REFRESH_PORTS: (id: string | number) =>
    int(`/history/${segment(id)}/ports`),
  /** Owner-only: re-capture the opt-in page screenshot for one scan (consumes
   *  the browser-minutes meter, same gate as the scan-time capture). */
  SCAN_REFRESH_SCREENSHOT: (id: string | number) =>
    int(`/history/${segment(id)}/screenshot`),
  SCAN_TAGS: int("/scan/tags"),
  SCAN_DISCOVER: pub("/scan/discover"),
  SCAN_DISCOVER_PROGRESS: (requestId: string) =>
    pub(`/scan/discover/progress/${segment(requestId)}`),
  SCAN_CRAWL: pub("/scan/crawl"),
  /** Parse an uploaded API spec (OpenAPI/Swagger/Postman) into scan targets. */
  SCAN_IMPORT_SPEC: int("/scan/import-spec"),
  SCAN_CRAWL_DISCOVER: pub("/scan/crawl/discover"),
  SCAN_AUTHENTICATED: pub("/scan/authenticated"),
  /** Submit up to the plan's bulk limit of targets in one request (POST). */
  SCAN_BULK: pub("/scan/bulk"),
  DEMO_SCAN: pub("/demo-scan"),
  HISTORY: pub("/history"),
  /** One scan in the caller's history, by public_id or legacy numeric id. */
  HISTORY_ITEM: (id: string | number) => pub(`/history/${segment(id)}`),
  // The per-scan sub-routes are entries of their own, never text appended to
  // HISTORY_ITEM: they do not share its prefix once the API moves.
  /** Create or re-time (POST) or revoke (DELETE) one scan's share link. */
  HISTORY_SHARE: (id: string | number) => int(`/history/${segment(id)}/share`),
  /** Toggle one share's Public Scans directory listing (PUT
   *  { publiclyListed }): the Shared page's row menu and the scan actions menu. */
  HISTORY_SHARE_PUBLICLY_LISTED: (id: string | number) =>
    int(`/history/${segment(id)}/share/publicly-listed`),
  /** Generate one scan's AI summary (POST; ?regenerate=true replaces it). */
  HISTORY_SUMMARY: (id: string | number) =>
    pub(`/history/${segment(id)}/summary`),
  /** Delete one scan from the caller's history (DELETE). */
  HISTORY_DELETE: (id: string | number) =>
    int(`/history/${segment(id)}/delete`),
  /** Change what kind of target one scan was (PATCH { targetType }): the
   *  grade is worked out again from its findings. */
  HISTORY_TARGET_TYPE: (id: string | number) =>
    int(`/history/${segment(id)}/target-type`),
  /** The public id of an old numeric scan id the caller owns or reads
   *  through a team (GET ?id=), for a bookmark or ?scan= link that predates
   *  the public ids. */
  HISTORY_RESOLVE: int("/history/resolve"),
  /** How one scan's score compares with other hosts' (GET). */
  HISTORY_BENCHMARK: (id: string | number) =>
    int(`/history/${segment(id)}/benchmark`),
  /** The scam check saved with one scan, or null (GET). */
  HISTORY_SCAM_CHECK: (id: string | number) =>
    int(`/history/${segment(id)}/scam-check`),
  /** Server-generated report for one scan. */
  HISTORY_REPORT: (id: number | string, format: HistoryReportFormat) =>
    pub(`/history/${segment(id)}/report?format=${encodeURIComponent(format)}`),
  /** Every distinct host the caller has scanned, grouped from their own
   *  scan_history, most-recently-scanned first (app/assets/page.tsx). */
  ASSETS: int("/assets"),
  DASHBOARD: int("/dashboard"),
  SHARES: int("/shares"),
  SHARED: int("/shared"),
  /** A shared report by its token, public and unauthenticated (GET). */
  SHARED_ITEM: (token: string) => int(`/shared/${segment(token)}`),
  /** The opt-in page screenshot of a shared report (GET). */
  SHARED_SCREENSHOT: (token: string) =>
    int(`/shared/${segment(token)}/screenshot`),
  /** Public, unauthenticated: paginated directory of publicly-listed shares (app/public-scans/page.tsx). */
  PUBLIC_SCANS: int("/public-scans"),
  KEYS: int("/keys"),
  /** Revoke one API key (POST). */
  KEY_REVOKE: (id: number | string) => int(`/keys/${segment(id)}/revoke`),
  /** Replace one API key with a fresh secret (POST). */
  KEY_ROTATE: (id: number | string) => int(`/keys/${segment(id)}/rotate`),
  WEBHOOKS: int("/webhooks"),
  /** One webhook: edit (PATCH) or delete (DELETE). */
  WEBHOOK: (id: number | string) => int(`/webhooks/${segment(id)}`),
  WEBHOOK_ROTATE_SECRET: (id: number | string) =>
    int(`/webhooks/${segment(id)}/rotate-secret`),
  WEBHOOK_DELIVERIES: (id: number | string) =>
    int(`/webhooks/${segment(id)}/deliveries`),
  SCHEDULES: int("/schedules"),
  SCHEDULE_RUN: (id: number | string) => int(`/schedules/${segment(id)}/run`),
  DOMAINS: int("/domains"),
  /** One domain: change its team sharing (PATCH) or remove it (DELETE). */
  DOMAIN: (id: number | string) => int(`/domains/${segment(id)}`),
  DOMAIN_VERIFY: (id: number | string) => int(`/domains/${segment(id)}/verify`),
  /** Publicly reachable scans of a verified domain, from any account, and the
   *  owner's controls over them. See lib/domains/owner-control.ts. */
  DOMAIN_SCANS: (id: number | string) => int(`/domains/${segment(id)}/scans`),
  /** Whether a verified domain is blocked from being scanned at all. */
  DOMAIN_BLOCK: (id: number | string) => int(`/domains/${segment(id)}/block`),
  TEAMS: int("/teams"),
  TEAMS_MEMBERS: int("/teams/members"),
  TEAMS_MEMBER_SCANS: int("/teams/member-scans"),
  /** Everyone the caller shares a team with (for the remediation assignee
   *  picker). GET only. */
  TEAMS_TEAMMATES: int("/teams/teammates"),
  TEAMS_ACCEPT_INVITE: int("/teams/accept-invite"),
  /** The caller's own pending team invitations: GET to list, DELETE to
   *  decline (accept stays TEAMS_ACCEPT_INVITE by inviteId). */
  TEAMS_INVITATIONS: int("/teams/invitations"),
  NOTIFICATIONS: int("/notifications"),
  /** The banners, modals, toasts and bell entries live for the caller. The
   *  server reads the audience from the session, not from the query. */
  NOTIFICATIONS_ACTIVE: int("/notifications/active"),
  CONTACT: int("/contact"),
  /** Where a pasted link goes and which scam signs it shows (POST { url }). */
  LINK_CHECK: int("/link-check"),
  /** Report a link as a scam, or a warning as wrong (POST). */
  SCAM_REPORT: int("/scam-report"),
  /** In-app support tickets: GET the caller's own tickets, POST to open one. */
  SUPPORT_TICKETS: int("/support-tickets"),
  /** One ticket + its thread: GET (owner or staff), POST a reply, PATCH status. */
  SUPPORT_TICKET: (id: number | string) =>
    int(`/support-tickets/${segment(id)}`),
  /** Owner-only sharing of a ticket with specific teammates: GET/POST/DELETE. */
  SUPPORT_TICKET_SHARES: (id: number | string) =>
    int(`/support-tickets/${segment(id)}/shares`),
  /** Translate one ticket message into the reader's language (POST). */
  SUPPORT_TICKET_TRANSLATE: (id: number | string) =>
    int(`/support-tickets/${segment(id)}/translate`),
  /** One check's own finding text in the reader's language (POST
   *  { checkId, locale }); answers { fields: null } when English stays. */
  FINDING_TRANSLATE: int("/findings/translate"),
  /** Staff inbox listing every user's ticket (MANAGE_SUPPORT_TICKETS). */
  ADMIN_SUPPORT_TICKETS: int("/admin/support-tickets"),
  /** Scanner queue counts (GET, VIEW_SYSTEM_STATS; ?failures=1 adds the
   *  failed rows) and failing stuck scans (POST, admin). */
  ADMIN_QUEUE_STATUS: int("/admin/queue-status"),
  /** Staff cancel of one running scan (POST { scanId }), recorded as
   *  failure_kind 'admin_cancelled' and audited as admin_cancel_scan. */
  ADMIN_QUEUE_CANCEL: int("/admin/queue-status/cancel"),
  /** One scan as staff see it (VIEW_ALL_SCANS): status, failure_kind, the
   *  raw error, timings and result_meta. Takes a public_id or a numeric id,
   *  and every read is audited as view_scan. */
  ADMIN_SCAN: (id: string | number) => int(`/admin/scans/${segment(id)}`),
  /** Contact-form submissions, with whether the staff email went out. */
  ADMIN_CONTACT_SUBMISSIONS: int("/admin/contact-submissions"),
  /** Scam reports and decisions (GET), and deciding or withdrawing (POST). */
  ADMIN_SCAM_REPORTS: int("/admin/scam-reports"),
  /** Runs the link check on a reported link (POST { id }). */
  ADMIN_SCAM_REPORTS_CHECK: int("/admin/scam-reports/check"),
  /** Auto-tag rules promoted from AI tags: GET to list, DELETE to remove
   *  one (audited as demote_ai_tag). */
  ADMIN_PROMOTED_TAGS: int("/admin/engine-feedback/promoted-tags"),
  /** Check research (MANAGE_CHECK_RESEARCH): GET the status, POST to start
   *  a run. */
  ADMIN_CHECK_RESEARCH: int("/admin/check-research"),
  /** POST: the AI reviews the waiting drafts and turns on the ones it is sure of. */
  ADMIN_CHECK_RESEARCH_REVIEW: int("/admin/check-research/review"),
  /** The run log, paged (GET). */
  ADMIN_CHECK_RESEARCH_RUNS: int("/admin/check-research/runs"),
  /** Advisories read, filtered and paged (GET); POST { advisoryId } drafts one. */
  ADMIN_CHECK_RESEARCH_ADVISORIES: int("/admin/check-research/advisories"),
  /** Drafts, instance checks and proposals (GET). */
  ADMIN_CHECK_RESEARCH_CHECKS: int("/admin/check-research/checks"),
  /** One instance check: PATCH { action } or { edit }, DELETE. */
  ADMIN_CHECK_RESEARCH_CHECK: (id: number | string) =>
    int(`/admin/check-research/checks/${segment(id)}`),
  /** The upstream export text of one approved or enabled check (GET). */
  ADMIN_CHECK_RESEARCH_CHECK_EXPORT: (id: number | string) =>
    int(`/admin/check-research/checks/${segment(id)}/export`),
  ADMIN: int("/admin"),
  /** Off-site backup targets: GET to list, POST to add one. */
  ADMIN_BACKUP_TARGETS: int("/admin/backup/targets"),
  /** One backup target: edit (PATCH) or remove (DELETE). */
  ADMIN_BACKUP_TARGET: (id: number | string) =>
    int(`/admin/backup/targets/${segment(id)}`),
  /** Test a saved target, or a draft before it is saved (POST). */
  ADMIN_BACKUP_TARGET_TEST: int("/admin/backup/targets/test"),
  /** Upload the latest backup to every enabled target now (POST). */
  ADMIN_BACKUP_TARGET_SYNC: int("/admin/backup/targets/sync"),
  /** The backups stored on one target (GET). */
  ADMIN_BACKUP_TARGET_OBJECTS: (id: number | string) =>
    int(`/admin/backup/targets/${segment(id)}/objects`),
  /** Copy one stored backup back to this instance (POST). */
  ADMIN_BACKUP_TARGET_FETCH: (id: number | string) =>
    int(`/admin/backup/targets/${segment(id)}/objects/fetch`),
  /** Download one stored backup through this instance (GET). */
  ADMIN_BACKUP_TARGET_DOWNLOAD: (id: number | string) =>
    int(`/admin/backup/targets/${segment(id)}/objects/download`),
  /** One team as staff see it (GET). */
  ADMIN_TEAM: (id: number | string) => int(`/admin/teams/${segment(id)}`),
  /** Hand a team to one of its members (POST { newOwnerId }). */
  ADMIN_TEAM_TRANSFER: (id: number | string) =>
    int(`/admin/teams/${segment(id)}`),
  /** One site notification: edit (PUT or PATCH) or delete (DELETE). */
  ADMIN_NOTIFICATION: (id: number | string) =>
    int(`/admin/notifications/${segment(id)}`),
  /** The embed base: badge URLs are pasted into READMEs and sites we cannot
   *  edit, so it is FROZEN. BADGE_SCANS and BADGE_SITE are session routes
   *  under /api/internal. */
  BADGE: FROZEN.BADGE,
  /** The embeddable image of one badge token. */
  BADGE_IMAGE: (token: string) => `${FROZEN.BADGE}/${segment(token)}`,
  BADGE_SCANS: int("/badge/scans"),
  /** Create/fetch (POST) or revoke (DELETE) the stable, auto-updating
   *  badge token for one of the caller's own scans' URL. */
  BADGE_SITE: int("/badge/site"),
  /** A user's uploaded avatar. Stored in users.avatar_url and cached for a
   *  year by browsers and CDNs, so it is FROZEN. */
  AVATAR: (userId: string | number) => FROZEN.AVATAR(segment(userId)),
  DATA_REQUEST: int("/data-request"),
  /** The link in every email we send. It is printed into mail that is already
   *  in inboxes, so it is FROZEN, never built from API_VERSION. */
  ACCOUNT_UNSUBSCRIBE: FROZEN.UNSUBSCRIBE,
  ACCOUNT_NOTIFICATIONS: int("/account/notifications"),
  ACCOUNT_PRIVACY: int("/account/privacy"),
  ACCOUNT_LANGUAGE: int("/account/language"),
  /** Account-level posture-digest email opt-in. */
  ACCOUNT_POSTURE_DIGEST: int("/account/posture-digest"),
  ACCOUNT_AI_CONFIG: int("/account/ai-config"),
  /** Tours, tour hints and the getting-started list, kept on the account
   *  (GET, or PATCH one change). Also on /auth/me as uiState. */
  ACCOUNT_UI_STATE: int("/account/ui-state"),
  /** What the getting-started list shows as done and still to do (GET). */
  ACCOUNT_GETTING_STARTED: int("/account/getting-started"),
  /** Disconnect a linked GitHub sign-in identity (DELETE). */
  ACCOUNT_OAUTH_DISCONNECT: (provider: string) =>
    int(`/account/oauth/${segment(provider)}`),
  ACCOUNT_GITHUB: int("/account/github"),
  ACCOUNT_GITHUB_CONNECT: int("/account/github/connect"),
  ACCOUNT_GITHUB_REPOS: int("/account/github/repos"),
  /** The caller's Discord connection details (GET), or disconnect it (DELETE). */
  ACCOUNT_DISCORD: int("/account/discord"),
  SCAN_GITHUB: int("/scan/github"),
  SCAN_GITHUB_HISTORY: int("/scan/github/history"),
  /** File a scan's findings as a GitHub issue (VulnRadar GitHub Scanner). */
  SCAN_GITHUB_ISSUE: int("/scan/github-issue"),
  SCAN_VERIFY: pub("/scan/verify"),
  /** Verify several findings in one request (POST). */
  SCAN_VERIFY_BATCH: pub("/scan/verify-batch"),
  /** Mark a single finding false_positive / confirmed / not_applicable
   *  (app/api/internal/scan/feedback/route.ts). GET reads back the caller's own
   *  verdicts; POST upserts one. */
  SCAN_FEEDBACK: int("/scan/feedback"),
  /** The owner's per-finding remediation status (Open / In progress / Fixed
   *  / Accepted risk / Won't fix) with an optional note + free-text
   *  assignee, keyed on the stable finding_id so it persists across rescans
   *  (app/api/internal/scan/remediation/route.ts). GET reads the caller's own
   *  statuses for a target/finding; POST upserts one (status 'open' clears
   *  it); DELETE clears one. Distinct from SCAN_FEEDBACK's accuracy verdict. */
  SCAN_REMEDIATION: int("/scan/remediation"),
  /** Apply one remediation change (status + optional assignee/due) to many
   *  findings at once (the results-list bulk bar). POST only. */
  SCAN_REMEDIATION_BULK: int("/scan/remediation/bulk"),
  /** Run the check behind one finding again, without a whole scan (POST). */
  SCAN_FINDING_RECHECK: int("/scan/finding-recheck"),
  /** Public, unauthenticated: the whole check catalogue (id, type, title,
   *  category, severity, description) plus per-category counts. */
  FINDING_TYPES: pub("/finding-types"),
  /** Streamed assistant reply (POST { messages, sessionId, contexts?,
   *  scanId? }), visible text only. */
  AI_CHAT: int("/ai/chat"),
  AI_INFO: int("/ai/info"),
  /** The signed-in user's assistant conversations (GET list or ?id=, POST), and staff review. */
  AI_CONVERSATIONS: int("/ai/conversations"),
  /** A thumbs up or down on one assistant reply (POST { conversationId,
   *  messageIndex, rating: 1 | -1, comment? }). */
  AI_FEEDBACK: int("/ai/feedback"),
  ACCOUNT: int("/account/delete"),
  /** The owned teams with other members that hold a deletion back (GET). */
  ACCOUNT_DELETE_BLOCKERS: int("/account/delete"),
  COMPARE: int("/compare"),
  BILLING: int("/billing"),
  /** Create this deployment's Stripe webhook endpoint (admin POST, password
   *  and second factor). Never returns the signing secret. */
  STRIPE_SETUP_WEBHOOK: int("/stripe/setup-webhook"),
  /** Create the plan products and prices in Stripe (admin POST, password and
   *  second factor). */
  STRIPE_SETUP_PRODUCTS: int("/stripe/setup-products"),
  /** Mail the one-time code that unlocks the billing details (POST). */
  BILLING_VERIFY_SEND: int("/billing/verify/send"),
  /** Exchange that code for the billing details (POST { code }). */
  BILLING_VERIFY: int("/billing/verify"),
  /** What the checkout success page polls until Stripe's webhook has moved the
   *  account onto the plan it just paid for (GET, optional ?session_id=). */
  CHECKOUT_VERIFY_SUBSCRIPTION: int("/checkout/verify-subscription"),
  SUBSCRIPTION_CANCEL: int("/billing/subscription/cancel"),
  SUBSCRIPTION_REACTIVATE: int("/billing/subscription/reactivate"),
  /** The signed-in member's referral code, counts and amounts (GET), and
   *  joining or leaving the program. 404 while the program is off. */
  REFERRALS: int("/referrals"),
  /** Admin > Referrals: the list and the totals (GET). */
  ADMIN_REFERRALS: int("/admin/referrals"),
  /** Admin > Referrals: reject, hold, release or reverse one referral, or
   *  disable a code (POST). Reverse is the one that moves money. */
  ADMIN_REFERRAL_ACTION: int("/admin/referrals/action"),
  /** Admin > Referrals: who joined the program (GET), and giving one of them
   *  a code of your choice (POST). */
  ADMIN_REFERRAL_MEMBERS: int("/admin/referrals/members"),
  /** Admin > Users > Billing: allow one more free trial, with a reason
   *  (POST). Once per person. */
  ADMIN_TRIAL_EXTRA: int("/admin/trials/extra"),
  BROWSER_SESSIONS: int("/browser/sessions"),
  BROWSER_SESSION_LOGS: int("/browser/sessions/logs"),
  VERSION: FROZEN.VERSION,
  /** The admin-editable settings a browser may see (poll intervals, dismiss
   *  windows, feature flags), read once per page load (GET). */
  CONFIG_CLIENT: int("/config/client"),
  /** Public OpenAPI 3.1 description of the advertised API version (for API
   *  clients and the docs explorer). */
  OPENAPI: pub("/openapi.json"),
  /** The v3 document, frozen at 4.0.0 and kept at its URL for bookmarks and
   *  generated clients until API v3 retires. */
  OPENAPI_V3: V3_ADDRESSES.OPENAPI,
  /** Public, unauthenticated: the latest public scan of a host, if any (app/host/[hostname]/page.tsx). */
  HOST: (hostname: string) => int(`/host/${segment(hostname)}`),
  /** Up to the last 30 completed scans' risk scores for a host, oldest first (components/host/danger-score-trend.tsx). Public and unauthenticated by default, where only public scans count; `"mine"` is the signed-in owner's own scans of the host, private ones included. */
  HOST_TREND: (hostname: string, scope?: "mine") =>
    int(`/host/${segment(hostname)}/trend${scope ? `?scope=${scope}` : ""}`),
} as const;

// APPLICATION ROUTES

export const ROUTES = {
  HOME: "/",
  LOGIN: "/login",
  SIGNUP: "/signup",
  FORGOT_PASSWORD: "/forgot-password",
  RESET_PASSWORD: "/reset-password",
  VERIFY_EMAIL: "/verify-email",
  DASHBOARD: "/dashboard",
  PROFILE: "/profile",
  TEAMS: "/teams",
  TEAMS_JOIN: "/teams/join",
  HISTORY: "/history",
  /** Browsable, searchable index of every host/URL the caller has scanned,
   *  each row linking to its /host/[hostname] aggregate report. */
  ASSETS: "/assets",
  /** Verified-domain portfolio / attack-surface view (app/attack-surface). */
  ATTACK_SURFACE: "/attack-surface",
  REPOS: "/repos",
  COMPARE: "/compare",
  SHARES: "/shares",
  /** Webhook alert channels (app/alerts); was Profile > Developer > Webhooks. */
  ALERTS: "/alerts",
  /** Recurring scans (app/schedules); was Profile > Developer > Schedules. */
  SCHEDULES: "/schedules",
  /** Public, no-login directory of shares someone chose to list (see app/public-scans/page.tsx). */
  PUBLIC_SCANS: "/public-scans",
  BADGE: "/badge",
  DEMO: "/demo",
  CONTACT: "/contact",
  /** Your tickets with the team and their threads (app/support). */
  SUPPORT: "/support",
  /** Everything the bell holds, as a page (app/notifications). */
  NOTIFICATIONS: "/notifications",
  DONATE: "/donate",
  PRICING: "/pricing",
  /** Public brand kit: logo files, colours and usage rules (app/brand). */
  BRAND: "/brand",
  LANDING: "/landing",
  LEGAL_TERMS: "/legal/terms",
  LEGAL_PRIVACY: "/legal/privacy",
  LEGAL_DISCLAIMER: "/legal/disclaimer",
  LEGAL_ACCEPTABLE_USE: "/legal/acceptable-use",
  LEGAL_DMCA: "/legal/dmca",
  LEGAL_REFUNDS: "/legal/refunds",
  LEGAL_SUPPORT: "/legal/support",
  ABOUT: "/about",
  SECURITY: "/security",
  HALL_OF_FAME: "/security/hall-of-fame",
  /** The referral program terms, versioned apart from the main Terms. */
  REFERRAL_TERMS: "/legal/referral-program",
  /** A referral link is this base plus the member's code. */
  REFERRAL_LINK: "/r",
  GDPR_REQUEST: "/legal/privacy#gdpr",
  CHANGELOG: "/changelog",
  /** The rules behind the letter grade (app/baseline). */
  BASELINE: "/baseline",
  /** What the next releases bring (app/roadmap). */
  ROADMAP: "/roadmap",
  DOCS: "/docs",
  CHECKS: "/checks",
  DOCS_API: "/docs/api",
  DOCS_CI: "/docs/ci",
  /** Interactive API explorer (app/docs/api/playground). */
  API_PLAYGROUND: "/docs/api/playground",
  DOCS_SELF_HOSTING: "/docs/self-hosting",
  DOCS_CONTRIBUTING: "/docs/contributing",
  ADMIN: "/admin",
  /** Staff inspector for one scan (public_id or numeric id). Linked from the
   *  admin queue, user detail and anywhere else a scan id appears in admin. */
  ADMIN_SCAN: (id: string | number) => `/admin/scans/${id}`,
  BROWSER: (id: string) => `/browser/${id}`,
  /** Public, no-login scan report for a host's latest public scan (see app/host/[hostname]/page.tsx). */
  HOST: (hostname: string) => `/host/${hostname}`,
} as const;

// SEVERITY LEVELS & COLORS

export const SEVERITY_LEVELS = {
  CRITICAL: "critical",
  HIGH: "high",
  MEDIUM: "medium",
  LOW: "low",
  INFO: "info",
} as const;

// A fifth severity colour map used to live here with no importers at all,
// while components/scanner/severity-badge.tsx (SEVERITY_TONE),
// components/docs/docs-types.ts, lib/seo/seo-ui.tsx and lib/reports/
// pdf-report.ts each kept their own. Removed rather than left as a tempting
// "shared" table for someone to consolidate onto, since three of those four
// encode severity order under mutually incompatible numeric conventions.

// API KEY SCOPES
//
// Deliberately small: one read and one write half per thing a key can touch,
// not a per-endpoint permission matrix. Keys, sign-in, billing, teams and the
// account itself have none on purpose: a leaked key must never be able to take
// over the account that made it. See lib/api/api-key-scopes.ts for the
// server-side check and lib/api/api-keys.ts for where a key's scopes are
// resolved from the database.

export const API_KEY_SCOPES = {
  SCAN_WRITE: "scan:write",
  SCAN_READ: "scan:read",
  SCAN_DELETE: "scan:delete",
  BADGE_READ: "badge:read",
  BADGE_WRITE: "badge:write",
  SCHEDULE_READ: "schedule:read",
  SCHEDULE_WRITE: "schedule:write",
  FINDING_WRITE: "finding:write",
  WEBHOOK_READ: "webhook:read",
  WEBHOOK_WRITE: "webhook:write",
  SHARE_WRITE: "share:write",
  TAG_WRITE: "tag:write",
  DOMAIN_READ: "domain:read",
  DOMAIN_WRITE: "domain:write",
} as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[keyof typeof API_KEY_SCOPES];

export const ALL_API_KEY_SCOPES: ApiKeyScope[] = Object.values(API_KEY_SCOPES);

// What a key from before scopes existed may do: everything a key could do
// then. Frozen, so a scope added later is never handed to a key whose owner
// did not tick it.
export const LEGACY_KEY_SCOPES: ApiKeyScope[] = [
  API_KEY_SCOPES.SCAN_WRITE,
  API_KEY_SCOPES.SCAN_READ,
  API_KEY_SCOPES.SCAN_DELETE,
];

// What a newly created key gets when the caller doesn't specify scopes
// explicitly (e.g. the "Create key" button's default state). Write + read
// covers the common CI/CD integration -- trigger a scan, read the result --
// without handing out delete-all-history power a fresh integration token
// has no business holding by default.
export const DEFAULT_NEW_KEY_SCOPES: ApiKeyScope[] = [
  API_KEY_SCOPES.SCAN_WRITE,
  API_KEY_SCOPES.SCAN_READ,
];

export const API_KEY_SCOPE_LABELS: Record<ApiKeyScope, string> = {
  "scan:write": "Trigger scans",
  "scan:read": "Read history & results",
  "scan:delete": "Delete scan history",
  "badge:read": "List your badges",
  "badge:write": "Make, change and turn off badges",
  "schedule:read": "List your scheduled scans",
  "schedule:write": "Make, change and delete scheduled scans",
  "finding:write": "Set what you did about a finding",
  "webhook:read": "List your webhooks",
  "webhook:write": "Make, change and delete webhooks",
  "share:write": "Make and remove share links",
  "tag:write": "Add and remove tags on your scans",
  "domain:read": "List your domains",
  "domain:write": "Add domains and check their DNS record",
};

export const API_KEY_SCOPE_DESCRIPTIONS: Record<ApiKeyScope, string> = {
  "scan:write":
    "Start scans -- POST /scan, /scan/bulk, /scan/crawl, and the discovery/verification endpoints that support them.",
  "scan:read": "Read scan history, individual results, and scan status.",
  "scan:delete": "Delete an individual scan or clear all scan history.",
  "badge:read": "List your site badges and what each one shows.",
  "badge:write":
    "Make a badge for a site you have scanned, change it, or turn it off.",
  "schedule:read": "List your scheduled scans and how each one last went.",
  "schedule:write":
    "Make a scheduled scan, change it, pause or resume it, or delete it.",
  "finding:write":
    "Mark a finding as in progress, fixed, accepted or open again, with a note.",
  "webhook:read": "List your webhooks and what they sent lately.",
  "webhook:write":
    "Make a webhook, change where it sends, pause or resume it, or delete it.",
  "share:write":
    "Make a link anyone can open to one of your scans, or take it away.",
  "tag:write": "Add a tag to one of your scans, or remove one.",
  "domain:read":
    "List your domains, whether each is verified, and the DNS record to publish.",
  "domain:write": "Add a domain, and check its DNS record to verify it.",
};

// A key with no scopes column value (NULL) predates scoping entirely --
// grandfathered in as LEGACY_KEY_SCOPES so it keeps working exactly as it did
// before this column existed. Any other non-array shape is treated the
// same way rather than as "zero scopes", so a malformed value fails open
// to "no more than it already had" instead of breaking the key outright.
// The only place this should be called from is
// lib/api/api-key-scopes.ts's hasApiKeyScope -- kept here (not there)
// because it's pure and client-safe, matching every other constant in
// this file.
export function resolveApiKeyScopes(scopes: unknown): ApiKeyScope[] {
  return Array.isArray(scopes) ? (scopes as ApiKeyScope[]) : LEGACY_KEY_SCOPES;
}

// EXTERNAL LINK-OUTS

/**
 * Third-party inspector for a scanned URL's Open Graph / social-share tags.
 * `{url}` is replaced with the URL-encoded target. This is a deliberate
 * link-out (we send the user to the service, we do not fetch OG data
 * ourselves), keeping the social-preview surface off our own engine. Set to an
 * empty string to hide the link, or point it at a different service per
 * deployment.
 */
export const OG_INSPECT_URL_TEMPLATE: string =
  "https://www.opengraph.xyz/url/{url}";

// APPLICATION METADATA (from config-values.ts -> config.yaml)
//
// These moved down from constants.ts (AUDIT-012#fe-15). Thirty-seven client
// components read APP_NAME alone, and every one of them was importing the
// server config module to get a string literal. constants.ts re-exports the
// whole block, so server callers are unaffected.

export const APP_NAME = CONFIG_APP_NAME;

/**
 * What the browser is told about who runs this instance: only what a client
 * component prints. The postal address and the DMCA agent stay on the server,
 * in lib/config/operator.ts. Every one ships empty, and empty means the
 * wording names nobody.
 */
const OPERATOR_PUBLIC = operatorSettings({
  OPERATOR_NAME: CONFIG_OPERATOR_NAME,
  OPERATOR_TRADE_NAME: CONFIG_OPERATOR_TRADE_NAME,
  OPERATOR_GOVERNING_STATE: CONFIG_OPERATOR_GOVERNING_STATE,
  HOSTING_PROVIDER_NAME: CONFIG_HOSTING_PROVIDER_NAME,
  HOSTING_PROVIDER_URL: CONFIG_HOSTING_PROVIDER_URL,
});

/** The value app/layout.tsx puts in data-operator on <html>. */
export const OPERATOR_PAGE_DATA = JSON.stringify(OPERATOR_PUBLIC);

const operatorName = OPERATOR_PUBLIC.OPERATOR_NAME;
const tradeName = OPERATOR_PUBLIC.OPERATOR_TRADE_NAME;

export const LEGAL_ENTITY = {
  /** The legal name, or "" when this instance's owner has not set one. */
  name: operatorName,
  /** The name it does business as, or "". */
  tradeName,
  /** The US state whose law governs the terms, or "". */
  governingState: OPERATOR_PUBLIC.OPERATOR_GOVERNING_STATE,
  /** The line receipts and the pricing page carry, or "" for no line. */
  billedBy:
    operatorName &&
    `Billed by ${operatorName}${tradeName ? ` (${tradeName})` : ""}`,
} as const;

/** For the messages that name the operator: they select on "none" when unset. */
export const OPERATOR_MESSAGE_VALUES = {
  operator: operatorName || "none",
  tradeName: tradeName || "none",
  state: LEGAL_ENTITY.governingState || "none",
} as const;

export const APP_SLUG = CONFIG_APP_SLUG;
export const AI_BOT_NAME = CONFIG_AI_BOT_NAME;
export const APP_VERSION = CONFIG_APP_VERSION;
export const ENGINE_VERSION = CONFIG_ENGINE_VERSION;
export const TOTAL_CHECKS_LABEL = CONFIG_TOTAL_CHECKS_LABEL;
export const CHECKS_SPLIT_LABEL = CONFIG_CHECKS_SPLIT_LABEL;
export const ACTIVE_PROBE_COUNT = CONFIG_ACTIVE_PROBE_COUNT;
export const APP_REPO = CONFIG_APP_REPO;
export const EXTENSION_REPO = CONFIG_EXTENSION_REPO;
export const CLI_REPO = CONFIG_CLI_REPO;
export const API_CURRENT_VERSION = CONFIG_API_CURRENT_VERSION;

// How many ports the opt-in sweep probes, counted from the table the sweep
// itself reads, so the scan form's hint and the docs cannot disagree with it.
export { COMMON_PORT_COUNT } from "./common-ports";

// This deployment's public URL, resolved when the module is first loaded: the
// running environment on the server, what the root layout wrote on <html> in
// the browser, then the build value, then CONFIG_APP_URL (see ./app-url.ts for
// why each step is there). Every consumer (canonical and OG tags, sitemap.xml,
// robots.txt, docs, reports, emails, webhook payloads) follows it, on a pulled
// image too. A file that is rendered at `next build` does not, so nothing that
// prints this may be `force-static` (tests/repo/no-static-app-url.test.ts).
//
// Synchronous, so it knows nothing about a value saved in Admin > Settings.
// Server code that needs that one (the OAuth and staff sign-in redirects)
// calls resolveAppUrl(request) from lib/config/runtime-config.ts, and a link
// that carries a token is built from secretLinkAppUrl() in
// lib/config/server-app-url.ts.
export const APP_URL = publicAppUrl(
  process.env.NEXT_PUBLIC_APP_URL,
  CONFIG_APP_URL,
);

// Scan note with version info
export const DEFAULT_SCAN_NOTE = `${APP_NAME} v${APP_VERSION} (Detection Engine v${ENGINE_VERSION})`;

// Split in two: constants.ts layers the bare `LOGO_URL`
// server variable on top of this for email templates and report headers,
// which is a read the browser can never satisfy. Client code gets the
// deployment's own APP_URL joined to the shipped logo path.
export const LOGO_URL = `${APP_URL}${CONFIG_LOGO_URL}`;

// Same reasoning as the extension store URLs in constants.ts: this is
// VulnRadar's own server and it lands in the JSON-LD sameAs array, the
// footer, and llms.txt.
export const DISCORD_INVITE_URL =
  process.env.NEXT_PUBLIC_DISCORD_INVITE_URL || CONFIG_DISCORD_INVITE_URL;

// SOCIAL ACCOUNTS
//
// One registry, read by the footer, by the landing page's open-source
// section, and by the JSON-LD Organization node's sameAs array, so those
// three can never disagree about which accounts exist. A platform with no URL
// is dropped once, here, instead of being guarded at each render site.
//
// Icons are deliberately NOT in this table: it is data, and this module is
// imported by server code and by tests. components/shared/social-links.tsx
// owns the id -> mark mapping and is exhaustive over SocialPlatformId, so a
// new id below fails typecheck there until it has a mark.

export const SOCIAL_PLATFORM_IDS = [
  "youtube",
  "tiktok",
  "instagram",
  "x",
  "discord",
  "mastodon",
  "bluesky",
  "linkedin",
  "reddit",
  "rss",
] as const;

export type SocialPlatformId = (typeof SOCIAL_PLATFORM_IDS)[number];

export interface SocialLink {
  id: SocialPlatformId;
  /** Accessible name for the icon-only link, and its tooltip. */
  label: string;
  /**
   * The real profile URL. Two jobs, and only one of them is a link people
   * click: it is what /discord and friends redirect TO, and it is what the
   * JSON-LD Organization node publishes as sameAs. sameAs asserts "this
   * account IS this organisation", so it has to name the platform's own URL;
   * pointing it at our own redirect would assert that we are ourselves.
   */
  url: string;
  /**
   * Whether this URL identifies the organisation, which is what schema.org's
   * sameAs means. True for a profile. False for the RSS feed: a document the
   * site publishes is not an account that is the site.
   *
   * Only an account confirmed to be VulnRadar's asserts identity. The shipped
   * TikTok and Instagram profiles both name vulnradar.dev, but nobody confirmed
   * on 2026-11-21 that VulnRadar controls them, so they render as links and
   * stay out of sameAs until a deployment sets its own account, through
   * NEXT_PUBLIC_SOCIAL_TIKTOK_URL or NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL or, on
   * Docker where those are not build args, through CONFIG_SOCIAL_TIKTOK_URL or
   * CONFIG_SOCIAL_INSTAGRAM_URL. Setting identity back to true (and dropping
   * the matching UNCONFIRMED_* constant) is the whole change once the owner
   * confirms one.
   */
  identity: boolean;
  /** Our own short link, e.g. "/discord". Set by SOCIAL_LINKS below. */
  path?: string;
}

// The shipped TikTok and Instagram accounts are unconfirmed as VulnRadar's, so
// they stay out of sameAs. Any other URL, from the env var or from an edit to
// config-values.ts, is a deployment's own account and is published.
const UNCONFIRMED_TIKTOK_URL = "https://www.tiktok.com/@vulnradar";
const UNCONFIRMED_INSTAGRAM_URL = "https://www.instagram.com/vulnradar/";
const tiktokUrl =
  process.env.NEXT_PUBLIC_SOCIAL_TIKTOK_URL || CONFIG_SOCIAL_TIKTOK_URL;
const instagramUrl =
  process.env.NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL || CONFIG_SOCIAL_INSTAGRAM_URL;

// Render order, most-used first. Discord reads DISCORD_INVITE_URL rather than
// a CONFIG_SOCIAL_DISCORD_URL of its own, so the invite lives in exactly one
// place (see the note in config-values.ts).
const DECLARED_SOCIAL_LINKS: SocialLink[] = [
  {
    id: "youtube",
    label: "YouTube",
    url:
      process.env.NEXT_PUBLIC_SOCIAL_YOUTUBE_URL || CONFIG_SOCIAL_YOUTUBE_URL,
    identity: true,
  },
  {
    id: "tiktok",
    label: "TikTok",
    url: tiktokUrl,
    identity: tiktokUrl !== UNCONFIRMED_TIKTOK_URL,
  },
  {
    id: "instagram",
    label: "Instagram",
    url: instagramUrl,
    identity: instagramUrl !== UNCONFIRMED_INSTAGRAM_URL,
  },
  {
    id: "x",
    label: "X",
    url: process.env.NEXT_PUBLIC_SOCIAL_X_URL || CONFIG_SOCIAL_X_URL,
    identity: true,
  },
  { id: "discord", label: "Discord", url: DISCORD_INVITE_URL, identity: true },
  {
    id: "mastodon",
    label: "Mastodon",
    url:
      process.env.NEXT_PUBLIC_SOCIAL_MASTODON_URL || CONFIG_SOCIAL_MASTODON_URL,
    identity: true,
  },
  {
    id: "bluesky",
    label: "Bluesky",
    url:
      process.env.NEXT_PUBLIC_SOCIAL_BLUESKY_URL || CONFIG_SOCIAL_BLUESKY_URL,
    identity: true,
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    url:
      process.env.NEXT_PUBLIC_SOCIAL_LINKEDIN_URL || CONFIG_SOCIAL_LINKEDIN_URL,
    identity: true,
  },
  {
    id: "reddit",
    label: "Reddit",
    url: process.env.NEXT_PUBLIC_SOCIAL_REDDIT_URL || CONFIG_SOCIAL_REDDIT_URL,
    identity: true,
  },
  {
    id: "rss",
    label: "RSS feed",
    url: process.env.NEXT_PUBLIC_SOCIAL_RSS_URL || CONFIG_SOCIAL_RSS_URL,
    identity: false,
  },
];

/**
 * The platforms this deployment actually has, in render order. Empty on a
 * deployment that configured none, and every consumer renders nothing at all
 * in that case rather than an empty container.
 *
 * "Configured" means an absolute https URL, not merely a non-empty string.
 * These values reach an `href` and can be set by whoever deploys this, so a
 * relative path, an http origin, or a `javascript:` payload all collapse to
 * the same safe outcome as leaving the platform unset: it does not render.
 */
export const SOCIAL_LINKS: SocialLink[] = DECLARED_SOCIAL_LINKS.filter((link) =>
  link.url.startsWith("https://"),
).map((link) => ({ ...link, path: socialPath(link.id) }));

/**
 * Our own short link for a platform, e.g. "/discord".
 *
 * Every rendered social link points here rather than straight at the profile,
 * so the address is ours: it can be printed on a sticker, pasted into a
 * README or read out loud, and the destination can change without chasing
 * every place the old one was written down. middleware.ts turns it back into
 * the real URL.
 */
export function socialPath(id: SocialPlatformId): string {
  return `/${id}`;
}

/**
 * Short path to real URL, for the redirect in middleware.ts. Built from the
 * same filtered list the UI renders, so a platform this deployment has not
 * configured has no short link either and falls through to a 404 rather than
 * redirecting somewhere empty.
 */
export const SOCIAL_REDIRECTS: Readonly<Record<string, string>> = Object.freeze(
  {
    ...Object.fromEntries(SOCIAL_LINKS.map((link) => [link.path, link.url])),
    // The repository is not a social account (it is not in SOCIAL_PLATFORM_IDS
    // and it stays out of sameAs), but it is the link asked for most often after
    // Discord and the reason for a short one is the same: an address of ours
    // that survives the repo being renamed or moved.
    "/github": `https://github.com/${CONFIG_APP_REPO}`,
  },
);

/**
 * The configured profile URLs, deduplicated, for the JSON-LD Organization
 * node's sameAs array. Not simply every configured URL: sameAs asserts
 * identity, so the RSS feed is excluded by its `identity: false`.
 */
export const SOCIAL_PROFILE_URLS: string[] = [
  ...new Set(
    SOCIAL_LINKS.filter((link) => link.identity).map((link) => link.url),
  ),
];

/**
 * Who hosts this deployment, for the footer's "Hosted by" credit, or null
 * when the name is blank or the URL is not absolute https. The URL is checked
 * for the same reason SOCIAL_LINKS checks its own: it reaches an href and is
 * set by whoever deploys this.
 */
export const HOSTING_PROVIDER: { name: string; url: string } | null = (() => {
  const { HOSTING_PROVIDER_NAME: name, HOSTING_PROVIDER_URL: url } =
    OPERATOR_PUBLIC;
  return name && url.startsWith("https://") ? { name, url } : null;
})();

// TURNSTILE / CAPTCHA
//
// Site key, not secret key: NEXT_PUBLIC_ by design, since the widget itself
// renders in the browser. The secret half (TURNSTILE_SECRET_KEY) is read
// only by the verification helper on the server and never appears here.
export const TURNSTILE_ENABLED = !!process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

// VERSION NOTIFICATION COOKIE

export const VERSION_COOKIE_NAME = CONFIG_VERSION_COOKIE_NAME;
export const VERSION_COOKIE_MAX_AGE =
  60 * 60 * 24 * CONFIG_VERSION_COOKIE_MAX_AGE_DAYS;

// AUTH TIMINGS SHOWN IN THE UI
//
// These are the compiled defaults the auth forms quote back to the user
// ("the link expires in N hours", "codes rotate every N seconds"). The
// enforcing checks read the live admin setting; these only render copy.

export const TOTP_CODE_VALIDITY = CONFIG_TOTP_VALIDITY_SECONDS;
export const PASSWORD_MIN_LENGTH = CONFIG_PASSWORD_MIN_LENGTH;
export const PASSWORD_RESET_TOKEN_LIFETIME =
  60 * 60 * CONFIG_PASSWORD_RESET_HOURS;
export const EMAIL_VERIFICATION_TOKEN_LIFETIME =
  60 * 60 * CONFIG_EMAIL_VERIFICATION_HOURS;
export const DEVICE_TRUST_DURATION = 60 * 60 * 24 * CONFIG_DEVICE_TRUST_DAYS;

// NOTIFICATION BELL

export const NOTIFICATION_POLL_INTERVAL_MS =
  CONFIG_NOTIFICATION_POLL_INTERVAL_MS;
export const NOTIFICATION_DEFAULT_DISMISS_MAX_AGE =
  60 * 60 * 24 * CONFIG_NOTIFICATION_DEFAULT_DISMISS_DAYS;

// BROWSER SESSION VIEWER
//
// The TTL ceilings that actually cap a session live in constants.ts next to
// the Browserbase credential check. The two values here are the ones the
// browser needs: how often the network dock polls, and the resolution the
// remote browser was created at, which is what the viewer sizes its embed
// frame from so the live view keeps the remote screen's aspect ratio.
export const BROWSERBASE_LOGS_POLL_INTERVAL_MS =
  CONFIG_BROWSERBASE_LOGS_POLL_INTERVAL_MS;

export const BROWSERBASE_VIEWPORT = {
  WIDTH: CONFIG_BROWSERBASE_VIEWPORT_WIDTH,
  HEIGHT: CONFIG_BROWSERBASE_VIEWPORT_HEIGHT,
} as const;

// SCAN LIMITS SHOWN IN THE UI

export const SCANNING = {
  MAX_URL_LENGTH: CONFIG_MAX_URL_LENGTH,
  MAX_URLS_IN_BULK: CONFIG_MAX_URLS_BULK,
  TIMEOUT_SECONDS: CONFIG_SCAN_TIMEOUT_SECONDS,
  BULK_TIMEOUT_SECONDS: CONFIG_BULK_SCAN_TIMEOUT_SECONDS,
  CRAWL_TIMEOUT_SECONDS: CONFIG_CRAWL_SCAN_TIMEOUT_SECONDS,
  STATUS_POLL_INTERVAL_MS: CONFIG_SCAN_STATUS_POLL_INTERVAL_MS,
  DEFAULT_SEVERITY_THRESHOLD: CONFIG_DEFAULT_SEVERITY_THRESHOLD,
};

export const BULK_SCAN_CLIENT_URL_LIMIT = CONFIG_BULK_SCAN_CLIENT_URL_LIMIT;
export const MAX_AVATAR_UPLOAD_BYTES = CONFIG_MAX_AVATAR_UPLOAD_BYTES;
export const DEMO_SCAN_LIMIT = CONFIG_DEMO_SCAN_LIMIT;

// AUTHENTICATED SCANNING (fully ephemeral: see lib/scanner/auth/types.ts and
// app/api/v4/scan/authenticated/route.ts). The client form reads the same
// caps the server enforces so it can validate before submitting.

export const SCAN_AUTH = {
  ENABLED: CONFIG_SCAN_AUTH_ENABLED,
  MAX_SECRET_LENGTH: CONFIG_SCAN_AUTH_MAX_SECRET_LENGTH,
  MAX_COOKIES: CONFIG_SCAN_AUTH_MAX_COOKIES,
  VERIFY_TIMEOUT_MS: CONFIG_SCAN_AUTH_VERIFY_TIMEOUT_MS,
  MAX_LOGIN_BODY_BYTES: CONFIG_SCAN_AUTH_MAX_LOGIN_BODY_BYTES,
  MAX_COOKIE_AGE_SECONDS: CONFIG_SCAN_AUTH_MAX_COOKIE_AGE_SECONDS,
  BASELINE_DIFF_BYTES: CONFIG_SCAN_AUTH_BASELINE_DIFF_BYTES,
  BROWSER_NAV_TIMEOUT_MS: CONFIG_SCAN_AUTH_BROWSER_NAV_TIMEOUT_MS,
  BROWSER_SETTLE_MS: CONFIG_SCAN_AUTH_BROWSER_SETTLE_MS,
  BROWSER_MAX_WAIT_MS: CONFIG_SCAN_AUTH_BROWSER_MAX_WAIT_MS,
  BROWSER_SESSION_TIMEOUT_SECONDS:
    CONFIG_SCAN_AUTH_BROWSER_SESSION_TIMEOUT_SECONDS,
  BROWSER_MAX_HTML_CHARS: CONFIG_SCAN_AUTH_BROWSER_MAX_HTML_CHARS,
};

// AI CHAT / AI USAGE (values the UI quotes back to the user)

export const AI_CHAT_HISTORY_DAYS = CONFIG_AI_CHAT_HISTORY_DAYS;
export const AI_CHAT_MAX_INPUT_LENGTH = CONFIG_AI_CHAT_MAX_INPUT_LENGTH;
export const AI_USAGE_WINDOW_HOURS = CONFIG_AI_USAGE_WINDOW_HOURS;

// Shipped default only, for the /pricing comparison table's "1 free review /
// Nhr" cell. The enforcement path resolves the live setting
// (getSetting("GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS") in
// lib/billing/github-review-usage.ts); that whole table is documented as
// showing what this deployment ships with, not what an admin has since
// edited, exactly like AI_USAGE_WINDOW_HOURS above.
export const GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS =
  CONFIG_GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS;

// BILLING / PREMIUM
//
// When BILLING_ENABLED is false, all users get unlimited access.
// Self-hosters can disable this to remove all premium restrictions.

export const BILLING_ENABLED = CONFIG_BILLING_ENABLED;
export const BILLING_PLAN_LIMITS = {
  free: CONFIG_BILLING_FREE_LIMIT,
  pro: CONFIG_BILLING_PRO_LIMIT,
  team: CONFIG_BILLING_TEAM_LIMIT,
  business: CONFIG_BILLING_BUSINESS_LIMIT,
};
export const BILLING_HISTORY_RETENTION = {
  free: CONFIG_BILLING_FREE_RETENTION,
  pro: CONFIG_BILLING_PRO_RETENTION,
  team: CONFIG_BILLING_TEAM_RETENTION,
  business: CONFIG_BILLING_BUSINESS_RETENTION,
};

// FEATURE FLAGS

export const FEATURES = {
  DEMO_MODE: CONFIG_FEATURE_DEMO_MODE,
  TEAMS: CONFIG_FEATURE_TEAMS,
  API_KEYS: CONFIG_FEATURE_API_KEYS,
  WEBHOOKS: CONFIG_FEATURE_WEBHOOKS,
  SCHEDULED_SCANS: CONFIG_FEATURE_SCHEDULED_SCANS,
  BULK_SCANS: CONFIG_FEATURE_BULK_SCANS,
  PDF_REPORTS: CONFIG_FEATURE_PDF_REPORTS,
  EMAIL_NOTIFICATIONS: CONFIG_FEATURE_EMAIL_NOTIFICATIONS,
} as const;

// VULNERABILITY SEVERITY ORDER
//
// The single ordering. Everything that sorts, compares or iterates severities
// reads one of these two exports.
//
// SEVERITY_ORDER is worst-first, which is the order a results list, a report
// section and an AI prompt all render in. SEVERITY_PRIORITY is the numeric
// form of the same thing, higher meaning worse, so a worst-first sort is
// always `SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity]` and
// "at least this bad" is always `>=`.
//
// This used to be nine private tables under three mutually incompatible
// numeric conventions: critical counted down from 5 in two of them, up from 0
// in four, and up from 0 with info at the bottom in three, with two of the
// nine sharing the identifier SEVERITY_RANK. A comparator copied from one
// file into another silently inverted, and nothing typechecked differently.
// ref: AUDIT-013#dup-02
export const SEVERITY_ORDER = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
] as const;

/** The severity names, in the order above. Structurally the same union as
 *  `Severity` in lib/scanner/types.ts, declared here so this module (which
 *  every `"use client"` file may import) stays free of scanner imports. */
export type SeverityName = (typeof SEVERITY_ORDER)[number];

/**
 * How a severity is written for a reader.
 *
 * There were two exhaustive tables for this and they disagreed on one rung:
 * the scan pages rendered "Info" and the public SEO pages rendered
 * "Informational", for the same finding at the same severity. Four rungs
 * agreeing and one not is the worst version of this, because it reads as a
 * deliberate distinction rather than as drift.
 *
 * "Info" is the survivor: it is what the product says everywhere a user
 * actually triages, and the SEO pages were the outlier.
 */
export const SEVERITY_LABELS: Record<SeverityName, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

export const SEVERITY_PRIORITY: Record<SeverityName, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

// TEAM ROLES
//
// Client-side too: the members list, the invite form and the scan actions
// menu all gate controls on hasTeamPermission, and they must agree with the
// server checks in app/api/internal/teams/**, which is why there is one table.
//
// MANAGER and OPERATOR are the two other real combinations of the 4
// underlying capabilities (manage_team/manage_members/manage_scans, all on
// top of view_reports, which every role gets) besides the pre-existing
// ADMIN (members+scans) and MEMBER (scans only): a people/settings admin
// who isn't a scan operator, and a scan operator who can also adjust team
// settings but doesn't handle onboarding/offboarding. delete_team is its
// own permission, owner-only -- deleting a team is a strictly bigger blast
// radius than renaming it, so it doesn't just ride along with manage_team.
export const TEAM_ROLES = {
  OWNER: "owner",
  ADMIN: "admin",
  MANAGER: "manager",
  OPERATOR: "operator",
  MEMBER: "member",
  VIEWER: "viewer",
};

export const TEAM_ROLE_PERMISSIONS = {
  [TEAM_ROLES.OWNER]: [
    "manage_team",
    "delete_team",
    "manage_members",
    "manage_scans",
    "view_reports",
  ],
  [TEAM_ROLES.ADMIN]: [
    "manage_team",
    "manage_members",
    "manage_scans",
    "view_reports",
  ],
  [TEAM_ROLES.MANAGER]: ["manage_team", "manage_members", "view_reports"],
  [TEAM_ROLES.OPERATOR]: ["manage_team", "manage_scans", "view_reports"],
  [TEAM_ROLES.MEMBER]: ["manage_scans", "view_reports"],
  [TEAM_ROLES.VIEWER]: ["view_reports"],
};

// Grammatically correct "as a/an X" phrasing per role -- a plain
// TEAM_ROLES.MANAGER -> "as an manager" string-concat would read wrong,
// since the right article depends on the role name's own first sound.
// Excludes OWNER: never assigned through an invite (see
// app/api/internal/teams/members/route.ts's INVITABLE_TEAM_ROLES), so no
// invite-notification copy ever needs to say "as the owner".
export const TEAM_ROLE_INVITE_LABELS: Record<string, string> = {
  [TEAM_ROLES.ADMIN]: "an admin",
  [TEAM_ROLES.MANAGER]: "a manager",
  [TEAM_ROLES.OPERATOR]: "an operator",
  [TEAM_ROLES.MEMBER]: "a member",
  [TEAM_ROLES.VIEWER]: "a viewer",
};

/**
 * Whether a team role grants a given team permission. Pure and client-safe
 * (no DB import) so both server routes (app/api/internal/teams/route.ts,
 * teams/members/route.ts, lib/auth/team-resource-access.ts) and client
 * components (components/teams/team-members-list.tsx) can share one
 * implementation instead of drifting copies.
 */
export function hasTeamPermission(
  role: string | undefined,
  permission: string,
): boolean {
  if (!role) return false;
  const perms =
    TEAM_ROLE_PERMISSIONS[role as keyof typeof TEAM_ROLE_PERMISSIONS];
  return Array.isArray(perms) && perms.includes(permission);
}

/**
 * Role ceiling: a caller may only grant, or act on, a team role whose
 * permission set is a SUBSET of the caller's own. The team roles are a partial
 * order, not a strict ladder (manager has manage_members but not manage_scans;
 * operator is the reverse), so a plain numeric rank can't express it -- subset
 * is the correct relation. Without this, a manager (manage_members, NOT
 * manage_scans) could promote a member to admin and thereby hand out
 * manage_scans, a capability the manager itself lacks (escalation by proxy), or
 * demote/remove an admin that outranks them. Owner holds every permission, so
 * owner can assign or act on any role; nobody can act on a role that holds a
 * permission they don't (returns false for an unknown role on either side).
 */
export function canAssignTeamRole(
  callerRole: string | undefined,
  otherRole: string | undefined,
): boolean {
  if (!callerRole || !otherRole) return false;
  const callerPerms =
    TEAM_ROLE_PERMISSIONS[callerRole as keyof typeof TEAM_ROLE_PERMISSIONS];
  const otherPerms =
    TEAM_ROLE_PERMISSIONS[otherRole as keyof typeof TEAM_ROLE_PERMISSIONS];
  if (!Array.isArray(callerPerms) || !Array.isArray(otherPerms)) return false;
  return otherPerms.every((p) => callerPerms.includes(p));
}

/** Holds the plan-changes date whose notice this browser dismissed. */
export const PLAN_CHANGE_DISMISSED_COOKIE = "vr_plan_change_dismissed";
