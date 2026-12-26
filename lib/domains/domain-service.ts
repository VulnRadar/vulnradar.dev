import pool from "@/lib/database/db";
import { TOO_MANY_ATTEMPTS } from "@/lib/api/retry-in";
import { recordAuditEvent } from "@/lib/audit/record";
import {
  getAssignableTeamIds,
  getTeamResourceAccess,
} from "@/lib/auth/team-resource-access";
import { getUserPlanLimits, planLimitMessage } from "@/lib/billing/plan-limits";
import { getSetting } from "@/lib/config/runtime-config";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import {
  checkDnsVerification,
  generateVerificationToken,
  normalizeDomainInput,
} from "./verification";

/**
 * Listing, adding and checking verified domains, for the website and API v4
 * alike, so a key meets the same plan cap, limits and access rules as its
 * owner.
 */
export interface DomainRow {
  id: number;
  domain: string;
  user_id: number;
  team_id: number | null;
  status: string;
  verification_method: string;
  created_at: Date | string;
  verified_at: Date | string | null;
  last_checked_at: Date | string | null;
  last_check_error: string | null;
}

export type StoredDomain = DomainRow & { verification_token: string };

export interface DomainFailure {
  ok: false;
  status: number;
  error: string;
}

const refuse = (status: number, error: string): DomainFailure => ({
  ok: false,
  status,
  error,
});

const featureOn = async () =>
  Boolean(await getSetting("FEATURE_DOMAIN_VERIFICATION"));

const DISABLED = "Domain verification is disabled on this deployment.";

/**
 * The caller's own domains plus any assigned to a team they belong to. Same
 * "team co-membership alone is enough for read access" reasoning as webhooks.
 */
export async function listDomains(
  userId: number,
): Promise<(StoredDomain & { usableForScanning: boolean })[]> {
  // user_id rides along because this list mixes the caller's own domains with
  // ones a teammate verified and shared, and PATCH /domains/[id] is scoped to
  // the owner (`WHERE id = $2 AND user_id = $3`, 404 for anyone else). The
  // client needs to know which rows it may offer a team control on.
  //
  // A teammate's row is listed only while its owner is still on that team,
  // the same rule getTeamResourceAccess and lib/domains/scope.ts apply: a
  // domain somebody shared before they left is no longer the team's.
  const result = await pool.query<StoredDomain>(
    `SELECT id, domain, user_id, team_id, status, verification_method,
            created_at, verified_at, last_checked_at, last_check_error,
            verification_token
     FROM domains
     WHERE user_id = $1
        OR (team_id IN (SELECT team_id FROM team_members WHERE user_id = $1)
            AND EXISTS (SELECT 1 FROM team_members o
                         WHERE o.team_id = domains.team_id
                           AND o.user_id = domains.user_id))
     ORDER BY created_at DESC`,
    [userId],
  );

  // usableForScanning: whether this row would let the caller run an active
  // probe or a port sweep, answered by the rule lib/domains/scope.ts enforces
  // (isUrlOwnedByUser). Being able to SEE a teammate's row is not that: a
  // viewer or a manager reads every team row but cannot scan under the team,
  // and the scan form, which counted every verified row, promised them a port
  // sweep that then 403'd the whole scan
  // (gap-domain-verification-active-gating-6).
  const on = await featureOn();
  const assignable = on
    ? new Set(await getAssignableTeamIds(userId))
    : new Set<number>();
  return result.rows.map((row) => ({
    ...row,
    usableForScanning:
      on &&
      row.status === "verified" &&
      (row.user_id === userId ||
        (row.team_id !== null && assignable.has(row.team_id))),
  }));
}

/** Why this caller may not add a domain right now, asked before the body is read. */
export async function domainAddRefusal(
  userId: number,
): Promise<DomainFailure | null> {
  if (!(await featureOn())) return refuse(403, DISABLED);
  // Named so the cap the API docs quote is the cap the admin panel edits,
  // rather than a compiled number the docs can drift from (AUDIT-014#magic-08).
  const rl = await checkRateLimit({
    key: `domain-add:${userId}`,
    ...RATE_LIMITS.domainAdd,
  });
  if (rl.allowed) return null;
  return refuse(
    429,
    TOO_MANY_ATTEMPTS("domains added recently", rl.retryAfterSeconds),
  );
}

/**
 * Add a domain, pending verification. Does not require ownership proof to ADD
 * a row (that's exactly what verification is for) -- only a verified row's
 * domain/subdomain match ever grants anything (see lib/domains/scope.ts).
 * Adding an already-verified-by-someone-else domain is harmless: the new row
 * starts pending with its own distinct token, and can only reach 'verified' if
 * THIS caller can actually publish that token in DNS.
 */
