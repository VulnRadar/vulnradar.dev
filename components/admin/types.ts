// Admin panel type definitions

import type {
  AuditActorKind,
  AuditSeverity,
  AuditSubsystem,
} from "@/lib/audit/events";
import type { ActivationFunnel } from "@/lib/admin/activation-funnel";

export type { AuditStats } from "@/lib/admin/audit-query";

export interface AdminStats {
  total_users: number;
  total_scans: number;
  active_api_keys: number;
  active_schedules: number;
  active_webhooks: number;
  users_with_2fa: number;
  scans_24h: number;
  new_users_7d: number;
  disabled_users: number;
  shared_scans: number;
  /** Accounts that only ever signed in with Google (removed in 4.0) and have
   *  not set a password yet. Falls as they do. */
  google_only_users: number;
  /** Whether the last 30 days of signups came back. */
  activation: ActivationFunnel;
}

export interface AdminUser {
  id: number;
  email: string;
  name: string | null;
  role: string | null;
  avatar_url: string | null;
  totp_enabled: boolean;
  tos_accepted_at: string | null;
  created_at: string;
  disabled_at: string | null;
  email_verified_at: string | null;
  scan_count: number;
  api_key_count: number;
  plan: string;
  subscription_status: string | null;
  billing_interval?: string | null;
  /** When the paid period renews, or ends for a subscription that is leaving. */
  current_period_end?: string | null;
  cancel_at_period_end?: boolean | null;
  gifted_plan?: string | null;
  gift_end_date?: string | null;
  ai_chat_banned?: boolean;
  /** Signed in only with Google before 4.0 removed it, and has not set a
   *  password since. */
  google_removed_pending?: boolean;
  github_id: string | null;
  github_email: string | null;
  github_name: string | null;
  // The GitHub @handle (login) for a GitHub SIGN-IN. Null for rows created
  // before this column existed (they get it on next sign-in) and for accounts
  // with no GitHub sign-in. Distinct from a repo connection's github_username.
  github_login: string | null;
  // Discord SIGN-IN identity (users.discord_id), set when an account is
  // created or linked via "Sign in with Discord". Distinct from the richer
  // discord_connections row (server join + bot tokens) surfaced separately as
  // detail.discordConnection: signing up with Discord populates these columns
  // but does NOT create a discord_connections row, so the admin panel must
  // read these to reflect the sign-in link the same way it does github_id,
  // or a Discord-signup account looks unlinked.
  discord_id: string | null;
  discord_username: string | null;
  discord_email: string | null;
}

export interface BadgeDef {
  id: number;
  name: string;
  display_name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  priority: number;
  is_limited: boolean;
}

export interface UserBadge extends BadgeDef {
  awarded_at: string;
}

export interface AdminNote {
  id: number;
  note: string;
  created_at: string;
  /** Null once the author's account is deleted; the note is kept. Its
   *  admin_email is then "" and admin_name "Former staff member". */
  admin_id: number | null;
  admin_email: string;
  admin_name: string | null;
  admin_avatar_url: string | null;
}

/** One allowance: what has been spent and the cap, `null` when uncapped. */
export interface UsageFigure {
  used: number;
  limit: number | null;
}

/** What an account has spent against each allowance right now. */
export interface UserUsage {
  /** Scans started today (UTC) against the daily cap. */
  scans: UsageFigure;
  /** AI tokens in the current fixed window. A user with their own AI key is
   *  never capped, whatever `limit` says. */
  ai: UsageFigure & { windowEndsAt: string; usingOwnKey: boolean };
  /** GitHub repo review tokens, on the same window as AI. */
  githubReview: UsageFigure & { windowEndsAt: string };
}

