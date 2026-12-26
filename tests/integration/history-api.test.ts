import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { generateApiKey } from "@/lib/api/api-keys";
import type { ApiKeyScope } from "@/lib/api/api-key-scopes";
import { setFindingStatus } from "@/lib/scanner/finding-status";
import { getRemediationMap } from "@/lib/scanner/remediation-store";
import { storeScanScreenshot } from "@/lib/scanner/page-screenshot";
import { GET as COMPARE } from "@/app/api/v4/history/[id]/compare/route";
import { PATCH } from "@/app/api/v4/history/[id]/findings/[findingId]/route";
import { GET as SCREENSHOT } from "@/app/api/v4/history/[id]/screenshot/route";
import { createUser, describeIntegration } from "./_db";

// Read from the request scope, which a handler called directly has none of.
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));

/**
 * Reading and tracking one's scans over an API key, on real rows: which scan
 * came before, whose it is and what a status change leaves alone are all
 * decided by the database.
 */
const BASE = "http://localhost/api/v4/history";
const SITE = "https://api-reading.example.test/";
const HSTS = { id: "hsts-missing--1", title: "No HSTS", severity: "medium" };
const CSP = { id: "csp-missing--1", title: "No CSP", severity: "low" };

async function keyFor(userId: number, scopes: ApiKeyScope[]): Promise<string> {
  await pool.query("UPDATE users SET tos_accepted_at = NOW() WHERE id = $1", [
    userId,
  ]);
  return (await generateApiKey(userId, "reading", 100, scopes)).raw_key;
}

async function scan(
  userId: number,
  daysAgo: number,
  findings: object[],
  status = "completed",
): Promise<{ id: number; publicId: string }> {
  const publicId = randomBytes(16).toString("hex");
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history
       (user_id, public_id, url, status, findings, findings_count, scanned_at, is_public)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW() - $7 * INTERVAL '1 day', false)
     RETURNING id`,
    [
      userId,
      publicId,
      SITE,
      status,
      JSON.stringify(findings),
      findings.length,
      daysAgo,
    ],
  );
  return { id: rows[0].id, publicId };
}

async function takePicture(scanId: number): Promise<Buffer> {
  const data = Buffer.from("a picture");
  await storeScanScreenshot(scanId, {
    data,
    contentType: "image/jpeg",
    width: 1,
    height: 1,
  } as Parameters<typeof storeScanScreenshot>[1]);
  return data;
}

function request(key: string, method: string, path: string, body?: unknown) {
  return new NextRequest(`${BASE}/${path}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const compare = (key: string, id: string, other?: string) =>
  COMPARE(
    request(key, "GET", `${id}/compare${other ? `?with=${other}` : ""}`),
    { params: Promise.resolve({ id }) },
  );
const screenshot = (key: string, id: string) =>
  SCREENSHOT(request(key, "GET", `${id}/screenshot`), {
    params: Promise.resolve({ id }),
  });
const track = (key: string, id: string, findingId: string, body: unknown) =>
  PATCH(request(key, "PATCH", `${id}/findings/${findingId}`, body), {
    params: Promise.resolve({ id, findingId }),
  });

