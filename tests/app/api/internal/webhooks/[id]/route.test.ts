/**
 * Route-level tests for PATCH /api/v3/webhooks/[id] -- edit/pause.
 *
 * Proves the ownership predicate reaches the real SQL (WHERE id = $n AND
 * user_id = $n) rather than a mocked stand-in, same approach as
 * tests/app/api/v3/keys/[id]/revoke/route.test.ts and
 * tests/app/api/v3/history/[id]/route.test.ts for the same class of route.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { decryptApiKey, encryptApiKey } from "@/lib/auth/crypto";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockValidateScanTarget = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  validateScanTarget: (...args: unknown[]) => mockValidateScanTarget(...args),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "203.0.113.9"),
}));

const mockSendNotificationEmail = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) =>
    mockSendNotificationEmail(...args),
}));

// The gate (userHasPlanFeature) is the real one: only its two inputs are
// stand-ins, the settings resolver and the caller's plan, so a case about which
// side of BILLING_PLAN_CHANGES_EFFECTIVE_DATE it runs on proves the real rule.
let settingOverrides: Record<string, unknown> = {};
vi.mock("@/lib/config/runtime-config", async () => {
  const resolve = async (key: string) => {
    if (key in settingOverrides) return settingOverrides[key];
    const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
    return SETTINGS_REGISTRY[key as keyof typeof SETTINGS_REGISTRY].default;
  };
  return {
    getSetting: resolve,
    getSettings: async (keys: string[]) =>
      Object.fromEntries(
        await Promise.all(keys.map(async (k) => [k, await resolve(k)])),
      ),
  };
});

const mockGetUserPlan = vi.fn();
vi.mock("@/lib/rate-limiting/daily-limits", () => ({
  getUserPlan: (...args: unknown[]) => mockGetUserPlan(...args),
}));

const { PATCH } = await import("@/app/api/internal/webhooks/[id]/route");

function params(id = "10") {
  return { params: Promise.resolve({ id }) };
}

function patchRequest(body: unknown) {
  return new NextRequest("http://localhost/api/v3/webhooks/10", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 7, email: "owner@example.com" });
  mockValidateScanTarget.mockReset();
  mockValidateScanTarget.mockResolvedValue({ safe: true });
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(true);
  // After the plan-changes date, on a plan that includes chat alerts.
  settingOverrides = { BILLING_PLAN_CHANGES_EFFECTIVE_DATE: "2026-01-01" };
  mockGetUserPlan.mockReset();
  mockGetUserPlan.mockResolvedValue("pro");
});

describe("PATCH /api/v3/webhooks/[id]", () => {
  it("rejects an unauthenticated request before touching the database", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await PATCH(patchRequest({ active: false }), params());

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a non-numeric id before touching the database", async () => {
    const res = await PATCH(
      patchRequest({ active: false }),
      params("not-a-number"),
    );

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects an empty body (nothing to update)", async () => {
    const res = await PATCH(patchRequest({}), params());

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a non-boolean active value", async () => {
    const res = await PATCH(patchRequest({ active: "yes" }), params());

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("pauses a webhook the caller owns", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] }); // ownership SELECT
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          url: "https://example.com/hook",
          name: "Prod",
          type: "generic",
          active: false,
          team_id: null,
          created_at: new Date().toISOString(),
        },
      ],
    });

    const res = await PATCH(patchRequest({ active: false }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.active).toBe(false);

    const [sql, sqlParams] = mockQuery.mock.calls[1];
    expect(sql).toContain("active = $1");
    expect(sql).toContain("WHERE id = $2");
    expect(sqlParams).toEqual([false, 10]);
  });

  it("a webhook ID owned by another user (no shared team) returns 404, proving the access check reaches the DB", async () => {
    // The ownership SELECT found the row, but it belongs to a different
    // user_id (99) than the caller's (7), and there's no team_id to check
    // co-membership against.
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 99, team_id: null }] });

    const res = await PATCH(patchRequest({ active: true }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(404);
    expect(json.error).toBe("Webhook not found");
    expect(mockQuery).toHaveBeenCalledTimes(1); // no UPDATE attempted
  });

  it("a viewer-role team co-member gets 403, not 404, since they can legitimately see the webhook exists", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 99, team_id: 1 }] }); // ownership SELECT
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "viewer" }] }); // team_members lookup
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] }); // owner role lookup (not god_mode)

    const res = await PATCH(patchRequest({ active: true }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toMatch(/permission/i);
  });

  it.each(["owner", "admin", "member"])(
    "a %s-role team co-member can edit a team-assigned webhook they don't own",
    async (role) => {
      mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 99, team_id: 1 }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ role }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] });
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            url: "https://example.com/hook",
            name: "Prod",
            type: "generic",
            active: false,
            team_id: 1,
            created_at: new Date().toISOString(),
          },
        ],
      });

      const res = await PATCH(patchRequest({ active: false }), params("10"));
      expect(res.status).toBe(200);
    },
  );

  it("resumes a paused webhook", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          url: "https://example.com/hook",
          name: "Prod",
          type: "generic",
          active: true,
          team_id: null,
          created_at: new Date().toISOString(),
        },
      ],
    });

    const res = await PATCH(patchRequest({ active: true }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.active).toBe(true);
  });

  it("edits name and url together, re-validating the new URL through validateScanTarget", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          url: "https://hooks.slack.com/services/x/y/z",
          name: "Slack Alerts",
          type: "slack",
          active: true,
          team_id: null,
          created_at: new Date().toISOString(),
        },
      ],
    });

    const res = await PATCH(
      patchRequest({
        name: "Slack Alerts",
        url: "https://hooks.slack.com/services/x/y/z",
      }),
      params("10"),
    );

    expect(res.status).toBe(200);
    expect(mockValidateScanTarget).toHaveBeenCalledWith(
      "https://hooks.slack.com/services/x/y/z",
    );

    const [sql, sqlParams] = mockQuery.mock.calls[1];
    expect(sql).toContain("url = $1");
    expect(sql).toContain("url_encrypted = $2");
    expect(sql).toContain("url_host = $3");
    expect(sql).toContain("name = $4");
    // Changing the URL re-runs auto-detection (same as creation), so the
    // type column is re-written too even though this request didn't send
    // `type` explicitly.
    expect(sql).toContain("type = $5");
    // No API_KEY_ENCRYPTION_KEY in this suite, so the address stays in the
    // url column and url_encrypted is cleared rather than left stale.
    expect(sqlParams).toEqual([
      "https://hooks.slack.com/services/x/y/z",
      null,
      "hooks.slack.com",
      "Slack Alerts",
      "slack",
      10,
    ]);
  });

  it.each([
    ["a pinned teams type", { type: "teams" }],
    ["auto-detection", {}],
  ])(
    "stores a Teams Workflows URL as teams through %s",
    async (_label, extra) => {
      const url =
        "https://prod-27.westus.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=x";
      mockQuery.mockResolvedValueOnce({
        rows: [{ user_id: 7, team_id: null }],
      });
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            url,
            name: "Teams alerts",
            type: "teams",
            active: true,
            team_id: null,
            created_at: new Date().toISOString(),
          },
        ],
      });

      const res = await PATCH(patchRequest({ url, ...extra }), params("10"));

      expect(res.status).toBe(200);
      const [sql, sqlParams] = mockQuery.mock.calls[1];
      expect(sql).toContain("type = $");
      expect(sqlParams).toContain("teams");
    },
  );

  describe("a new URL at rest (enc-2)", () => {
    const SECRET_URL = "https://hooks.slack.com/services/T0/B0/s3cr3t-token";
    let previous: string | undefined;

    beforeEach(() => {
      previous = process.env.API_KEY_ENCRYPTION_KEY;
      process.env.API_KEY_ENCRYPTION_KEY = "a".repeat(64);
    });

    afterEach(() => {
      if (previous === undefined) delete process.env.API_KEY_ENCRYPTION_KEY;
      else process.env.API_KEY_ENCRYPTION_KEY = previous;
    });

    it("encrypts it again, empties url, stores the host, and answers with the URL", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ user_id: 7, team_id: null }],
      });
      mockQuery.mockImplementationOnce(
        async (_sql: string, values: unknown[]) => ({
          rows: [
            {
              id: 10,
              url: values[0],
              url_encrypted: values[1],
              url_host: values[2],
              name: "Prod",
              type: "slack",
              active: true,
              user_id: 7,
              team_id: null,
            },
          ],
        }),
      );

      const res = await PATCH(patchRequest({ url: SECRET_URL }), params());
      const json = await res.json();

      expect(res.status).toBe(200);
      const [sql, sqlParams] = mockQuery.mock.calls[1] as [string, unknown[]];
      expect(sql).toContain("url_encrypted =");
      for (const param of sqlParams) {
        expect(String(param)).not.toContain("s3cr3t-token");
      }
      expect(sqlParams[0]).toBe("");
      expect(sqlParams[2]).toBe("hooks.slack.com");
      expect(decryptApiKey(sqlParams[1] as string)).toBe(SECRET_URL);

      expect(json.url).toBe(SECRET_URL);
      expect(json.url_host).toBe("hooks.slack.com");
      expect(json).not.toHaveProperty("url_encrypted");
    });

    it("answers a rename with the stored URL opened, not the emptied column", async () => {
      mockQuery.mockResolvedValueOnce({
        rows: [{ user_id: 7, team_id: null }],
      });
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            url: "",
            url_encrypted: encryptApiKey(SECRET_URL),
            url_host: "hooks.slack.com",
            name: "Renamed",
          },
        ],
      });

      const res = await PATCH(patchRequest({ name: "Renamed" }), params());
      const json = await res.json();

      expect(json.url).toBe(SECRET_URL);
      expect(json).not.toHaveProperty("url_encrypted");
    });
  });

  it("assigns a webhook to a team the caller can manage", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] }); // ownership SELECT
    mockQuery.mockResolvedValueOnce({
      rows: [{ team_id: 1, role: "owner" }],
    }); // getAssignableTeamIds
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          url: "https://example.com/hook",
          name: "Prod",
          type: "generic",
          active: true,
          team_id: 1,
          created_at: new Date().toISOString(),
        },
      ],
    });

    const res = await PATCH(patchRequest({ teamId: 1 }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.team_id).toBe(1);
  });

  it("rejects assigning a webhook to a team the caller cannot manage", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ team_id: 2, role: "viewer" }] });

    const res = await PATCH(patchRequest({ teamId: 2 }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toMatch(/cannot assign/i);
  });

  it("rejects a non-owner team member trying to change the team assignment", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 99, team_id: 1 }] }); // owned by someone else
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "admin" }] }); // caller's team_members role
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] }); // owner role

    const res = await PATCH(patchRequest({ teamId: 3 }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toMatch(/owner can change/i);
  });

  it("unassigns a webhook from its team via teamId: null", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: 1 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          url: "https://example.com/hook",
          name: "Prod",
          type: "generic",
          active: true,
          team_id: null,
          created_at: new Date().toISOString(),
        },
      ],
    });

    const res = await PATCH(patchRequest({ teamId: null }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.team_id).toBe(null);
  });

  it("does not grant write access to a co-member when the webhook's owner is a super_admin", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 99, team_id: 1 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "admin" }] }); // caller's team role
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "super_admin" }] }); // owner's role: god_mode

    const res = await PATCH(patchRequest({ active: false }), params("10"));
    expect(res.status).toBe(403);
  });

  it("rejects a non-HTTPS URL without querying the database", async () => {
    const res = await PATCH(
      patchRequest({ url: "http://example.com/hook" }),
      params("10"),
    );
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toMatch(/HTTPS/);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects an SSRF-blocked URL from the owner without writing anything", async () => {
    mockValidateScanTarget.mockResolvedValue({
      safe: false,
      reason: "Domain resolves to internal IP address.",
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] });

    const res = await PATCH(
      patchRequest({ url: "https://internal.example.com/hook" }),
      params("10"),
    );
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toMatch(/internal IP/);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe("PATCH /api/v3/webhooks/[id]: the URL and type belong to the creator", () => {
  const OWNER_ONLY = "Only this webhook's owner can change its URL or type.";

  /** Caller 7 holds `role` on team 1; the webhook was created by user 99. */
  function coMember(role = "admin") {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 99, team_id: 1 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ role }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] });
  }

  it.each(["owner", "admin", "member"])(
    "refuses a team %s repointing a teammate's webhook",
    async (role) => {
      coMember(role);

      const res = await PATCH(
        patchRequest({ url: "https://attacker.example/collect" }),
        params(),
      );

      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe(OWNER_ONLY);
      expect(mockQuery).toHaveBeenCalledTimes(3);
    },
  );

  it.each(["generic", "discord", "auto"])(
    "refuses a co-member changing the type to %s",
    async (type) => {
      coMember();

      const res = await PATCH(patchRequest({ type }), params());

      expect(res.status).toBe(403);
      expect((await res.json()).error).toBe(OWNER_ONLY);
      expect(mockQuery).toHaveBeenCalledTimes(3);
    },
  );

  it("refuses the whole request when a rename arrives with a new URL", async () => {
    coMember();

    const res = await PATCH(
      patchRequest({ name: "Renamed", url: "https://attacker.example/x" }),
      params(),
    );

    expect(res.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  it("does no DNS work for a co-member's URL", async () => {
    coMember();

    await PATCH(
      patchRequest({ url: "https://probe.internal.example/" }),
      params(),
    );

    expect(mockValidateScanTarget).not.toHaveBeenCalled();
  });

  it("does no DNS work for a caller with no access at all", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 99, team_id: null }] });

    const res = await PATCH(
      patchRequest({ url: "https://probe.internal.example/" }),
      params(),
    );

    expect(res.status).toBe(404);
    expect(mockValidateScanTarget).not.toHaveBeenCalled();
  });

  it("lets a co-member with write access rename and pause it", async () => {
    coMember("member");
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 10, name: "Renamed", active: false }],
    });

    const res = await PATCH(
      patchRequest({ name: "Renamed", active: false }),
      params(),
    );

    expect(res.status).toBe(200);
    const [sql] = mockQuery.mock.calls[3];
    expect(sql).toContain("name =");
    expect(sql).toContain("active =");
    expect(sql).not.toContain("url =");
  });

  it("still lets the creator change both", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: 1 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 10, url: "https://hook.example/new", type: "slack" }],
    });

    const res = await PATCH(
      patchRequest({ url: "https://hook.example/new", type: "slack" }),
      params(),
    );

    expect(res.status).toBe(200);
    expect(mockValidateScanTarget).toHaveBeenCalledOnce();
  });

  describe("the redacted form of a URL", () => {
    it("refuses url: null, which is what a read-only teammate's row holds", async () => {
      const res = await PATCH(patchRequest({ url: null }), params());
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(json.error).toBe(
        "url cannot be null. Send the full https:// address, or leave url out to keep the current one.",
      );
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("refuses the bare host that replaces it", async () => {
      const res = await PATCH(patchRequest({ url: "discord.com" }), params());

      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Invalid URL");
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });
});

describe("PATCH /api/v3/webhooks/[id]: the alert to the creator", () => {
  const OLD_URL = "https://hooks.slack.com/services/T0/B0/old-token";
  const NEW_URL = "https://hooks.slack.com/services/T0/B0/new-token";
  const existing = {
    user_id: 7,
    team_id: null,
    name: "Ops",
    type: "slack",
    active: true,
    url: OLD_URL,
    url_encrypted: null,
  };

  function updated(overrides: Record<string, unknown> = {}) {
    return {
      rows: [
        {
          id: 10,
          url: OLD_URL,
          url_host: "hooks.slack.com",
          name: "Ops",
          type: "slack",
          active: true,
          user_id: 7,
          team_id: null,
          ...overrides,
        },
      ],
    };
  }

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("emails the owner when the address changes, naming the host and no token", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce(updated({ url: NEW_URL }));

    const res = await PATCH(patchRequest({ url: NEW_URL }), params());
    expect(res.status).toBe(200);

    await vi.waitFor(() =>
      expect(mockSendNotificationEmail).toHaveBeenCalled(),
    );
    const call = mockSendNotificationEmail.mock.calls[0][0];
    expect(call).toMatchObject({
      userId: 7,
      userEmail: "owner@example.com",
      type: "webhooks",
    });
    expect(call.emailContent.template).toBe("webhookModified");
    expect(call.emailContent.text).toContain("address");
    expect(call.emailContent.text).toContain("203.0.113.9");
    expect(JSON.stringify(call.emailContent)).not.toContain("new-token");
  });

  it("says what changed when the webhook is paused", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce(updated({ active: false }));

    await PATCH(patchRequest({ active: false }), params());

    await vi.waitFor(() =>
      expect(mockSendNotificationEmail).toHaveBeenCalled(),
    );
    expect(
      mockSendNotificationEmail.mock.calls[0][0].emailContent.text,
    ).toContain("Changed: paused");
  });

  it("does not email for a rename", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce(updated({ name: "Renamed" }));

    const res = await PATCH(patchRequest({ name: "Renamed" }), params());
    await settle();

    expect(res.status).toBe(200);
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("does not email when the address sent is the one already saved", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce(updated());

    await PATCH(patchRequest({ url: OLD_URL }), params());
    await settle();

    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("does not email for a change of events or severity floor", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce(updated());

    await PATCH(
      patchRequest({ events: ["scan.completed"], min_severity: "high" }),
      params(),
    );
    await settle();

    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  it("sends the alert to the creator, not the teammate who made the change", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ ...existing, user_id: 99, team_id: 1 }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "member" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "user" }] });
    mockQuery.mockResolvedValueOnce(updated({ user_id: 99, active: false }));
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "creator@example.com" }],
    });

    await PATCH(patchRequest({ active: false }), params());

    await vi.waitFor(() =>
      expect(mockSendNotificationEmail).toHaveBeenCalled(),
    );
    const call = mockSendNotificationEmail.mock.calls[0][0];
    expect(call).toMatchObject({
      userId: 99,
      userEmail: "creator@example.com",
      type: "webhooks",
    });
    expect(call.emailContent.text).toMatch(/^A teammate/);
  });

  it("still answers 200 when the alert cannot be sent", async () => {
    mockSendNotificationEmail.mockRejectedValue(new Error("smtp down"));
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce(updated({ url: NEW_URL }));

    const res = await PATCH(patchRequest({ url: NEW_URL }), params());

    expect(res.status).toBe(200);
  });
});