export interface UserDetail {
  user: AdminUser & {
    stripe_customer_id?: string | null;
    session_count: number;
    has_backup_codes: boolean;
    /** Public /host pages built from this user's scans, so the delete-all
     *  confirmation can say it takes them down too. Null for a role that
     *  cannot see the user's scans. */
    public_host_report_count: number | null;
  };
  recentScans: {
    id: number;
    /** What the inspector URL takes; null only on a row from before the
     *  opaque ids existed, which the numeric id still opens. */
    public_id: string | null;
    url: string;
    /** Without this a failed, cancelled or still-pending scan rendered as
     *  "0 findings", exactly like a clean one. */
    status: string;
    failure_kind: string | null;
    findings_count: number;
    source: string;
    scanned_at: string;
  }[];
  apiKeys: {
    id: number;
    key_prefix: string;
    name: string;
    daily_limit: number;
    created_at: string;
    last_used_at: string | null;
    revoked_at: string | null;
  }[];
  webhooks: {
    id: number;
    name: string;
    /**
     * The host only, never the path.
     *
     * For a Slack or Discord hook the path segments ARE the credential: a
     * URL like https://hooks.slack.com/services/T.../B.../... lets whoever
     * holds it post into that customer's channel. The panel needs to say
     * which service a hook points at, which the host answers, and has no
     * reason to hold the secret that would let staff use it.
     */
    url_host: string;
    type: string;
    active: boolean;
  }[];
  schedules: {
    id: number;
    url: string;
    frequency: string;
    active: boolean;
    last_run_at: string | null;
    next_run_at: string | null;
  }[];
  activeSessions: {
    id: string;
    created_at: string;
    expires_at: string;
    ip_address: string | null;
    user_agent: string | null;
  }[];
  badges: UserBadge[];
  notes: AdminNote[];
  /** Discord is the only OAuth-style connection stored server-side
   *  (discord_connections table); null when the user never linked one. */
  discordConnection: {
    discord_id: string;
    discord_username: string;
    discord_discriminator: string | null;
    discord_avatar: string | null;
    guild_joined: boolean;
    connected_at: string;
  } | null;
  /** Separate from user.github_id (sign-in linking): this is the
   *  distinct repo-read-access connection (code scanning), stored in
   *  github_connections with its own OAuth scopes/token. */
  githubRepoConnection: {
    github_username: string;
    scopes: string;
    connected_at: string;
  } | null;
  /** Spent against each allowance, so a reset is not done blind. Null when
   *  the figures could not be read: the rest of the record still renders. */
  usage: UserUsage | null;
  /** Purchased balances (users.ai_credit_balance/github_credit_balance/
   *  browserbase_credit_seconds_balance) -- null when the caller's role
   *  lacks GRANT_CREDITS, the same permission the "Grant Credits" action
   *  itself requires (see app/api/v3/admin/route.ts's canSeeCredits). */
  credits: {
    aiCreditBalance: number;
    githubCreditBalance: number;
    browserbaseCreditSecondsBalance: number;
  } | null;
  /** The billing card. Null when the caller's role lacks VIEW_BILLING_OVERVIEW. */
  billing: UserBilling | null;
  /** Owned teams with other members, which refuse the account's deletion.
   *  Null for a role without VIEW_ALL_TEAMS: team names are other tenants'. */
  blockingTeams?: { id: number; name: string; memberCount: number }[] | null;
}

/** One account's money facts, from users and the billing ledger. */
export interface UserBilling {
  stripeMode: "live" | "test" | "unknown";
  /** What Stripe bills per interval, before tax. Null until a webhook stamps it. */
  amountCents: number | null;
  /** The failed renewal a past-due account is in. Null when not past due or
   *  when the ledger holds no failure for it. */
  dunning: {
    attemptCount: number | null;
    nextAttemptAt: string | null;
    amountDueCents: number | null;
    currency: string | null;
    stripeInvoiceId: string | null;
    lastFailedAt: string | null;
  } | null;
  /** The last five paid invoices, newest first. */
  payments: {
    at: string;
    amountCents: number | null;
    currency: string | null;
    plan: string | null;
    stripeInvoiceId: string | null;
  }[];
  trial: UserTrial;
}

/** The free trial on the billing card (lib/admin/user-detail.ts). */
export interface UserTrial {
  /** Their latest trial, or null when they never started one. */
  last: {
    state: string;
    plan: string;
    trialEnd: string | null;
    convertedAt: string | null;
    canceledAt: string | null;
  } | null;
  /** The one extra trial staff allowed, and whether it was taken. */
  extra: { reason: string | null; used: boolean } | null;
  /** Had a trial and no extra yet. */
  canGrantExtra: boolean;
}

