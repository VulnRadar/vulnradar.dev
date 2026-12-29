import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import {
  requireStaff,
  logAction,
  checkStaff2FALockout,
} from "@/lib/auth/authorization";
import { Validate, withErrorHandling } from "@/lib/api/api-utils";
import {
  canEditAdminNote,
  hasGodMode,
  hasStaffPermission,
  STAFF_PERMISSIONS,
  canPerformAction as hasActionPermission,
} from "@/lib/auth/permissions-client";
import { hashPassword } from "@/lib/auth/auth";
import { issueResetLinkToken } from "@/lib/auth/password-reset-token";
import { replaceAccountEmail } from "@/lib/admin/account-email";
import { readActivationFunnel } from "@/lib/admin/activation-funnel";
import { reauthRefusal, verifyReauthPassword } from "@/lib/auth/reauth";
import {
  secondFactorRefusal,
  verifyStaffSecondFactor,
} from "@/lib/auth/staff-step-up";
import {
  analyzePassword,
  isCommonPassword,
} from "@/lib/auth/password-strength";
import { startImpersonation } from "@/lib/auth/impersonation";
import { revokeStoredGithubToken } from "@/lib/github/github-connections";
import { revokeStoredDiscordTokens } from "@/lib/discord/revoke";
import { offersDiscordRole } from "@/lib/discord/roles";
import {
  checkRateLimit,
  RATE_LIMITS,
  resetRateLimit,
} from "@/lib/rate-limiting/rate-limit";
import { loginLockKey } from "@/lib/auth/login-lock";
import { refundRateLimitAttempt } from "@/lib/rate-limiting/refund-attempt";
import {
  syncPlanForRoleChange,
  syncPreStaffPlanForManualPlanChange,
} from "@/lib/billing/staff-plan";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import {
  findBlockingTeams,
  TeamOwnershipBlockedError,
  teamOwnershipResponse,
} from "@/lib/auth/team-ownership-guard";
import { cancelSubscriptionsBeforeDeletion } from "@/lib/billing/cancel-before-deletion";
import { sendEmailVerification } from "@/lib/auth/email-verification";
import type { Locale } from "@/lib/i18n/config";
import { normalizeLocale } from "@/lib/i18n/recipient-locale";
import { resolveCurrentWindow } from "@/lib/billing/ai-usage";
import { PLANS, getPaidPlans, getPlanById } from "@/lib/billing/catalog";
import {
  validateGrantCreditsInput,
  validateAdjustCreditsInput,
  applyCreditGrant,
  applyCreditAdjustment,
  formatGrantAmount,
  formatCreditBalance,
  ADMIN_CREDIT_TYPES,
} from "@/lib/billing/admin-credit-grant";

import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import { parsePagination } from "@/lib/api/pagination";
import { getSetting } from "@/lib/config/runtime-config";
import {
  ERROR_MESSAGES,
  STAFF_ROLES,
  STAFF_ROLE_HIERARCHY,
  STAFF_ROLE_LABELS,
} from "@/lib/config/constants";
import { secretLinkAppUrl } from "@/lib/config/server-app-url";
import {
  sendEmail,
  adminNotificationEmail,
  adminAccountChangeEmail,
  adminAccountNoticeEmail,
  passwordResetEmail,
  passwordChangedEmail,
  twoFactorRecoveryCodeEmail,
} from "@/lib/email/email";
import { deleteAvatarFilesIfLocal } from "@/lib/uploads/avatar-storage";
import { isPasswordGatedAction } from "@/lib/admin/password-gate";
import { clearUserRateLimitBuckets } from "@/lib/rate-limiting/clear-user-buckets";
import { staffRolesByRank } from "@/lib/admin/staff-roles";
import { listAuditLog } from "@/lib/audit/query";
import {
  fetchUsersPage,
  parseUserFilters,
  userOrderBy,
} from "@/lib/admin/users-query";
import { purgeUserScans } from "@/lib/admin/purge-user-scans";
import { getUserUsage } from "@/lib/admin/user-usage";
import { fetchUserDetailBundle } from "@/lib/admin/user-detail";
import {
  LIVE_SUBSCRIPTION_PLAN_ERROR,
  writeAdminPlan,
} from "@/lib/admin/plan-edit";
import { hasRecentUserDetailView } from "@/lib/admin/user-detail-view";
import {
  suspendAccountSchedules,
  resumeAccountSchedules,
} from "@/lib/admin/account-schedules";
import { logError } from "@/lib/logging/log";
import { pluralize } from "@/lib/ui/plural";
import {
  noticeAccountChange,
  type AccountChange,
  type AccountChangeValues,
} from "@/lib/admin/account-change-notice";
import { createFormatters } from "@/lib/i18n/format";

// Helper to send email only if user notification is enabled
async function sendNotificationIfEnabled(
  shouldSend: boolean | undefined,
  to: string,
  emailPayload: {
    subject: string;
    text: string;
    html: string;
    locale: Locale;
  },
  unsubscribeToken?: string,
) {
  if (shouldSend !== false) {
    // default to true if not specified
    sendEmail({ to, ...emailPayload, unsubscribeToken }).catch(console.error);
  }
}

// One staff change mailed as a sentence in the reader's language, the same one
// its bell notice shows (lib/admin/account-change-notice.ts). Never names the
// staff member.
async function mailAccountNotice(
  shouldSend: boolean | undefined,
  to: string,
  locale: Locale,
  userName: string,
  change: AccountChange,
  values?: AccountChangeValues,
) {
  await sendNotificationIfEnabled(
    shouldSend,
    to,
    await adminAccountNoticeEmail(locale, {
      userName,
      change,
      values,
      timestamp: new Date(),
    }),
  );
}

// Helper to get user name for emails
async function getUserName(userId: number): Promise<string> {
  const result = await pool.query(
    "SELECT name, email FROM users WHERE id = $1",
    [userId],
  );
  return result.rows[0]?.name || result.rows[0]?.email || "User";
}

