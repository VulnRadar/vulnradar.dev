import { NextRequest, NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { getTeamResourceAccess } from "@/lib/auth/team-resource-access";
import {
  addDomain,
  domainAddRefusal,
  listDomains,
} from "@/lib/domains/domain-service";
import {
  verificationRecordName,
  verificationRecordValue,
} from "@/lib/domains/verification";

/** GET /api/v3/domains: see listDomains. */
export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const rows = await listDomains(session.userId);
  return NextResponse.json({
    domains: rows.map(({ verification_token: token, ...row }) => ({
      ...row,
      verificationRecordName: verificationRecordName(row.domain),
      // The value ends up in public DNS, so its owner may read it back until
      // the domain verifies. Not a teammate, not staff impersonating them.
      ...(row.user_id === session.userId &&
        !session.impersonatedBy &&
        row.status !== "verified" && {
          verificationRecordValue: verificationRecordValue(token),
        }),
    })),
  });
});

/** POST /api/v3/domains: add a domain, pending verification. See addDomain. */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const refusal = await domainAddRefusal(session.userId);
  if (refusal) {
    return NextResponse.json(
      { error: refusal.error },
      { status: refusal.status },
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const added = await addDomain(session.userId, parsed.data.domain);
  if (!added.ok) {
    return NextResponse.json({ error: added.error }, { status: added.status });
  }

  // The same resource shape GET returns, snake_case, straight off the row.
  // `createdAt` is kept alongside for one release so the existing optimistic
  // insert keeps working while it moves over (AUDIT-013#dup-09).
  const { verification_token: token, ...row } = added.row;
  return NextResponse.json(
    {
      ...row,
      createdAt: row.created_at,
      verificationRecordName: verificationRecordName(row.domain),
      verificationRecordValue: verificationRecordValue(token),
      ...(!added.created && { alreadyExists: true }),
    },
    { status: added.created ? 201 : 200 },
  );
});

/**
 * DELETE /api/v3/domains?id=123
 *
 * Owner-only, like PATCH /domains/[id]. This used to accept anyone the team
 * write rule let through, so any teammate with manage_scans could destroy a
 * domain somebody else had proven they own, which costs that person a new DNS
 * record and a wait to put back, although only they may decide which team it
 * is shared with (gap-domain-verification-active-gating-7). A team admin who
 * wants it out of the team un-shares it instead (PATCH /domains/[id] with
 * teamId null), which keeps the proof.
 */
export const DELETE = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const rawId = request.nextUrl.searchParams.get("id");
  if (!rawId) {
    return NextResponse.json(
      { error: "Domain id is required." },
      { status: 400 },
    );
  }
  const id = parseIdParam(rawId);
  if (id === null) {
    return NextResponse.json({ error: "Invalid domain id." }, { status: 400 });
  }

  const existing = await pool.query(
    `SELECT user_id, team_id FROM domains WHERE id = $1`,
    [id],
  );
  const row = existing.rows[0];
  if (!row) {
    return NextResponse.json({ error: "Domain not found." }, { status: 404 });
  }

  if (row.user_id !== session.userId) {
    // A teammate who can see the row is told why; anyone else learns nothing
    // about whether the id exists.
    const access = await getTeamResourceAccess(
      session.userId,
      row.user_id,
      row.team_id,
    );
    return NextResponse.json(
      access.canRead
        ? {
            error:
              "Only the person who verified this domain can remove it. A team owner or admin can stop sharing it with the team instead.",
          }
        : { error: "Domain not found." },
      { status: access.canRead ? 403 : 404 },
    );
  }

  // Scoped to the owner in the statement too, so the answer above cannot go
  // stale between the read and the write.
  await pool.query(`DELETE FROM domains WHERE id = $1 AND user_id = $2`, [
    id,
    session.userId,
  ]);
  return NextResponse.json({ success: true });
});
