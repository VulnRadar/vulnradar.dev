import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { generateApiKey } from "@/lib/api/api-keys";
import type { ApiKeyScope } from "@/lib/api/api-key-scopes";
import { GET, POST } from "@/app/api/v4/schedules/route";
import { DELETE, PATCH } from "@/app/api/v4/schedules/[scheduleId]/route";
import { createUser, describeIntegration, unique } from "./_db";

// The name lookup, the mail server and the caller's address (read from the
// request scope a handler called directly has none of) are not the database.
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/safe-fetch")>()),
  validateScanTarget: async () => ({ safe: true }),
}));
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: async () => true,
}));

/**
 * Scheduled scans over an API key, with a real key and real rows: what a key
 * may do is its scopes, whose schedule it is is a row, and neither shows on a
 * faked pool.
 */
const BASE = "http://localhost/api/v4/schedules";
const BOTH: ApiKeyScope[] = ["schedule:read", "schedule:write"];

async function keyFor(userId: number, scopes: ApiKeyScope[]): Promise<string> {
  // A key of an account behind on the terms is refused before its scopes.
  await pool.query("UPDATE users SET tos_accepted_at = NOW() WHERE id = $1", [
    userId,
  ]);
  return (await generateApiKey(userId, "schedules", 100, scopes)).raw_key;
}

function request(key: string, method: string, path = "", body?: unknown) {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const at = (id: number | string) => ({
  params: Promise.resolve({ scheduleId: String(id) }),
});
const patch = (key: string, id: number, body: unknown) =>
  PATCH(request(key, "PATCH", `/${id}`, body), at(id));
const site = () => `https://${unique("schedule-api")}.example.test/`;

describeIntegration("scheduled scans over an API key", () => {
  it("makes, lists, pauses, resumes and deletes one", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const url = site();

    const made = await POST(request(key, "POST", "", { url }));
    expect(made.status).toBe(201);
    const schedule = await made.json();
    expect(schedule).toMatchObject({
      url,
      active: true,
      frequency: "weekly",
      isPublic: false,
      keepLatestOnly: false,
      aiReview: false,
      owned: true,
    });
    expect(schedule).not.toHaveProperty("user_id");

    const again = await POST(request(key, "POST", "", { url }));
    expect(again.status).toBe(200);
    expect((await again.json()).id).toBe(schedule.id);

    for (const active of [false, true]) {
      const saved = await patch(key, schedule.id, { active });
      expect(saved.status).toBe(200);
      expect((await saved.json()).active).toBe(active);
    }

    const listed = await (await GET(request(key, "GET"))).json();
    expect(listed.schedules).toHaveLength(1);
    expect(listed.schedules[0]).toMatchObject({ id: schedule.id, url });

    const gone = () =>
      DELETE(request(key, "DELETE", `/${schedule.id}`), at(schedule.id));
    expect((await gone()).status).toBe(200);
    expect((await gone()).status).toBe(404);
  });

  it("refuses a key without the scope", async () => {
    const owner = await createUser();
    const readOnly = await keyFor(owner.id, ["schedule:read"]);
    const scanKey = await keyFor(owner.id, ["scan:read", "scan:write"]);

    expect((await GET(request(readOnly, "GET"))).status).toBe(200);
    expect((await GET(request(scanKey, "GET"))).status).toBe(403);
    for (const key of [readOnly, scanKey]) {
      const refused = await POST(request(key, "POST", "", { url: site() }));
      expect(refused.status).toBe(403);
      expect((await refused.json()).code).toBe("SCOPE_MISSING");
    }
  });

  it("needs scan:delete to keep only the newest result", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const url = site();

    const refused = await POST(
      request(key, "POST", "", { url, keepLatestOnly: true }),
    );
    expect(refused.status).toBe(403);
    const { id } = await (await POST(request(key, "POST", "", { url }))).json();
    expect((await patch(key, id, { keepLatestOnly: true })).status).toBe(403);

    const deleter = await keyFor(owner.id, [...BOTH, "scan:delete"]);
    const saved = await patch(deleter, id, { keepLatestOnly: true });
    expect((await saved.json()).keepLatestOnly).toBe(true);
  });

  it("needs scan:write to have AI review every run", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const url = site();

    const refused = await POST(
      request(key, "POST", "", { url, aiReview: true }),
    );
    expect(refused.status).toBe(403);
    const { id } = await (await POST(request(key, "POST", "", { url }))).json();
    expect((await patch(key, id, { aiReview: true })).status).toBe(403);

    const scanner = await keyFor(owner.id, [...BOTH, "scan:write"]);
    const saved = await patch(scanner, id, { aiReview: true });
    expect((await saved.json()).aiReview).toBe(true);
  });

  it("never reaches another account's schedule", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const ownerKey = await keyFor(owner.id, BOTH);
    const strangerKey = await keyFor(stranger.id, BOTH);
    const { id } = await (
      await POST(request(ownerKey, "POST", "", { url: site() }))
    ).json();

    expect((await patch(strangerKey, id, { active: false })).status).toBe(404);
    const removed = await DELETE(
      request(strangerKey, "DELETE", `/${id}`),
      at(id),
    );
    expect(removed.status).toBe(404);
    const theirs = await (await GET(request(strangerKey, "GET"))).json();
    expect(theirs.schedules).toEqual([]);
    const { schedules } = await (await GET(request(ownerKey, "GET"))).json();
    expect(schedules[0]).toMatchObject({ id, active: true });
  });

  it("answers 400 for a body it cannot use", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const { id } = await (
      await POST(request(key, "POST", "", { url: site() }))
    ).json();

    expect((await POST(request(key, "POST", "", {}))).status).toBe(400);
    for (const body of [{}, { active: "no" }, { teamId: 1 }]) {
      expect((await patch(key, id, body)).status).toBe(400);
    }
    const bad = await PATCH(
      request(key, "PATCH", "/abc", { active: false }),
      at("abc"),
    );
    expect(bad.status).toBe(400);
  });
});
