import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/database/db";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { SUCCESS_MESSAGES } from "@/lib/config/constants";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import {
  getScanResourceAccess,
  getScanTeamAccess,
  getScanTeamIds,
  parseTeamIdsInput,
  authorizeScanTeamChange,
  setScanTeams,
} from "@/lib/teams/scan-teams";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import {
  attachOwnerFindingState,
  attachOwnerNotes,
} from "@/lib/scanner/remediation-store";
import type { Vulnerability } from "@/lib/scanner/types";

type ScanRouteContext = { params: Promise<{ id: string }> };

function scanNotFound(request: Request): NextResponse {
  return ApiResponse.fail({
    code: "SCAN_NOT_FOUND",
    message: "Scan not found",
    status: 404,
    request,
  });
}

function invalidRequest(request: Request, message: string): NextResponse {
  return ApiResponse.fail({
    code: "INVALID_REQUEST",
    message,
    status: 400,
    request,
  });
}

function forbidden(request: Request, message: string): NextResponse {
  return ApiResponse.fail({
    code: "FORBIDDEN",
    message,
    status: 403,
    request,
  });
}

export const GET = versioned(
  "history.get",
  withErrorHandling(
    async (request: NextRequest, { params }: ScanRouteContext) => {
      // scoping: reading a scan requires scan:read.
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.SCAN_READ,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;
      const authedUserId = caller.userId;

      const { id } = await params;

      // Resolve the opaque public_id (or a legacy numeric id) to the scan row.
      const scan = await resolveScanRow(id);
      if (!scan) {
        return scanNotFound(request);
      }
      // checksRun, dangerScore, engineConfidence, incomplete and (for crawl
      // scans) crawl all live in here -- see lib/scanner/scan-jobs.ts's
      // finalizeScanSuccess, the same place app/api/v3/scan/status/[id]/route.ts
      // reads it from for the just-completed results view.
      const meta = scan.result_meta || {};

      // Tags (auto and user, see lib/tags/auto-tags.ts and
      // app/api/v3/scan/tags/route.ts) belong to the scan's owner, not
      // necessarily the requester -- a teammate viewing this scan below still
      // sees the owner's tags, same as they see the owner's notes.
      //
      // Issued together with the team set below: both need only the resolved scan
      // row and neither reads the other, so awaiting them in sequence was one
      // round trip spent waiting for nothing on the most-requested authenticated
      // route in the product.
      const [tagsResult, scanTeamIds] = await Promise.all([
        pool.query(
          `SELECT tag, source FROM scan_tags WHERE scan_id = $1 AND user_id = $2 ORDER BY source, tag`,
          [scan.id, scan.user_id],
        ),
        // Every team this scan is shared with. A scan used to carry at most one
        // (scan_history.team_id); the set now lives in scan_history_teams, with
        // the column kept in sync as the primary. Read once here so both the owner
        // and the team-member branch below can report it and the team-member
        // branch can decide access from it.
        getScanTeamIds(scan.id),
      ]);
      const tags = tagsResult.rows;

      // Allow if it's the user's own scan
      if (scan.user_id === authedUserId) {
        // Cross-rescan remediation: attach the owner's current per-finding
        // status (fixed / accepted_risk / ...) by stable finding_id, so a
        // finding they marked on an earlier scan of this target shows the same
        // status here. Owner-only -- deliberately NOT done in the team-member
        // branch below, since remediation tracking is private to its owner.
        const ownedFindings = await attachOwnerFindingState(
          authedUserId,
          scan.url,
          (scan.findings || []) as Vulnerability[],
        );

        return completeCall(
          caller,
          NextResponse.json({
            // Internal numeric id: the opaque public_id addresses this route, but
            // per-finding feedback (POST /api/v3/scan/feedback) keys its ownership
            // check and score-recompute on the numeric primary key, so an owner
            // viewing this scan needs it to mark a finding a false positive.
            id: scan.id,
            // The id v4 calls this scan by. Added beside the numeric id rather
            // than replacing it, so a v3 client keeps reading what it read.
            publicId: scan.public_id ?? null,
            url: scan.url,
            scannedAt: scan.scanned_at,
            duration: scan.duration,
            summary: scan.summary,
            findings: ownedFindings,
            responseHeaders: scan.response_headers || undefined,
            notes: scan.notes || "",
            userId: scan.user_id,
            authenticated: scan.authenticated || false,
            isPublic: scan.is_public !== false,
            // Which teams this scan is shared with. PATCH has always accepted a
            // team assignment but nothing ever reported the current value back, so
            // the scan actions menu had no way to show an existing assignment: it
            // opened its team picker with nothing selected on a scan that was
            // already shared. teamId is the primary team, kept for API clients
            // written against the single-team contract; teamIds is the real set.
            teamId: scanTeamIds[0] ?? null,
            teamIds: scanTeamIds,
            tags,
            // Added for v4, which must not call a scan that has not finished
            // "complete". The column defaults to completed for older rows.
            status: scan.status ?? "completed",
            ...meta,
          }),
        );
      }

      // Team access is scoped to the teams this scan is actually shared with, not
      // "any team the two users happen to share". A private personal scan (no
      // teams) is owner-only even between teammates -- getScanResourceAccess
      // returns canRead:false for it. The prior "do these two users share any
      // team" self-join leaked a teammate's private personal scans (org-isolation
      // bug, same rule PATCH/DELETE already enforce).
      const access = await getScanTeamAccess(
        authedUserId,
        scan.user_id,
        scanTeamIds,
      );

      if (access.canRead) {
        // Team-scoped read: allow access but don't show delete option
        return completeCall(
          caller,
          NextResponse.json({
            id: scan.id,
            publicId: scan.public_id ?? null,
            url: scan.url,
            scannedAt: scan.scanned_at,
            duration: scan.duration,
            summary: scan.summary,
            findings: await attachOwnerNotes(
              scan.user_id,
              scan.url,
              (scan.findings || []) as Vulnerability[],
            ),
            responseHeaders: scan.response_headers || undefined,
            notes: scan.notes || "",
            userId: scan.user_id,
            authenticated: scan.authenticated || false,
            isPublic: scan.is_public !== false,
            teamId: scanTeamIds[0] ?? null,
            teamIds: scanTeamIds,
            tags,
            status: scan.status ?? "completed",
            ...meta,
          }),
        );
      }

      // Not authorized to view this scan
      return scanNotFound(request);
    },
  ),
);

