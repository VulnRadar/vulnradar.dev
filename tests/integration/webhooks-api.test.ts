import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { generateApiKey } from "@/lib/api/api-keys";
import type { ApiKeyScope } from "@/lib/api/api-key-scopes";
import { GET, POST } from "@/app/api/v4/webhooks/route";
import { DELETE, PATCH } from "@/app/api/v4/webhooks/[webhookId]/route";
import { GET as DELIVERIES } from "@/app/api/v4/webhooks/[webhookId]/deliveries/route";
import { createUser, describeIntegration } from "./_db";

// The name lookup, the mail server and the caller's address (read from the
// request scope a handler called directly has none of) are not the database.
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/safe-fetch")>()),
  validateScanTarget: async (url: string) =>
    url.includes("internal")
      ? { safe: false, reason: "Private address." }
      : { safe: true },
}));
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: async () => true,
}));

/**
 * Webhooks over an API key, with a real key and real rows: what a key may do
 * is its scopes, whose webhook it is is a row, and neither shows on a faked
 * pool.
 */
const BASE = "http://localhost/api/v4/webhooks";
const ALL: ApiKeyScope[] = ["webhook:read", "webhook:write", "scan:read"];
const ADDRESS = "https://hooks.example.test/a-secret-path";

async function keyFor(userId: number, scopes: ApiKeyScope[]): Promise<string> {
  // A key of an account behind on the terms is refused before its scopes.
  await pool.query("UPDATE users SET tos_accepted_at = NOW() WHERE id = $1", [
    userId,
  ]);
  return (await generateApiKey(userId, "webhooks", 100, scopes)).raw_key;
}

function request(key: string, method: string, path = "", body?: unknown) {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const at = (id: number | string) => ({
  params: Promise.resolve({ webhookId: String(id) }),
});
const make = (key: string, body: unknown = { url: ADDRESS }) =>
  POST(request(key, "POST", "", body));
const patch = (key: string, id: number, body: unknown) =>
  PATCH(request(key, "PATCH", `/${id}`, body), at(id));
const log = (key: string, id: number) =>
  DELIVERIES(request(key, "GET", `/${id}/deliveries`), at(id));

describeIntegration("webhooks over an API key", () => {
  it("makes, lists, changes, pauses and deletes one", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ALL);

    const answer = await make(key, {
      url: ADDRESS,
      name: "Deploy bot",
      minSeverity: "high",
    });
    expect(answer.status).toBe(201);
    const { secret, ...made } = await answer.json();
    expect(secret).toMatch(/^[a-f0-9]{64}$/);
    expect(made).toMatchObject({
      name: "Deploy bot",
      type: "generic",
      urlHost: "hooks.example.test",
      minSeverity: "high",
      active: true,
      owned: true,
    });

    const saved = await patch(key, made.id, {
      active: false,
      events: ["scan.regressed"],
      minSeverity: null,
    });
    expect(saved.status).toBe(200);
    const now = await saved.json();
    expect(now).toMatchObject({
      active: false,
      events: ["scan.regressed"],
      minSeverity: null,
    });

    const { webhooks } = await (await GET(request(key, "GET"))).json();
    expect(webhooks).toEqual([now]);

    const gone = () =>
      DELETE(request(key, "DELETE", `/${made.id}`), at(made.id));
    expect((await gone()).status).toBe(200);
    expect((await gone()).status).toBe(404);
  });

  it("never answers with the address, and shows the secret once", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ALL);
    const text = await (await make(key)).text();
    const { id, secret } = JSON.parse(text);

    const answers = [
      text,
      await (await GET(request(key, "GET"))).text(),
      await (await patch(key, id, { url: `${ADDRESS}-2` })).text(),
    ];
    for (const answer of answers) expect(answer).not.toContain("secret-path");
    for (const answer of answers.slice(1)) expect(answer).not.toContain(secret);
  });

  it("refuses a key without the scope", async () => {
    const owner = await createUser();
    const readOnly = await keyFor(owner.id, ["webhook:read"]);
    const scanKey = await keyFor(owner.id, ["scan:read", "scan:write"]);

    expect((await GET(request(readOnly, "GET"))).status).toBe(200);
    expect((await GET(request(scanKey, "GET"))).status).toBe(403);
    for (const key of [readOnly, scanKey]) {
      const refused = await make(key);
      expect(refused.status).toBe(403);
      expect((await refused.json()).code).toBe("SCOPE_MISSING");
    }
  });

  it("asks for scan:read before aiming one, not to pause one", async () => {
    const owner = await createUser();
    const writeOnly = await keyFor(owner.id, ["webhook:write"]);
    const { id } = await (await make(await keyFor(owner.id, ALL))).json();

    for (const refused of [
      await make(writeOnly),
      await patch(writeOnly, id, { url: `${ADDRESS}-2` }),
    ]) {
      expect(refused.status).toBe(403);
      expect((await refused.json()).code).toBe("SCOPE_MISSING");
    }
    expect((await patch(writeOnly, id, { active: false })).status).toBe(200);
  });

  it("reads the delivery log, and only its owner's", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const key = await keyFor(owner.id, ALL);
    const strangerKey = await keyFor(stranger.id, ALL);
    const { id } = await (await make(key)).json();
    await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_type, http_status, response_snippet)
       VALUES ($1, 'scan.completed', 404, $2)`,
      [id, `Cannot POST ${ADDRESS}`],
    );

    const { deliveries } = await (await log(key, id)).json();
    expect(deliveries).toEqual([
      {
        id: expect.any(Number),
        event: "scan.completed",
        httpStatus: 404,
        attemptedAt: expect.stringMatching(/Z$/),
      },
    ]);

    expect((await log(strangerKey, id)).status).toBe(404);
    expect((await patch(strangerKey, id, { active: false })).status).toBe(404);
    const removed = await DELETE(
      request(strangerKey, "DELETE", `/${id}`),
      at(id),
    );
    expect(removed.status).toBe(404);
    const theirs = await (await GET(request(strangerKey, "GET"))).json();
    expect(theirs.webhooks).toEqual([]);
  });

  it("answers 400 for a body it cannot use", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ALL);
    const { id } = await (await make(key)).json();

    for (const body of [
      {},
      { url: "http://hooks.example.test/" },
      { url: "https://internal.example.test/" },
      { url: ADDRESS, events: ["nope"] },
      { url: ADDRESS, minSeverity: "worst" },
    ]) {
      expect((await make(key, body)).status).toBe(400);
    }
    for (const body of [{}, { active: "no" }]) {
      expect((await patch(key, id, body)).status).toBe(400);
    }
    for (const [body, reason] of [
      [{ teamId: null }, "only be set on the website"],
      [{ min_severity: "high" }, "Send minSeverity"],
      [{ minSeverity: "worst" }, "minSeverity must be"],
    ] as const) {
      for (const answer of [
        await make(key, { url: ADDRESS, ...body }),
        await patch(key, id, body),
      ]) {
        expect(answer.status).toBe(400);
        expect((await answer.json()).error).toContain(reason);
      }
    }
    const bad = await PATCH(
      request(key, "PATCH", "/abc", { active: false }),
      at("abc"),
    );
    expect(bad.status).toBe(400);
  });
});