describeIntegration("reading and tracking scans over an API key", () => {
  it("compares with the finished scan before it, or with a named one", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ["scan:read"]);
    const first = await scan(owner.id, 3, [HSTS, CSP]);
    const second = await scan(owner.id, 2, [{ ...CSP, severity: "high" }]);
    const failed = await scan(owner.id, 1, [], "failed");
    const last = await scan(owner.id, 0, [HSTS]);

    const before = await (await compare(key, last.publicId)).json();
    expect(before.before.id).toBe(second.publicId);
    expect(before.after.id).toBe(last.publicId);

    // Named the wrong way round on purpose: older first all the same.
    const named = await compare(key, first.publicId, second.publicId);
    expect(named.status).toBe(200);
    expect(await named.json()).toMatchObject({
      before: { id: first.publicId, findingsCount: 2, incomplete: false },
      after: { id: second.publicId },
      counts: { added: 0, removed: 1, changed: 1, unchanged: 0 },
      removed: [HSTS],
      changed: [{ id: CSP.id, severity: "high", previousSeverity: "low" }],
    });

    expect((await compare(key, first.publicId)).status).toBe(404);
    expect((await compare(key, last.publicId, failed.publicId)).status).toBe(
      409,
    );
    expect((await compare(key, last.publicId, "12")).status).toBe(400);
  });

  it("answers with the picture, and with 404 where there is none", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ["scan:read"]);
    const { id, publicId } = await scan(owner.id, 0, []);
    expect((await screenshot(key, publicId)).status).toBe(404);

    const data = await takePicture(id);
    const answer = await screenshot(key, publicId);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(data);
  });

  it("tracks a finding and leaves alone what it was not sent", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ["finding:write"]);
    const { publicId } = await scan(owner.id, 0, [HSTS]);

    const noted = await track(key, publicId, HSTS.id, {
      status: "in_progress",
      note: "In nginx",
      dueAt: "2027-01-31",
    });
    expect(noted.status).toBe(200);
    expect(await noted.json()).toMatchObject({
      findingId: HSTS.id,
      status: "in_progress",
      note: "In nginx",
      dueAt: "2027-01-31T00:00:00.000Z",
    });

    const fixed = await track(key, publicId, HSTS.id, { status: "fixed" });
    expect(await fixed.json()).toMatchObject({
      status: "fixed",
      note: "In nginx",
    });
    const stored = (await getRemediationMap(owner.id, SITE)).get(HSTS.id);
    expect(stored).toMatchObject({ status: "fixed", notePublic: false });

    const open = await track(key, publicId, HSTS.id, { status: "open" });
    expect(await open.json()).toMatchObject({ status: "open", note: null });
    expect((await getRemediationMap(owner.id, SITE)).size).toBe(0);
  });

  it("keeps a published note published, and a new one private", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ["finding:write"]);
    const { publicId } = await scan(owner.id, 0, [HSTS]);
    await setFindingStatus(owner.id, HSTS.id, SITE, {
      status: "in_progress",
      note: "For everyone",
      notePublic: true,
    });
    const stored = async () =>
      (await getRemediationMap(owner.id, SITE)).get(HSTS.id);

    await track(key, publicId, HSTS.id, { status: "accepted_risk" });
    expect(await stored()).toMatchObject({
      status: "accepted_risk",
      note: "For everyone",
      notePublic: true,
    });
    await track(key, publicId, HSTS.id, { status: "fixed", note: "For me" });
    expect(await stored()).toMatchObject({ note: "For me", notePublic: false });
  });

  it("refuses what it cannot use, and publishing a note", async () => {
    const owner = await createUser();
    const key = await keyFor(owner.id, ["finding:write"]);
    const { publicId } = await scan(owner.id, 0, [HSTS]);

    for (const body of [
      {},
      { status: "done" },
      { status: "fixed", dueAt: "someday" },
      { status: "fixed", dueAt: "2027-02-30" },
      { status: "fixed", note: "x", notePublic: true },
    ]) {
      expect((await track(key, publicId, HSTS.id, body)).status).toBe(400);
    }
    const unknown = await track(key, publicId, "made-up", { status: "fixed" });
    expect(unknown.status).toBe(404);
    expect((await getRemediationMap(owner.id, SITE)).size).toBe(0);
  });

  it("keeps strangers and keys without the scope out", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const { id, publicId } = await scan(owner.id, 1, [HSTS]);
    await takePicture(id);
    const newer = await scan(owner.id, 0, [HSTS]);
    const theirs = await keyFor(stranger.id, ["scan:read", "finding:write"]);

    for (const answer of [
      await compare(theirs, newer.publicId, publicId),
      await screenshot(theirs, publicId),
      await track(theirs, publicId, HSTS.id, { status: "fixed" }),
    ]) {
      expect(answer.status).toBe(404);
    }

    const reader = await keyFor(owner.id, ["scan:read"]);
    expect((await screenshot(reader, publicId)).status).toBe(200);
    const refused = await track(reader, publicId, HSTS.id, { status: "fixed" });
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe("SCOPE_MISSING");
    const writer = await keyFor(owner.id, ["finding:write"]);
    expect((await compare(writer, newer.publicId, publicId)).status).toBe(403);
    expect((await screenshot(writer, publicId)).status).toBe(403);
  });
});
