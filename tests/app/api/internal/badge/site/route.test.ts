/**
 * Route-level tests for /api/v3/badge/site: create/fetch (POST) or revoke
 * (DELETE) the stable, auto-updating badge token for one of the caller's
 * own scans' URL.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockEmitAudit = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAudit(...args),
}));

// The preview is the public image's own resolver; what it resolves is
// pinned in tests/app/api/badge/[token]/route.test.ts.
const mockResolveBadge = vi.fn();
vi.mock("@/lib/badge/resolve", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/badge/resolve")>()),
  resolveBadge: (...args: unknown[]) => mockResolveBadge(...args),
}));

// The gate (userHasPlanFeature) is the real one: only its inputs are stand-ins,
// the settings resolver and the caller's plan.
let settingOverrides: Record<string, unknown> = {};
vi.mock("@/lib/config/runtime-config", async (importOriginal) => {
  const resolve = async (key: string) => {
    if (key in settingOverrides) return settingOverrides[key];
    const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
    return SETTINGS_REGISTRY[key as keyof typeof SETTINGS_REGISTRY].default;
  };
  return {
    ...(await importOriginal<typeof import("@/lib/config/runtime-config")>()),
    getSetting: resolve,
    getSettings: async (keys: string[]) =>
      Object.fromEntries(
        await Promise.all(keys.map(async (k) => [k, await resolve(k)])),
      ),
  };
});

const mockGetUserPlan = vi.fn();
vi.mock("@/lib/rate-limiting/daily-limits", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/rate-limiting/daily-limits")
  >()),
  getUserPlan: (...args: unknown[]) => mockGetUserPlan(...args),
}));

const { GET, POST, PATCH, DELETE } =
  await import("@/app/api/internal/badge/site/route");
const { BADGE_PRESETS } = await import("@/lib/badge/options");
const { renderLegacyBadgeFor } = await import("@/lib/badge/svg");

function getRequest(url?: string): NextRequest {
  const qs = url === undefined ? "" : `?url=${encodeURIComponent(url)}`;
  return new NextRequest(`http://localhost/api/internal/badge/site${qs}`);
}

function postRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/badge/site", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function deleteRequest(scanId: string | number): NextRequest {
  return new NextRequest(
    `http://localhost/api/v3/badge/site?scanId=${scanId}`,
    { method: "DELETE" },
  );
}

function patchRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/badge/site", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42 });
  mockEmitAudit.mockReset();
  mockResolveBadge.mockReset();
  // After the plan-changes date, on a plan that includes the badge builder.
  settingOverrides = { BILLING_PLAN_CHANGES_EFFECTIVE_DATE: "2026-01-01" };
  mockGetUserPlan.mockReset();
  mockGetUserPlan.mockResolvedValue("pro");
});

describe("POST /api/v3/badge/site", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postRequest({ scanId: 1 }));
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a missing or non-positive scanId before touching the database", async () => {
    for (const scanId of [
      undefined,
      0,
      -1,
      1.5,
      "not-a-number",
      "12abc",
      [5],
      { id: 5 },
      "A".repeat(32),
      "a".repeat(31),
    ]) {
      const res = await POST(postRequest({ scanId }));
      expect(res.status).toBe(400);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("404s when the scan does not exist or belongs to a different user", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await POST(postRequest({ scanId: 5 }));

    expect(res.status).toBe(404);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("AND user_id = $3");
    expect(params).toEqual(["5", 5, 42]);
  });

  it("takes the public id History lists, and still scopes it to the caller", async () => {
    const publicId = "9".repeat(32);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com" }],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ badge_token: "existing-token" }],
    });

    const res = await POST(postRequest({ scanId: publicId }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      token: "existing-token",
      url: "https://example.com",
    });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("public_id = $1");
    expect(sql).toContain("AND user_id = $3");
    expect(params).toEqual([publicId, null, 42]);
  });

  it("404s a public id that is not the caller's, and issues nothing", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await POST(postRequest({ scanId: "8".repeat(32) }));

    expect(res.status).toBe(404);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("still takes the numeric id as a string", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await POST(postRequest({ scanId: "5" }));

    expect(mockQuery.mock.calls[0][1]).toEqual(["5", 5, 42]);
  });

  it("returns the existing token when one is already issued for that URL", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com" }],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ badge_token: "existing-token" }],
    });

    const res = await POST(postRequest({ scanId: 5 }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      token: "existing-token",
      url: "https://example.com",
    });
    // No INSERT issued when a live token already exists.
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("creates a new 64-char hex token when none exists yet, scoped to (user_id, url)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // no existing token
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT

    const res = await POST(postRequest({ scanId: 5 }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.url).toBe("https://example.com");
    expect(json.token).toMatch(/^[a-f0-9]{64}$/);

    const [sql, params] = mockQuery.mock.calls[2];
    expect(sql).toContain("INSERT INTO host_badges");
    expect(sql).toContain("ON CONFLICT (user_id, url)");
    expect(params.slice(0, 3)).toEqual([42, "https://example.com", json.token]);
  });

  // Decision B1: only badges issued before options existed draw the legacy
  // bytes. Decision B9: a re-issued badge keeps the options it had.
  it("saves the grade and date preset on a new row and leaves an existing row's options alone", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await POST(postRequest({ scanId: 5 }));

    const [sql, params] = mockQuery.mock.calls[2];
    expect(JSON.parse(params[3])).toEqual(BADGE_PRESETS["grade-date"]);
    const conflict = String(sql).split("ON CONFLICT")[1];
    expect(conflict).not.toContain("options");
    expect(mockEmitAudit).not.toHaveBeenCalled();
  });
});

describe("GET /api/internal/badge/site", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest("https://example.com"));
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a missing url before touching the database", async () => {
    const res = await GET(getRequest());
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("404s a URL the caller has no live badge for, another user's included", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await GET(getRequest("https://someone-else.example"));

    expect(res.status).toBe(404);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("WHERE user_id = $1 AND url = $2");
    expect(sql).toContain("revoked_at IS NULL");
    expect(params).toEqual([42, "https://someone-else.example"]);
    expect(mockResolveBadge).not.toHaveBeenCalled();
  });

  it("answers the scope, the options, the preset and the image's own data", async () => {
    const data = {
      status: "safe",
      grade: "A",
      scannedAt: "2026-11-29T12:00:00.000Z",
      dangerScore: 1,
      checksRun: 300,
      host: "example.com",
    };
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          badge_token_hash: "h".repeat(64),
          scope: "user",
          options: BADGE_PRESETS.status,
        },
      ],
    });
    mockResolveBadge.mockResolvedValueOnce({
      kind: "ok",
      options: BADGE_PRESETS.status,
      data,
      scoreVersion: 3,
    });

    const res = await GET(getRequest("https://example.com"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      scope: "user",
      options: BADGE_PRESETS.status,
      preset: "status",
      preview: {
        data,
        scoreVersion: 3,
        legacySvg: renderLegacyBadgeFor(data as never),
      },
    });
    expect(mockResolveBadge).toHaveBeenCalledWith("h".repeat(64), {
      preview: true,
    });
  });

  it("answers a legacy badge with null options and a null preview when nothing resolves", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { badge_token_hash: "h".repeat(64), scope: "global", options: null },
      ],
    });
    mockResolveBadge.mockResolvedValueOnce({ kind: "expired" });

    const res = await GET(getRequest("https://example.com"));

    expect(await res.json()).toEqual({
      scope: "global",
      options: null,
      preset: null,
      preview: null,
    });
  });
});

describe("PATCH /api/internal/badge/site options", () => {
  const CUSTOM = {
    ...BADGE_PRESETS["grade-date"],
    parts: ["checks", "status"],
    style: "minimal",
  };

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await PATCH(
      patchRequest({ url: "https://example.com", options: CUSTOM }),
    );
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("refuses every invalid set with 400 and stores nothing", async () => {
    for (const options of [
      {},
      "grade-date",
      [CUSTOM],
      { ...CUSTOM, style: "neon" },
      { ...CUSTOM, parts: [] },
      { ...CUSTOM, parts: ["grade", "grade"] },
      { ...CUSTOM, extra: 1 },
      { ...CUSTOM, style: "compact", size: "large" },
    ]) {
      const res = await PATCH(
        patchRequest({ url: "https://example.com", options }),
      );
      expect(res.status, JSON.stringify(options)).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockEmitAudit).not.toHaveBeenCalled();
  });

  it("refuses saved options on the free plan after the date, naming the plan that includes the builder", async () => {
    mockGetUserPlan.mockResolvedValue("free");

    const res = await PATCH(
      patchRequest({ url: "https://example.com/app", options: CUSTOM }),
    );
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toBe(
      "The custom badge builder is included from the Pro plan. Upgrade to use it.",
    );
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockEmitAudit).not.toHaveBeenCalled();
  });

  it("saves the Baseline badge on the free plan, but not a restyled one", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "77", before: null }] });
    const save = (options: unknown) =>
      PATCH(patchRequest({ url: "https://example.com/app", options }));

    expect((await save(BADGE_PRESETS.baseline)).status).toBe(200);
    expect(
      (await save({ ...BADGE_PRESETS.baseline, style: "flat" })).status,
    ).toBe(403);
  });

  it("still lets the free plan go back to the basic badge (options: null) after the date", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "77", before: CUSTOM }] });

    const res = await PATCH(
      patchRequest({ url: "https://example.com/app", options: null }),
    );

    expect(res.status).toBe(200);
  });

  it("lets the free plan save options before the date: nothing is taken away early", async () => {
    settingOverrides = { BILLING_PLAN_CHANGES_EFFECTIVE_DATE: "2999-01-01" };
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "77", before: null }] });

    const res = await PATCH(
      patchRequest({ url: "https://example.com/app", options: CUSTOM }),
    );

    expect(res.status).toBe(200);
  });

  it("refuses scope and options in one request", async () => {
    const res = await PATCH(
      patchRequest({
        url: "https://example.com",
        options: CUSTOM,
        scope: "global",
      }),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("404s a URL the caller has no live badge for, and audits nothing", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await PATCH(
      patchRequest({ url: "https://someone-else.example", options: CUSTOM }),
    );

    expect(res.status).toBe(404);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain(
      "WHERE user_id = $2 AND url = $3 AND revoked_at IS NULL",
    );
    expect(params.slice(1)).toEqual([42, "https://someone-else.example"]);
    expect(mockEmitAudit).not.toHaveBeenCalled();
  });

  it("stores the canonical set and audits the change once, before and after", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "77", before: null }],
    });

    const res = await PATCH(
      patchRequest({ url: "https://example.com/app", options: CUSTOM }),
    );

    expect(res.status).toBe(200);
    // Every key in the fixed order, the parts in drawing order.
    const canonical = JSON.stringify({
      v: 1,
      label: "secured",
      parts: ["status", "checks"],
      date: "short",
      style: "minimal",
      size: "default",
      theme: "dark",
    });
    expect(await res.json()).toEqual({
      options: JSON.parse(canonical),
      preset: "custom",
    });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("UPDATE host_badges hb SET options = $1::jsonb");
    expect(params[0]).toBe(canonical);

    expect(mockEmitAudit).toHaveBeenCalledTimes(1);
    const [event] = mockEmitAudit.mock.calls[0];
    expect(event).toMatchObject({
      event: "badge.options_changed",
      adminId: 42,
      targetUserId: 42,
      targetRef: "77",
      metadata: {
        host: "example.com",
        before: "legacy",
        after: "custom",
        afterOptions: canonical,
      },
    });
    expect(JSON.stringify(event)).not.toMatch(/token/i);
  });

  it("names the presets in the audit row", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "77", before: BADGE_PRESETS["grade-date"] }],
    });

    const res = await PATCH(
      patchRequest({
        url: "https://example.com",
        options: BADGE_PRESETS.status,
      }),
    );

    expect(await res.json()).toEqual({
      options: BADGE_PRESETS.status,
      preset: "status",
    });
    expect(mockEmitAudit.mock.calls[0][0].metadata).toMatchObject({
      before: "grade-date",
      after: "status",
    });
  });

  it("does not audit a save that changed nothing", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "77", before: BADGE_PRESETS.status }],
    });

    const res = await PATCH(
      patchRequest({
        url: "https://example.com",
        options: BADGE_PRESETS.status,
      }),
    );

    expect(res.status).toBe(200);
    expect(mockEmitAudit).not.toHaveBeenCalled();
  });

  it("goes back to the legacy badge on null", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: "77", before: CUSTOM }],
    });

    const res = await PATCH(
      patchRequest({ url: "https://example.com", options: null }),
    );

    expect(await res.json()).toEqual({ options: null, preset: null });
    expect(mockQuery.mock.calls[0][1][0]).toBeNull();
    expect(mockEmitAudit.mock.calls[0][0].metadata).toMatchObject({
      before: "custom",
      after: "legacy",
    });
  });
});

describe("PATCH /api/v3/badge/site", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await PATCH(
      patchRequest({ url: "https://example.com", scope: "global" }),
    );
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a missing url before touching the database", async () => {
    const res = await PATCH(patchRequest({ scope: "global" }));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a scope that isn't 'user' or 'global'", async () => {
    const res = await PATCH(
      patchRequest({ url: "https://example.com", scope: "everyone" }),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("404s when the caller has no badge for that URL", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await PATCH(
      patchRequest({ url: "https://example.com", scope: "global" }),
    );

    expect(res.status).toBe(404);
  });

  it("updates the scope for the caller's own badge", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ scope: "global" }] });

    const res = await PATCH(
      patchRequest({ url: "https://example.com", scope: "global" }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ scope: "global" });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("UPDATE host_badges SET scope = $1");
    expect(sql).toContain("WHERE user_id = $2 AND url = $3");
    expect(params).toEqual(["global", 42, "https://example.com"]);
  });
});

describe("DELETE /api/v3/badge/site", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await DELETE(deleteRequest(5));
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a missing or non-positive scanId", async () => {
    const res = await DELETE(deleteRequest("nope"));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("404s when the scan does not belong to the caller", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await DELETE(deleteRequest(5));

    expect(res.status).toBe(404);
  });

  it("takes the public id too, and revokes only for the owner's URL", async () => {
    const publicId = "7".repeat(32);
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await DELETE(deleteRequest(publicId));

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][1]).toEqual([publicId, null, 42]);
    expect(mockQuery.mock.calls[1][1]).toEqual([42, "https://example.com"]);
  });

  it("rejects a scanId that cannot name a scan without a query", async () => {
    for (const scanId of ["12abc", "0", "1.5", "B".repeat(32)]) {
      const res = await DELETE(deleteRequest(scanId));
      expect(res.status).toBe(400);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("revokes the badge for that user's URL", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 5, url: "https://example.com" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await DELETE(deleteRequest(5));

    expect(res.status).toBe(200);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("UPDATE host_badges SET revoked_at = NOW()");
    expect(params).toEqual([42, "https://example.com"]);
  });
});
