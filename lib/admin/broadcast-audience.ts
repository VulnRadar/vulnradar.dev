import pool from "@/lib/database/db";
import {
  BROADCAST_FALLBACK_COLUMN,
  isNotificationColumn,
  isSecurityColumn,
  optedInCondition,
  type NotificationColumn,
} from "@/lib/notifications/columns";

/** The address a "specific address" segment names, as it is stored and
 *  compared: trimmed and lower-cased. */
export function specificAddressOf(segment: unknown): string | null {
  if (typeof segment !== "string" || !segment.startsWith("email:")) {
    return null;
  }
  return segment.slice("email:".length).trim().toLowerCase();
}

export interface BroadcastAudience {
  /** The notification_preferences JOIN, or "" when no preference applies. */
  join: string;
  /** WHERE conditions over `u` (and `np`), joined with AND. */
  conditions: string[];
  params: unknown[];
  /** Set when the segment names one address. */
  specificAddress: string | null;
  /** The column the one-click unsubscribe link turns off. */
  unsubscribeColumn: NotificationColumn;
}

/**
 * Who a broadcast's segment_filter reaches, as SQL over `users u`.
 *
 * One builder for the delivery walk and for the counts the list and the
 * confirms show, so "this reaches 120 people" is computed by the same WHERE
 * that then mails them.
 */
export function selectBroadcastAudience(
  segmentFilter: unknown,
): BroadcastAudience {
  const filter =
    segmentFilter && typeof segmentFilter === "object"
      ? (segmentFilter as { segment?: unknown; preference_col?: unknown })
      : null;
  const segment = filter ? filter.segment : segmentFilter;
  const prefCol = filter?.preference_col;
  const safeCol = isNotificationColumn(prefCol) ? prefCol : null;

  // A disabled account is never mailed, whatever the segment. disabled_at was
  // checked by nothing here, so an account staff had shut down kept receiving
  // every broadcast.
  const conditions: string[] = [
    "u.email_verified_at IS NOT NULL",
    "u.disabled_at IS NULL",
  ];
  const params: unknown[] = [];
  const specificAddress = specificAddressOf(segment);

  if (segment && segment !== "all") {
    if (segment === "premium") {
      conditions.push("u.plan != 'free'");
    } else if (
      segment === "free" ||
      segment === "core_supporter" ||
      segment === "pro_supporter" ||
      segment === "elite_supporter"
    ) {
      params.push(segment);
      conditions.push(`u.plan = $${params.length}`);
    } else if (specificAddress !== null) {
      // LOWER on both sides. users.email keeps whatever capitalisation the
      // account signed up with, so "Alice@Example.com" typed against a row
      // stored as "alice@example.com" matched nobody and the broadcast was
      // still marked sent. Drafts saved before create lower-cased the address
      // are covered by lower-casing it here as well.
      params.push(specificAddress);
      conditions.push(`LOWER(u.email) = $${params.length}`);
    }
  }
  // Every audience is gated on a preference. With no category chosen the
  // filter used to be skipped entirely, so the Unsubscribe link in one
  // broadcast did not stop the next: the default is now the announcements
  // column, which is also the one that link turns off. A single named address
  // is the one way past it, and only when no category was picked, because an
  // admin writing to one person is not sending bulk mail.
  //
  // A user with no preferences row has not chosen, so they get the schema
  // default for the column. "No row" used to mean "opted in" for every
  // column, which put people who never saved a preference into an audience
  // filtered on Tips & Guides, an opt-in category.
  const audienceCol: NotificationColumn | null =
    safeCol ?? (specificAddress !== null ? null : BROADCAST_FALLBACK_COLUMN);
  if (audienceCol) {
    conditions.push(optedInCondition(audienceCol));
  }

  return {
    join: audienceCol
      ? "LEFT JOIN notification_preferences np ON np.user_id = u.id"
      : "",
    conditions,
    params,
    specificAddress,
    unsubscribeColumn:
      safeCol && !isSecurityColumn(safeCol)
        ? safeCol
        : BROADCAST_FALLBACK_COLUMN,
  };
}

export interface AudienceCounts {
  /** Everyone the segment reaches right now. */
  audience: number;
  /** In the audience with no delivery row yet: never mailed this broadcast. */
  newRecipients: number;
  /** In the audience with a failed delivery, which the next send retries. */
  failed: number;
  /** In the audience and already delivered. A send never mails them again. */
  alreadySent: number;
  /** Claimed by a send that has not finished (or died mid-handshake). */
  pending: number;
  /** What a send or resend started now would actually mail. */
  toReach: number;
}

/**
 * The audience of one broadcast, split by what has happened to each person.
 *
 * A LEFT JOIN onto this message's delivery rows rather than a second count
 * of broadcast_recipients, because the rows that matter are the audience as
 * it stands today: someone who received it and has since unsubscribed is not
 * in the audience any more and is not counted anywhere.
 */
export async function countBroadcastAudience(
  messageId: number,
  segmentFilter: unknown,
): Promise<AudienceCounts> {
  const { join, conditions, params } = selectBroadcastAudience(segmentFilter);
  const result = await pool.query<{
    audience: number;
    new_recipients: number;
    failed: number;
    already_sent: number;
    pending: number;
  }>(
    `SELECT COUNT(*)::int AS audience,
            COUNT(*) FILTER (WHERE br.status IS NULL)::int AS new_recipients,
            COUNT(*) FILTER (WHERE br.status = 'failed')::int AS failed,
            COUNT(*) FILTER (WHERE br.status = 'pending')::int AS pending,
            COUNT(*) FILTER (
              WHERE br.status IS NOT NULL AND br.status NOT IN ('failed', 'pending')
            )::int AS already_sent
       FROM users u
       ${join}
       LEFT JOIN broadcast_recipients br
         ON br.message_id = $${params.length + 1} AND br.user_id = u.id
      WHERE ${conditions.join(" AND ")}`,
    [...params, messageId],
  );
  const row = result.rows[0];
  const audience = row?.audience ?? 0;
  const newRecipients = row?.new_recipients ?? 0;
  const failed = row?.failed ?? 0;
  return {
    audience,
    newRecipients,
    failed,
    alreadySent: row?.already_sent ?? 0,
    pending: row?.pending ?? 0,
    toReach: newRecipients + failed,
  };
}

/** Why a send that would reach nobody was refused, in the operator's terms. */
export function emptyAudienceError(segmentFilter: unknown): string {
  const { specificAddress } = selectBroadcastAudience(segmentFilter);
  return specificAddress !== null
    ? `No verified, active account with the address ${specificAddress} can receive this broadcast. Nothing was sent.`
    : "Nobody in this audience can receive this broadcast: no verified, active account matches it and is opted in. Nothing was sent.";
}