/** A finding as the scan inspector lists it: enough to tell what the scan
 *  reported, not the owner's full remediation view. */
export interface AdminScanFinding {
  id: string;
  title: string;
  severity: string;
  category: string;
  confidence: number | null;
  cwe: string | null;
  /** Cut to a few hundred characters; evidence can be a response body. */
  evidence: string | null;
}

/** GET /api/v3/admin/scans/[id], the staff view of one scan. */
export interface AdminScanDetail {
  id: number;
  publicId: string | null;
  url: string;
  status: string;
  /** Why a failed scan failed, from scan_history.failure_kind. */
  failureKind: string | null;
  /** The raw stored error. The owner sees a sanitised sentence; staff see this. */
  errorMessage: string | null;
  source: string;
  scanType: string;
  startedAt: string | null;
  scannedAt: string | null;
  durationMs: number;
  /** Only for a scan that has not reached a terminal state. */
  progress: {
    currentCategory: string | null;
    completed: number;
    total: number;
  } | null;
  findingsCount: number;
  summary: Record<string, number> | null;
  authenticated: boolean;
  isPublic: boolean | null;
  /** checksRun, incomplete, engine confidence, crawl and the rest. */
  resultMeta: Record<string, unknown> | null;
  findings: AdminScanFinding[];
  findingsTruncated: boolean;
  /** Email and name are null for a role without VIEW_USERS (ops). */
  user: { id: number; email: string | null; name: string | null };
}

export interface AuditEntry {
  id: number;
  action: string;
  details: string | null;
  created_at: string;
  ip_address: string | null;
  /**
   * Null for a row no staff member wrote (a system event) and for a row whose
   * staff account was deleted afterwards. Never dereference admin_email
   * without a check: use auditActorName and ActorCell.
   */
  admin_id: number | null;
  admin_email: string | null;
  admin_name: string | null;
  admin_avatar_url: string | null;
  /** Absent on a response from before the audit read API; read it as "staff". */
  actor_kind?: AuditActorKind;
  /** The masked email snapshot of a deleted account, or the name of an integration. */
  actor_label?: string | null;
  target_user_id: number | null;
  target_email: string | null;
  target_name: string | null;
  target_avatar_url: string | null;
  /** The area the event belongs to; staff rows carry their category. */
  subsystem?: AuditSubsystem;
  severity?: AuditSeverity;
  /** What target_ref names when the target is not a user (a schedule, a domain). */
  target_type?: string | null;
  target_ref?: string | null;
  request_id?: string | null;
  /** The structured facts the event declared, already redacted by the writer. */
  metadata?: Record<string, unknown> | null;
}

export interface ActiveAdmin {
  id: number;
  email: string;
  name: string | null;
  role: string;
  avatar_url: string | null;
  created_at: string;
  totp_enabled: boolean;
  last_session_created: string | null;
  active_sessions: number;
  last_admin_action: string | null;
  last_action_type: string | null;
  last_ip: string | null;
  total_actions: number;
  actions_24h: number;
  // Activity tracking fields
  last_heartbeat?: string | null;
  is_active?: boolean;
  current_section?: string;
  seconds_since_heartbeat?: number;
  recent_actions?: number;
}

export interface Team {
  id: number;
  name: string;
  slug: string;
  created_at: string;
  owner_id: number;
  owner_email: string;
  owner_name: string | null;
  owner_avatar_url: string | null;
  member_count: number;
}

export interface TeamMember {
  user_id: number;
  role: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
}

export interface TeamDetail {
  /**
   * The whole team row, not a subset. GET /api/v3/admin/teams/[id] selects
   * id, name, slug, created_at, owner_id, owner_email, owner_name and
   * owner_avatar_url, which is exactly `Team`. This used to declare a
   * four-field shape (id, name, owner_email, owner_name) that no caller and
   * no route ever agreed with, which is the drift AdminTeamDetailResponse
   * exists to catch.
   */
  team: Team;
  members: TeamMember[];
}

export interface ToastState {
  message: string;
  type: "success" | "error";
}
