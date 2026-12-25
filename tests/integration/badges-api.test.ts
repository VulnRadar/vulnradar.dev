import { expect, it } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { generateApiKey } from "@/lib/api/api-keys";
import type { ApiKeyScope } from "@/lib/api/api-key-scopes";
import { BADGE_PRESETS } from "@/lib/badge/options";
import { GET, POST } from "@/app/api/v4/badges/route";
import { DELETE, PATCH } from "@/app/api/v4/badges/[token]/route";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * Badges over an API key, with a real key and real rows: what a key may do is
 * its scopes, whose badge it is is a WHERE clause, and neither shows on a
 * faked pool.
 */
const BASE = "http://localhost/api/v4/badges";

async function keyFor(
  userId: number,
  scopes: ApiKeyScope[] | null,
): Promise<string> {
  // A key of an account behind on the terms is refused before its scopes.
  await pool.query("UPDATE users SET tos_accepted_at = NOW() WHERE id = $1", [
    userId,
  ]);
  const key = await generateApiKey(userId, "badges", 100, scopes ?? []);
  if (scopes === null) {
    await pool.query("UPDATE api_keys SET scopes = NULL WHERE id = $1", [
      key.id,
    ]);
  }
  return key.raw_key;
}

function request(key: string, method: string, path = "", body?: unknown) {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const at = (token: string) => ({ params: Promise.resolve({ token }) });

async function scannedSite(userId: number): Promise<string> {
  const url = `https://${unique("badge-api")}.example.test/`;
  await pool.query(
    `INSERT INTO scan_history (user_id, url, status, started_at, scanned_at, scan_type)
     VALUES ($1, $2, 'completed', NOW(), NOW(), 'web')`,
    [userId, url],
  );
  return url;
}

const BOTH: ApiKeyScope[] = ["badge:read", "badge:write"];

describeIntegration("badges over an API key", () => {
  it("makes, lists, changes and turns off a badge", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const url = await scannedSite(owner.id);

    // Without the slash the scan stored: people type it either way.
    const made = await POST(
      request(key, "POST", "", { url: url.replace(/\/$/, "") }),
    );
    expect(made.status).toBe(201);
    const badge = await made.json();
    expect(badge).toMatchObject({ url, scope: "user", preset: "grade-date" });
    expect(badge.imageUrl).toContain(`/api/badge/${badge.token}`);

    const again = await POST(request(key, "POST", "", { url }));
    expect(again.status).toBe(200);
    expect((await again.json()).token).toBe(badge.token);

    const scoped = await PATCH(
      request(key, "PATCH", `/${badge.token}`, { scope: "global" }),
      at(badge.token),
    );
    expect((await scoped.json()).scope).toBe("global");

    const options = Object.values(BADGE_PRESETS).at(-1)!;
    const styled = await PATCH(
      request(key, "PATCH", `/${badge.token}`, { options }),
      at(badge.token),
    );
    expect((await styled.json()).options).toEqual(options);

    const listed = await (await GET(request(key, "GET"))).json();
    expect(listed.truncated).toBe(false);
    expect(listed.badges).toHaveLength(1);
    expect(listed.badges[0]).toMatchObject({ token: badge.token, options });

    const off = await DELETE(
      request(key, "DELETE", `/${badge.token}`),
      at(badge.token),
    );
    expect(off.status).toBe(200);
    expect((await (await GET(request(key, "GET"))).json()).badges).toEqual([]);
  });

  it("refuses a key without the scope, and a key from before scopes", async () => {
    const owner = await createUser();
    const url = await scannedSite(owner.id);
    const readOnly = await keyFor(owner.id, ["badge:read"]);
    const scanKey = await keyFor(owner.id, [
      "scan:read",
      "scan:write",
      "scan:delete",
    ]);
    const legacy = await keyFor(owner.id, null);

    expect((await GET(request(readOnly, "GET"))).status).toBe(200);
    for (const key of [readOnly, scanKey, legacy]) {
      const refused = await POST(request(key, "POST", "", { url }));
      expect(refused.status).toBe(403);
      expect((await refused.json()).code).toBe("SCOPE_MISSING");
    }
    for (const key of [scanKey, legacy]) {
      expect((await GET(request(key, "GET"))).status).toBe(403);
    }
  });

  it("never reaches another account's badge or scan", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const url = await scannedSite(owner.id);
    const ownerKey = await keyFor(owner.id, BOTH);
    const strangerKey = await keyFor(stranger.id, BOTH);
    const { token } = await (
      await POST(request(ownerKey, "POST", "", { url }))
    ).json();

    expect((await POST(request(strangerKey, "POST", "", { url }))).status).toBe(
      404,
    );
    expect(
      (
        await PATCH(
          request(strangerKey, "PATCH", `/${token}`, { scope: "global" }),
          at(token),
        )
      ).status,
    ).toBe(404);
    expect(
      (await DELETE(request(strangerKey, "DELETE", `/${token}`), at(token)))
        .status,
    ).toBe(404);
    const { badges } = await (await GET(request(ownerKey, "GET"))).json();
    expect(badges[0]).toMatchObject({ token, scope: "user" });
  });

  it("answers 400 for a body it cannot use", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const url = await scannedSite(owner.id);
    const { token } = await (
      await POST(request(key, "POST", "", { url }))
    ).json();

    expect((await POST(request(key, "POST", "", {}))).status).toBe(400);
    for (const body of [
      {},
      { scope: "everyone" },
      { scope: "user", options: null },
      { options: { v: 1 } },
    ]) {
      const answer = await PATCH(
        request(key, "PATCH", `/${token}`, body),
        at(token),
      );
      expect(answer.status, JSON.stringify(body)).toBe(400);
    }
  });
});
