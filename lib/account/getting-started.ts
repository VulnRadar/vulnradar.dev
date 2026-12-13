/**
 * The getting-started checklist: which of the first steps this account has
 * taken, read from what the account already holds. Nothing is recorded to
 * produce it, and dismissing the list is the client's (me.uiState).
 *
 * A step whose feature is switched off on this deployment is left out rather
 * than shown undone, because it can never be done here. The flags are the
 * server-side settings each feature's own API refuses on, the same ones
 * lib/config/feature-surfaces.ts hides the matching UI by.
 */
import pool from "@/lib/database/db";
import { getSettings } from "@/lib/config/runtime-config";

export const GETTING_STARTED_ITEMS = [
  "firstScan",
  "verifiedDomain",
  "watching",
  "alertChannel",
  "twoFactor",
  "apiOrCi",
] as const;

export type GettingStartedItemId = (typeof GETTING_STARTED_ITEMS)[number];

export interface GettingStartedItem {
  id: GettingStartedItemId;
  done: boolean;
}

const ITEM_FEATURE = {
  verifiedDomain: "FEATURE_DOMAIN_VERIFICATION",
  watching: "FEATURE_SCHEDULED_SCANS",
  alertChannel: "FEATURE_WEBHOOKS",
  apiOrCi: "FEATURE_API_KEYS",
} as const satisfies Partial<Record<GettingStartedItemId, string>>;

/**
 * One round trip. A scan from the API is how the CLI and the CI templates
 * show up too: all three authenticate with a key and store source 'api'.
 */
export const GETTING_STARTED_SQL = `
  SELECT
    EXISTS (SELECT 1 FROM scan_history
             WHERE user_id = u.id AND status = 'completed') AS "firstScan",
    EXISTS (SELECT 1 FROM domains
             WHERE user_id = u.id AND status = 'verified') AS "verifiedDomain",
    EXISTS (SELECT 1 FROM scheduled_scans
             WHERE user_id = u.id AND active) AS "watching",
    EXISTS (SELECT 1 FROM webhooks
             WHERE user_id = u.id AND active) AS "alertChannel",
    (u.totp_enabled OR u.two_factor_method = 'email') IS TRUE AS "twoFactor",
    (EXISTS (SELECT 1 FROM api_keys
              WHERE user_id = u.id AND revoked_at IS NULL)
     OR EXISTS (SELECT 1 FROM scan_history
                 WHERE user_id = u.id AND source = 'api')) AS "apiOrCi"
  FROM users u WHERE u.id = $1`;

export async function getGettingStarted(
  userId: number,
): Promise<GettingStartedItem[]> {
  const [settings, { rows }] = await Promise.all([
    getSettings(Object.values(ITEM_FEATURE)),
    pool.query<Record<GettingStartedItemId, boolean>>(GETTING_STARTED_SQL, [
      userId,
    ]),
  ]);
  const done = rows[0];
  return GETTING_STARTED_ITEMS.filter((id) => {
    const feature = ITEM_FEATURE[id as keyof typeof ITEM_FEATURE];
    return feature === undefined || settings[feature] === true;
  }).map((id) => ({ id, done: done?.[id] === true }));
}
