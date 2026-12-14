import type { PoolClient } from "pg";
import {
  findBlockingTeams,
  TeamOwnershipBlockedError,
} from "@/lib/auth/team-ownership-guard";
import { transition } from "@/lib/referrals/ledger";
import type { ReferralState } from "@/lib/referrals/states";

/**
 * The single, exhaustive list of DELETEs that make up "permanently erase
 * this account's data" -- shared by app/api/v3/admin/route.ts's
 * delete_account handler (admin-initiated) and
 * app/api/v3/account/delete/route.ts (self-service), which used to each
 * maintain their own independent version of this list. They drifted: the
 * admin route did ~24 explicit itemized DELETEs while the self-service
 * route relied almost entirely on DB-level ON DELETE CASCADE, so a table
 * added to one path (or a CASCADE definition that didn't quite match)
 * could silently leave residual data behind depending on which route a
 * user's account went through. This function is now the only place either
 * path defines "what gets deleted," so admin-delete and self-delete are
 * identical by construction, not by two lists staying in sync by hand.
 *
 * Throws TeamOwnershipBlockedError, before it deletes anything, while the
 * account owns a team with other members (lib/auth/team-ownership-guard.ts).
 * The caller rolls back and answers with teamOwnershipResponse.
 *
 * Caller owns the transaction (BEGIN/COMMIT/ROLLBACK) and any
 * caller-specific steps before/after: cancelling the Stripe subscription
 * (cancelSubscriptionsBeforeDeletion, before the transaction, because this
 * removes the link from the account to the Stripe customer; billing_events
 * keeps the customer id on purpose, owner decision D5), capturing the user's email for a
 * notification, re-verifying a password, destroying the caller's own
 * session, writing an audit log entry, deleting on-disk avatar files
 * (not part of this SQL transaction -- filesystem writes don't roll
 * back). This function itself only ever runs SQL, ending with the
 * `users` row itself so every FK above it is already gone or nulled.
 *
 * Four tables need explicit handling because nothing links them to the account
 * by a cascading FK: scan_finding_feedback (ON DELETE SET NULL, so the URL and
 * free-text notes would outlive the account with only user_id nulled),
 * email_logs (no user_id at all, keyed only by the recipient address),
 * support_ticket_messages (SET NULL on author_user_id, so a message written on
 * a ticket shared with this account survives on a thread its owner can still
 * read) and support_ticket_shares (SET NULL on shared_by_user_id, leaving a
 * live access grant nobody is accountable for).
 *
 * tests/lib/auth/account-deletion-coverage.test.ts reads the boot schema and
 * fails when a new user-linked column is neither cascading nor handled here,
 * because the three additions above were all found the same way: by asking
 * where else the shape already fixed once still existed.
 *
 * Two known non-cascading FK columns (both nullable, no ON DELETE clause)
 * are nulled out here rather than relying on a schema-level ON DELETE
 * SET NULL, since nulling a handful of rows inline is simpler than a
 * migration for a column that's genuinely fine staying RESTRICT-by-default
 * in the general case -- it only needs handling here, at delete time.
 * broadcast_messages.created_by does NOT get the same treatment: that
 * column used to be NOT NULL with no ON DELETE clause at all (a real bug,
 * not a nullable-but-unhandled case -- it made deleting any staff account
 * that ever created a broadcast impossible, full stop, regardless of
 * which delete path was used). Fixed at the schema level instead (see
 * scripts/migrate/versions/2.0.0-to-3.0.0.mjs / instrumentation.ts): the
 * column is now nullable with ON DELETE SET NULL, so it no longer needs
 * any special handling here at all.
 */
