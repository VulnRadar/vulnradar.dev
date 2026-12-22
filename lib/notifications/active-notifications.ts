import { firstPaint } from "@/lib/database/first-paint";
import pool from "@/lib/database/db";
import { getSession } from "@/lib/auth";
import { requireAdmin, requireStaff } from "@/lib/auth/authorization";

/**
 * The site notifications this request's visitor is in the audience for. Used
 * by the active-notifications route and by the root layout, which renders the
 * banners in the first HTML so they do not arrive with the API answer and push
 * the whole page down.
 */
export async function loadActiveNotifications() {
  // Derive audience privilege from the SERVER session, never from client
  // query params. The old handler bound `?authenticated=true&staff=true`
  // straight into the SQL audience gate, so any caller could self-elevate
  // to receive staff/admin-only broadcasts. The session cookie is the only
  // trustworthy source of who the caller is.
  const session = await getSession();
  const isAuthenticated = !!session?.userId;

  // The same two gates every staff and admin route uses, rather than the
  // role string on the session. Those read the role from the account row
  // and apply ENFORCE_STAFF_2FA, so a staff account the policy has shut out
  // of the panel is not still handed the notices written for staff (an
  // incident note, a credential rotation). "Admins only" is the admin tier
  // and above, the line requireAdmin() draws; requireStaff() alone is true
  // for support, billing, ops and the rest.
  const isStaff = isAuthenticated && (await requireStaff()) !== null;
  const isAdmin = isStaff && (await requireAdmin()) !== null;

  // Audience logic:
  // - "all" = everyone
  // - "authenticated" = logged in users only
  // - "unauthenticated" = guests only
  // - "staff" = any staff role
  // - "admin" = admin and super_admin only
  const result = await pool.query(
    `SELECT id, cookie_id, title, message, type, variant, audience, path_pattern, is_active,
            is_dismissible, dismiss_duration_hours, action_label, action_url, action_external,
            action_label_2, action_url_2, action_external_2, priority
     FROM admin_notifications
     WHERE is_active = true
     AND (starts_at IS NULL OR starts_at <= $1)
     AND (ends_at IS NULL OR ends_at > $1)
     AND (
       audience = 'all'
       OR (audience = 'authenticated' AND $2)
       OR (audience = 'unauthenticated' AND NOT $2)
       OR (audience = 'staff' AND $3)
       OR (audience = 'admin' AND $4)
     )
     ORDER BY priority DESC, created_at DESC`,
    [new Date(), isAuthenticated, isStaff, isAdmin],
  );
  return result.rows;
}

/**
 * The visitor's banners for the root layout. Every page waits for this, so a
 * database that is slow or gone costs the first paint its banner and nothing
 * else: the client's own fetch still brings it.
 */
export async function loadFirstPaintBanners() {
  const rows = await firstPaint("banners", loadActiveNotifications, []);
  return rows.filter((n) => n.type === "banner");
}