// GET: Admin dashboard stats + user list + audit log
//
// Wrapped in withErrorHandling, like the staff-invites route beside it: an
// uncaught throw here used to leave a system_error_logs row with no request id
// and no route, and answer with Next's bare 500 instead of the JSON envelope
// the panel reads.
export const GET = withErrorHandling(async (request: NextRequest) => {
  const session = await requireStaff();
  if (!session) {
    if (await checkStaff2FALockout()) {
      return NextResponse.json(
        {
          error:
            "Two-factor authentication is required for admin panel access.",
          code: "2fa_required",
        },
        { status: 403 },
      );
    }
    return NextResponse.json(
      { error: ERROR_MESSAGES.FORBIDDEN },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(request.url);
  // The seventh copy of the pagination parser, and the one that looked safe.
  //
  // It has an isNaN guard, which is why it was passed over when the other six
  // were consolidated: `?page=abc` really does get a 400 here. What the guard
  // does not catch is a number that is finite and absurd. Number("1e21") is
  // 1e21, not NaN, so it clears isNaN, survives Math.max, and multiplies into
  // an offset past the range Postgres accepts for a bigint - a 500 from a
  // query string, on the admin user list and the audit log.
  //
  // parsePagination caps the page for exactly this, so the guard below is no
  // longer reachable and is gone with it. `?page=abc` now lands on page 1
  // rather than returning 400, which is what the other six already do.
  const { page, limit, offset } = parsePagination(searchParams, {
    defaultLimit: 10,
    maxLimit: 100,
  });
  const section = searchParams.get("section");

  // Fetch user detail
  if (section === "user-detail") {
    // auth: this branch used to gate on requireStaff() alone, which passes for
    // every specialist role (ops/billing/security_analyst/content_manager all
    // sit at hierarchy 20). It returns email, billing identifiers, linked
    // social accounts, API-key prefixes and every live session's IP and user
    // agent, so an ops account -- deliberately scoped away from user data,
    // holding neither VIEW_USERS nor VIEW_USER_SESSIONS -- could read the
    // whole user base's PII from one URL regardless of what the UI rendered.
    // Gated the same way the audit and active-admins sections below already
    // are, and the session list is now a second, narrower grant.
    if (!hasStaffPermission(session.role, STAFF_PERMISSIONS.VIEW_USERS)) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.FORBIDDEN },
        { status: 403 },
      );
    }
    const canSeeSessions = hasStaffPermission(
      session.role,
      STAFF_PERMISSIONS.VIEW_USER_SESSIONS,
    );
    // Two more narrow grants alongside canSeeSessions, for the same reason:
    // VIEW_ALL_SCANS and VIEW_USER_API_KEYS existed but gated nothing, so the
    // panel's Recent Scans and API Keys cards rendered for every role that
    // holds VIEW_USERS. Scan rows are the target's browsing history (the URLs
    // they scanned), and key rows name and prefix live credentials, so both
    // are narrower than "may look at accounts": billing and content_manager
    // hold VIEW_USERS but neither of these, and VIEW_USER_API_KEYS pairs with
    // REVOKE_USER_API_KEYS, which is admin-only.
    const canSeeScans = hasStaffPermission(
      session.role,
      STAFF_PERMISSIONS.VIEW_ALL_SCANS,
    );
    const canSeeApiKeys = hasStaffPermission(
      session.role,
      STAFF_PERMISSIONS.VIEW_USER_API_KEYS,
    );
    // The same reasoning as the three above, applied to the two reads that
    // were left on the bare VIEW_USERS check when those were narrowed. For a
    // Slack or Discord webhook the URL IS the credential: anyone holding
    // https://hooks.slack.com/services/T.../B.../... can post into that
    // customer's channel. So every staff tier down to support, which holds no
    // mutation permission at all, could read the whole customer base's
    // incoming-webhook secrets by walking userId. Scheduled-scan URLs are the
    // same class of data VIEW_ALL_SCANS exists to protect, and billing and
    // content_manager hold VIEW_USERS without it.
    const canSeeWebhooks = hasStaffPermission(
      session.role,
      STAFF_PERMISSIONS.DELETE_USER_WEBHOOKS,
    );
    // Purchased credit balances (AI/GitHub review tokens, browser session
    // seconds) ride on GRANT_CREDITS -- the same permission the
    // "grant_credits" PATCH action requires below -- so a role that cannot
    // spend these dollars cannot see the balance either.
    const canSeeCredits = hasStaffPermission(
      session.role,
      STAFF_PERMISSIONS.GRANT_CREDITS,
    );
    const userId = searchParams.get("userId");
    if (!userId)
      return NextResponse.json({ error: "userId required" }, { status: 400 });
    const detailUserId = Number(userId);
    if (!Number.isInteger(detailUserId) || detailUserId < 1) {
      return NextResponse.json({ error: "Invalid userId" }, { status: 400 });
    }

    // One statement for the whole record, plus the usage read: two pool
    // connections where this used to be eleven in a single Promise.all. The
    // permission flags above decide which sub-selects exist in the statement
    // at all (lib/admin/user-detail.ts), so a role without a grant never has
    // that data read, let alone returned.
    const [bundle, usage] = await Promise.all([
      fetchUserDetailBundle(detailUserId, {
        scans: canSeeScans,
        apiKeys: canSeeApiKeys,
        webhooks: canSeeWebhooks,
        sessions: canSeeSessions,
        credits: canSeeCredits,
        // A user's payments and dunning state are the per-account half of the
        // Revenue page, so they ride on the same grant. Support keeps the plan
        // and status on the record without the amounts.
        billing: hasStaffPermission(
          session.role,
          STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW,
        ),
      }),
      // Best-effort: the figures beside the reset cards are a convenience, and
      // an unreadable count must not turn the whole account record into an
      // error page.
      getUserUsage(detailUserId).catch((err) => {
        logError("admin", "Could not read a user's usage", err, {
          userId: detailUserId,
        });
        return null;
      }),
    ]);

    if (!bundle)
      return NextResponse.json({ error: "User not found" }, { status: 404 });

    // audit: reads used to leave no trail at all, so a compromised or
    // insider staff account could page through every account's PII, sessions
    // and billing identifiers with nothing to reconstruct afterwards
    // (AUDIT-004/AUDIT-005 #audit-01). Only this branch is logged, not the
    // paged user list: opening one account's full record is the read that
    // matters, and logging the list would write a row per keystroke of the
    // search box. The details string names the target id only -- logAction
    // redacts embedded emails, and the target_user_id column already joins
    // back to the account.
    //
    // The panel reloads the record after each of its own saves and marks
    // those requests refresh=1, so one look at an account is one row rather
    // than one per field saved. The flag only counts when this staff
    // member's view of this account is already on record (see
    // lib/admin/user-detail-view.ts): it is client input, and on its own it
    // would let a first read go unlogged. A lookup that fails counts as
    // "not on record", so an error can only add a row, never drop one.
    const alreadyRecorded =
      searchParams.get("refresh") === "1" &&
      (await hasRecentUserDetailView(session.userId, detailUserId).catch(
        () => false,
      ));
    try {
      if (!alreadyRecorded) {
        await logAction(
          session.userId,
          detailUserId,
          "view_user_detail",
          `Viewed the full account record for user #${detailUserId}`,
          await getClientIp(),
        );
      }
    } catch (err) {
      // A failed audit write must never turn a read into an error page.
      logError("admin", "Could not record a user-detail read", err, {
        userId: detailUserId,
        adminId: session.userId,
      });
    }

    return NextResponse.json({
      user: bundle.user,
      recentScans: bundle.recentScans,
      apiKeys: bundle.apiKeys,
      webhooks: bundle.webhooks,
      schedules: bundle.schedules,
      activeSessions: bundle.activeSessions,
      badges: bundle.badges,
      notes: bundle.notes,
      discordConnection: bundle.discordConnection,
      githubRepoConnection: bundle.githubRepoConnection,
      usage,
      credits: bundle.credits,
      billing: bundle.billing,
      // The teams that would refuse this account's deletion. Team names are
      // the cross-tenant read the Teams tab gates on VIEW_ALL_TEAMS, so null
      // for a role without it.
      blockingTeams: hasStaffPermission(
        session.role,
        STAFF_PERMISSIONS.VIEW_ALL_TEAMS,
      )
        ? await findBlockingTeams(pool, detailUserId)
        : null,
    });
  }

  // Fetch audit log
  if (section === "audit") {
    // auth: gate audit-log reads to whoever holds VIEW_AUDIT_LOG
    // (AUDIT-007#audit-01). Support staff are read-only and don't have
    // this permission; the audit trail contains admin IPs and action
    // details that exceed the support tier's need-to-know. A permission
    // rather than a hierarchy floor, because security_analyst holds
    // VIEW_AUDIT_LOG while sitting below moderator in the hierarchy. Export
    // is a separate, narrower grant (EXPORT_AUDIT_LOG) checked by its own
    // route, so being able to read the log does not imply being able to
    // take all of it away.
    if (!hasStaffPermission(session.role, STAFF_PERMISSIONS.VIEW_AUDIT_LOG)) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.FORBIDDEN },
        { status: 403 },
      );
    }
    // An alias of GET .../admin/audit-log for one release: the same function
    // answers both, so the panel can move to the new path without the two
    // drifting in between.
    const result = await listAuditLog(searchParams);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json(result.body);
  }

  // All badges list
  if (section === "badges") {
    // Gate on VIEW_BADGES, the same permission the award/revoke buttons are
    // gated on client-side. The panel's fetchAllBadges() checks res.ok and
    // ignores a rejection, so a role without the grant simply gets no badge
    // catalogue rather than an error.
    if (!hasStaffPermission(session.role, STAFF_PERMISSIONS.VIEW_BADGES)) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.FORBIDDEN },
        { status: 403 },
      );
    }
    const badgesRes = await pool.query(
      "SELECT * FROM badges ORDER BY priority DESC, name ASC",
    );
    return NextResponse.json({ badges: badgesRes.rows });
  }

  // Active admins
  if (section === "active-admins") {
    // Gate on VIEW_AUDIT_LOG like the audit section above: this returns each
    // staff member's last IP, session counts, and recent action history --
    // the same admin-IP data the audit section is restricted for, and beyond
    // the support tier's need-to-know.
    if (!hasStaffPermission(session.role, STAFF_PERMISSIONS.VIEW_AUDIT_LOG)) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.FORBIDDEN },
        { status: 403 },
      );
    }
    // The role list is bound, not written out: this used to name four roles
    // in the SQL, so an invited billing, security_analyst, content_manager or
    // ops account never appeared on the one page built to review staff. The
    // array is also the sort key, so the directory reads highest rank first.
    // The audit subqueries count staff rows only: a staff account also acts
    // as a user (its own team, its own keys), and those rows are not staff
    // activity.
    const staffRoles = staffRolesByRank();
    const adminsRes = await pool.query(
      `
      SELECT u.id, u.email, u.name, u.role, u.avatar_url, u.created_at, u.totp_enabled,
        (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) as last_session_created,
        (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > NOW())::int as active_sessions,
        (SELECT MAX(al.created_at) FROM admin_audit_log al WHERE al.admin_id = u.id AND al.actor_kind = 'staff') as last_admin_action,
        (SELECT al.action FROM admin_audit_log al WHERE al.admin_id = u.id AND al.actor_kind = 'staff' ORDER BY al.created_at DESC LIMIT 1) as last_action_type,
        (SELECT s.ip_address FROM sessions s WHERE s.user_id = u.id ORDER BY s.created_at DESC LIMIT 1) as last_ip,
        (SELECT COUNT(*) FROM admin_audit_log al WHERE al.admin_id = u.id AND al.actor_kind = 'staff')::int as total_actions,
        (SELECT COUNT(*) FROM admin_audit_log al WHERE al.admin_id = u.id AND al.actor_kind = 'staff' AND al.created_at > NOW() - INTERVAL '24 hours')::int as actions_24h,
        -- Activity tracking fields
        sa.last_heartbeat,
        sa.current_section,
        CASE WHEN sa.last_heartbeat IS NOT NULL THEN EXTRACT(EPOCH FROM (NOW() - sa.last_heartbeat))::int ELSE NULL END as seconds_since_heartbeat,
        CASE WHEN sa.last_heartbeat IS NOT NULL AND EXTRACT(EPOCH FROM (NOW() - sa.last_heartbeat)) < 120 THEN true ELSE false END as is_active,
        (SELECT COUNT(*) FROM admin_audit_log al WHERE al.admin_id = u.id AND al.actor_kind = 'staff' AND al.created_at > NOW() - INTERVAL '5 minutes')::int as recent_actions
      FROM users u
      LEFT JOIN staff_activity sa ON sa.user_id = u.id
      WHERE u.role = ANY($1::text[])
      ORDER BY
        array_position($1::text[], u.role::text),
        last_admin_action DESC NULLS LAST
    `,
      [staffRoles],
    );
    return NextResponse.json({ admins: adminsRes.rows });
  }

  // The aggregate counters. A request of their own: they used to ride on every
  // list request, so each pause in the search box, each page change and each
  // sort toggle recomputed ten COUNT subqueries (three of them over
  // scan_history) that the caller then threw away. The panel fetches this once
  // on mount and again after a mutation, and nothing else.
  //
  // auth: the counters do not ride on VIEW_USERS, and the client treats a 403
  // from the panel's first request as "you have no admin access at all", so a
  // role without VIEW_USERS (ops) must be able to read this. They are
  // aggregates and name no account.
  //
  // activation is the second statement: whether the last 30 days of signups
  // came back, counted from stored rows (lib/admin/activation-funnel.ts).
  if (section === "stats") {
    const [statsResult, activation] = await Promise.all([
      pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM users) as total_users,
        (SELECT COUNT(*)::int FROM scan_history) as total_scans,
        (SELECT COUNT(*)::int FROM api_keys WHERE revoked_at IS NULL) as active_api_keys,
        (SELECT COUNT(*)::int FROM scheduled_scans WHERE active = true) as active_schedules,
        (SELECT COUNT(*)::int FROM webhooks WHERE active = true) as active_webhooks,
        (SELECT COUNT(*)::int FROM users WHERE totp_enabled = true) as users_with_2fa,
        (SELECT COUNT(*)::int FROM scan_history WHERE scanned_at > NOW() - INTERVAL '24 hours') as scans_24h,
        (SELECT COUNT(*)::int FROM users WHERE created_at > NOW() - INTERVAL '7 days') as new_users_7d,
        (SELECT COUNT(*)::int FROM users WHERE disabled_at IS NOT NULL) as disabled_users,
        (SELECT COUNT(*)::int FROM scan_history WHERE share_token IS NOT NULL) as shared_scans,
        (SELECT COUNT(*)::int FROM users WHERE auth_provider = 'google_removed' AND password_hash IS NULL) as google_only_users
    `),
      readActivationFunnel(),
    ]);
    return NextResponse.json({
      stats: { ...statsResult.rows[0], activation },
    });
  }

  // Default (and section=users): the user list, and nothing else.
  //
  // auth: the list rides on VIEW_USERS. This branch is fetched once on mount by
  // every staff member who opens the panel, and the client treats a 403 here
  // as "you have no admin access at all", so a role without VIEW_USERS (ops)
  // gets an empty list rather than a rejection that would lock it out of the
  // tabs it does hold. Before this, ops/billing/content_manager received every
  // account's email, plan and subscription status from a request they make
  // automatically.
  const canListUsers = hasStaffPermission(
    session.role,
    STAFF_PERMISSIONS.VIEW_USERS,
  );
  // Filters, search and sort are a whitelist (lib/admin/users-query.ts): a
  // status, plan or role the panel does not offer is a 400 rather than a
  // silently unfiltered list.
  const userFilter = parseUserFilters(searchParams);
  if (!userFilter.ok) {
    return NextResponse.json({ error: userFilter.error }, { status: 400 });
  }
  const usersPage = canListUsers
    ? await fetchUsersPage(userFilter, {
        limit,
        offset,
        orderBy: userOrderBy(searchParams.get("sort"), searchParams.get("dir")),
      })
    : { users: [], total: 0 };

  return NextResponse.json({
    users: usersPage.users,
    total: usersPage.total,
    page,
    totalPages: Math.ceil(usersPage.total / limit),
    callerRole: session.role,
  });
});

// Permission helpers per role.
//
// Admin (and super_admin, which passes every check admin passes): all actions.
// Everyone else, moderator included: ROLE_PERMISSION_MAP in
// lib/auth/permissions-client.ts decides, which is the same source
// getAvailableActions() uses client-side to pick which buttons to render. One
// source of truth for both halves is the only arrangement in which the panel
// and this route cannot disagree.
//
// Moderator used to be the exception: a hand-maintained `modActions` array
// here, consulted INSTEAD of the map. It had drifted into a superset, and 14
// of its entries named actions the map denies a moderator outright
// (create_badge, delete_badge, revoke_api_keys, delete_webhooks,
// delete_schedules, clear_rate_limits, add_note, clear_avatar,
// send_notification, notify_account_changes, gift_subscription, revoke_gift,
// verify_email, unverify_email). The UI hid every one of those buttons, so
// they were unreachable through the panel -- and reachable in full by a direct
// PATCH, with no second gate in any of the case bodies. Two were genuinely
// part of the job and are now GRANTED IN THE MAP instead: CLEAR_USER_AVATAR
// (removing an offensive profile picture is exactly what this role is for)
// and ADD_USER_NOTE, split out of MANAGE_USER_NOTES so a moderator can record
// why it actioned an account without also gaining the power to rewrite or
// delete an admin's note. The other twelve are refused, which is what the map
// has always said:
//   - EDIT_USER_EMAIL (verify_email / unverify_email) is the same permission
//     as update_email, removed from this list earlier as the moderator tier's
//     account-takeover primitive. Granting it back to reach "verify" would
//     hand that primitive straight back.
//   - GRANT_PREMIUM / REVOKE_PREMIUM belong to the billing role.
//   - CREATE_BADGE / DELETE_BADGE edit the global badge catalogue, not a
//     user's awards; a moderator keeps AWARD_BADGE / REVOKE_BADGE.
//   - REVOKE_USER_API_KEYS, DELETE_USER_WEBHOOKS, DELETE_USER_SCHEDULES
//     destroy a user's integrations rather than moderating content.
//   - MANAGE_RATE_LIMITS is the broad version of RESET_USER_DAILY_LIMIT,
//     which a moderator already has.
//   - MANAGE_NOTIFICATIONS (send_notification / notify_account_changes) is
//     the content_manager role's grant.
//   - MANAGE_USER_NOTES now means edit_note/delete_note only, and a moderator
//     must not be able to rewrite or delete an admin's note about a user.
// Support: GET/view only, no PATCH mutations (no ADMIN_ACTIONS permission).
function canPerformAction(role: string, action: string): boolean {
  // super_admin passes every check admin passes.
  if (role === STAFF_ROLES.ADMIN || role === STAFF_ROLES.SUPER_ADMIN)
    return true;
  return hasActionPermission(role, action);
}

/**
 * The checks edit_note and delete_note share before they touch a note.
 *
 * The note is looked up within the target account, not by its id alone. The
 * rank rule and the god-mode guard above run against the body's userId, so an
 * id-only lookup let an admin name any account it may act on as the target
 * and any note id as the object: a note about a peer admin, or one the super
 * admin wrote about the caller, was rewritten or deleted, and the audit row
 * named the harmless account. Every statement on the note is now scoped to
 * that account as well, and a note on any other account is a 404.
 *
 * A note about the caller is theirs to change only if they wrote it. Acting on
 * your own account is exempt from the rank rule, which is right for awarding
 * yourself a badge and wrong for editing what someone senior recorded about
 * you.
 */
async function loadEditableNote(
  noteId: unknown,
  userId: number,
  session: { userId: number; role: string },
): Promise<{ ok: true } | { ok: false; response: NextResponse }> {
  const found = await pool.query<{ admin_id: number | null }>(
    "SELECT admin_id FROM admin_user_notes WHERE id = $1 AND user_id = $2",
    [noteId, userId],
  );
  const row = found.rows[0];
  if (!row) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Note not found" }, { status: 404 }),
    };
  }
  // The same rule the Users panel disables each note's controls by.
  if (
    !canEditAdminNote({
      noteAdminId: row.admin_id,
      targetUserId: userId,
      viewer: { id: session.userId, role: session.role },
    })
  ) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }
  return { ok: true };
}

// PATCH: Admin actions on users
export const PATCH = withErrorHandling(async (request: NextRequest) => {
  const session = await requireStaff();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.FORBIDDEN },
      { status: 403 },
    );

  const ip = await getClientIp();
  // Parse the body once at the top. Several sub-actions previously called
  // `await request.json()` a second time inside the switch — the body stream
  // is single-use, so the second call rejected with `SyntaxError: Unexpected
  // end of JSON input`, silently turning those actions into no-ops.
  //
  // A body that is not JSON is the caller's mistake, so it is a 400 rather than
  // the wrapper's 500.
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "Request body must be JSON." },
      { status: 400 },
    );
  }
  const {
    action,
    userId: rawUserId,
    role: newRole,
    badgeId: rawBadgeId,
    keyId: rawKeyId,
    name: badgeName,
    displayName,
    color: badgeColor,
    name,
    email,
    plan,
    giftPlan,
    giftEndDate,
    note,
    noteId,
    notifyUser,
    title: notifTitle,
    message: notifMessage,
    type: notifType,
    creditType,
    amount,
    reason,
  } = body;
  // Normalize IDs to numbers (client may send as string)
  let userId: number | undefined;
  if (rawUserId != null) {
    const numId = Number(rawUserId);
    if (!Number.isInteger(numId) || numId < 1) {
      return NextResponse.json({ error: "Invalid userId" }, { status: 400 });
    }
    userId = numId;
  }
  const badgeId = rawBadgeId != null ? Number(rawBadgeId) : undefined;
  const keyId = rawKeyId != null ? Number(rawKeyId) : undefined;

  if (!userId || !action) {
    return NextResponse.json(
      { error: "Missing action or userId" },
      { status: 400 },
    );
  }

  // Check role-based permissions
  if (!canPerformAction(session.role, action)) {
    return NextResponse.json(
      { error: "You don't have permission to perform this action." },
      { status: 403 },
    );
  }

  // Protect the owner account (user ID 1) from any modifications
  if (userId === 1 && session.userId !== 1) {
    return NextResponse.json(
      { error: "This account is protected and cannot be modified." },
      { status: 403 },
    );
  }

  // Prevent self-modification for dangerous actions
  if (
    userId === session.userId &&
    [
      "remove_admin",
      "delete",
      "disable",
      "reset_password",
      "set_role",
      // Staff must not be able to add to their own purchased balances.
      "grant_credits",
      // Clearing your own buckets deletes admin-reauth:<you>:<ip>, the
      // counter that caps guesses at your password, and this action is not
      // itself password-gated. A hijacked session could guess ten times,
      // clear, and guess ten more, without end.
      "clear_rate_limits",
      // Limits and allowances, for the same reason as the balances above.
      "reset_ai_usage",
      "reset_daily_limit",
      "reset_github_review_usage",
      "reset_free_github_trial",
    ].includes(action)
  ) {
    return NextResponse.json(
      { error: "Cannot perform this action on your own account." },
      { status: 400 },
    );
  }

  // Get target user for logging
  const targetRes = await pool.query(
    "SELECT email, totp_enabled, two_factor_method, email_verified_at, role, plan, name, unsubscribe_token, ai_chat_banned, locale FROM users WHERE id = $1",
    [userId],
  );
  if (!targetRes.rows[0])
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  const targetUser = targetRes.rows[0];
  // Read before any action runs: an email change or a delete leaves no account
  // at the address the notice goes to, and the notice is still theirs to read.
  const recipientLocale = normalizeLocale(targetUser.locale);

  // god_mode: the designated first-user account cannot be targeted by
  // ANY admin-panel action from anyone else, no matter the caller's own
  // role -- but the super_admin can still act on their OWN account (e.g.
  // awarding themselves a badge, granting a plan). The truly dangerous
  // actions (delete, disable, remove_admin, reset_password, set_role) are
  // already blocked for self-targeting above regardless of role, so this
  // exception only ever opens up the benign, non-destructive actions. This
  // does not touch the super_admin's own normal account routes (profile
  // edits, password change, logout, 2FA); those are separate code paths
  // this route never runs for.
  if (hasGodMode(targetUser.role) && userId !== session.userId) {
    return NextResponse.json(
      { error: "This account cannot be modified." },
      { status: 403 },
    );
  }

  // Rank rule: an actor may only act on a STRICTLY lower-ranked target, unless
  // they are the super admin (who already can't touch god-mode accounts, see
  // above). This generalizes the old moderator-only special case so it also
  // stops one admin from disabling/deleting/demoting/force-resetting a PEER
  // admin -- the role hierarchy exists precisely so admins keep each other
  // accountable, and that was unenforced within the admin tier. Self-actions
  // (userId === session.userId) are exempt here; dangerous self-actions are
  // already blocked earlier.
  if (
    session.role !== STAFF_ROLES.SUPER_ADMIN &&
    userId !== session.userId &&
    (STAFF_ROLE_HIERARCHY[targetUser.role] || 0) >=
      (STAFF_ROLE_HIERARCHY[session.role] || 0)
  ) {
    return NextResponse.json(
      {
        error:
          "You cannot perform actions on users with equal or higher roles.",
      },
      { status: 403 },
    );
  }

  // auth: require password re-entry before any sensitive action. Gate lives
  // OUTSIDE the action switch so it runs before action handlers — the old
  // in-switch gate broke all gated actions (break exited the switch and the
  // actual action handlers were unreachable). Added make_admin and set_role
  // which were missing from the original gate.
  //
  // isPasswordGatedAction (lib/admin/password-gate.ts) is the single
  // source for this set -- PASSWORD_GATED_ACTIONS in components/admin/config.ts
  // plus every action that moves a credit balance. The client UI asks the
  // same function to decide when to show the re-auth prompt, so the two cannot drift
  // the way they did before (this route used to keep its own hand-typed
  // copy, "in sync" only by a comment reminding whoever edited one to also
  // edit the other). "revoke_all_sessions" was a bug: the real action name
  // sent by the UI is "revoke_sessions" (no "all"), so that action was
  // never actually gated.
  //
  // toggle_ai_ban is directional: banning takes access away and is gated,
  // un-banning gives it back and is not. Password-gating both directions
  // meant a purely additive restore demanded re-auth, which is the kind of
  // mismatch that teaches operators to type their password on reflex.
  const needsPasswordGate =
    isPasswordGatedAction(action) &&
    !(action === "toggle_ai_ban" && targetUser.ai_chat_banned === true);
  if (needsPasswordGate) {
    // rate-limit: caps guesses at the admin's password. It used to run for
    // every PATCH before the action was known, so ungated work (a note, a
    // badge, a name) spent the same 10-per-15-minutes allowance, and a
    // moderator cleaning up an abusive account, or a multi-field save from
    // the panel, was refused halfway through.
    //
    // Counted here, for gated actions only, and only for wrong passwords.
    // The attempt is reserved before the check and handed back when it was
    // not a guess, rather than recorded after a failure: reserving keeps the
    // cap atomic, so a parallel burst of guesses cannot all get past a
    // read-then-record check before any of them is counted.
    const reauthKey = `admin-reauth:${session.userId}:${ip}`;
    const reservedBefore = new Date();
    const adminRl = await checkRateLimit({
      key: reauthKey,
      ...RATE_LIMITS.adminReauth,
    });
    if (!adminRl.allowed) {
      return NextResponse.json(
        {
          error: `Too many admin attempts. Try again in ${Math.ceil(adminRl.retryAfterSeconds / 60)} minute(s).`,
        },
        { status: 429 },
      );
    }

    // Shared helper rather than a sixth hand-rolled copy of the same check.
    // The inline version this replaces read password_hash directly and
    // treated a NULL hash as a wrong password, so a staff account created
    // through GitHub/Discord (lib/auth/auth.ts's createOAuthUser
    // leaves the hash NULL) could not perform ANY password-gated admin
    // action and was told its password was incorrect. verifyReauthPassword
    // applies the repo-wide rule instead: an account with no password
    // confirms with the code mailed to its address, and the step-up cookie
    // that leaves behind is what passes here. Its session alone does not.
    const reauth = await verifyReauthPassword(
      session.userId,
      body.currentAdminPassword,
      {
        missing: "Re-enter your password to confirm this action.",
        wrong: "Password is incorrect.",
      },
      { gate: "an admin action", actor: "staff" },
    );
    // Only a password that was supplied and wrong stays counted. A right one,
    // a request that sent none (400 from the helper) or an account with no
    // password that has not confirmed by email yet made no guess.
    if (reauth.ok || reauth.status === 400 || reauth.stepUp) {
      await refundRateLimitAttempt(reauthKey, reservedBefore);
    }
    // 403 for both the missing and the wrong password, which is what this
    // route has always returned. A missing step-up is a 403 too, with
    // `stepUp: true` so the panel offers the mailed code instead of a
    // password field the account has nothing to type into.
    if (!reauth.ok) return reauthRefusal(reauth, 403, 403);
  }

  switch (action) {
    case "set_role": {
      // super_admin is un-assignable through this endpoint (or any UI
      // path): it is only ever set by the first-user bootstrap logic in
      // lib/auth/auth.ts::createUser or the 5.5.0-to-5.6.0 migration.
      const validRoles = Object.values(STAFF_ROLES).filter(
        (r) => r !== STAFF_ROLES.SUPER_ADMIN,
      );
      if (!newRole || !validRoles.includes(newRole)) {
        return NextResponse.json({ error: "Invalid role" }, { status: 400 });
      }
      const oldRole = targetUser.role || "user";
      await pool.query("UPDATE users SET role = $1 WHERE id = $2", [
        newRole,
        userId,
      ]);
      // billing: grant/revoke the real staff plan floor -- see
      // lib/billing/staff-plan.ts. No-ops unless this crosses the
      // staff/non-staff boundary (e.g. admin -> moderator is a no-op).
      await syncPlanForRoleChange(userId, oldRole, newRole);
      await logAction(
        session.userId,
        userId,
        "set_role",
        `Changed role of ${targetUser.email} from ${oldRole} to ${newRole}`,
        ip,
      );
      await noticeAccountChange(userId, "role", {
        value: STAFF_ROLE_LABELS[newRole] || newRole,
      });

      // Send email notification
      const userName = await getUserName(userId);
      const emailPayload = await adminAccountChangeEmail(recipientLocale, {
        userName,
        changes: [
          {
            field: "Account Role",
            oldValue: STAFF_ROLE_LABELS[oldRole] || oldRole,
            newValue: STAFF_ROLE_LABELS[newRole] || newRole,
          },
        ],
        timestamp: new Date(),
      });
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayload,
        targetUser.unsubscribe_token,
      );

      return NextResponse.json({
        success: true,
        change: {
          field: "Account Role",
          oldValue: STAFF_ROLE_LABELS[oldRole] || oldRole,
          newValue: STAFF_ROLE_LABELS[newRole] || newRole,
        },
      });
    }

    // make_admin, remove_admin, update_password and export_data have no
    // button anywhere in the panel: they are reachable only by calling this
    // endpoint directly. That is deliberate now rather than forgotten.
    // make_admin/remove_admin predate set_role and do a subset of what it
    // does (no notification email, no arbitrary role); set_role is what the
    // UI sends and what new work should use. update_password is the escape
    // hatch for an account whose owner cannot receive the reset email that
    // reset_password sends, and it stays button-less on purpose: the
    // reset_password case below explains why an admin-chosen password is
    // the worse option. export_data answers a data-subject request from the
    // staff side. All four are password-gated and rank-gated like every
    // other action here, and all four write an audit row.
    case "make_admin":
      await pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [
        userId,
      ]);
      // billing: see the matching comment in the set_role case above.
      await syncPlanForRoleChange(userId, targetUser.role || "user", "admin");
      await logAction(
        session.userId,
        userId,
        "make_admin",
        `Granted admin to ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "role", {
        value: STAFF_ROLE_LABELS["admin"],
      });
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "role",
        { value: STAFF_ROLE_LABELS["admin"] },
      );
      return NextResponse.json({ success: true });

    case "remove_admin":
      await pool.query("UPDATE users SET role = 'user' WHERE id = $1", [
        userId,
      ]);
      // billing: see the matching comment in the set_role case above.
      await syncPlanForRoleChange(userId, targetUser.role || "user", "user");
      await logAction(
        session.userId,
        userId,
        "remove_admin",
        `Removed admin from ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "role", {
        value: STAFF_ROLE_LABELS["user"],
      });
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "role",
        { value: STAFF_ROLE_LABELS["user"] },
      );
      return NextResponse.json({ success: true });

    case "update_password": {
      const newPassword = body.newPassword;
      // auth: this branch used to hardcode a length floor of 8 and skip the
      // strength analyzer, so an admin-set password could be weaker than the
      // deployment's own configured policy ("Password123" passed). Every
      // user-facing password write (signup, reset-password, auth/update,
      // staff-invite accept) resolves PASSWORD_MIN_LENGTH and rejects
      // analyzePassword(pw).score < 3; this is the fifth path and now shares
      // that policy instead of undercutting it.
      const adminPwMinLength = await getSetting("PASSWORD_MIN_LENGTH");
      if (
        typeof newPassword !== "string" ||
        newPassword.length < adminPwMinLength
      ) {
        return NextResponse.json(
          {
            error: `New password must be at least ${adminPwMinLength} characters.`,
          },
          { status: 400 },
        );
      }
      const adminPwAnalysis = analyzePassword(newPassword);
      if (adminPwAnalysis.score < 3) {
        return NextResponse.json(
          {
            error:
              "Password is too weak. " +
              (adminPwAnalysis.feedback.warnings[0] ||
                "Use a longer phrase or mix character types."),
          },
          { status: 400 },
        );
      }
      if (isCommonPassword(newPassword)) {
        return NextResponse.json(
          {
            error:
              "That is a common password with an ending added. Choose something less guessable.",
          },
          { status: 400 },
        );
      }
      const newHash = await hashPassword(newPassword);
      await pool.query(
        "UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2",
        [newHash, userId],
      );
      await pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
      await logAction(
        session.userId,
        userId,
        "update_password",
        `Updated password for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "passwordSet");
      // Every sibling case here notifies (reset_password, revoke_sessions,
      // disable, update_email, update_plan, force_logout_all). This one did
      // not, and it is the one where a staff member now knows the account's
      // password and every session was destroyed. Sent through the same
      // helper, so the admin's "notify user" toggle still applies.
      //
      // No unsubscribe token: a password change is a security notice, which
      // lib/email/email.ts says deliberately carries none. Passing one added a
      // List-Unsubscribe header whose one-click POST switches off every email
      // preference the user has except the security one, and a preferences
      // button to a message that is not optional. The helper reports send
      // failures itself and cannot throw, so there is nothing to catch here.
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        await passwordChangedEmail(recipientLocale, false, {
          ipAddress: ip,
          userAgent: "Administrator action",
        }),
      );
      return NextResponse.json({ success: true });
    }

    // "revoke_all_sessions" used to live here. It was a strictly worse
    // duplicate of "revoke_sessions" below (same DELETE, no notification
    // email) with no UI dispatch, and its name never matched what the panel
    // actually sends, so it was also the entry that silently escaped the
    // password gate for years -- see the PASSWORD_GATED_ACTIONS comment in
    // components/admin/config.ts. Use "revoke_sessions".

    case "reset_password": {
      if (targetUser.totp_enabled) {
        return NextResponse.json(
          {
            error:
              "Cannot reset password for users with 2FA enabled. The user must disable 2FA first, or use their backup codes to regain access.",
          },
          { status: 400 },
        );
      }

      // Same token flow as the self-service forgot-password route
      // (app/api/v3/auth/forgot-password/route.ts): a random token is
      // emailed to the user, only its hash is stored, and the user picks
      // their own new password via the emailed link. The admin never sees
      // or sets the password itself -- a plaintext temp password generated
      // here and shown in the admin UI would mean an admin (and anyone who
      // later reads that browser's network log or the admin's screen)
      // could log in as the user before they ever see the email.
      //
      // Minted by the same function forgot-password uses: it stores the
      // keyed digest and replaces the account's old token in one transaction
      // serialised per account, so this and a self-service request racing
      // it (or a second admin) still leave one live link.
      const resetToken = await issueResetLinkToken(userId);

      await pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
      await logAction(
        session.userId,
        userId,
        "reset_password",
        `Sent a password reset link to ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "passwordReset");

      const resetLink = `${secretLinkAppUrl()}/reset-password?token=${resetToken}`;
      const emailPayloadPwd = await passwordResetEmail(
        recipientLocale,
        resetLink,
        await getSetting("PASSWORD_RESET_HOURS"),
      );
      // No unsubscribe token, for the same reason as update_password above: a
      // password reset link is a security notice, not mail the user can opt out
      // of, and a token puts a one-click unsubscribe on it.
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadPwd,
      );

      return NextResponse.json({ success: true });
    }

    case "revoke_sessions": {
      await pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
      await logAction(
        session.userId,
        userId,
        "revoke_sessions",
        `Revoked all sessions for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "sessionsRevoked");

      // Send email notification
      const userNameSess = await getUserName(userId);
      const emailPayloadSess = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameSess,
        changes: [
          {
            field: "Active Sessions",
            oldValue: "All sessions",
            newValue: "Revoked",
          },
        ],
        timestamp: new Date(),
      });
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadSess,
        targetUser.unsubscribe_token,
      );

      return NextResponse.json({ success: true });
    }

    // One key, not all of them. The bulk case below was the only thing this
    // panel could do about a leaked key, so answering "rotate the one that
    // leaked" meant taking down every other integration the account runs.
    case "revoke_api_key": {
      if (!Number.isInteger(keyId) || (keyId as number) < 1) {
        return NextResponse.json({ error: "Invalid keyId" }, { status: 400 });
      }
      // Scoped by user_id as well as id: a key id from another account cannot
      // be revoked through this user's panel, and an already-revoked key
      // returns nothing rather than being logged and emailed a second time.
      const revokedKey = await pool.query(
        `UPDATE api_keys SET revoked_at = NOW()
          WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
          RETURNING key_prefix`,
        [keyId, userId],
      );
      if (revokedKey.rowCount === 0) {
        return NextResponse.json(
          { error: "That API key is not active on this account." },
          { status: 404 },
        );
      }
      const keyPrefix = revokedKey.rows[0].key_prefix as string;
      await logAction(
        session.userId,
        userId,
        "revoke_api_key",
        `Revoked API key ${keyPrefix} for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "apiKeyRevoked", { value: keyPrefix });

      const userNameKey = await getUserName(userId);
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        await adminAccountChangeEmail(recipientLocale, {
          userName: userNameKey,
          changes: [
            { field: "API Key", oldValue: keyPrefix, newValue: "Revoked" },
          ],
          timestamp: new Date(),
        }),
        targetUser.unsubscribe_token,
      );

      return NextResponse.json({ success: true });
    }

    case "revoke_api_keys": {
      await pool.query(
        "UPDATE api_keys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
        [userId],
      );
      await logAction(
        session.userId,
        userId,
        "revoke_api_keys",
        `Revoked all API keys for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "apiKeysRevoked");

      // Send email notification
      const userNameKeys = await getUserName(userId);
      const emailPayloadKeys = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameKeys,
        changes: [
          { field: "API Keys", oldValue: "All keys", newValue: "Revoked" },
        ],
        timestamp: new Date(),
      });
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadKeys,
        targetUser.unsubscribe_token,
      );

      return NextResponse.json({ success: true });
    }

    case "disable": {
      await pool.query("UPDATE users SET disabled_at = NOW() WHERE id = $1", [
        userId,
      ]);
      await pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
      // Ending the sessions did not stop the account's scheduled scans, so an
      // account disabled for abuse kept scanning, emailing and firing
      // webhooks. Enable resumes exactly the ones paused here.
      const schedulesPaused = await suspendAccountSchedules(userId);
      await logAction(
        session.userId,
        userId,
        "disable_user",
        `Disabled account for ${targetUser.email} and paused ${pluralize(schedulesPaused, "scheduled scan")}`,
        ip,
      );

      // Send email notification
      const userNameDis = await getUserName(userId);
      const emailPayloadDis = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameDis,
        changes: [
          { field: "Account Status", oldValue: "Active", newValue: "Disabled" },
        ],
        timestamp: new Date(),
      });
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadDis,
        targetUser.unsubscribe_token,
      );

      return NextResponse.json({ success: true, schedulesPaused });
    }

    // Same alias hazard, no security consequence here, removed for the same
    // reason: an action string that reaches a handler without passing the
    // gates written for it is a trap regardless of what the handler does.
    case "enable": {
      await pool.query("UPDATE users SET disabled_at = NULL WHERE id = $1", [
        userId,
      ]);
      const schedulesResumed = await resumeAccountSchedules(userId);
      await logAction(
        session.userId,
        userId,
        "enable_user",
        `Re-enabled account for ${targetUser.email} and resumed ${pluralize(schedulesResumed, "scheduled scan")}`,
        ip,
      );
      await noticeAccountChange(userId, "enabled");

      // Send email notification
      const userNameEn = await getUserName(userId);
      const emailPayloadEn = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameEn,
        changes: [
          { field: "Account Status", oldValue: "Disabled", newValue: "Active" },
        ],
        timestamp: new Date(),
      });
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadEn,
        targetUser.unsubscribe_token,
      );

      return NextResponse.json({ success: true, schedulesResumed });
    }

    case "award_badge": {
      if (!badgeId)
        return NextResponse.json(
          { error: "badgeId required" },
          { status: 400 },
        );
      const badgeInfo = await pool.query(
        "SELECT name, display_name FROM badges WHERE id = $1",
        [badgeId],
      );
      if (badgeInfo.rows.length === 0)
        return NextResponse.json({ error: "Badge not found" }, { status: 404 });
      // Check if already awarded
      const existing = await pool.query(
        "SELECT 1 FROM user_badges WHERE user_id = $1 AND badge_id = $2",
        [userId, badgeId],
      );
      if (existing.rows.length > 0)
        return NextResponse.json(
          { error: "Badge already awarded to this user" },
          { status: 409 },
        );
      await pool.query(
        "INSERT INTO user_badges (user_id, badge_id, awarded_by, awarded_at) VALUES ($1, $2, $3, NOW())",
        [userId, badgeId, session.userId],
      );
      await logAction(
        session.userId,
        userId,
        "award_badge",
        `Awarded badge "${badgeInfo.rows[0].display_name}" to ${targetUser.email}`,
        ip,
      );
      const offersRole = await offersDiscordRole(
        userId,
        badgeInfo.rows[0].display_name,
      );
      await noticeAccountChange(
        userId,
        offersRole ? "badgeAwardedRole" : "badgeAwarded",
        { value: badgeInfo.rows[0].display_name },
      );

      // Send email notification
      if (notifyUser) {
        const userName = await getUserName(userId);
        const emailPayload = await adminAccountChangeEmail(recipientLocale, {
          userName,
          changes: [
            {
              field: "Badge Awarded",
              oldValue: "None",
              newValue: badgeInfo.rows[0].display_name,
            },
          ],
          timestamp: new Date(),
          ...(offersRole && {
            discordRoleBadge: badgeInfo.rows[0].display_name,
          }),
        });
        await sendNotificationIfEnabled(
          true,
          targetUser.email,
          emailPayload,
          targetUser.unsubscribe_token,
        );
      }
      return NextResponse.json({
        success: true,
        change: {
          field: "Badge Awarded",
          oldValue: "None",
          newValue: badgeInfo.rows[0].display_name,
        },
      });
    }

    case "revoke_badge": {
      if (!badgeId)
        return NextResponse.json(
          { error: "badgeId required" },
          { status: 400 },
        );
      const badgeInfoRevoke = await pool.query(
        "SELECT name, display_name FROM badges WHERE id = $1",
        [badgeId],
      );
      if (badgeInfoRevoke.rows.length === 0)
        return NextResponse.json({ error: "Badge not found" }, { status: 404 });
      await pool.query(
        "DELETE FROM user_badges WHERE user_id = $1 AND badge_id = $2",
        [userId, badgeId],
      );
      await logAction(
        session.userId,
        userId,
        "revoke_badge",
        `Revoked badge "${badgeInfoRevoke.rows[0].display_name}" from ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "badgeRevoked", {
        value: badgeInfoRevoke.rows[0].display_name,
      });
      return NextResponse.json({ success: true });
    }

    case "create_badge": {
      if (!badgeName || !displayName)
        return NextResponse.json(
          { error: "name and displayName required" },
          { status: 400 },
        );
      // Check uniqueness
      const dupCheck = await pool.query(
        "SELECT 1 FROM badges WHERE name = $1",
        [badgeName],
      );
      if (dupCheck.rows.length > 0)
        return NextResponse.json(
          { error: "Badge name already exists" },
          { status: 409 },
        );
      const newBadge = await pool.query(
        "INSERT INTO badges (name, display_name, description, color, is_limited, created_at) VALUES ($1, $2, $3, $4, false, NOW()) RETURNING id",
        [badgeName, displayName, "", badgeColor || "#6366f1"],
      );
      await logAction(
        session.userId,
        userId,
        "create_badge",
        `Created new badge "${displayName}" (${badgeName})`,
        ip,
      );
      return NextResponse.json({ success: true, badgeId: newBadge.rows[0].id });
    }

    case "delete_badge": {
      if (!badgeId)
        return NextResponse.json(
          { error: "badgeId required" },
          { status: 400 },
        );
      // First get badge info for logging
      const badge = await pool.query(
        "SELECT name, display_name FROM badges WHERE id = $1",
        [badgeId],
      );
      if (badge.rows.length === 0)
        return NextResponse.json({ error: "Badge not found" }, { status: 404 });
      // Delete badge (cascades to user_badges)
      await pool.query("DELETE FROM badges WHERE id = $1", [badgeId]);
      await logAction(
        session.userId,
        userId,
        "delete_badge",
        `Deleted badge "${badge.rows[0].display_name}" permanently`,
        ip,
      );
      return NextResponse.json({ success: true });
    }

    case "reset_2fa": {
      // Security: permanently disabled. An admin (even a compromised or
      // malicious one) must never be able to strip a user's second factor
      // -- that's a direct account-takeover path (disable their 2FA, then
      // take over with just the password, or trigger a password reset
      // next, which is itself blocked for a 2FA-enabled account by the
      // reset_password case above). The only sanctioned way off 2FA is the
      // account owner themselves, via their own backup codes or their own
      // recovery flow. Unconditional (not gated on targetUser.totp_enabled
      // the way reset_password is) since there's nothing useful this
      // action could ever do for an account WITHOUT 2FA either -- it always
      // 400s now, matching the UI, which no longer offers this action at
      // all (see components/admin/users/user-detail-panel.tsx).
      return NextResponse.json(
        {
          error:
            "Admin-initiated 2FA reset is disabled. Issue a one-time recovery code instead, which only the account owner can receive.",
        },
        { status: 400 },
      );
    }

    /**
     * The route back for an account that has lost its authenticator, and the
     * thing "reset_2fa" above used to point at when it told operators to send
     * the user to "their own account recovery flow". There was no such flow:
     * every door off 2FA (2fa/disable, 2fa/email-setup DELETE,
     * 2fa/backup-codes) calls getSession(), a user stopped at the 2FA prompt
     * has no session, and reset_password refuses outright for a 2FA account.
     * The documented recovery was an UPDATE against the production database,
     * which is a fine answer for a self-hoster and no answer at all for a
     * hosted user.
     *
     * This does NOT weaken the second factor: it does not turn 2FA off, it
     * mints ONE fresh backup code, and app/api/v3/auth/2fa/verify already
     * accepts a backup code at the prompt. The code goes to the account's own
     * verified address and is never returned to the caller, so what it costs
     * an attacker is a staff decision on top of the mailbox that a plain
     * password reset already needs. Compare the alternative an operator
     * otherwise reaches for, which is turning the factor off entirely.
     *
     * Replaces the stored set rather than appending to it. One code exists
     * afterwards and none once it is used, so a mailbox compromised later
     * finds nothing reusable, and the email tells the owner to generate a
     * fresh set as soon as they are back in.
     */
    case "issue_2fa_recovery_code": {
      if (!targetUser.totp_enabled) {
        return NextResponse.json(
          {
            error:
              "This account does not have two-factor authentication enabled, so there is nothing to recover.",
          },
          { status: 400 },
        );
      }
      // app/api/v3/auth/2fa/verify only accepts a backup code when the
      // account's method is "app": an email-2FA account has never had backup
      // codes, and a code mailed to an address the owner cannot read would not
      // help them anyway, since that address IS their second factor.
      if (targetUser.two_factor_method === "email") {
        return NextResponse.json(
          {
            error:
              "This account uses email two-factor authentication. Its codes already go to the address below, so there is nothing a recovery code would unlock.",
          },
          { status: 400 },
        );
      }
      // The mailbox is the whole proof of ownership here, so an unverified
      // address is not one. Password reset is looser about this; a route off
      // the second factor must not be.
      if (!targetUser.email_verified_at) {
        return NextResponse.json(
          {
            error:
              "This account's email address has never been verified, so a recovery code cannot be sent to it.",
          },
          { status: 400 },
        );
      }

      // 80 bits, formatted the same way app/api/v3/auth/2fa/backup-codes
      // formats its set, because 2fa/verify strips the dashes and upper-cases
      // before comparing against exactly this hash.
      const recoveryRaw = randomBytes(10).toString("hex").toUpperCase();
      const recoveryCode = `${recoveryRaw.slice(0, 5)}-${recoveryRaw.slice(5, 10)}-${recoveryRaw.slice(10, 15)}-${recoveryRaw.slice(15, 20)}`;

      // Send before storing. The other order destroys whatever codes the
      // account still had and then discovers SMTP is down, leaving an already
      // locked-out user with strictly less than they started with.
      await sendEmail({
        to: targetUser.email,
        ...(await twoFactorRecoveryCodeEmail(recipientLocale, recoveryCode)),
      });

      await pool.query("UPDATE users SET backup_codes = $1 WHERE id = $2", [
        JSON.stringify([
          await hashPassword(recoveryCode.replace(/-/g, "").toUpperCase()),
        ]),
        userId,
      ]);

      await logAction(
        session.userId,
        userId,
        "issue_2fa_recovery_code",
        `Issued a one-time two-factor recovery code to ${targetUser.email} and replaced its backup codes`,
        ip,
      );
      await noticeAccountChange(userId, "recoveryCode");

      return NextResponse.json({ success: true });
    }

    case "delete_scans": {
      // Takes the public host reports with the scans. A bare DELETE here left
      // them live on /host/<hostname>: the FK is ON DELETE SET NULL, so the
      // findings copy was orphaned rather than removed, and this is the action
      // an operator presses for an abuse or takedown case.
      const purged = await purgeUserScans(userId);
      await logAction(
        session.userId,
        userId,
        "delete_scans",
        `Deleted ${pluralize(purged.scans, "scan")} and purged ${pluralize(purged.hostReports, "public host report")} for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "scansDeleted", {
        count: purged.scans,
      });
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "scansDeleted",
        { count: purged.scans },
      );
      return NextResponse.json({
        success: true,
        deletedScans: purged.scans,
        purgedHostReports: purged.hostReports,
      });
    }

    case "clear_rate_limits": {
      // Part 3 audit fix: this used to only log the action without ever
      // touching the rate_limits table -- a client-visible "success" that
      // did nothing. rate_limits is a shared bucket table keyed
      // `<name>:<userId>` or `<name>:<userId>:<ip>` across every
      // per-user rate limiter in this app (see lib/rate-limiting/
      // rate-limit.ts's checkRateLimit call sites, and daily_scan:<userId>
      // in lib/rate-limiting/daily-limits.ts) -- anchored on ':' so a
      // userId that's a numeric prefix/suffix of another key's number
      // (e.g. clearing user 5 must not also touch a key for user 50)
      // never matches.
      //
      // The statement itself lives in lib/rate-limiting/clear-user-buckets.ts
      // so it can be pointed at a real database without a staff session:
      // whether the anchoring holds is decided by Postgres, and a mocked pool
      // answers a weakened pattern exactly as it answers this one.
      const cleared = await clearUserRateLimitBuckets(userId);
      // The sign-in lock is keyed on the address, not the account, so the
      // pattern above never reaches it: without this an admin clearing a
      // locked customer's limits left them locked out. The per-device
      // login-device keys stay; they expire in 15 minutes and only gate an
      // address that is already locked.
      await resetRateLimit(loginLockKey(targetUser.email));
      await logAction(
        session.userId,
        userId,
        "clear_rate_limits",
        `Cleared ${cleared} rate limit bucket(s) for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "rateLimitsCleared");
      return NextResponse.json({ success: true });
    }

    case "reset_daily_limit": {
      // Zeroes today's daily scan counter (lib/rate-limiting/
      // daily-limits.ts's getDailyRequestCount/incrementDailyCount, key
      // `daily_scan:<userId>`, one row per day) so the user can scan
      // again immediately instead of waiting for the midnight UTC reset.
      // Deliberately scoped to just today's row, not every rate_limits
      // row for this user -- see clear_rate_limits above for the broader
      // "reset every rate limiter" action.
      await pool.query(
        "DELETE FROM rate_limits WHERE key = $1 AND window_start >= CURRENT_DATE",
        [`daily_scan:${userId}`],
      );
      await logAction(
        session.userId,
        userId,
        "reset_daily_limit",
        `Reset today's daily scan count for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "dailyLimitReset");
      return NextResponse.json({ success: true });
    }

    case "reset_ai_usage": {
      // Zeroes the user's current-window verification row in ai_usage
      // (lib/billing/ai-usage.ts) so their aiTokensPerWindow allowance is
      // immediately available again instead of waiting out
      // AI_USAGE_WINDOW_HOURS. Only the 'verify' kind: that is the one row
      // the allowance reads, and the chat, summary and tag rows are the
      // operator's record of what those free features cost. Deleting the
      // row (not zeroing tokens_used in place) is equivalent for every
      // reader -- getAiTokensUsed treats a missing row as 0.
      const { windowStart: aiWindowStart } = await resolveCurrentWindow();
      await pool.query(
        "DELETE FROM ai_usage WHERE user_id = $1 AND window_start = $2 AND kind = 'verify'",
        [userId, aiWindowStart],
      );
      await logAction(
        session.userId,
        userId,
        "reset_ai_usage",
        `Reset current-window AI usage for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "aiUsageReset");
      return NextResponse.json({ success: true });
    }

    case "reset_github_review_usage": {
      // Same idea as reset_ai_usage above, for GitHub repo AI code review
      // (lib/billing/github-review-usage.ts's githubReviewTokensPerWindow
      // limit, github_review_usage table) -- which resets on the exact
      // same window as ai_usage since the Part 1 cadence change, so the
      // same resolveCurrentWindow() call resolves both.
      const { windowStart: reviewWindowStart } = await resolveCurrentWindow();
      await pool.query(
        "DELETE FROM github_review_usage WHERE user_id = $1 AND window_start = $2",
        [userId, reviewWindowStart],
      );
      await logAction(
        session.userId,
        userId,
        "reset_github_review_usage",
        `Reset current-window GitHub review usage for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "githubReviewReset");
      return NextResponse.json({ success: true });
    }

    case "reset_free_github_trial": {
      // Lets the user use today's free GitHub AI review trial again
      // immediately (lib/billing/github-review-usage.ts's
      // hasUsedFreeGithubReviewToday/markFreeGithubReviewUsed) instead of
      // waiting out the 24-hour cooldown. Unconditional UPDATE, not
      // gated on the column already being set -- setting an
      // already-NULL column to NULL again is a harmless no-op, and
      // requiring a pre-check here would just be an extra round trip for
      // no behavioral difference.
      await pool.query(
        "UPDATE users SET free_github_review_used_at = NULL WHERE id = $1",
        [userId],
      );
      await logAction(
        session.userId,
        userId,
        "reset_free_github_trial",
        `Reset free GitHub review trial for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "githubTrialReset");
      return NextResponse.json({ success: true });
    }

    case "export_data": {
      // Collect all user data for export
      const userData = await pool.query(
        "SELECT id, email, name, role, created_at, updated_at FROM users WHERE id = $1",
        [userId],
      );
      const scans = await pool.query(
        "SELECT url, findings_count, source, scanned_at FROM scan_history WHERE user_id = $1 ORDER BY scanned_at DESC",
        [userId],
      );
      const apiKeys = await pool.query(
        "SELECT name, key_prefix, created_at, revoked_at FROM api_keys WHERE user_id = $1",
        [userId],
      );
      const badges = await pool.query(
        `
        SELECT b.name, b.display_name, b.color, ub.awarded_at
        FROM user_badges ub JOIN badges b ON ub.badge_id = b.id WHERE ub.user_id = $1
      `,
        [userId],
      );

      const exportData = {
        user: userData.rows[0],
        scans: scans.rows,
        apiKeys: apiKeys.rows,
        badges: badges.rows,
        exportedAt: new Date().toISOString(),
        exportedBy: session.email,
      };

      await logAction(
        session.userId,
        userId,
        "export_data",
        `Exported all data for ${targetUser.email}`,
        ip,
      );
      return NextResponse.json({ success: true, data: exportData });
    }

    case "toggle_ai_ban": {
      const currentBan = await pool.query<{ ai_chat_banned: boolean }>(
        "SELECT ai_chat_banned FROM users WHERE id = $1",
        [userId],
      );
      const newBan = !currentBan.rows[0]?.ai_chat_banned;
      await pool.query(
        "UPDATE users SET ai_chat_banned = $1, updated_at = NOW() WHERE id = $2",
        [newBan, userId],
      );
      await logAction(
        session.userId,
        userId,
        "toggle_ai_ban",
        `${newBan ? "Banned" : "Unbanned"} ${targetUser.email} from AI chat`,
        ip,
      );
      const aiChange = newBan ? "aiBanned" : "aiUnbanned";
      await noticeAccountChange(userId, aiChange);
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        aiChange,
      );
      return NextResponse.json({ success: true, ai_chat_banned: newBan });
    }

    case "send_notification": {
      const title = notifTitle;
      if (!title || !notifMessage)
        return NextResponse.json(
          { error: "title and message required" },
          { status: 400 },
        );

      // Get admin name for the email
      const adminResult = await pool.query(
        "SELECT name, email FROM users WHERE id = $1",
        [session.userId],
      );
      const adminName =
        adminResult.rows[0]?.name ||
        adminResult.rows[0]?.email ||
        "Administrator";

      // Send the notification email only if user notification is enabled
      if (notifyUser !== false) {
        const emailPayload = await adminNotificationEmail(recipientLocale, {
          userName: targetUser.name || targetUser.email,
          adminName,
          title,
          message: notifMessage,
          type: notifType || "info",
          timestamp: new Date(),
        });

        await sendNotificationIfEnabled(
          notifyUser,
          targetUser.email,
          emailPayload,
          targetUser.unsubscribe_token,
        );
      }

      await logAction(
        session.userId,
        userId,
        "send_notification",
        `Sent notification "${title}" to ${targetUser.email}`,
        ip,
      );
      return NextResponse.json({ success: true });
    }

    case "verify_email": {
      await pool.query(
        "UPDATE users SET email_verified_at = NOW(), updated_at = NOW() WHERE id = $1",
        [userId],
      );
      await logAction(
        session.userId,
        userId,
        "verify_email",
        `Manually verified email for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "emailVerified");
      return NextResponse.json({ success: true });
    }

    // A user who never received, or lost, their verification email used to
    // leave staff two options: mark the address verified without knowing it
    // works, or tell them to find the resend link themselves. This sends the
    // same fresh, single-use link the public resend flow does, to the address
    // on the account, so it cannot be pointed anywhere else.
    case "resend_verification": {
      if (targetUser.email_verified_at) {
        return NextResponse.json(
          { error: "This email address is already verified." },
          { status: 400 },
        );
      }
      await sendEmailVerification(userId, targetUser.name, targetUser.email);
      await logAction(
        session.userId,
        userId,
        "resend_verification",
        `Sent a new verification link to ${targetUser.email}`,
        ip,
      );
      return NextResponse.json({ success: true });
    }

    case "unverify_email": {
      await pool.query(
        "UPDATE users SET email_verified_at = NULL, updated_at = NOW() WHERE id = $1",
        [userId],
      );
      await logAction(
        session.userId,
        userId,
        "unverify_email",
        `Unverified email for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "emailUnverified");
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "emailUnverified",
      );
      return NextResponse.json({ success: true });
    }

    case "delete_webhooks": {
      const webhookCount = await pool.query(
        "SELECT COUNT(*) FROM webhooks WHERE user_id = $1",
        [userId],
      );
      await pool.query("DELETE FROM webhooks WHERE user_id = $1", [userId]);
      await logAction(
        session.userId,
        userId,
        "delete_webhooks",
        `Deleted ${webhookCount.rows[0].count} webhooks for ${targetUser.email}`,
        ip,
      );
      const webhooksDeletedCount = Number(webhookCount.rows[0].count);
      await noticeAccountChange(userId, "webhooksDeleted", {
        count: webhooksDeletedCount,
      });
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "webhooksDeleted",
        { count: webhooksDeletedCount },
      );
      return NextResponse.json({ success: true });
    }

    case "delete_schedules": {
      const scheduleCount = await pool.query(
        "SELECT COUNT(*) FROM scheduled_scans WHERE user_id = $1",
        [userId],
      );
      await pool.query("DELETE FROM scheduled_scans WHERE user_id = $1", [
        userId,
      ]);
      await logAction(
        session.userId,
        userId,
        "delete_schedules",
        `Deleted ${scheduleCount.rows[0].count} scheduled scans for ${targetUser.email}`,
        ip,
      );
      const schedulesDeletedCount = Number(scheduleCount.rows[0].count);
      await noticeAccountChange(userId, "schedulesDeleted", {
        count: schedulesDeletedCount,
      });
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "schedulesDeleted",
        { count: schedulesDeletedCount },
      );
      return NextResponse.json({ success: true });
    }

    case "impersonate": {
      // Only admin/super_admin can start an impersonation session, and
      // only against a plain "user"-tier account -- see
      // lib/auth/impersonation.ts's header comment for why staff/admin
      // accounts are never a valid impersonation target.
      if (
        session.role !== STAFF_ROLES.ADMIN &&
        session.role !== STAFF_ROLES.SUPER_ADMIN
      ) {
        return NextResponse.json(
          { error: "Only admins can impersonate users" },
          { status: 403 },
        );
      }
      // The password gate above is one stolen secret, and ENFORCE_STAFF_2FA
      // ships off, so a second factor is asked for here whatever it says
      // (lib/auth/staff-step-up.ts). Refusals count against the same re-auth
      // allowance as a wrong password: the attempt is reserved first and
      // handed back only when the factor passed.
      const factorKey = `admin-reauth:${session.userId}:${ip}`;
      const factorReservedAt = new Date();
      const factorRl = await checkRateLimit({
        key: factorKey,
        ...RATE_LIMITS.adminReauth,
      });
      if (!factorRl.allowed) {
        return NextResponse.json(
          {
            error: `Too many admin attempts. Try again in ${Math.ceil(factorRl.retryAfterSeconds / 60)} minute(s).`,
          },
          {
            status: 429,
            headers: { "Retry-After": String(factorRl.retryAfterSeconds) },
          },
        );
      }
      const secondFactor = await verifyStaffSecondFactor(session, body);
      if (!secondFactor.ok) return secondFactorRefusal(secondFactor);
      await refundRateLimitAttempt(factorKey, factorReservedAt);

      const result = await startImpersonation(
        session.userId,
        userId,
        ip,
        request.headers.get("user-agent") || undefined,
      );
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 403 });
      }
      await logAction(
        session.userId,
        userId,
        "impersonate",
        `Started impersonation session for ${result.targetEmail}`,
        ip,
      );
      return NextResponse.json({
        success: true,
        impersonating: result.targetEmail,
      });
    }

    case "force_logout_all": {
      // Two capabilities behind one permission, so the second one is checked
      // separately.
      //
      // This action is registered under REVOKE_USER_SESSIONS, which moderator
      // holds. It also revoked every API key, which is REVOKE_USER_API_KEYS,
      // which moderator deliberately does NOT hold: the comment above the
      // permission map says why, that revoking keys destroys a user's
      // integrations rather than moderating content. So a moderator refused
      // "Revoke API Keys" could click the card directly beside it and destroy
      // the customer's CI integration anyway, and the card's own description
      // spelled the capability out.
      //
      // Ending sessions is what the action is named for and stays on the
      // sessions grant. The key revocation now needs the grant that owns it,
      // and the response says which half ran so the panel is not guessing.
      const mayRevokeKeys = hasStaffPermission(
        session.role,
        STAFF_PERMISSIONS.REVOKE_USER_API_KEYS,
      );
      await pool.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
      if (mayRevokeKeys) {
        await pool.query(
          "UPDATE api_keys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
          [userId],
        );
      }
      await logAction(
        session.userId,
        userId,
        "force_logout_all",
        mayRevokeKeys
          ? `Force logged out ${targetUser.email} and revoked all API keys`
          : `Force logged out ${targetUser.email} (API keys left in place: caller cannot revoke them)`,
        ip,
      );
      await noticeAccountChange(userId, "sessionsRevoked");
      if (mayRevokeKeys) await noticeAccountChange(userId, "apiKeysRevoked");

      // Send email notification
      const userNameLogout = await getUserName(userId);
      const emailPayloadLogout = await adminAccountChangeEmail(
        recipientLocale,
        {
          userName: userNameLogout,
          changes: [
            {
              field: "Active Sessions",
              oldValue: "All sessions",
              newValue: "Revoked",
            },
            // Claimed only when it happened. This list was unconditional, so a
            // moderator, who cannot revoke keys, sent the account an email
            // saying their API keys had been revoked while the keys kept
            // working.
            ...(mayRevokeKeys
              ? [
                  {
                    field: "API Keys",
                    oldValue: "All keys",
                    newValue: "Revoked",
                  },
                ]
              : []),
          ],
          timestamp: new Date(),
        },
      );
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadLogout,
        targetUser.unsubscribe_token,
      );

      // The panel used to show its own fixed label, which claimed every key
      // was revoked, so a moderator handling a leaked credential was told the
      // keys were dead while they kept working. The sentence comes from here
      // now, beside the branch that decided it.
      return NextResponse.json({
        success: true,
        apiKeysRevoked: mayRevokeKeys,
        message: mayRevokeKeys
          ? "Sessions ended and every API key revoked."
          : "Sessions ended. API keys were left in place: your role cannot revoke them.",
      });
    }

    // "set_scan_limit" used to live here. It wrote users.daily_scan_limit
    // and audit-logged "Set daily scan limit to N", but nothing enforced it:
    // getDailyLimit (lib/rate-limiting/daily-limits.ts) resolves the cap
    // from the user's plan to a BILLING_* setting and never reads that
    // column. So the action returned success, wrote an audit row asserting
    // a change, and changed nothing -- and the AI assistant, which DOES read
    // the column for context, then quoted the fake number back to the user
    // as their real limit. It had no UI dispatch either. Removed rather
    // than wired up, because a per-user override needs a reader in the
    // limiter, not a second writer here. The column itself and its
    // remaining readers (app/api/v3/ai/*, lib/ai/system-prompt.ts,
    // app/api/v3/data-request) still need dropping in the same pass.

    case "add_note": {
      if (!note || typeof note !== "string")
        return NextResponse.json({ error: "note required" }, { status: 400 });
      const maxDescriptionLength = await getSetting("MAX_DESCRIPTION_LENGTH");
      const safeNote = note.trim().slice(0, maxDescriptionLength);
      await pool.query(
        `
        INSERT INTO admin_user_notes (user_id, admin_id, note, created_at)
        VALUES ($1, $2, $3, NOW())
      `,
        [userId, session.userId, safeNote],
      );
      await logAction(
        session.userId,
        userId,
        "add_note",
        `Added admin note to ${targetUser.email}`,
        ip,
      );
      return NextResponse.json({ success: true });
    }

    case "edit_note": {
      if (!noteId || !note || typeof note !== "string")
        return NextResponse.json(
          { error: "noteId and note required" },
          { status: 400 },
        );
      const maxDescriptionLength = await getSetting("MAX_DESCRIPTION_LENGTH");
      const safeNote = note.trim().slice(0, maxDescriptionLength);
      const editable = await loadEditableNote(noteId, userId, session);
      if (!editable.ok) return editable.response;
      const edited = await pool.query(
        "UPDATE admin_user_notes SET note = $1 WHERE id = $2 AND user_id = $3",
        [safeNote, noteId, userId],
      );
      if (edited.rowCount === 0)
        return NextResponse.json({ error: "Note not found" }, { status: 404 });
      await logAction(
        session.userId,
        userId,
        "edit_note",
        `Edited admin note on ${targetUser.email}`,
        ip,
      );
      return NextResponse.json({ success: true });
    }

    case "delete_note": {
      if (!noteId)
        return NextResponse.json({ error: "noteId required" }, { status: 400 });
      const deletable = await loadEditableNote(noteId, userId, session);
      if (!deletable.ok) return deletable.response;
      const deleted = await pool.query(
        "DELETE FROM admin_user_notes WHERE id = $1 AND user_id = $2",
        [noteId, userId],
      );
      if (deleted.rowCount === 0)
        return NextResponse.json({ error: "Note not found" }, { status: 404 });
      await logAction(
        session.userId,
        userId,
        "delete_note",
        `Deleted admin note on ${targetUser.email}`,
        ip,
      );
      return NextResponse.json({ success: true });
    }

    case "clear_avatar": {
      await deleteAvatarFilesIfLocal(userId);
      await pool.query(
        "UPDATE users SET avatar_url = NULL, updated_at = NOW() WHERE id = $1",
        [userId],
      );
      await logAction(
        session.userId,
        userId,
        "clear_avatar",
        `Cleared avatar for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "avatarCleared");
      return NextResponse.json({ success: true });
    }

    case "gift_subscription": {
      if (!giftPlan || !giftEndDate) {
        return NextResponse.json(
          { error: "giftPlan and giftEndDate required" },
          { status: 400 },
        );
      }
      const validPlans = getPaidPlans().map((p) => p.id);
      if (!validPlans.includes(giftPlan)) {
        return NextResponse.json(
          { error: "Invalid plan. Must be one of: " + validPlans.join(", ") },
          { status: 400 },
        );
      }
      const expiresAt = new Date(giftEndDate);
      if (isNaN(expiresAt.getTime())) {
        return NextResponse.json(
          { error: "Invalid giftEndDate" },
          { status: 400 },
        );
      }
      // Checked before anything is written. A past expiry used to be accepted:
      // the active gift was revoked, a row that had already expired took its
      // place, and the account dropped to its own plan while the panel
      // reported success. A mistyped date destroyed the gift it meant to edit.
      if (expiresAt.getTime() <= Date.now()) {
        return NextResponse.json(
          { error: "giftEndDate must be in the future." },
          { status: 400 },
        );
      }
      // Revoke any existing active gift first, then insert new one
      await pool.query(
        "UPDATE gifted_subscriptions SET revoked_at = NOW(), revoked_by = $2 WHERE user_id = $1 AND revoked_at IS NULL",
        [userId, session.userId],
      );
      // `active` is the database's own reading of the new row, on the clock
      // every reader of gifted_subscriptions compares against, so the badge
      // below follows what the account actually has.
      const insertedGift = await pool.query<{ active: boolean }>(
        "INSERT INTO gifted_subscriptions (user_id, plan, expires_at, gifted_by) VALUES ($1, $2, $3, $4) RETURNING expires_at > NOW() AS active",
        [userId, giftPlan, expiresAt, session.userId],
      );
      const giftIsActive = insertedGift.rows[0]?.active === true;

      // Award premium badge if they don't already have it, and only for a
      // gift that is in force.
      const premiumBadgeGift = giftIsActive
        ? await pool.query(
            "SELECT id FROM badges WHERE name = 'premium' LIMIT 1",
          )
        : { rows: [] };
      if (premiumBadgeGift.rows.length > 0) {
        const badgeIdGift = premiumBadgeGift.rows[0].id;
        const existingBadgeGift = await pool.query(
          "SELECT 1 FROM user_badges WHERE user_id = $1 AND badge_id = $2",
          [userId, badgeIdGift],
        );
        if (existingBadgeGift.rows.length === 0) {
          await pool.query(
            "INSERT INTO user_badges (user_id, badge_id, awarded_by, awarded_at) VALUES ($1, $2, $3, NOW())",
            [userId, badgeIdGift, session.userId],
          );
        }
      }

      await logAction(
        session.userId,
        userId,
        "gift_subscription",
        `Gifted ${giftPlan} plan until ${expiresAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`,
        ip,
      );
      const giftValues = {
        value: getPlanById(giftPlan)?.name || giftPlan,
        date:
          createFormatters(recipientLocale).date(expiresAt) ??
          expiresAt.toISOString(),
      };
      await noticeAccountChange(userId, "giftGranted", giftValues);
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "giftGranted",
        giftValues,
      );
      return NextResponse.json({ success: true });
    }

    case "revoke_gift": {
      await pool.query(
        "UPDATE gifted_subscriptions SET revoked_at = NOW(), revoked_by = $2 WHERE user_id = $1 AND revoked_at IS NULL",
        [userId, session.userId],
      );

      // Revoke premium badge if user is on free plan (no paid subscription)
      if (targetUser.plan === "free" || !targetUser.plan) {
        const premiumBadgeRevoke = await pool.query(
          "SELECT id FROM badges WHERE name = 'premium' LIMIT 1",
        );
        if (premiumBadgeRevoke.rows.length > 0) {
          await pool.query(
            "DELETE FROM user_badges WHERE user_id = $1 AND badge_id = $2",
            [userId, premiumBadgeRevoke.rows[0].id],
          );
        }
      }

      await logAction(
        session.userId,
        userId,
        "revoke_gift",
        `Revoked gifted subscription from ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "giftRevoked");
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "giftRevoked",
      );
      return NextResponse.json({ success: true });
    }

    case "grant_credits": {
      const validated = validateGrantCreditsInput({
        creditType,
        amount,
        reason,
      });
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      const {
        creditType: grantType,
        amount: grantAmount,
        reason: grantReason,
      } = validated.value;
      const grantResult = await applyCreditGrant(
        userId,
        grantType,
        grantAmount,
      );
      await logAction(
        session.userId,
        userId,
        "grant_credits",
        `Granted ${formatGrantAmount(grantType, grantAmount)} of ${ADMIN_CREDIT_TYPES[grantType].label} to ${targetUser.email}: ${grantReason}`,
        ip,
      );
      const grantValues = { kind: grantType, amount: grantAmount };
      await noticeAccountChange(userId, "creditsGranted", grantValues);
      await mailAccountNotice(
        notifyUser,
        targetUser.email,
        recipientLocale,
        targetUser.name || targetUser.email,
        "creditsGranted",
        grantValues,
      );
      return NextResponse.json({
        success: true,
        balance: grantResult.balance,
        ...(grantResult.balanceMinutes !== undefined
          ? { balanceMinutes: grantResult.balanceMinutes }
          : {}),
      });
    }

    // The correction for a wrong grant. A typo such as 2,000,000 tokens for
    // 200,000 is real, non-expiring balance, and the only undo used to be SQL:
    // no audit row, and nothing to stop it going negative. Password-gated like
    // the grant it reverses, clamped at zero, and the reason and both balances
    // go in the audit row.
    case "adjust_credits": {
      const validated = validateAdjustCreditsInput({
        creditType,
        amount,
        reason,
      });
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      const {
        creditType: adjustType,
        amount: adjustAmount,
        reason: adjustReason,
      } = validated.value;
      const adjustment = await applyCreditAdjustment(
        userId,
        adjustType,
        adjustAmount,
      );
      if (!adjustment) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }
      const removedLabel = formatCreditBalance(adjustType, adjustment.removed);
      const shortfall =
        adjustment.removed <
        (adjustType === "browser" ? adjustAmount * 60 : adjustAmount);
      await logAction(
        session.userId,
        userId,
        "adjust_credits",
        `Removed ${removedLabel} of ${ADMIN_CREDIT_TYPES[adjustType].label} from ${targetUser.email} (balance ${formatCreditBalance(adjustType, adjustment.balanceBefore)} to ${formatCreditBalance(adjustType, adjustment.balanceAfter)})${shortfall ? `, ${formatGrantAmount(adjustType, adjustAmount)} was asked for and the balance cannot go below zero` : ""}: ${adjustReason}`,
        ip,
      );
      if (adjustment.removed > 0) {
        const removedValues = {
          kind: adjustType,
          amount:
            adjustType === "browser"
              ? Math.floor(adjustment.removed / 60)
              : adjustment.removed,
        };
        await noticeAccountChange(userId, "creditsRemoved", removedValues);
        await mailAccountNotice(
          notifyUser,
          targetUser.email,
          recipientLocale,
          targetUser.name || targetUser.email,
          "creditsRemoved",
          removedValues,
        );
      }
      return NextResponse.json({
        success: true,
        balance: adjustment.balanceAfter,
        ...(adjustment.balanceMinutes !== undefined
          ? { balanceMinutes: adjustment.balanceMinutes }
          : {}),
        removed: adjustment.removed,
        // Shown as the toast: what actually came off, which is less than what
        // was asked for when the balance was too small.
        message:
          adjustment.removed === 0
            ? "Nothing to remove: the balance was already 0."
            : shortfall
              ? `Removed ${removedLabel}, all that was left. The balance is now 0.`
              : `Removed ${removedLabel}. The new balance is ${formatCreditBalance(adjustType, adjustment.balanceAfter)}.`,
      });
    }

    case "update_name": {
      if (name === undefined)
        return NextResponse.json({ error: "name required" }, { status: 400 });
      const safeName = (name || "").trim().slice(0, 100);
      const oldName = targetUser.name || "";
      await pool.query(
        "UPDATE users SET name = $1, updated_at = NOW() WHERE id = $2",
        [safeName || null, userId],
      );
      await logAction(
        session.userId,
        userId,
        "update_name",
        `Changed display name from "${oldName}" to "${safeName}" for ${targetUser.email}`,
        ip,
      );
      if (safeName) {
        await noticeAccountChange(userId, "name", { value: safeName });
      } else {
        await noticeAccountChange(userId, "nameCleared");
      }

      // Send email notification
      const userNameN = await getUserName(userId);
      const emailPayloadN = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameN,
        changes: [
          {
            field: "Display Name",
            oldValue: oldName || "(not set)",
            newValue: safeName || "(cleared)",
          },
        ],
        timestamp: new Date(),
      });
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadN,
        targetUser.unsubscribe_token,
      );

      return NextResponse.json({
        success: true,
        change: {
          field: "Display Name",
          oldValue: oldName || "(not set)",
          newValue: safeName || "(cleared)",
        },
      });
    }

    case "update_email": {
      if (!email || typeof email !== "string" || !email.trim()) {
        return NextResponse.json(
          { error: "Email address is required" },
          { status: 400 },
        );
      }
      const newEmail = email.trim().toLowerCase();
      const oldEmail = targetUser.email;

      // The same rule as signup, a staff invite and the profile change. The
      // hand-rolled split it replaced let whitespace, control characters and
      // an address past SMTP's 254 characters through, into the account row
      // and the audit line below.
      if (Validate.email(newEmail)) {
        return NextResponse.json(
          { error: "Invalid email format" },
          { status: 400 },
        );
      }

      // Check if email is already taken
      if (newEmail !== oldEmail) {
        const existing = await pool.query(
          "SELECT 1 FROM users WHERE LOWER(email) = $1 AND id != $2",
          [newEmail, userId],
        );
        if (existing.rows.length > 0) {
          return NextResponse.json(
            { error: "Email address is already in use" },
            { status: 409 },
          );
        }
      }

      // Replaces any change the account had waiting, in the lock order the
      // self-service change and the link click use (lib/admin/account-email.ts).
      await replaceAccountEmail(userId, newEmail);
      await logAction(
        session.userId,
        userId,
        "update_email",
        `Changed email from "${oldEmail}" to "${newEmail}"`,
        ip,
      );
      await noticeAccountChange(userId, "email", { value: newEmail });

      // Send email notification to BOTH old and new email addresses
      const userNameE = targetUser.name || oldEmail;

      // Notification to OLD email. This one is NOT routed through
      // sendNotificationIfEnabled: it is a security alert, not a courtesy
      // notice. Changing an account's email is an account-takeover primitive
      // (it redirects every future password reset), and the old address is
      // the only channel the real owner still controls, so an admin must not
      // be able to suppress it by unticking "notify user" in the panel. The
      // write above also clears email_verified_at, and the action is
      // password-gated for the calling admin via PASSWORD_GATED_ACTIONS.
      const emailPayloadOld = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameE,
        changes: [
          { field: "Email Address", oldValue: oldEmail, newValue: newEmail },
        ],
        timestamp: new Date(),
      });
      // The address no longer belongs to the account, so sendEmail cannot
      // look the owner's language up from it.
      sendEmail({
        to: oldEmail,
        ...emailPayloadOld,
      }).catch(console.error);

      // Notification to NEW email (welcome/verification)
      const emailPayloadNew = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameE,
        changes: [
          {
            field: "Email Address",
            oldValue: oldEmail,
            newValue: `${newEmail} (Please verify this email)`,
          },
        ],
        timestamp: new Date(),
      });
      await sendNotificationIfEnabled(notifyUser, newEmail, emailPayloadNew);

      return NextResponse.json({ success: true });
    }

    case "update_plan": {
      if (!plan || typeof plan !== "string") {
        return NextResponse.json({ error: "plan required" }, { status: 400 });
      }
      const validPlans = PLANS.map((p) => p.id as string);
      if (!validPlans.includes(plan)) {
        return NextResponse.json(
          { error: "Invalid plan. Must be one of: " + validPlans.join(", ") },
          { status: 400 },
        );
      }
      const oldPlan = targetUser.plan || "free";
      if (!(await writeAdminPlan(userId, plan))) {
        return NextResponse.json(
          {
            error: LIVE_SUBSCRIPTION_PLAN_ERROR,
            code: "CONFLICT",
          },
          { status: 409 },
        );
      }
      // Keeps pre_staff_plan in sync for a currently-staff target -- see
      // that function's own comment for the two bugs this prevents (a
      // manual bump permanently discarding the real original plan, or a
      // manual correction getting silently reverted on the next role
      // change). No-ops for a non-staff target.
      await syncPreStaffPlanForManualPlanChange(
        userId,
        targetUser.role || "user",
        plan,
      );
      await logAction(
        session.userId,
        userId,
        "update_plan",
        `Changed subscription plan from "${oldPlan}" to "${plan}" for ${targetUser.email}`,
        ip,
      );
      await noticeAccountChange(userId, "plan", {
        value: getPlanById(plan)?.name || plan,
      });

      // Send email notification
      const formatPlan = (p: string) => getPlanById(p)?.name || p;
      const userNameP = await getUserName(userId);
      const emailPayloadP = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameP,
        changes: [
          {
            field: "Subscription Plan",
            oldValue: formatPlan(oldPlan),
            newValue: formatPlan(plan),
          },
        ],
        timestamp: new Date(),
      });
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadP,
        targetUser.unsubscribe_token,
      );

      return NextResponse.json({
        success: true,
        change: {
          field: "Subscription Plan",
          oldValue: formatPlan(oldPlan),
          newValue: formatPlan(plan),
        },
      });
    }

    // Sends ONE consolidated "your account was updated" email covering
    // every field the admin changed in a single Save (name/plan/role,
    // plus any badges awarded). Used by user-detail-panel.tsx's
    // saveAllChanges, which calls each individual field-update action
    // (set_role/update_name/update_plan/award_badge) with
    // notifyUser:false to suppress their own per-field email, collects
    // the `change` descriptor each of those actions returns, then makes
    // this one call at the end -- instead of the user getting one email
    // per field they touched. update_email is deliberately NOT folded in
    // here: it always sends its own immediate dual notification (old +
    // new address) for account-security reasons, regardless of batching.
    // No DB write, so nothing to undo if this fails -- best-effort only.
    case "notify_account_changes": {
      const rawChanges = Array.isArray(body.changes) ? body.changes : [];
      const changes = rawChanges
        .slice(0, 20)
        .map((c: Record<string, unknown>) => ({
          field: String(c?.field ?? "").slice(0, 100),
          oldValue: String(c?.oldValue ?? "").slice(0, 200),
          newValue: String(c?.newValue ?? "").slice(0, 200),
        }))
        .filter((c: { field: string }) => c.field.length > 0);
      if (changes.length === 0) {
        return NextResponse.json({ success: true });
      }
      // One line, for the first awarded badge that has a Discord role.
      let discordRoleBadge: string | undefined;
      for (const change of changes) {
        if (
          change.field === "Badge Awarded" &&
          (await offersDiscordRole(userId, change.newValue))
        ) {
          discordRoleBadge = change.newValue;
          break;
        }
      }
      const userNameC = await getUserName(userId);
      const emailPayloadC = await adminAccountChangeEmail(recipientLocale, {
        userName: userNameC,
        changes,
        timestamp: new Date(),
        discordRoleBadge,
      });
      await sendNotificationIfEnabled(
        notifyUser,
        targetUser.email,
        emailPayloadC,
        targetUser.unsubscribe_token,
      );
      return NextResponse.json({ success: true });
    }

    // One name, not three. PASSWORD_GATED_ACTIONS holds "delete" and the
    // switch accepted two synonyms for it, so an attacker holding a stolen
    // admin session but not the admin's password could send
    // {"action":"delete_account"} and permanently purge an account with the
    // re-auth prompt never running. The panel only ever sends "delete"; the
    // other two strings in components/admin/config.ts are audit-log display
    // labels, not payloads. An unrecognised action now falls to default and
    // is answered 400 rather than executing ungated.
    case "delete": {
      // This permanently deletes a user account - use with caution!
      const userEmail = targetUser.email;
      const userName = targetUser.name || userEmail;

      // A team this account owns with other people in it would go with it.
      // Checked here before the subscription and connections go, and again
      // under the row lock inside deleteUserAccountData.
      const blockingTeams = await findBlockingTeams(pool, userId);
      if (blockingTeams.length > 0) return teamOwnershipResponse(blockingTeams);

      if (!(await cancelSubscriptionsBeforeDeletion(userId))) {
        return NextResponse.json(
          {
            error:
              "Could not cancel this account's Stripe subscription, so the account was not deleted. Try again in a minute.",
          },
          { status: 503, headers: { "Retry-After": "60" } },
        );
      }

      // Before the purge, because the rows hold the only copy of the tokens,
      // and past the refusal above, because a revoked connection cannot be
      // given back. Neither call can throw. The self-service delete route
      // does the same.
      await Promise.all([
        revokeStoredGithubToken(userId),
        revokeStoredDiscordTokens(userId),
      ]);

      // Run all deletes inside a single transaction so a mid-way failure
      // doesn't leave the user in a half-deleted state (and to avoid 33+
      // separate connections if the pool happens to be near max). The
      // previous implementation ran each DELETE on its own implicit
      // transaction, so any failure mid-sequence orphaned rows and made
      // a re-delete attempt FK-violate.
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await deleteUserAccountData(client, userId);
        await client.query("COMMIT");
      } catch (txError) {
        await client.query("ROLLBACK");
        if (txError instanceof TeamOwnershipBlockedError) {
          return teamOwnershipResponse(txError.teams);
        }
        throw txError;
      } finally {
        client.release();
      }

      // Best-effort: the user row is already gone, so an avatar file left
      // on disk would never be referenced again. Not part of the
      // transaction above (filesystem writes don't roll back with SQL).
      await deleteAvatarFilesIfLocal(userId);

      // targetUserId is null here, not userId: the user row (and every
      // pre-existing admin_audit_log row that referenced it) is already
      // gone by this point. admin_audit_log.target_user_id's FK is
      // ON DELETE SET NULL (instrumentation.ts), which only relaxes the
      // constraint for EXISTING rows when their target is deleted later --
      // it does not permit INSERTing a brand new row that references an id
      // that's already gone. Passing userId here throws a foreign-key
      // violation on every single delete: logAuditAction
      // (lib/auth/authorization.ts) has no internal try/catch, and PATCH
      // has no outer one either, so that exception used to propagate all
      // the way to the client as a 500 -- reporting "Action failed" for a
      // delete that had, in fact, already fully committed. The email is
      // already preserved in the details string below, so nothing is lost
      // by not linking this row to a user id that no longer exists.
      await logAction(
        session.userId,
        null,
        "delete_account",
        `Permanently deleted account for ${userEmail}`,
        ip,
      );

      // Send final notification to user's email
      const emailPayloadDel = await adminAccountChangeEmail(recipientLocale, {
        userName: userName,
        changes: [
          {
            field: "Account",
            oldValue: "Active",
            newValue: "Permanently Deleted",
          },
        ],
        timestamp: new Date(),
      });
      // The account is gone, so the language is the one read before the
      // delete (recipientLocale), carried on the payload.
      await sendNotificationIfEnabled(notifyUser, userEmail, emailPayloadDel);

      return NextResponse.json({ success: true });
    }

    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
});