describe("PATCH /api/v3/webhooks/[id]: events, severity floor and the streak", () => {
  const existing = { user_id: 7, team_id: null };
  const row = {
    id: 10,
    url: "https://example.com/hook",
    name: "Prod",
    type: "generic",
    active: true,
  };

  it("writes the events as a text array in a fixed order", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce({ rows: [row] });

    const res = await PATCH(
      patchRequest({ events: ["scan.regressed", "scan.completed"] }),
      params(),
    );

    expect(res.status).toBe(200);
    const [sql, values] = mockQuery.mock.calls[1];
    expect(sql).toContain("events = $1::text[]");
    expect(values).toEqual([["scan.completed", "scan.regressed"], 10]);
  });

  it("clears the floor with null and sets it with a severity", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce({ rows: [row] });
    await PATCH(patchRequest({ min_severity: null }), params());
    expect(mockQuery.mock.calls[1][1]).toEqual([null, 10]);

    mockQuery.mockReset();
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce({ rows: [row] });
    await PATCH(patchRequest({ min_severity: "critical" }), params());
    expect(mockQuery.mock.calls[1][1]).toEqual(["critical", 10]);
  });

  it.each([[[]], [["scan.started"]], ["scan.completed"]])(
    "refuses the events %j before querying",
    async (events) => {
      const res = await PATCH(patchRequest({ events }), params());
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it("refuses a severity floor that is not a severity", async () => {
    const res = await PATCH(patchRequest({ min_severity: "urgent" }), params());
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("starts the streak over, and drops the system's mark, when the owner resumes it", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce({ rows: [row] });

    await PATCH(patchRequest({ active: true }), params());

    const sql = mockQuery.mock.calls[1][0] as string;
    expect(sql).toContain("consecutive_failures = 0");
    expect(sql).toContain("paused_by_system = false");
  });

  it("starts a new streak for a new address, and leaves a rename's streak alone", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce({ rows: [row] });
    await PATCH(patchRequest({ url: "https://example.com/other" }), params());
    expect(mockQuery.mock.calls[1][0]).toContain("consecutive_failures = 0");

    mockQuery.mockReset();
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce({ rows: [row] });
    await PATCH(patchRequest({ name: "Renamed" }), params());
    expect(mockQuery.mock.calls[1][0]).not.toContain(
      "SET consecutive_failures",
    );
    expect(mockQuery.mock.calls[1][0]).not.toContain(
      "consecutive_failures = 0",
    );
  });

  it("trims a name and cuts it to the 100 the column holds", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce({ rows: [row] });

    await PATCH(patchRequest({ name: `  ${"n".repeat(150)}` }), params());

    expect(mockQuery.mock.calls[1][1][0]).toBe("n".repeat(100));
  });

  it("returns the filter and the streak state with the row", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [existing] });
    mockQuery.mockResolvedValueOnce({ rows: [row] });

    await PATCH(patchRequest({ name: "Prod" }), params());

    const sql = mockQuery.mock.calls[1][0] as string;
    for (const column of [
      "events",
      "min_severity",
      "consecutive_failures",
      "last_failure_at",
      "paused_by_system",
    ]) {
      expect(sql).toContain(column);
    }
  });
});

