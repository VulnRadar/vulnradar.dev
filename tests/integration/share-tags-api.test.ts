import { expect, it } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { generateApiKey } from "@/lib/api/api-keys";
import type { ApiKeyScope } from "@/lib/api/api-key-scopes";
import {
  DELETE as UNSHARE,
  POST as SHARE,
} from "@/app/api/v4/history/[id]/share/route";
import { POST as ADD_TAG } from "@/app/api/v4/history/[id]/tags/route";
import { DELETE as REMOVE_TAG } from "@/app/api/v4/history/[id]/tags/[tag]/route";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * Share links and tags over an API key, with a real key and real rows: a
 * share link publishes a scan, so whose scan it is has to be a real answer.
 */
const BOTH: ApiKeyScope[] = ["share:write", "tag:write"];

async function keyFor(userId: number, scopes: ApiKeyScope[]): Promise<string> {
  // A key of an account behind on the terms is refused before its scopes.
  await pool.query("UPDATE users SET tos_accepted_at = NOW() WHERE id = $1", [
    userId,
  ]);
  return (await generateApiKey(userId, "sharing", 100, scopes)).raw_key;
}

function request(key: string, method: string, path: string, body?: unknown) {
  return new NextRequest(`http://localhost/api/v4/history/${path}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function scan(userId: number, status = "completed"): Promise<string> {
  const { rows } = await pool.query<{ public_id: string }>(
    `INSERT INTO scan_history (user_id, url, status, started_at, scanned_at, scan_type)
     VALUES ($1, $2, $3, NOW(), NOW(), 'web') RETURNING public_id`,
    [userId, `https://${unique("share-api")}.example.test/`, status],
  );
  return rows[0].public_id;
}

const params = <T>(value: T) => ({ params: Promise.resolve(value) });
const share = (key: string, id: string, body: unknown = {}) =>
  SHARE(request(key, "POST", `${id}/share`, body), params({ id }));
const unshare = (key: string, id: string) =>
  UNSHARE(request(key, "DELETE", `${id}/share`), params({ id }));
const addTag = (key: string, id: string, body: unknown) =>
  ADD_TAG(request(key, "POST", `${id}/tags`, body), params({ id }));
const removeTag = (key: string, id: string, tag: string) =>
  REMOVE_TAG(
    request(key, "DELETE", `${id}/tags/${encodeURIComponent(tag)}`),
    params({ id, tag }),
  );
const tokenOf = async (id: string) =>
  (
    await pool.query<{ share_token: string | null }>(
      "SELECT share_token FROM scan_history WHERE public_id = $1",
      [id],
    )
  ).rows[0].share_token;

describeIntegration("share links and tags over an API key", () => {
  it("makes one link, keeps it, and takes it away", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const id = await scan(owner.id);

    const made = await share(key, id);
    expect(made.status).toBe(200);
    const link = await made.json();
    expect(link).toMatchObject({ expiresAt: null, publiclyListed: false });
    expect(link.url).toMatch(new RegExp(`/shared/${link.token}$`));

    const again = await (await share(key, id, { expiresInDays: 7 })).json();
    expect(again.token).toBe(link.token);
    expect(again.expiresAt).not.toBeNull();

    expect((await unshare(key, id)).status).toBe(200);
    expect(await tokenOf(id)).toBeNull();
  });

  it("adds a tag and removes it, spaces and capitals included", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const id = await scan(owner.id);

    const added = await addTag(key, id, { tag: " My Shop " });
    expect(await added.json()).toEqual({
      tags: [{ tag: "my shop", source: "user" }],
    });
    const removed = await removeTag(key, id, "My Shop");
    expect(await removed.json()).toEqual({ tags: [] });
  });

  it("refuses a key without the scope", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ["scan:read", "scan:write"]);
    const id = await scan(owner.id);

    for (const refused of [
      await share(key, id),
      await unshare(key, id),
      await addTag(key, id, { tag: "a" }),
      await removeTag(key, id, "a"),
    ]) {
      expect(refused.status).toBe(403);
      expect((await refused.json()).code).toBe("SCOPE_MISSING");
    }
    expect(await tokenOf(id)).toBeNull();
  });

  it("never reaches another account's scan", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const ownerKey = await keyFor(owner.id, BOTH);
    const key = await keyFor(stranger.id, BOTH);
    const id = await scan(owner.id);
    const { token } = await (await share(ownerKey, id)).json();

    for (const refused of [
      await share(key, id, { publiclyListed: true }),
      await unshare(key, id),
      await addTag(key, id, { tag: "a" }),
      await removeTag(key, id, "a"),
    ]) {
      expect(refused.status).toBe(404);
    }
    expect(await tokenOf(id)).toBe(token);
  });

  it("refuses an unfinished scan, and a body it cannot use", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const running = await scan(owner.id, "running");
    const id = await scan(owner.id);

    expect((await share(key, running)).status).toBe(409);
    expect((await share(key, id, { expiresInDays: 8 })).status).toBe(400);
    const empty = await SHARE(
      request(key, "POST", `${id}/share`),
      params({ id }),
    );
    expect(empty.status).toBe(400);
    expect((await addTag(key, id, {})).status).toBe(400);
    expect(await tokenOf(id)).toBeNull();
  });
});