export const PATCH = versioned(
  "history.update",
  withErrorHandling(
    async (request: NextRequest, { params }: ScanRouteContext) => {
      // scoping: editing a scan's notes/visibility is a mutation, not a
      // destructive delete -- requires scan:write.
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.SCAN_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;
      const authedUserId = caller.userId;

      const { id } = await params;
      const read = await readJsonObject(request);
      if (!read.ok) return read.response;
      const body = read.data;
      const { notes, isPublic } = body;

      const hasNotes = notes !== undefined;
      const hasIsPublic = isPublic !== undefined;

      // Team assignment. `teamIds: number[]` is a full replacement set; the
      // original `teamId: number | null` is still accepted and means the same as
      // a one- or zero-element array, since this is a public API route and
      // clients written against the single-team contract must keep working.
      const parsedTeams = parseTeamIdsInput(body);
      if (!parsedTeams.ok) {
        return invalidRequest(request, parsedTeams.error);
      }
      const hasTeams = parsedTeams.provided;

      if (!hasNotes && !hasIsPublic && !hasTeams) {
        return invalidRequest(request, "Nothing to update");
      }
      if (hasNotes && typeof notes !== "string") {
        return invalidRequest(request, "Invalid notes");
      }
      if (hasIsPublic && typeof isPublic !== "boolean") {
        return invalidRequest(request, "Invalid isPublic");
      }

      const scan = await resolveScanRow(id);
      if (!scan) {
        return scanNotFound(request);
      }

      // anti-enumeration: a caller with no relationship to this scan at all
      // (not the owner, not a co-member of its team) gets the same 404 as a
      // truly nonexistent id -- matches this route's GET/DELETE and every
      // other per-resource route in this codebase, so a stranger can never
      // use the 403-vs-404 split to learn a scan id is real. Only once
      // canRead is true (they already know it exists, e.g. via GET) does a
      // write-permission failure become an informative 403.
      const access = await getScanResourceAccess(authedUserId, scan);
      if (!access.canRead) {
        return scanNotFound(request);
      }

      // Team sharing (org isolation, AUDIT-010 #273): only the scan's own owner
      // may change which teams it is shared with -- a team member with write
      // access to a shared scan can still edit its notes, but
      // re-pointing it at a different team is an ownership decision, not a
      // collaboration one.
      if (hasTeams && authedUserId !== scan.user_id) {
        return forbidden(
          request,
          "Only the scan's owner can change its team assignment.",
        );
      }
      let currentTeamIds: number[] = [];
      if (hasTeams) {
        currentTeamIds = await getScanTeamIds(scan.id);
        // Both directions are gated. Because teamIds is a replacement set,
        // omitting a team is how you remove it, so checking only the additions
        // would let a caller drop a team they do not manage just by leaving it
        // out of the array.
        const allowed = await authorizeScanTeamChange(
          authedUserId,
          currentTeamIds,
          parsedTeams.teamIds,
        );
        if (!allowed.ok) {
          return invalidRequest(request, allowed.error);
        }
      }

      if ((hasNotes || hasIsPublic) && !access.canWrite) {
        return forbidden(
          request,
          "You do not have permission to modify this scan.",
        );
      }

      // Visibility decides whether the scan is published under its owner's
      // name (public reports, host reputation, a badge), so like the team set
      // it is the owner's decision. A teammate with write access used to be
      // able to flip it (sec-authz-2); notes stay a collaboration.
      if (hasIsPublic && authedUserId !== scan.user_id) {
        return forbidden(
          request,
          "Only the scan's owner can change who sees it.",
        );
      }

      // The team set is not a scan_history column any more, so it is written
      // separately (setScanTeams rewrites scan_history_teams and re-points the
      // primary-team column in one statement). Done before the column UPDATE so a
      // teams-only PATCH still has something to report back below.
      if (hasTeams) {
        await setScanTeams(scan.id, parsedTeams.teamIds);
      }

      // Built dynamically so a notes-only or isPublic-only PATCH (the toggle
      // in components/scanner/scan-actions-menu.tsx never sends notes)
      // doesn't have to send the field it isn't changing. Access was already
      // decided above, so the WHERE clause only needs the id.
      const setClauses: string[] = [];
      const values: unknown[] = [];
      if (typeof notes === "string") {
        setClauses.push(`notes = $${values.length + 1}`);
        values.push(notes.slice(0, 2000));
      }
      if (typeof isPublic === "boolean") {
        setClauses.push(`is_public = $${values.length + 1}`);
        values.push(isPublic);
      }

      // A teams-only PATCH leaves nothing for the column UPDATE to set, and
      // `SET ` with an empty clause list is a syntax error rather than a no-op,
      // so the row is read back instead of written.
      const result = setClauses.length
        ? await pool.query(
            `UPDATE scan_history SET ${setClauses.join(", ")}
     WHERE id = $${values.length + 1}
     RETURNING id, notes, is_public, team_id`,
            [...values, scan.id],
          )
        : await pool.query(
            `SELECT id, notes, is_public, team_id FROM scan_history WHERE id = $1`,
            [scan.id],
          );

      if (result.rows.length === 0) {
        return scanNotFound(request);
      }

      // A scan just turned private: if it was still the source of the current
      // host_reputation row for its host, that row must stop reflecting it.
      // Deleting rather than re-deriving "the next most recent public scan"
      // (which would need a new query) leaves the public /host/[hostname] page
      // showing "not scanned yet" until the next public scan of that host
      // repopulates it. Scoped by source_scan_id, not host, so this never
      // touches a different scan's reputation row -- and it's a no-op if this
      // scan wasn't the current source (already superseded, or never public).
      if (isPublic === false) {
        await pool.query(
          `DELETE FROM host_reputation WHERE source_scan_id = $1`,
          [scan.id],
        );

        // Revoke the share link too, which is what the API documentation has
        // always promised ("Turning isPublic off revokes any existing share
        // link", lib/api/openapi-spec.ts) and what this route never did.
        //
        // The reader at app/api/v3/shared/[token]/route.ts matches on
        // share_token_hash and expiry with no is_public predicate, deliberately:
        // a share link is its own capability, so a scan that was never public can
        // still be shared by URL. The consequence was that marking a scan private
        // left the link fully live, serving findings, response headers and notes
        // to anyone holding it, while the owner had been told it was revoked.
        //
        // share_token_hash is a generated column over share_token, so clearing
        // the token clears the hash with it and no existing URL can resolve.
        // share_expires_at goes too, so a later re-share starts from a clean
        // state rather than inheriting an old expiry.
        await pool.query(
          `UPDATE scan_history
          SET share_token = NULL, share_expires_at = NULL
        WHERE id = $1`,
          [scan.id],
        );
      }

      // teamIds is reported whether or not this PATCH changed it, so a client
      // never has to work out whether an absent field means "unchanged" or
      // "shared with nobody". A PATCH that did change it already knows the
      // answer without going back to the database.
      const responseTeamIds = hasTeams
        ? parsedTeams.teamIds
        : await getScanTeamIds(scan.id);

      return completeCall(
        caller,
        NextResponse.json({
          notes: result.rows[0].notes,
          isPublic: result.rows[0].is_public,
          // teamId stays in the response for clients written against the
          // single-team contract: it is the primary team, the first of teamIds.
          teamId: result.rows[0].team_id ?? null,
          teamIds: responseTeamIds,
        }),
      );
    },
  ),
);