describe("PATCH /api/v3/webhooks/[id]: chat alerts are a Pro feature (chat_alerts)", () => {
  const SLACK_URL = "https://hooks.slack.com/services/x/y/z";
  const updated = {
    id: 10,
    url: SLACK_URL,
    name: "Prod",
    type: "slack",
    active: true,
    team_id: null,
    created_at: new Date().toISOString(),
  };

  it("refuses moving a free account's webhook to a Slack URL after the date", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] });

    const res = await PATCH(patchRequest({ url: SLACK_URL }), params("10"));
    const json = await res.json();

    expect(res.status).toBe(403);
    expect(json.error).toContain("included from the Pro plan");
    // Only the ownership SELECT ran: nothing was written.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("lets a Pro account move its webhook to a Slack URL", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] });
    mockQuery.mockResolvedValueOnce({ rows: [updated] });

    const res = await PATCH(patchRequest({ url: SLACK_URL }), params("10"));

    expect(res.status).toBe(200);
  });

  it("lets a free account pause a Slack webhook it already has: only the type matters, and that does not change", async () => {
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ ...updated, active: false }] });

    const res = await PATCH(patchRequest({ active: false }), params("10"));

    expect(res.status).toBe(200);
  });

  it("lets a free account edit to a Slack URL before the date", async () => {
    settingOverrides = { BILLING_PLAN_CHANGES_EFFECTIVE_DATE: "2999-01-01" };
    mockGetUserPlan.mockResolvedValue("free");
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 7, team_id: null }] });
    mockQuery.mockResolvedValueOnce({ rows: [updated] });

    const res = await PATCH(patchRequest({ url: SLACK_URL }), params("10"));

    expect(res.status).toBe(200);
  });
});
