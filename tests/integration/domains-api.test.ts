import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { generateApiKey } from "@/lib/api/api-keys";
import type { ApiKeyScope } from "@/lib/api/api-key-scopes";
import { GET, POST } from "@/app/api/v4/domains/route";
import { POST as VERIFY } from "@/app/api/v4/domains/[domainId]/verify/route";
import { createUser, describeIntegration, unique } from "./_db";

// What DNS answers, and the caller's address (read from the request scope a
// handler called directly has none of), are not the database.
const dns = vi.hoisted(() => ({ resolveTxt: vi.fn() }));
vi.mock("node:dns/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:dns/promises")>()),
  resolveTxt: dns.resolveTxt,
}));
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));

/** Domains over an API key, with a real key and real rows. */
const BASE = "http://localhost/api/v4/domains";
const BOTH: ApiKeyScope[] = ["domain:read", "domain:write"];

async function keyFor(userId: number, scopes: ApiKeyScope[]): Promise<string> {
  // A key of an account behind on the terms is refused before its scopes.
  await pool.query("UPDATE users SET tos_accepted_at = NOW() WHERE id = $1", [
    userId,
  ]);
  return (await generateApiKey(userId, "domains", 100, scopes)).raw_key;
}

function request(key: string, method: string, path = "", body?: unknown) {
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const list = async (key: string) =>
  (await (await GET(request(key, "GET"))).json()).domains;
const add = (key: string, domain: unknown) =>
  POST(request(key, "POST", "", { domain }));
const verify = (key: string, id: number | string) =>
  VERIFY(request(key, "POST", `/${id}/verify`), {
    params: Promise.resolve({ domainId: String(id) }),
  });
const site = () => `${unique("domain-api")}.example.com`.replaceAll("_", "-");

beforeEach(() => {
  dns.resolveTxt.mockReset();
});

describeIntegration("domains over an API key", () => {
  it("adds one, checks its record and lists it as verified", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const domain = site();

    const made = await add(key, `https://www.${domain}/path`);
    expect(made.status).toBe(201);
    const added = await made.json();
    expect(added).toMatchObject({
      domain,
      status: "pending",
      owned: true,
      usableForScanning: false,
      verificationRecordName: `_vulnradar-verify.${domain}`,
      verifiedAt: null,
    });
    expect(added.verificationRecordValue).toMatch(/^vulnradar-verify=\w{64}$/);

    // Asking again hands back the same row and the same record.
    const again = await add(key, domain);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(added);

    dns.resolveTxt.mockResolvedValue([["something-else"]]);
    const missing = await verify(key, added.id);
    expect(missing.status).toBe(200);
    expect(await missing.json()).toMatchObject({
      verified: false,
      status: "reverify_failed",
      error: expect.any(String),
    });

    dns.resolveTxt.mockResolvedValue([[added.verificationRecordValue]]);
    expect(await (await verify(key, added.id)).json()).toEqual({
      verified: true,
      status: "verified",
      error: null,
    });
    const rows = await list(key);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: added.id,
      status: "verified",
      usableForScanning: true,
      // The token file holds it too, and is read on every active scan.
      verificationRecordValue: added.verificationRecordValue,
      lastCheckError: null,
    });
    expect(Object.keys(rows[0]).sort()).toEqual(Object.keys(added).sort());
  });

  it("changes nothing when DNS does not answer", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, BOTH);
    const added = await (await add(key, site())).json();
    dns.resolveTxt.mockResolvedValue([[added.verificationRecordValue]]);
    await verify(key, added.id);

    dns.resolveTxt.mockRejectedValue(
      Object.assign(new Error("timeout"), { code: "ETIMEOUT" }),
    );
    expect((await verify(key, added.id)).status).toBe(503);
    expect((await list(key))[0].status).toBe("verified");
  });

  it("needs the permission for each call", async () => {
    const owner = await createUser();
    const reader = await keyFor(owner.id, ["domain:read"]);
    const scanner = await keyFor(owner.id, ["scan:read", "scan:write"]);
    const refusals = [
      await add(reader, site()),
      await verify(reader, 1),
      await GET(request(scanner, "GET")),
    ];
    for (const res of refusals) {
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("SCOPE_MISSING");
    }
    expect(await list(reader)).toEqual([]);
  });

  it("never shows or checks somebody else's domain", async () => {
    const owner = await createUser();
    const added = await (
      await add(await keyFor(owner.id, BOTH), site())
    ).json();
    const stranger = await keyFor((await createUser()).id, BOTH);

    expect(await list(stranger)).toEqual([]);
    expect((await verify(stranger, added.id)).status).toBe(404);
    expect((await verify(stranger, "abc")).status).toBe(400);
    expect(dns.resolveTxt).not.toHaveBeenCalled();
  });

  it("shows a teammate's domain without the record value that is theirs to publish", async () => {
    const owner = await createUser();
    const viewer = await createUser();
    const added = await (
      await add(await keyFor(owner.id, BOTH), site())
    ).json();
    const team = await pool.query(
      "INSERT INTO teams (name, slug, owner_id) VALUES ($1, $1, $2) RETURNING id",
      [unique("domain-team"), owner.id],
    );
    const teamId = team.rows[0].id;
    await pool.query(
      `INSERT INTO team_members (team_id, user_id, role)
       VALUES ($1, $2, 'owner'), ($1, $3, 'viewer')`,
      [teamId, owner.id, viewer.id],
    );
    await pool.query("UPDATE domains SET team_id = $1 WHERE id = $2", [
      teamId,
      added.id,
    ]);

    const [shared] = await list(await keyFor(viewer.id, BOTH));
    expect(shared).toMatchObject({
      id: added.id,
      owned: false,
      usableForScanning: false,
      verificationRecordValue: null,
    });
    expect(JSON.stringify(shared)).not.toContain(
      added.verificationRecordValue.split("=")[1],
    );
  });
});