export async function deleteUserAccountData(
  client: PoolClient,
  userId: number,
): Promise<void> {
  // First, before any DELETE: a team this account owns that other people are
  // in would go with it (DELETE FROM teams below, and the owner_id cascade),
  // taking their membership and shared scans. Here rather than in each route,
  // so every path that deletes an account inherits it. The guard's row lock
  // holds a join to one of these teams until the caller's transaction ends.
  const blocking = await findBlockingTeams(client, userId);
  if (blocking.length > 0) throw new TeamOwnershipBlockedError(blocking);

  // Sessions & auth
  await client.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
  await client.query("DELETE FROM password_reset_tokens WHERE user_id = $1", [
    userId,
  ]);
  await client.query(
    "DELETE FROM email_verification_tokens WHERE user_id = $1",
    [userId],
  );
  await client.query("DELETE FROM email_2fa_codes WHERE user_id = $1", [
    userId,
  ]);
  await client.query("DELETE FROM device_trust WHERE user_id = $1", [userId]);

  // API
  await client.query(
    "DELETE FROM api_usage WHERE api_key_id IN (SELECT id FROM api_keys WHERE user_id = $1)",
    [userId],
  );
  await client.query("DELETE FROM api_keys WHERE user_id = $1", [userId]);

  // Scans
  await client.query("DELETE FROM scan_tags WHERE user_id = $1", [userId]);
  await client.query("DELETE FROM scheduled_scans WHERE user_id = $1", [
    userId,
  ]);
  // Purge the public reputation-cache snapshots this user's scans sourced
  // BEFORE deleting the scans -- host_reputation.source_scan_id is ON DELETE SET
  // NULL, so deleting the scans first orphans the findings copy, which keeps
  // serving on the unauthenticated /host + reputation endpoints. Account
  // deletion is a stronger erasure than a single-scan delete (which already
  // does this), so the same purge applies.
  await client.query(
    "DELETE FROM host_reputation WHERE source_scan_id IN (SELECT id FROM scan_history WHERE user_id = $1)",
    [userId],
  );
  await client.query("DELETE FROM scan_history WHERE user_id = $1", [userId]);

  // Integrations
  await client.query("DELETE FROM webhooks WHERE user_id = $1", [userId]);
  await client.query("DELETE FROM discord_connections WHERE user_id = $1", [
    userId,
  ]);

  // Billing
  await client.query("DELETE FROM billing_history WHERE user_id = $1", [
    userId,
  ]);
  await client.query("DELETE FROM gifted_subscriptions WHERE user_id = $1", [
    userId,
  ]);

  // Referrals (RF10). A reward not yet paid is forfeited, through the ledger
  // so each forfeit is an event like any other move. A paid one stays. Every
  // row, paid or not, outlives the account with referrer_user_id and
  // referee_user_id nulled by their SET NULL keys, the way billing_events
  // keeps its rows: states, amounts and the keyed email digest, no person.
  // The code itself goes with the user (referral_codes cascades); its click
  // counts are keyed by code, not by user, so they are removed here.
  const unpaid = await client.query<{ id: string; state: ReferralState }>(
    `SELECT id, state FROM referrals
      WHERE referrer_user_id = $1
        AND state IN ('signed_up', 'converted', 'pending_payout')
      FOR UPDATE`,
    [userId],
  );
  for (const row of unpaid.rows) {
    await transition(client, Number(row.id), {
      from: row.state,
      to: "rejected",
      actor: { kind: "system" },
      reason: "referrer_deleted",
    });
  }
  await client.query(
    "DELETE FROM referral_click_days WHERE code IN (SELECT code FROM referral_codes WHERE user_id = $1)",
    [userId],
  );

  // Free trial claims (TR1) are kept on purpose: trial_claims.user_id is SET
  // NULL with the account and the keyed email and card digests stay, so
  // deleting an account and signing up again never earns a second trial.

  // Teams
  await client.query("DELETE FROM team_members WHERE user_id = $1", [userId]);
  await client.query("DELETE FROM team_invites WHERE invited_by = $1", [
    userId,
  ]);
  // Only teams nobody else is in reach this line: the guard above refused the
  // rest.
  await client.query("DELETE FROM teams WHERE owner_id = $1", [userId]);

  // Notifications / prefs
  await client.query(
    "DELETE FROM notification_preferences WHERE user_id = $1",
    [userId],
  );

  // Security / monitoring
  await client.query("DELETE FROM security_alerts WHERE user_id = $1", [
    userId,
  ]);
  await client.query("DELETE FROM staff_activity WHERE user_id = $1", [userId]);

  // GDPR
  await client.query("DELETE FROM data_requests WHERE user_id = $1", [userId]);

  // AI assistant history. The FK is ON DELETE SET NULL, so without an explicit
  // delete the conversation content (messages JSONB -- scanned URLs, free-text
  // prompts) would survive account deletion with only user_id nulled, purged
  // only later by the AI_CHAT_HISTORY_DAYS retention sweep. A GDPR erasure must
  // remove it now, so delete it here (every other user-content table cascades).
  await client.query("DELETE FROM ai_conversations WHERE user_id = $1", [
    userId,
  ]);

  // Scan-finding feedback. Same shape as ai_conversations above: the FK is
  // ON DELETE SET NULL, so without this the row survives with only user_id
  // nulled while still carrying finding_url (the exact URL the user scanned,
  // frequently their own domain) and notes (free text they typed into the
  // feedback dialog). It would then sit there until the unrelated
  // CLEANUP_SCAN_FINDING_FEEDBACK_RETENTION_DAYS sweep counted from the
  // feedback's own created_at, not from the deletion. A GDPR erasure must
  // remove it now.
  await client.query("DELETE FROM scan_finding_feedback WHERE user_id = $1", [
    userId,
  ]);

  // Support messages written on somebody else's ticket. A ticket the user
  // opened goes with them, because support_tickets.user_id cascades and the
  // messages hang off ticket_id. A message they wrote on a ticket that was
  // shared with them does not: support_ticket_messages.author_user_id is ON
  // DELETE SET NULL, so the body they typed survives with the authorship
  // stripped, on a thread the ticket's owner can still read. That is the same
  // shape as scan_finding_feedback directly above, found by asking where else
  // a nulled author leaves free text behind.
  await client.query(
    "DELETE FROM support_ticket_messages WHERE author_user_id = $1",
    [userId],
  );

  // Access this account granted on its own tickets. shared_with_user_id
  // cascades, so shares pointing AT them are already gone; shared_by_user_id
  // is SET NULL, which would leave a live grant with nobody accountable for
  // having made it.
  await client.query(
    "DELETE FROM support_ticket_shares WHERE shared_by_user_id = $1",
    [userId],
  );

  // Badges
  await client.query("DELETE FROM user_badges WHERE user_id = $1", [userId]);

  // Admin metadata
  await client.query("DELETE FROM admin_user_notes WHERE user_id = $1", [
    userId,
  ]);
  // De-identify rather than delete: admin_audit_log is the platform's
  // accountability record of what administrative action was taken and why
  // (privacy policy's Data Retention section documents this exact
  // behavior). Nulling target_user_id removes the row's only link back to
  // this account while keeping the entry itself -- the admin who took the
  // action, what they did, and when, all survive account deletion.
  await client.query(
    "UPDATE admin_audit_log SET target_user_id = NULL WHERE target_user_id = $1",
    [userId],
  );

  // Broadcast tracking
  await client.query("DELETE FROM broadcast_recipients WHERE user_id = $1", [
    userId,
  ]);

  // Non-cascading FK references (GDPR audit, 2026-08): these two columns
  // have no ON DELETE clause (default RESTRICT) and are nullable, so an
  // account that ever resolved a security alert or changed a system
  // setting would otherwise fail the DELETE below with a foreign-key
  // violation. Null them out first.
  await client.query(
    "UPDATE security_alerts SET resolved_by = NULL WHERE resolved_by = $1",
    [userId],
  );
  await client.query(
    "UPDATE system_settings SET updated_by = NULL WHERE updated_by = $1",
    [userId],
  );
  // broadcast_messages.sent_by tracks who last (re)sent a broadcast; unlike
  // its sibling created_by (migrated to ON DELETE SET NULL) it has a plain FK
  // with no ON DELETE, so a staff account that ever resent a broadcast would
  // otherwise FK-violate the DELETE below and could never be deleted.
  await client.query(
    "UPDATE broadcast_messages SET sent_by = NULL WHERE sent_by = $1",
    [userId],
  );
  // sessions.impersonated_by points at the admin on a *target's* session row
  // (not this user's own sessions, already deleted above), same plain-FK issue:
  // deleting an admin mid-impersonation would FK-violate without this.
  await client.query(
    "UPDATE sessions SET impersonated_by = NULL WHERE impersonated_by = $1",
    [userId],
  );

  // email_logs stores every recipient address in clear and has no user_id and
  // no FK, so nothing here reached it and nothing purged it: the deleted
  // account's address survived for CLEANUP_EMAIL_LOG_RETENTION_DAYS after the
  // erasure. Read the address off the users row (still present at this point,
  // deleted immediately below) so both delete paths get this without a
  // signature change, and purge by recipient. Case folds on every address
  // match here: an account saved with capitals still has mail logged and
  // contact forms stored under the lowercased spelling. Only a verified
  // address counts: a profile edit can put any unclaimed address on an account
  // at once, and deleting that account must not take the mail log, contact
  // messages or staff invite of whoever really holds the address with it.
  const emailRow = await client.query<{
    email: string | null;
    email_verified_at: Date | null;
  }>("SELECT email, email_verified_at FROM users WHERE id = $1", [userId]);
  const owner = emailRow.rows[0];
  const email = owner?.email_verified_at ? owner.email : null;
  if (email) {
    await client.query(
      "DELETE FROM email_logs WHERE LOWER(recipient) = LOWER($1)",
      [email],
    );
    // Contact-form submissions key on the address typed into the form, not on
    // a session, because the landing form takes messages from people with no
    // account at all. Same purge-by-recipient shape as email_logs directly
    // above, and for the same reason: nothing links these rows to the account
    // by a foreign key, so nothing would remove them.
    await client.query(
      "DELETE FROM contact_submissions WHERE LOWER(email) = LOWER($1)",
      [email],
    );
    // Staff invites addressed to this account. invited_by cascades, so an
    // invite this person SENT goes with them; one sent TO them did not,
    // because the recipient is an email address and not a foreign key. Two
    // reasons to remove it: the row holds their address alongside the role we
    // offered them, and an unaccepted invite is a live grant of that role to
    // whoever holds the link, pointed at an account that no longer exists.
    await client.query("DELETE FROM staff_invites WHERE LOWER(email) = $1", [
      email.toLowerCase(),
    ]);
  }

  // The audit rows this account wrote as staff stay: they are the record of
  // what was done to other people's accounts. They name "Former staff member"
  // and nothing else (owner decision D4: no address, no id), and admin_id goes
  // NULL, which ON DELETE SET NULL also does. The explicit detach is the belt
  // for a database where that relaxation has not applied yet: there the column
  // is still NOT NULL, the UPDATE fails with 23502, the savepoint takes it
  // back, and the old cascade removes the rows as it always did, so the
  // erasure itself never fails because of the audit table.
  //
  // What the account did as a user (a team invite, an authenticated scan, a
  // key change) is its own data, not a record of staff power, and the cascade
  // always erased it. Under SET NULL it would outlive the account with its IP
  // address and nobody's name, so it goes here as it went before. The one
  // exception is the account.self_deleted row the delete route writes in this
  // same transaction: it is the record that the deletion happened, and it
  // carries no address.
  await client.query(
    "DELETE FROM admin_audit_log WHERE admin_id = $1 AND actor_kind = 'user' AND action <> 'account.self_deleted'",
    [userId],
  );
  // The staff rows lose the IP address too: the policy promises no name,
  // address or id, and the address is the last thing that points at them.
  await client.query(
    "UPDATE admin_audit_log SET actor_label = 'Former staff member', ip_address = NULL WHERE admin_id = $1 AND actor_kind = 'staff'",
    [userId],
  );
  await client.query("SAVEPOINT audit_detach");
  try {
    await client.query(
      "UPDATE admin_audit_log SET admin_id = NULL WHERE admin_id = $1",
      [userId],
    );
    await client.query("RELEASE SAVEPOINT audit_detach");
  } catch (err) {
    await client.query("ROLLBACK TO SAVEPOINT audit_detach");
    if ((err as { code?: string }).code !== "23502") throw err;
  }

  // Finally, the user row itself. Every FK above either points at a row
  // already deleted, or has already been nulled/SET-NULL-on-delete.
  await client.query("DELETE FROM users WHERE id = $1", [userId]);
}