export async function addDomain(
  userId: number,
  input: unknown,
): Promise<{ ok: true; created: boolean; row: StoredDomain } | DomainFailure> {
  if (!input || typeof input !== "string") {
    return refuse(400, "Domain is required.");
  }
  const normalized = normalizeDomainInput(input);
  if (!normalized.ok || !normalized.domain) {
    return refuse(400, normalized.error || "Not a valid domain.");
  }

  const existing = await pool.query<StoredDomain>(
    `SELECT id, domain, user_id, team_id, status, verification_method, created_at,
            verified_at, last_checked_at, last_check_error, verification_token
     FROM domains WHERE user_id = $1 AND domain = $2`,
    [userId, normalized.domain],
  );
  if (existing.rows.length > 0) {
    return { ok: true, created: false, row: existing.rows[0] };
  }

  // The plan's verified-domain allowance counts every domain the account
  // has added, verified or pending. Re-checked inside the INSERT so two
  // requests at once cannot both take the last slot. -1 (only the pre-4.0
  // floor still produces it) and billing off mean no cap.
  const limits = await getUserPlanLimits(userId);
  const cap = limits?.verifiedDomains ?? -1;
  const token = generateVerificationToken();
  const result = await pool.query<DomainRow>(
    `INSERT INTO domains (user_id, domain, status, verification_token)
     SELECT $1, $2, 'pending', $3
      WHERE $4::int < 0
         OR (SELECT COUNT(*) FROM domains WHERE user_id = $1) < $4::int
     RETURNING id, domain, user_id, team_id, status, verification_method, created_at,
               verified_at, last_checked_at, last_check_error`,
    [userId, normalized.domain, token, cap],
  );
  const row = result.rows[0];
  if (!row) return refuse(400, planLimitMessage("Verified domains", cap));
  return {
    ok: true,
    created: true,
    row: { ...row, verification_token: token },
  };
}

/**
 * Check DNS right now for this row's verification_token and update its status.
 * Safe to call repeatedly (rate-limited, not gated to one attempt) since a user
 * fixing a typo'd TXT record needs to retry without waiting.
 */
export async function verifyDomain(
  userId: number,
  id: number | null,
): Promise<
  | { ok: true; verified: boolean; status: string; error: string | null }
  | DomainFailure
> {
  if (!(await featureOn())) return refuse(403, DISABLED);
  if (id === null) return refuse(400, "Invalid domain id.");

  // Named so the cap the API docs quote is the cap the admin panel edits,
  // rather than a compiled number the docs can drift from (AUDIT-014#magic-08).
  const rl = await checkRateLimit({
    key: `domain-verify:${userId}`,
    ...RATE_LIMITS.domainVerify,
  });
  if (!rl.allowed) {
    return refuse(
      429,
      TOO_MANY_ATTEMPTS("verification attempts", rl.retryAfterSeconds),
    );
  }

  const existing = await pool.query<{
    user_id: number;
    team_id: number | null;
    domain: string;
    verification_token: string;
    status: string;
  }>(
    `SELECT user_id, team_id, domain, verification_token, status FROM domains WHERE id = $1`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) return refuse(404, "Domain not found.");

  const access = await getTeamResourceAccess(userId, row.user_id, row.team_id);
  if (!access.canWrite) {
    return refuse(
      access.canRead ? 403 : 404,
      "You don't have permission to verify this domain.",
    );
  }

  const result = await checkDnsVerification(row.domain, row.verification_token);

  // DNS did not answer, so there is no verdict to store. Writing one would
  // flip a verified domain to reverify_failed (revoking its active-probes
  // scope) because a resolver blinked, and would restart its re-check
  // window. The row stays exactly as it was and the caller is told to retry.
  if (result.outcome === "lookup_error") return refuse(503, result.error);

  // "reverify_failed", not "failed": domains_status_check allows exactly
  // ('pending','verified','reverify_failed'), so "failed" raised a 23514 check
  // violation on every failed verification. Nothing caught it, so the UPDATE
  // rolled back and last_check_error, the one field that tells the user which
  // DNS record is wrong, was never written. lib/domains/reverify-worker.ts has
  // always used the allowed value; this route was the outlier.
  const verified = result.outcome === "verified";
  const status = verified ? "verified" : "reverify_failed";
  const error = result.outcome === "verified" ? null : result.error;
  await pool.query(
    `UPDATE domains
       SET status = $1::varchar,
           verified_at = CASE WHEN $1::varchar = 'verified' THEN NOW() ELSE verified_at END,
           last_checked_at = NOW(),
           last_check_error = $2
       WHERE id = $3`,
    [status, error, id],
  );

  // The moment a domain becomes verified, not every re-check of one that
  // already was: verifying is what unlocks active probing and the owner's
  // control over other accounts' public scans, so it is the row to find.
  if (verified && row.status !== "verified") {
    await recordAuditEvent({
      event: "domain.verified",
      adminId: userId,
      targetUserId: row.user_id,
      targetRef: id,
      metadata: { domainId: id, domain: row.domain },
    });
  }
  return { ok: true, verified, status, error };
}
