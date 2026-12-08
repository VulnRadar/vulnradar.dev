/**
 * Route-level tests for GET/PATCH/DELETE /api/v3/history/[id].
 *
 * GET allows access if the scan is the caller's own OR the caller shares a
 * team with the scan's owner (a team_members self-join); anyone else gets a
 * generic 404. PATCH and DELETE now SELECT the scan's user_id/team_id
 * first, then decide via getTeamResourceAccess (org isolation, AUDIT-010
 * #273) before the mutation, which itself is scoped by id alone since
 * access was already decided. @/lib/api/api-keys and
 * @/lib/auth/team-resource-access are mocked outright here -- the latter
 * has its own dedicated suite (tests/lib/auth/team-resource-access.test.ts);
 * this suite only needs to prove the ROUTE calls it correctly and reacts
 * to its result, not re-derive its internal logic.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { SCAN_ID, expectSchema, idParams, inSpace } from "../../_contract";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockValidateApiKey = vi.fn();
const mockCheckApiKeyRateLimit = vi.fn();
const mockRecordUsage = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  UNLIMITED_API_KEY_DAILY_LIMIT: 999999,
  validateApiKey: (...args: unknown[]) => mockValidateApiKey(...args),
  checkRateLimit: (...args: unknown[]) => mockCheckApiKeyRateLimit(...args),
  recordUsage: (...args: unknown[]) => mockRecordUsage(...args),
}));

const mockGetScanResourceAccess = vi.fn();
const mockGetScanTeamAccess = vi.fn();
const mockGetScanTeamIds = vi.fn();
const mockAuthorizeScanTeamChange = vi.fn();
const mockSetScanTeams = vi.fn();
vi.mock("@/lib/teams/scan-teams", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/teams/scan-teams")>();
  return {
    // parseTeamIdsInput stays real: it is pure request parsing that this
    // route's contract (teamIds, plus the legacy teamId) is defined by, so
    // faking it would leave the contract untested. Everything replaced below
    // touches the database and has its own suite.
    ...actual,
    getScanResourceAccess: (...args: unknown[]) =>
      mockGetScanResourceAccess(...args),
    getScanTeamAccess: (...args: unknown[]) => mockGetScanTeamAccess(...args),
    getScanTeamIds: (...args: unknown[]) => mockGetScanTeamIds(...args),
    authorizeScanTeamChange: (...args: unknown[]) =>
      mockAuthorizeScanTeamChange(...args),
    setScanTeams: (...args: unknown[]) => mockSetScanTeams(...args),
  };
});

const { GET, PATCH, DELETE } = await import("@/app/api/v4/history/[id]/route");

function params(id = "55") {
  return { params: Promise.resolve({ id }) };
}

function getRequest(headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/v3/history/55", {
    method: "GET",
    headers,
  });
}

function patchRequest(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/v3/history/55", {
    method: "PATCH",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function deleteRequest(headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/v3/history/55", {
    method: "DELETE",
    headers,
  });
}

function scanRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 55,
    url: "https://example.com",
    summary: "ok",
    findings: [],
    findings_count: 0,
    duration: 100,
    scanned_at: new Date().toISOString(),
    user_id: 7,
    response_headers: null,
    notes: "",
    ...overrides,
  };
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7 });
  mockValidateApiKey.mockReset();
  mockCheckApiKeyRateLimit.mockReset();
  mockCheckApiKeyRateLimit.mockResolvedValue({
    allowed: true,
    limit: 50,
    used: 1,
    remaining: 49,
    resetsAt: new Date().toISOString(),
  });
  mockRecordUsage.mockReset();
  mockGetScanResourceAccess.mockReset();
  mockGetScanResourceAccess.mockResolvedValue({
    canRead: true,
    canWrite: true,
  });
  mockGetScanTeamAccess.mockReset();
  mockGetScanTeamAccess.mockResolvedValue({ canRead: true, canWrite: true });
  mockGetScanTeamIds.mockReset();
  mockGetScanTeamIds.mockResolvedValue([]);
  mockAuthorizeScanTeamChange.mockReset();
  mockAuthorizeScanTeamChange.mockResolvedValue({ ok: true });
  mockSetScanTeams.mockReset();
  mockSetScanTeams.mockResolvedValue(undefined);
});

describe("GET /api/v3/history/[id]", () => {
  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET(getRequest(), params());

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns the scan (with its tags) when it belongs to the caller, without a team lookup", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [scanRow({ user_id: 7 })] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ tag: "Clean", source: "auto" }],
    }); // tags lookup

    const res = await GET(getRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.url).toBe("https://example.com");
    expect(json.userId).toBe(7);
    expect(json.isPublic).toBe(true);
    expect(json.tags).toEqual([{ tag: "Clean", source: "auto" }]);
    expect(mockQuery).toHaveBeenCalledTimes(2);

    const [tagsSql, tagsParams] = mockQuery.mock.calls[1];
    expect(tagsSql).toContain(
      "FROM scan_tags WHERE scan_id = $1 AND user_id = $2",
    );
    // Resolved to the numeric primary key (55), not the raw param.
    expect(tagsParams).toEqual([55, 7]);
  });

  it("resolves an opaque public_id: matches on public_id with no numeric fallback", async () => {
    const publicId = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";
    mockQuery.mockResolvedValueOnce({ rows: [scanRow({ user_id: 7 })] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // tags lookup

    const res = await GET(getRequest(), params(publicId));

    expect(res.status).toBe(200);
    const [sql, sqlParams] = mockQuery.mock.calls[0];
    expect(sql).toContain("public_id = $1");
    // Not all-digits, so the numeric fallback param is null.
    expect(sqlParams).toEqual([publicId, null]);
  });

  it("still resolves a legacy numeric id via the fallback so old /history/55 links keep opening", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [scanRow({ user_id: 7 })] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // tags lookup

    const res = await GET(getRequest(), params("55"));

    expect(res.status).toBe(200);
    const [sql, sqlParams] = mockQuery.mock.calls[0];
    expect(sql).toContain("public_id = $1");
    expect(sql).toContain("id = $2");
    // The all-digits id populates the numeric fallback param.
    expect(sqlParams).toEqual(["55", 55]);
  });

  it("reports every team the scan is shared with so the share picker can tick them", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [scanRow({ user_id: 7, team_id: 4 })],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // tags lookup
    mockGetScanTeamIds.mockResolvedValue([4, 9]);

    const res = await GET(getRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.teamIds).toEqual([4, 9]);
    // teamId is the primary team, still reported for clients written against
    // the original single-team contract.
    expect(json.teamId).toBe(4);
  });

  it("reports an empty team set for a personal scan that is not shared with a team", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [scanRow({ user_id: 7, team_id: null })],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // tags lookup

    const res = await GET(getRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.teamIds).toEqual([]);
    expect(json.teamId).toBeNull();
  });

  it("reports isPublic false for a scan its owner marked private", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [scanRow({ user_id: 7, is_public: false })],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // tags lookup

    const res = await GET(getRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.isPublic).toBe(false);
  });

  it("returns the scan when team access grants read (scoped to the scan's own team set)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [scanRow({ user_id: 99, team_id: 3 })],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // tags lookup (owner's tags)
    mockGetScanTeamIds.mockResolvedValue([3]);
    mockGetScanTeamAccess.mockResolvedValue({
      canRead: true,
      canWrite: false,
    });

    const res = await GET(getRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.userId).toBe(99);
    expect(json.teamIds).toEqual([3]);
    // Access is decided by the scan's own owner + the teams it is actually
    // shared with, not a "share any team" join.
    expect(mockGetScanTeamAccess).toHaveBeenCalledWith(7, 99, [3]);
  });

  it("returns 404 for a scan that team access does not grant read (e.g. a private personal scan)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [scanRow({ user_id: 99, team_id: null })],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // tags lookup
    mockGetScanTeamAccess.mockResolvedValue({
      canRead: false,
      canWrite: false,
    });

    const res = await GET(getRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBe("Scan not found");
  });

  it("returns 404 when the scan doesn't exist at all", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await GET(getRequest(), params());

    expect(res.status).toBe(404);
  });

  it("authenticates via a Bearer API key and records usage", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 3,
      userId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockQuery.mockResolvedValueOnce({ rows: [scanRow({ user_id: 7 })] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // tags lookup

    const res = await GET(
      getRequest({ authorization: "Bearer vr_live_testkey" }),
      params(),
    );

    expect(res.status).toBe(200);
    expect(mockRecordUsage).toHaveBeenCalledWith(3);
  });

  it("rejects an invalid API key before querying the database", async () => {
    mockValidateApiKey.mockResolvedValue(null);

    const res = await GET(
      getRequest({ authorization: "Bearer vr_live_bad" }),
      params(),
    );

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/v3/history/[id]", () => {
  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await PATCH(patchRequest({ notes: "hi" }), params());

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a non-string notes body before touching the database", async () => {
    const res = await PATCH(patchRequest({ notes: 123 }), params());

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("updates notes for the owner's own scan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    }); // SELECT
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55, notes: "updated" }] }); // UPDATE

    const res = await PATCH(patchRequest({ notes: "updated" }), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.notes).toBe("updated");
    expect(mockGetScanResourceAccess).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ id: 55, user_id: 7, team_id: null }),
    );

    const [sql, sqlParams] = mockQuery.mock.calls[1];
    expect(sql).toContain("WHERE id = $2");
    expect(sql).not.toContain("user_id");
    expect(sqlParams).toEqual(["updated", 55]);
  });

  it("returns 404 when the scan doesn't exist at all", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); // SELECT

    const res = await PATCH(patchRequest({ notes: "hijack" }), params());
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBe("Scan not found");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("a caller with no relationship to someone else's scan gets 404, not a distinguishing 403", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99, team_id: null }],
    }); // SELECT
    mockGetScanResourceAccess.mockResolvedValue({
      canRead: false,
      canWrite: false,
    });

    const res = await PATCH(patchRequest({ notes: "hijack" }), params());
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBe("Scan not found");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("a caller with read-only access to someone else's scan gets an informative 403, not 404", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99, team_id: 4 }],
    }); // SELECT
    mockGetScanResourceAccess.mockResolvedValue({
      canRead: true,
      canWrite: false,
    });

    const res = await PATCH(patchRequest({ notes: "hijack" }), params());
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toContain("permission");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("a team member with write access can edit a team-assigned scan they don't own", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99, team_id: 4 }],
    }); // SELECT
    mockGetScanResourceAccess.mockResolvedValue({
      canRead: true,
      canWrite: true,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55, notes: "updated" }] }); // UPDATE

    const res = await PATCH(patchRequest({ notes: "updated" }), params());

    expect(res.status).toBe(200);
    expect(mockGetScanResourceAccess).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ id: 55, user_id: 99, team_id: 4 }),
    );
  });

  it("authenticates via a Bearer API key and records usage", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 3,
      userId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55, notes: "x" }] });

    const res = await PATCH(
      patchRequest({ notes: "x" }, { authorization: "Bearer vr_live_testkey" }),
      params(),
    );

    expect(res.status).toBe(200);
    expect(mockRecordUsage).toHaveBeenCalledWith(3);
  });

  it("rejects an API key missing the scan:write scope, before touching the database", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 3,
      userId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
      scopes: ["scan:read"],
    });

    const res = await PATCH(
      patchRequest({ notes: "x" }, { authorization: "Bearer vr_live_testkey" }),
      params(),
    );
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toContain("scan:write");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects an empty body with nothing to update", async () => {
    const res = await PATCH(patchRequest({}), params());

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a non-boolean isPublic body before touching the database", async () => {
    const res = await PATCH(patchRequest({ isPublic: "yes" }), params());

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("updates isPublic alone, without touching notes", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, notes: "", is_public: false }],
    });

    const res = await PATCH(patchRequest({ isPublic: false }), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.isPublic).toBe(false);

    const [sql, sqlParams] = mockQuery.mock.calls[1];
    expect(sql).toContain("is_public = $1");
    expect(sql).not.toContain("notes = ");
    expect(sql).toContain("WHERE id = $2");
    expect(sqlParams).toEqual([false, 55]);
  });

  it("updates notes and isPublic together in one query", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, notes: "updated", is_public: false }],
    });

    const res = await PATCH(
      patchRequest({ notes: "updated", isPublic: false }),
      params(),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.notes).toBe("updated");
    expect(json.isPublic).toBe(false);

    const [sql, sqlParams] = mockQuery.mock.calls[1];
    expect(sql).toContain("notes = $1");
    expect(sql).toContain("is_public = $2");
    expect(sql).toContain("WHERE id = $3");
    expect(sqlParams).toEqual(["updated", false, 55]);
  });

  it("deletes the host_reputation row it sourced when flipped from public to private", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, notes: "", is_public: false }],
    });
    mockQuery.mockResolvedValueOnce({ rowCount: 1 });

    const res = await PATCH(patchRequest({ isPublic: false }), params());

    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(4);
    const [deleteSql, deleteParams] = mockQuery.mock.calls[2];
    expect(deleteSql).toContain("DELETE FROM host_reputation");
    expect(deleteSql).toContain("source_scan_id = $1");
    expect(deleteParams).toEqual([55]);

    // Going private also revokes the share link, which the API docs have
    // always promised and this route never did. The reader matches on
    // share_token_hash with no is_public predicate, deliberately (a share
    // link is its own capability), so without this the link stayed fully
    // live while the owner had been told it was revoked.
    const [revokeSql, revokeParams] = mockQuery.mock.calls[3];
    expect(revokeSql).toContain("share_token = NULL");
    expect(revokeSql).toContain("share_expires_at = NULL");
    expect(revokeParams).toEqual([55]);
  });

  it("does not touch host_reputation when flipping from private back to public", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, notes: "", is_public: true }],
    });

    const res = await PATCH(patchRequest({ isPublic: true }), params());

    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("does not touch host_reputation for a notes-only PATCH", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55, notes: "updated" }] });

    const res = await PATCH(patchRequest({ notes: "updated" }), params());

    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("a caller with no relationship to someone else's scan gets 404 on an isPublic PATCH", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99, team_id: null }],
    });
    mockGetScanResourceAccess.mockResolvedValue({
      canRead: false,
      canWrite: false,
    });

    const res = await PATCH(patchRequest({ isPublic: false }), params());

    expect(res.status).toBe(404);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  // sec-authz-2: a teammate who can edit a team-shared scan's notes used to
  // be able to flip it public as well, publishing it under its owner's name.
  // Notes stay a collaboration; visibility is the owner's decision.
  it.each([true, false])(
    "refuses isPublic=%s from a team member with write access, writing nothing",
    async (isPublic) => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 99, team_id: 4 }],
      });
      mockGetScanResourceAccess.mockResolvedValue({
        canRead: true,
        canWrite: true,
      });

      const res = await PATCH(
        patchRequest({ notes: "kept", isPublic }),
        params(),
      );
      const json = await res.json();

      expect(res.status).toBe(403);
      expect(json.error).toBe("Only the scan's owner can change who sees it.");
      expect(mockQuery).toHaveBeenCalledTimes(1);
    },
  );

  describe("team assignment", () => {
    it("lets the owner share the scan with several teams at once", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 7, team_id: null }],
      });
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, notes: "", is_public: true, team_id: 4 }],
      }); // readback: a teams-only PATCH has no column to SET

      const res = await PATCH(patchRequest({ teamIds: [4, 9] }), params());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.teamIds).toEqual([4, 9]);
      // The whole set is written at once; teamId reports the primary.
      expect(mockSetScanTeams).toHaveBeenCalledWith(55, [4, 9]);
      expect(json.teamId).toBe(4);
    });

    it("still accepts the original single-valued teamId", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 7, team_id: null }],
      });
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, notes: "", is_public: true, team_id: 4 }],
      });

      const res = await PATCH(patchRequest({ teamId: 4 }), params());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(mockSetScanTeams).toHaveBeenCalledWith(55, [4]);
      expect(json.teamId).toBe(4);
      expect(json.teamIds).toEqual([4]);
    });

    it("lets the owner clear every team with teamIds: []", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 7, team_id: 4 }],
      });
      mockGetScanTeamIds.mockResolvedValue([4]);
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, notes: "", is_public: true, team_id: null }],
      });

      const res = await PATCH(patchRequest({ teamIds: [] }), params());
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(mockSetScanTeams).toHaveBeenCalledWith(55, []);
      expect(json.teamIds).toEqual([]);
      expect(json.teamId).toBeNull();
    });

    it("teamId: null still means the same as clearing every team", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 7, team_id: 4 }],
      });
      mockGetScanTeamIds.mockResolvedValue([4]);
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, notes: "", is_public: true, team_id: null }],
      });

      const res = await PATCH(patchRequest({ teamId: null }), params());

      expect(res.status).toBe(200);
      expect(mockSetScanTeams).toHaveBeenCalledWith(55, []);
    });

    it("puts the change past the authorization gate before writing anything", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 7, team_id: 4 }],
      });
      mockGetScanTeamIds.mockResolvedValue([4]);
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, notes: "", is_public: true, team_id: 4 }],
      });

      await PATCH(patchRequest({ teamIds: [4, 9] }), params());

      // Current set and requested set both, so the gate can see the removals
      // as well as the additions.
      expect(mockAuthorizeScanTeamChange).toHaveBeenCalledWith(7, [4], [4, 9]);
    });

    it("rejects ADDING a team the caller cannot manage_scans in", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 7, team_id: null }],
      });
      mockGetScanTeamIds.mockResolvedValue([]);
      mockAuthorizeScanTeamChange.mockResolvedValue({
        ok: false,
        error: "You cannot assign scans to that team.",
      });

      const res = await PATCH(patchRequest({ teamIds: [4] }), params());
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(json.error).toContain("cannot assign");
      expect(mockSetScanTeams).not.toHaveBeenCalled();
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("rejects REMOVING a team the caller cannot manage_scans in, even though every id left in the array is one they can", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 7, team_id: 4 }],
      });
      // Shared with 4 and 9; the request keeps 4 and silently drops 9.
      mockGetScanTeamIds.mockResolvedValue([4, 9]);
      mockAuthorizeScanTeamChange.mockResolvedValue({
        ok: false,
        error: "You cannot assign scans to that team.",
      });

      const res = await PATCH(patchRequest({ teamIds: [4] }), params());
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(json.error).toContain("cannot assign");
      // Omitting a team is how you remove it, so the gate has to see the
      // removal: without it, dropping a team you do not manage would look
      // exactly like a request that names only teams you do.
      expect(mockAuthorizeScanTeamChange).toHaveBeenCalledWith(7, [4, 9], [4]);
      expect(mockSetScanTeams).not.toHaveBeenCalled();
    });

    it("rejects a request that sends both teamId and teamIds", async () => {
      const res = await PATCH(
        patchRequest({ teamId: 4, teamIds: [9] }),
        params(),
      );
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(json.error).toContain("not both");
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("rejects a teamIds array that is not an array of positive ints", async () => {
      const res = await PATCH(patchRequest({ teamIds: [0] }), params());

      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("rejects a team member (non-owner) trying to reassign someone else's scan, even with write access", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ id: 55, user_id: 99, team_id: 4 }],
      });
      mockGetScanResourceAccess.mockResolvedValue({
        canRead: true,
        canWrite: true,
      });

      const res = await PATCH(patchRequest({ teamId: 9 }), params());
      const json = await res.json();

      expect(res.status).toBe(403);
      expect(json.error).toContain("owner");
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });
  });
});

describe("DELETE /api/v3/history/[id]", () => {
  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await DELETE(deleteRequest(), params());

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("deletes the owner's own scan", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    }); // SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // host_reputation purge
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55 }] }); // scan_history DELETE

    const res = await DELETE(deleteRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(mockGetScanResourceAccess).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ id: 55, user_id: 7, team_id: null }),
    );

    // The reputation cache is purged first, then the scan row is deleted.
    const [repSql] = mockQuery.mock.calls[1];
    expect(repSql).toContain("DELETE FROM host_reputation");
    const [sql, sqlParams] = mockQuery.mock.calls[2];
    expect(sql).toContain("DELETE FROM scan_history");
    expect(sql).toContain("WHERE id = $1");
    expect(sqlParams).toEqual([55]);
  });

  it("returns 404 when the scan doesn't exist at all", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await DELETE(deleteRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBe("Scan not found");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("a caller with no relationship to someone else's scan gets 404, not a distinguishing 403", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99, team_id: null }],
    });
    mockGetScanResourceAccess.mockResolvedValue({
      canRead: false,
      canWrite: false,
    });

    const res = await DELETE(deleteRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBe("Scan not found");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("a caller with read-only access to someone else's scan gets an informative 403, not 404", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99, team_id: 4 }],
    });
    mockGetScanResourceAccess.mockResolvedValue({
      canRead: true,
      canWrite: false,
    });

    const res = await DELETE(deleteRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toContain("permission");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("a team member with write access can delete a team-assigned scan they don't own", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99, team_id: 4 }],
    });
    mockGetScanResourceAccess.mockResolvedValue({
      canRead: true,
      canWrite: true,
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // host_reputation purge
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55 }] }); // scan_history DELETE

    const res = await DELETE(deleteRequest(), params());

    expect(res.status).toBe(200);
    expect(mockGetScanResourceAccess).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ id: 55, user_id: 99, team_id: 4 }),
    );
  });

  it("does not grant write on a super_admin-owned team-assigned scan even to an owner-role co-member", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 99, team_id: 4 }],
    });
    mockGetScanResourceAccess.mockResolvedValue({
      canRead: true,
      canWrite: false,
    });

    const res = await DELETE(deleteRequest(), params());

    expect(res.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("authenticates via a Bearer API key and records usage", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 3,
      userId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // host_reputation purge
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55 }] }); // scan_history DELETE

    const res = await DELETE(
      deleteRequest({ authorization: "Bearer vr_live_testkey" }),
      params(),
    );

    expect(res.status).toBe(200);
    expect(mockRecordUsage).toHaveBeenCalledWith(3);
  });

  it("rejects an API key missing the scan:delete scope, before touching the database", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 3,
      userId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
      scopes: ["scan:write", "scan:read"],
    });

    const res = await DELETE(
      deleteRequest({ authorization: "Bearer vr_live_testkey" }),
      params(),
    );
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toContain("scan:delete");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("allows an API key that has the scan:delete scope", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 3,
      userId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
      scopes: ["scan:delete"],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // host_reputation purge
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55 }] }); // scan_history DELETE

    const res = await DELETE(
      deleteRequest({ authorization: "Bearer vr_live_testkey" }),
      params(),
    );

    expect(res.status).toBe(200);
  });
});

describe("the public id, the error envelope and the key budget", () => {
  const PUBLIC_ID = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";

  it("reports the public id beside the numeric id on an owner's read", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [scanRow({ user_id: 7, public_id: PUBLIC_ID })],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const json = await (await GET(getRequest(), params(PUBLIC_ID))).json();

    expect(json.id).toBe(55);
    expect(json.publicId).toBe(PUBLIC_ID);
  });

  it("reports it on a team member's read too", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [scanRow({ user_id: 9, public_id: PUBLIC_ID })],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockGetScanTeamIds.mockResolvedValue([4]);

    const json = await (await GET(getRequest(), params())).json();

    expect(json.publicId).toBe(PUBLIC_ID);
  });

  it("answers a missing scan with the registry code, not a bare message", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await GET(getRequest(), params());
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBe("Scan not found");
    expect(json.code).toBe("SCAN_NOT_FOUND");
  });

  it("answers an anonymous call with UNAUTHENTICATED", async () => {
    mockGetSession.mockResolvedValue(null);

    const json = await (await GET(getRequest(), params())).json();

    expect(json.code).toBe("UNAUTHENTICATED");
  });

  it("puts the key's remaining budget on a key-authenticated read", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 3,
      userId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockQuery.mockResolvedValueOnce({ rows: [scanRow({ user_id: 7 })] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await GET(
      getRequest({ authorization: "Bearer vr_live_testkey" }),
      params(),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("X-RateLimit-Limit")).toBe("50");
    expect(res.headers.get("X-RateLimit-Remaining")).toBe("49");
  });

  it("answers a spent key budget with Retry-After", async () => {
    mockValidateApiKey.mockResolvedValue({
      keyId: 3,
      userId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockCheckApiKeyRateLimit.mockResolvedValue({
      allowed: false,
      limit: 50,
      used: 50,
      remaining: 0,
      resetsAt: new Date(Date.now() + 600_000).toISOString(),
    });

    const res = await PATCH(
      patchRequest({ notes: "x" }, { authorization: "Bearer vr_live_testkey" }),
      params(),
    );

    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("refuses a PATCH body that is not a JSON object with a 400, not a 500", async () => {
    for (const body of ["null", "[1]", '"text"', "{not json", ""]) {
      const res = await PATCH(
        new NextRequest("http://localhost/api/v3/history/55", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body,
        }),
        params(),
      );
      const json = await res.json();

      expect(res.status, `body ${JSON.stringify(body)}`).toBe(400);
      expect(json.code, `body ${JSON.stringify(body)}`).toBe("INVALID_REQUEST");
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("says what a DELETE did, and keeps the key it always returned", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 55 }] });

    const json = await (await DELETE(deleteRequest(), params())).json();

    expect(json).toEqual({
      success: true,
      message: "Resource deleted successfully",
    });
  });
});

describe("/api/v4/history/:id - the v4 contract", () => {
  const SUMMARY = {
    critical: 0,
    high: 0,
    medium: 1,
    low: 0,
    info: 0,
    total: 1,
  };

  function owned() {
    mockQuery.mockResolvedValueOnce({
      rows: [scanRow({ user_id: 7, public_id: SCAN_ID, summary: SUMMARY })],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ tag: "Clean", source: "auto" }],
    });
  }

  it("answers a read as a closed Scan named by its hex id", async () => {
    owned();
    const res = await GET(await inSpace(getRequest(), "v4"), idParams(SCAN_ID));
    expect(res.status).toBe(200);
    const json = await expectSchema(res, "Scan");
    expect(json.id).toBe(SCAN_ID);
    expect(json).not.toHaveProperty("userId");
    expect(json).not.toHaveProperty("publicId");
  });

  it("projects a /api/v4 request that arrives without the marker", async () => {
    owned();
    const res = await GET(
      await inSpace(getRequest(), "v4 without marker"),
      idParams(SCAN_ID),
    );
    expect((await expectSchema(res, "Scan")).id).toBe(SCAN_ID);
  });

  it("answers the v3 alias as v3 always did, the old number still opening the scan", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [scanRow({ user_id: 7 })] });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await GET(await inSpace(getRequest(), "v3 alias"), params());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.id).toBe(55);
    expect(json.userId).toBe(7);
  });

  it("refuses the old number with INVALID_ID before any query", async () => {
    const res = await GET(await inSpace(getRequest(), "v4"), params("55"));
    expect(res.status).toBe(400);
    expect((await expectSchema(res, "Error")).code).toBe("INVALID_ID");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers an update with notes, isPublic and teamIds only", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, user_id: 7, team_id: null }],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 55, notes: "updated", is_public: true, team_id: null }],
    });
    const res = await PATCH(
      await inSpace(patchRequest({ notes: "updated" }), "v4"),
      idParams(SCAN_ID),
    );
    expect(res.status).toBe(200);
    expect(await expectSchema(res, "HistoryUpdate")).toEqual({
      notes: "updated",
      isPublic: true,
      teamIds: [],
    });
  });

  it("answers a delete of a missing scan in the envelope", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await DELETE(
      await inSpace(deleteRequest(), "v4"),
      idParams(SCAN_ID),
    );
    expect(res.status).toBe(404);
    await expectSchema(res, "Error");
  });

  it("answers an anonymous read with the Bearer challenge", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(await inSpace(getRequest(), "v4"), idParams(SCAN_ID));
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(
      'Bearer realm="VulnRadar"',
    );
    expect((await expectSchema(res, "Error")).code).toBe("UNAUTHENTICATED");
  });
});
