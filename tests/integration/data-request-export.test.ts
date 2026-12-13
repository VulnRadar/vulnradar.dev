import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { encryptApiKey } from "@/lib/auth/crypto";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * The stored copy of a data export, at rest, against the real boot schema.
 *
 * POST /api/v3/data-request keeps the whole export in data_requests.data so
 * the file can be downloaded again, and the export opens every webhook
 * address that webhooks.url_encrypted holds. A plaintext copy put those
 * addresses, and everything else in the file, straight back into the
 * database. What only Postgres can say: that the row really holds no export
 * value after the write, that the boot backfill's left(data, 1) filter picks
 * out a 3.9 row and skips a sealed one, and that its guarded UPDATE leaves a
 * sealed row byte for byte as it was on the next boot.
 */

const mockGetSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: async () => {},
}));

const { GET, POST } = await import("@/app/api/internal/data-request/route");
const { encryptStoredDataExports } =
  await import("@/lib/database/boot/backfills");

function postRequest(): NextRequest {
  return new NextRequest("http://localhost/api/v3/data-request", {
    method: "POST",
  });
}

async function storedCopy(userId: number): Promise<string> {
  const { rows } = await pool.query<{ data: string }>(
    "SELECT data FROM data_requests WHERE user_id = $1",
    [userId],
  );
  expect(rows).toHaveLength(1);
  return rows[0].data;
}

async function webhookWithEncryptedUrl(userId: number): Promise<string> {
  const url = `https://discord.com/api/webhooks/1/${unique("token")}`;
  await pool.query(
    `INSERT INTO webhooks (user_id, url, url_encrypted, url_host, name, type)
     VALUES ($1, '', $2, 'discord.com', 'hook', 'discord')`,
    [userId, encryptApiKey(url)],
  );
  return url;
}

describeIntegration("the stored data export, encrypted at rest", () => {
  beforeEach(() => {
    mockGetSession.mockReset();
  });

  it("stores no export value in plaintext, and a re-download returns the same file", async () => {
    const user = await createUser();
    const url = await webhookWithEncryptedUrl(user.id);
    mockGetSession.mockResolvedValue({ userId: user.id });

    const res = await POST(postRequest());
    expect(res.status).toBe(200);
    const posted = await res.json();
    expect(posted.data.webhooks[0].url).toBe(url);
    const file = JSON.stringify(posted.data, null, 2);

    const stored = await storedCopy(user.id);
    expect(stored).not.toContain(url);
    expect(stored).not.toContain("discord.com");
    expect(stored).not.toContain(user.email);
    expect(stored.startsWith("{")).toBe(false);

    const again = await (await GET()).json();
    expect(again.hasData).toBe(true);
    expect(again.data).toBe(file);
  });

  it("encrypts a copy stored the 3.9 way, which then still downloads, and a second run changes nothing", async () => {
    const user = await createUser();
    const url = `https://discord.com/api/webhooks/1/${unique("token")}`;
    const legacy = JSON.stringify(
      { account: { id: user.id, email: user.email }, webhooks: [{ url }] },
      null,
      2,
    );
    await pool.query(
      `INSERT INTO data_requests (user_id, data, downloaded_at)
       VALUES ($1, $2, NOW())`,
      [user.id, legacy],
    );

    await encryptStoredDataExports(pool, "VulnRadar");
    const sealed = await storedCopy(user.id);
    expect(sealed).not.toBe(legacy);
    expect(sealed).not.toContain(url);
    expect(sealed).not.toContain(user.email);

    mockGetSession.mockResolvedValue({ userId: user.id });
    expect((await (await GET()).json()).data).toBe(legacy);

    // A fresh IV on every encrypt, so a second pass that touched the row at
    // all would leave a different value behind.
    await encryptStoredDataExports(pool, "VulnRadar");
    expect(await storedCopy(user.id)).toBe(sealed);
    const { rows } = await pool.query(
      "SELECT id FROM data_requests WHERE left(data, 1) = '{'",
    );
    expect(rows).toEqual([]);
  });

  it("keeps an export saved between the backfill's read and its write", async () => {
    const user = await createUser();
    const legacy = JSON.stringify({ account: { id: user.id } }, null, 2);
    await pool.query(
      `INSERT INTO data_requests (user_id, data, downloaded_at)
       VALUES ($1, $2, NOW())`,
      [user.id, legacy],
    );
    const newer = encryptApiKey(JSON.stringify({ newer: true }, null, 2));

    const query = pool.query.bind(pool) as (...a: unknown[]) => unknown;
    const spy = vi.spyOn(pool, "query").mockImplementation(((
      text: unknown,
      values?: unknown[],
    ) => {
      if (
        typeof text === "string" &&
        text.startsWith("UPDATE data_requests SET data") &&
        values?.[2] === legacy
      ) {
        return (async () => {
          await query(`UPDATE data_requests SET data = $2 WHERE user_id = $1`, [
            user.id,
            newer,
          ]);
          return query(text, values);
        })();
      }
      return query(text, values);
    }) as typeof pool.query);

    try {
      await encryptStoredDataExports(pool, "VulnRadar");
    } finally {
      spy.mockRestore();
    }

    expect(await storedCopy(user.id)).toBe(newer);
  });
});