export const DELETE = versioned(
  "history.delete",
  withErrorHandling(
    async (request: NextRequest, { params }: ScanRouteContext) => {
      // scoping: deleting an individual scan is destructive -- requires
      // scan:delete, deliberately excluded from a newly created key's default
      // scopes.
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.SCAN_DELETE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;
      const authedUserId = caller.userId;

      const { id } = await params;

      const scan = await resolveScanRow(id);
      if (!scan) {
        return scanNotFound(request);
      }

      const access = await getScanResourceAccess(authedUserId, scan);
      // anti-enumeration: see the matching comment in PATCH above -- no
      // relationship at all reads as "not found," same as a nonexistent id.
      if (!access.canRead) {
        return scanNotFound(request);
      }
      if (!access.canWrite) {
        return forbidden(
          request,
          "You do not have permission to delete this scan.",
        );
      }

      // Purge the public reputation cache this scan populated BEFORE deleting the
      // scan row -- otherwise the cascade nulls host_reputation.source_scan_id and
      // orphans the findings copy, which keeps serving on the unauthenticated /host
      // and reputation endpoints. Mirrors the private-toggle purge above.
      await pool.query(
        `DELETE FROM host_reputation WHERE source_scan_id = $1`,
        [scan.id],
      );

      const result = await pool.query(
        `DELETE FROM scan_history WHERE id = $1 RETURNING id`,
        [scan.id],
      );

      if (result.rows.length === 0) {
        return scanNotFound(request);
      }

      return completeCall(
        caller,
        NextResponse.json({
          success: true,
          message: SUCCESS_MESSAGES.DELETED,
        }),
      );
    },
  ),
);
